-- ============================================================================
-- VEBOSSO EMS — Folders inside Production categories, and deleted production
-- orders in the Recycle bin (087)
--
-- 1. A category can sit inside another (parent_id): Flower › Roses › Red.
--    Names only need to differ within the same folder now. A category with
--    folders (or items) in it can't be deleted until they are gone (RESTRICT),
--    as before for items.
--
-- 2. Deleting a production order keeps it in the Recycle bin (056) with its
--    lines and the people it was shared with, so it can be restored exactly.
--    An empty draft (no bill, no lines — the app throws those away by itself)
--    is not kept. Restoring a shared order takes its stock out of Production
--    again (deleting it had put the stock back, 081).
--    recycle_bin_capture() and restore_from_bin() are redefined here in full:
--    074's versions, plus production orders.
--
-- Run after 086. Safe to run repeatedly.
-- ============================================================================

-- 1. Folders ----------------------------------------------------------------------
ALTER TABLE public.production_categories
  ADD COLUMN IF NOT EXISTS parent_id UUID REFERENCES public.production_categories(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_production_categories_parent ON public.production_categories(parent_id);

DROP INDEX IF EXISTS public.uniq_production_category_name;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_production_category_name_in_folder
  ON public.production_categories(COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(trim(name)));

-- A folder can't end up inside itself (directly or further down).
CREATE OR REPLACE FUNCTION public.production_category_no_loop()
RETURNS TRIGGER AS $fn$
DECLARE
  cur UUID := NEW.parent_id;
  steps INT := 0;
BEGIN
  WHILE cur IS NOT NULL LOOP
    IF cur = NEW.id THEN
      RAISE EXCEPTION 'A folder can''t go inside itself';
    END IF;
    SELECT parent_id INTO cur FROM public.production_categories WHERE id = cur;
    steps := steps + 1;
    EXIT WHEN steps > 50;
  END LOOP;
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_production_category_no_loop ON public.production_categories;
CREATE TRIGGER trg_production_category_no_loop
  BEFORE INSERT OR UPDATE OF parent_id ON public.production_categories
  FOR EACH ROW EXECUTE FUNCTION public.production_category_no_loop();

-- 2. Recycle bin: 074's capture, plus production orders --------------------------
CREATE OR REPLACE FUNCTION public.recycle_bin_capture()
RETURNS TRIGGER AS $fn$
DECLARE
  r JSONB := to_jsonb(OLD);
  batch BIGINT := txid_current();
  cascaded BOOLEAN := pg_trigger_depth() > 1;
  lbl TEXT;
  ctx TEXT;
  lnk JSONB;
  person TEXT;
BEGIN
  -- department_members, an order's lines and people: only when their parent
  -- goes, not on every single change.
  IF TG_NARGS > 0 AND TG_ARGV[0] = 'cascade_only' AND NOT cascaded THEN
    RETURN OLD;
  END IF;
  -- Deleted along with something that isn't kept (a person removed from the
  -- team, a redone check-in) — skip.
  IF cascaded AND NOT EXISTS (SELECT 1 FROM public.recycle_bin WHERE batch_id = batch) THEN
    RETURN OLD;
  END IF;
  -- An empty draft order (no bill, no lines) isn't worth keeping.
  IF TG_TABLE_NAME = 'production_orders' AND r->>'status' = 'draft' AND r->>'bill_id' IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.production_order_lines WHERE order_id = (r->>'id')::uuid) THEN
    RETURN OLD;
  END IF;

  IF r ? 'user_id' THEN
    SELECT full_name INTO person FROM public.profiles WHERE id = (r->>'user_id')::uuid;
  END IF;

  CASE TG_TABLE_NAME
    WHEN 'venue_cities' THEN
      lbl := r->>'name';
      SELECT jsonb_build_object('venues.city_id', COALESCE(jsonb_agg(id), '[]'::jsonb))
        INTO lnk FROM public.venues WHERE city_id = (r->>'id')::uuid;
    WHEN 'venue_brands' THEN
      lbl := r->>'name';
      SELECT jsonb_build_object('venues.brand_id', COALESCE(jsonb_agg(id), '[]'::jsonb))
        INTO lnk FROM public.venues WHERE brand_id = (r->>'id')::uuid;
    WHEN 'venues' THEN
      lbl := r->>'venue_name';
      ctx := concat_ws(' · ', NULLIF(r->>'location', ''), NULLIF(r->>'added_by_name', ''));
    WHEN 'accounts' THEN
      lbl := r->>'name';
      SELECT full_name INTO ctx FROM public.profiles WHERE id = (r->>'created_by')::uuid;
    WHEN 'account_transactions' THEN
      lbl := COALESCE(NULLIF(r->>'particular', ''), initcap(r->>'kind'));
      SELECT concat_ws(' · ', a.name, '₹' || (r->>'amount'), to_char((r->>'txn_date')::date, 'DD Mon YYYY'))
        INTO ctx FROM (SELECT 1) one LEFT JOIN public.accounts a ON a.id = (r->>'account_id')::uuid;
    WHEN 'lead_banquets' THEN
      lbl := r->>'name';
      SELECT jsonb_build_object('leads.banquet_id', COALESCE(jsonb_agg(id), '[]'::jsonb))
        INTO lnk FROM public.leads WHERE banquet_id = (r->>'id')::uuid;
    WHEN 'leads' THEN
      lbl := COALESCE(NULLIF(r->>'name', ''), NULLIF(r->>'contact', ''), 'Lead');
      SELECT b.name INTO ctx FROM public.lead_banquets b WHERE b.id = (r->>'banquet_id')::uuid;
    WHEN 'departments' THEN
      lbl := r->>'name';
    WHEN 'department_members' THEN
      lbl := person;
    WHEN 'employee_documents' THEN
      lbl := r->>'name';
      ctx := person;
    WHEN 'employee_details' THEN
      lbl := person;
    WHEN 'work_log_remarks' THEN
      lbl := left(r->>'body', 200);
      ctx := concat_ws(' · ', person, CASE r->>'part' WHEN 'check_out' THEN 'Check-out' ELSE 'Check-in' END);
    WHEN 'announcements' THEN
      lbl := r->>'title';
      ctx := left(r->>'body', 120);
    WHEN 'production_orders' THEN
      lbl := COALESCE(NULLIF(r->>'client_name', ''), NULLIF(r->>'bill_number', ''), 'Order');
      ctx := concat_ws(' · ', 'Order',
        to_char(NULLIF(r->>'function_date', '')::date, 'DD Mon YYYY'), NULLIF(r->>'venue', ''));
    WHEN 'production_order_lines' THEN
      lbl := r->>'name';
    WHEN 'production_order_people' THEN
      lbl := person;
    ELSE
      lbl := NULL;
  END CASE;

  INSERT INTO public.recycle_bin (batch_id, table_name, row_data, cascaded, label, context, links, deleted_by, deleted_by_name)
  VALUES (
    batch, TG_TABLE_NAME, r, cascaded, left(lbl, 300), left(NULLIF(ctx, ''), 300), lnk, auth.uid(),
    (SELECT full_name FROM public.profiles WHERE id = auth.uid())
  );
  RETURN OLD;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_recycle_bin ON public.production_orders;
