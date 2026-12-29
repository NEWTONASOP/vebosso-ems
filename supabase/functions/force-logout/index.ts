// ============================================================================
// VEBOSSO EMS — Force Logout Edge Function
// ============================================================================
// Endpoint: POST /force-logout
// Body: { user_id: string, session_id?: string, all_devices?: boolean }
// Auth: Requires owner role (validated via JWT)
// ============================================================================

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

/** Returns a consistent JSON error response. */
function errorResponse(message: string, status: number, code?: string): Response {
  return new Response(
    JSON.stringify({ error: message, ...(code ? { code } : {}) }),
    { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
}

serve(async (req) => {
  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // Validate required environment variables
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceKey) {
    console.error('Missing required environment variables');
    return errorResponse('Server configuration error. Please contact support.', 500, 'ENV_MISSING');
  }

  try {
    // Validate the authorization header
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return errorResponse('Missing authorization header', 401, 'AUTH_MISSING');
    }

    // Create a Supabase client with the user's JWT to verify identity
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return errorResponse('Invalid or expired token. Please sign in again.', 401, 'AUTH_INVALID');
    }

    const { data: live } = await userClient.rpc('login_is_live');
    if (live !== true) return errorResponse('Please sign in again.', 401, 'AUTH_INVALID');

    // Check if caller is owner
    const { data: profile, error: profileError } = await userClient
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single();

    if (profileError || profile?.role !== 'owner' || !profile.is_active) {
      return errorResponse('Only owners can force logout users', 403, 'FORBIDDEN');
    }

    // Parse request body — separate catch for malformed JSON
    let user_id: string;
    let allDevices = false;
    let session_id: string | undefined;
    try {
      const body = await req.json();
      user_id = body.user_id;
      session_id = body.session_id;
      allDevices = body.all_devices === true;
    } catch {
      return errorResponse('Invalid request body. Expected JSON.', 400, 'INVALID_JSON');
    }

    if (!user_id) {
      return errorResponse('user_id is required', 400, 'VALIDATION_ERROR');
    }

    const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    if (typeof user_id !== 'string' || !uuid.test(user_id) ||
        (session_id !== undefined && (typeof session_id !== 'string' || !uuid.test(session_id))) ||
        (allDevices && session_id !== undefined)) {
      return errorResponse('Invalid device selection.', 400, 'VALIDATION_ERROR');
    }

    // Prevent self-logout
    if (user_id.toLowerCase() === user.id) {
      return errorResponse('You cannot force logout yourself', 400, 'SELF_LOGOUT');
    }

    // Create admin client with service role key
    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Older builds omit the scope on account deactivation only.
    if (!allDevices && session_id === undefined) {
      const { data: target } = await adminClient.from('profiles')
        .select('is_active').eq('id', user_id).single();
      if (target?.is_active !== false) return errorResponse('Select a device.', 400, 'DEVICE_REQUIRED');
      allDevices = true;
    }
    const { data: revoked, error } = await adminClient.rpc('revoke_login_device', {
      target_user_id: user_id,
      target_session_id: session_id ?? null,
      all_devices: allDevices,
    });
    if (error) return errorResponse('Could not sign out.', 500, 'SIGNOUT_FAILED');
    if (!revoked) return errorResponse('Refresh the device list and try again.', 409, 'STALE_SESSION');

    return new Response(
      JSON.stringify({ success: true, message: 'User has been logged out' }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (error) {
    console.error('Force logout unexpected error:', error);
    return errorResponse('Internal server error', 500, 'INTERNAL_ERROR');
  }
});
