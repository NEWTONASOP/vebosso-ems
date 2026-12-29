-- Auth is authoritative. Legacy public.sessions IDs are unrelated to Auth IDs.
-- The nullable FK emits an UPDATE on revocation (including Auth password resets).
-- Never store a JWT or refresh token. Only the user's signed session can register.
CREATE TABLE IF NOT EXISTS public.login_devices (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  live_id uuid UNIQUE REFERENCES auth.sessions(id) ON DELETE SET NULL,
  device_name text NOT NULL
);
ALTER TABLE public.login_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.login_devices FROM anon, authenticated;
GRANT SELECT ON public.login_devices TO authenticated;
DROP POLICY IF EXISTS own_devices ON public.login_devices;
CREATE POLICY own_devices ON public.login_devices FOR SELECT TO authenticated
  USING (user_id = auth.uid());
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_publication_tables WHERE pubname='supabase_realtime'
                 AND schemaname='public' AND tablename='login_devices') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.login_devices;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.login_is_live()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT FROM auth.sessions s WHERE s.id=(auth.jwt()->>'session_id')::uuid
    AND s.user_id=auth.uid() AND (s.not_after IS NULL OR s.not_after > now()));
$$;

CREATE OR REPLACE FUNCTION public.register_login_device(device_label text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  sid uuid := (auth.jwt()->>'session_id')::uuid;
BEGIN
  IF NOT public.login_is_live() THEN RETURN false; END IF;
  INSERT INTO public.login_devices(id,user_id,live_id,device_name)
    VALUES (sid,auth.uid(),sid,left(coalesce(device_label,'App'),80))
    ON CONFLICT (id) DO NOTHING;
  DELETE FROM public.login_devices WHERE user_id=auth.uid() AND live_id IS NULL;
  RETURN true;
EXCEPTION WHEN foreign_key_violation THEN
  RETURN public.login_is_live();
END $$;

CREATE OR REPLACE FUNCTION public.list_login_devices(member_id uuid DEFAULT NULL)
RETURNS TABLE(id uuid,user_id uuid,device_info text,last_active timestamptz,
              is_active boolean,profiles jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.login_is_live() OR NOT EXISTS (
    SELECT FROM public.profiles p WHERE p.id=auth.uid() AND p.role='owner' AND p.is_active
  ) THEN RAISE EXCEPTION 'Active owner required'; END IF;
  RETURN QUERY
    SELECT s.id,s.user_id,
      coalesce(d.device_name, CASE
        WHEN s.user_agent ILIKE '%okhttp%' THEN 'Android app'
        WHEN s.user_agent ILIKE '%Windows%' THEN 'Windows browser'
        WHEN s.user_agent ILIKE '%Android%' THEN 'Android browser'
        WHEN s.user_agent ILIKE '%iPhone%' THEN 'iPhone'
        WHEN s.user_agent ILIKE '%Macintosh%' THEN 'Mac browser'
        ELSE 'Device' END) || ' - ' || left(s.id::text,6),
      coalesce(s.refreshed_at,s.created_at)::timestamptz,true,
      jsonb_build_object('full_name',p.full_name,'employee_id',p.employee_id)
    FROM auth.sessions s JOIN public.profiles p ON p.id=s.user_id
    LEFT JOIN public.login_devices d ON d.live_id=s.id AND d.user_id=s.user_id
    WHERE (member_id IS NULL OR s.user_id=member_id)
      AND (s.not_after IS NULL OR s.not_after>now())
    ORDER BY 4 DESC;
END $$;

-- Remove the old unscoped entry point. Missing or stale device IDs must never
-- turn a single-device request into an all-device logout.
DROP FUNCTION IF EXISTS public.force_logout_user(uuid);
CREATE OR REPLACE FUNCTION public.revoke_login_device(target_user_id uuid, target_session_id uuid, all_devices boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF all_devices IS TRUE AND target_session_id IS NULL THEN
    DELETE FROM auth.sessions WHERE user_id=target_user_id;
    UPDATE public.sessions SET is_active=false WHERE user_id=target_user_id AND is_active;
    RETURN true;
  ELSIF all_devices IS FALSE AND target_session_id IS NOT NULL THEN
    DELETE FROM auth.sessions WHERE user_id=target_user_id AND id=target_session_id;
    RETURN FOUND;
  END IF;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.revoke_login_device(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_login_device(uuid,uuid,boolean) TO service_role;
REVOKE ALL ON FUNCTION public.login_is_live(), public.register_login_device(text),
  public.list_login_devices(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.login_is_live(), public.register_login_device(text),
  public.list_login_devices(uuid) TO authenticated;
