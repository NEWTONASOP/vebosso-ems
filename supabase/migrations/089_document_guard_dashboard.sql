-- ============================================================================
-- VEBOSSO EMS — Documents: edits from the Supabase dashboard (089)
-- ============================================================================
-- The guard from 060 ("only the boss can change a document") checks the
-- signed-in app user. The Supabase dashboard and SQL editor have no app user,
-- so even the owner was refused there. The guard now checks only requests
-- that come from the app (roles authenticated / anon); the dashboard's own
-- database roles already have full access anyway.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_document_update()
RETURNS TRIGGER AS $fn$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NOT public.is_owner() THEN
    IF (to_jsonb(NEW) - 'folder_id') IS DISTINCT FROM (to_jsonb(OLD) - 'folder_id') THEN
      RAISE EXCEPTION 'Only the boss can change a document';
    END IF;
  END IF;
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql SECURITY INVOKER SET search_path = public;
