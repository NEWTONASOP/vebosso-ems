-- ============================================================================
-- VEBOSSO EMS — Excel files in documents (085)
--
-- The `documents` bucket (020, 022) took photos, PDF and Word. Add Excel
-- (.xlsx, .xls) and CSV, for Documents and for files attached at check-in /
-- check-out. Everything else about the bucket stays as it was.
--
-- Run after 084. Safe to run repeatedly.
-- ============================================================================

UPDATE storage.buckets
SET allowed_mime_types = '{
    "image/jpeg", "image/png", "image/webp", "image/heic",
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "text/csv"
  }'
WHERE id = 'documents';
