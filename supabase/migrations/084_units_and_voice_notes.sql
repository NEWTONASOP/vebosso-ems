-- ============================================================================
-- VEBOSSO EMS — Stock units, and voice notes on stock items and account
-- entries (084)
--
--   production_items.unit         how the stock is counted: pcs, kg or packet
--   production_order_lines.unit   copied from the item when it goes on an order,
--                                 so "× 50 kg" reads right even if it changes
--   production_items.voice_*      a voice note on a stock item (owner only)
--   account_transactions.voice_*  a voice note on an account entry, next to
--                                 its receipt photos
--
-- Voice files go in the private voice-notes bucket (033), like chats, tasks
-- and lead remarks:
--   stock/<owner id>/…     only the owner (Production is the owner's)
--   account/<account id>/… anyone with Accounts — the same rule as receipt
--                          photos (030); the entry's own rules decide who can
--                          see the entry that points to the file
--
-- Run after 083. Safe to run repeatedly.
-- ============================================================================

-- 1. Units --------------------------------------------------------------------------
ALTER TABLE public.production_items ADD COLUMN IF NOT EXISTS unit TEXT NOT NULL DEFAULT 'pcs';
ALTER TABLE public.production_order_lines ADD COLUMN IF NOT EXISTS unit TEXT;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_production_item_unit') THEN
    ALTER TABLE public.production_items
      ADD CONSTRAINT chk_production_item_unit CHECK (unit IN ('pcs', 'kg', 'packet'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_production_line_unit') THEN
    ALTER TABLE public.production_order_lines
      ADD CONSTRAINT chk_production_line_unit CHECK (unit IS NULL OR unit IN ('pcs', 'kg', 'packet'));
  END IF;
END;
$do$;

-- 2. Voice notes ---------------------------------------------------------------------
ALTER TABLE public.production_items ADD COLUMN IF NOT EXISTS voice_path TEXT;
ALTER TABLE public.production_items ADD COLUMN IF NOT EXISTS voice_ms INT;
ALTER TABLE public.account_transactions ADD COLUMN IF NOT EXISTS voice_path TEXT;
ALTER TABLE public.account_transactions ADD COLUMN IF NOT EXISTS voice_ms INT;

-- stock/<owner id>/…
DROP POLICY IF EXISTS "voice_stock_owner" ON storage.objects;
CREATE POLICY "voice_stock_owner" ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'voice-notes' AND (storage.foldername(name))[1] = 'stock' AND public.is_owner())
  WITH CHECK (bucket_id = 'voice-notes' AND (storage.foldername(name))[1] = 'stock' AND public.is_owner());

-- account/<account id>/…
DROP POLICY IF EXISTS "voice_account_read" ON storage.objects;
CREATE POLICY "voice_account_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'voice-notes' AND (storage.foldername(name))[1] = 'account' AND public.has_feature('accounts'));

DROP POLICY IF EXISTS "voice_account_add" ON storage.objects;
CREATE POLICY "voice_account_add" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'voice-notes' AND (storage.foldername(name))[1] = 'account' AND public.has_feature('accounts'));

DROP POLICY IF EXISTS "voice_account_remove" ON storage.objects;
CREATE POLICY "voice_account_remove" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'voice-notes' AND (storage.foldername(name))[1] = 'account' AND public.has_feature('accounts'));
