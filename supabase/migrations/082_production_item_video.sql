-- ============================================================================
-- VEBOSSO EMS — A video on a Production item (082)
--
-- Each stock item can now have one video as well as its one photo. Like the
-- photo, the file lives in Cloudinary (folder vebosso-production); the item
-- keeps its link: { url, public_id, name, bytes, duration }, the same shape
-- as a bill's videos (058).
--
-- Run after 081. Safe to run repeatedly.
-- ============================================================================

ALTER TABLE public.production_items ADD COLUMN IF NOT EXISTS video JSONB;
