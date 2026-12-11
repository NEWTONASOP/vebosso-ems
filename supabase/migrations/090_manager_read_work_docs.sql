-- ============================================================================
-- VEBOSSO EMS — Manager read-only access to team Work documents & folders (090)
-- ============================================================================
-- Managers can view Work documents (`category = 'work'`) and Work folders
-- belonging to members assigned to them (`is_manager_of(user_id)`), strictly
-- read-only (SELECT only — no insert, update, delete or approval).
-- Personal documents remain private to the member and the owner.
-- Safe to run repeatedly. Run after 060.
-- ============================================================================

-- 1. Work documents: scope manager reads to their direct reports.
DROP POLICY IF EXISTS "managers_read_work_documents" ON public.employee_documents;
CREATE POLICY "managers_read_work_documents" ON public.employee_documents
  FOR SELECT TO authenticated
  USING (
    category = 'work'
    AND public.get_user_role() = 'manager'
    AND public.is_manager_of(user_id)
  );

-- 2. Work folders: managers can read folders of their direct reports.
DROP POLICY IF EXISTS "managers_read_team_folders" ON public.document_folders;
CREATE POLICY "managers_read_team_folders" ON public.document_folders
  FOR SELECT TO authenticated
  USING (
    public.get_user_role() = 'manager'
    AND public.is_manager_of(user_id)
  );

-- 3. Storage files: scope manager reads in `documents` to `work_*` files
--    inside a direct report's folder (`<user_id>/work_...`).
DROP POLICY IF EXISTS "documents_managers_read_work" ON storage.objects;
CREATE POLICY "documents_managers_read_work" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'documents'
    AND public.get_user_role() = 'manager'
    AND storage.filename(name) LIKE 'work\_%'
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    AND public.is_manager_of(((storage.foldername(name))[1])::uuid)
  );