CREATE TRIGGER trg_recycle_bin BEFORE DELETE ON public.production_orders
  FOR EACH ROW EXECUTE FUNCTION public.recycle_bin_capture();

DROP TRIGGER IF EXISTS trg_recycle_bin ON public.production_order_lines;
CREATE TRIGGER trg_recycle_bin BEFORE DELETE ON public.production_order_lines
  FOR EACH ROW EXECUTE FUNCTION public.recycle_bin_capture('cascade_only');

DROP TRIGGER IF EXISTS trg_recycle_bin ON public.production_order_people;
CREATE TRIGGER trg_recycle_bin BEFORE DELETE ON public.production_order_people
  FOR EACH ROW EXECUTE FUNCTION public.recycle_bin_capture('cascade_only');

-- 3. Restore: 074's, plus "a restored shared order takes its stock again" --------
CREATE OR REPLACE FUNCTION public.restore_from_bin(p_batch BIGINT)
RETURNS JSONB AS $fn$
DECLARE
  item RECORD;
  cols TEXT;
  n INT;
  restored INT := 0;
  skipped INT := 0;
  touched TEXT[] := '{}';
  t TEXT;
  ids JSONB;
  o RECORD;
  l RECORD;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'Only the owner can restore' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.recycle_bin WHERE batch_id = p_batch AND restored_at IS NULL) THEN
    RAISE EXCEPTION 'This was already restored';
  END IF;

  -- Put rows back as they were: no "added by me", no "new lead", no notices.
  FOR t IN
    SELECT DISTINCT x.table_name FROM public.recycle_bin x WHERE x.batch_id = p_batch AND x.restored_at IS NULL
    UNION SELECT 'venues' WHERE EXISTS (
      SELECT 1 FROM public.recycle_bin x
      WHERE x.batch_id = p_batch AND x.table_name IN ('venue_cities', 'venue_brands')
    )
    UNION SELECT 'leads' WHERE EXISTS (SELECT 1 FROM public.recycle_bin x WHERE x.batch_id = p_batch AND x.table_name = 'lead_banquets')
  LOOP
    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t);
    touched := touched || t;
  END LOOP;

  FOR item IN
    SELECT * FROM public.recycle_bin WHERE batch_id = p_batch AND restored_at IS NULL ORDER BY id
  LOOP
    -- Today's columns that the saved row has (columns added since are left to their defaults).
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO cols
    FROM pg_attribute a
    WHERE a.attrelid = format('public.%I', item.table_name)::regclass
      AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
      AND item.row_data ? a.attname;

    BEGIN
      EXECUTE format(
        'INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1) ON CONFLICT DO NOTHING',
        item.table_name, cols
      ) USING item.row_data;
      GET DIAGNOSTICS n = ROW_COUNT;
    EXCEPTION WHEN foreign_key_violation OR check_violation OR not_null_violation THEN
      IF NOT item.cascaded THEN
        RAISE EXCEPTION 'This belonged to something that is also deleted (for example its account, city, brand or person). Restore that first.';
      END IF;
      n := 0;
    END;
    IF n > 0 THEN restored := restored + 1; ELSE skipped := skipped + 1; END IF;

    -- Re-link what pointed at it, unless it has been linked elsewhere since.
    IF item.links ? 'venues.city_id' THEN
      ids := item.links->'venues.city_id';
      UPDATE public.venues SET city_id = (item.row_data->>'id')::uuid
      WHERE city_id IS NULL AND id IN (SELECT (jsonb_array_elements_text(ids))::uuid);
    END IF;
    IF item.links ? 'venues.brand_id' THEN
      ids := item.links->'venues.brand_id';
      UPDATE public.venues SET brand_id = (item.row_data->>'id')::uuid
      WHERE brand_id IS NULL AND id IN (SELECT (jsonb_array_elements_text(ids))::uuid);
    END IF;
    IF item.links ? 'leads.banquet_id' THEN
      ids := item.links->'leads.banquet_id';
      UPDATE public.leads SET banquet_id = (item.row_data->>'id')::uuid
      WHERE banquet_id IS NULL AND id IN (SELECT (jsonb_array_elements_text(ids))::uuid);
    END IF;
  END LOOP;

  FOREACH t IN ARRAY touched LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t);
  END LOOP;

  -- A shared order coming back takes its stock out of Production again (its
  -- delete had put it back; the stock triggers were off while it was restored).
  FOR o IN
    SELECT (x.row_data->>'id')::uuid AS id FROM public.recycle_bin x
    WHERE x.batch_id = p_batch AND x.restored_at IS NULL AND x.table_name = 'production_orders'
      AND x.row_data->>'status' <> 'draft'
  LOOP
    FOR l IN SELECT item_id, qty FROM public.production_order_lines
             WHERE order_id = o.id AND source = 'stock' AND item_id IS NOT NULL LOOP
      PERFORM public.production_stock_take(l.item_id, l.qty);
    END LOOP;
  END LOOP;

  UPDATE public.recycle_bin SET restored_at = now(), restored_by = auth.uid()
  WHERE batch_id = p_batch AND restored_at IS NULL;

  RETURN jsonb_build_object('restored', restored, 'skipped', skipped);
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.restore_from_bin(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_from_bin(BIGINT) TO authenticated;
