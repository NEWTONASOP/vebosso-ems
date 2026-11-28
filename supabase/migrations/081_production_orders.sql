-- ============================================================================
-- VEBOSSO EMS — Production orders (081)
--
-- The owner makes an order for an event: picks a bill (its details are copied
-- in, with only the balance — no prices), adds what goes from Production with
-- how many, adds anything else as free text, and shares it with one or more
-- people (godown / production manager). They see it in their app, tick what
-- has gone, write notes ("only 50 here"), add extra things with photos, and
-- mark it sent.
--
--   production_orders        one order; status draft → shared → done
--   production_order_people  who it is shared with
--   production_order_lines   what goes:
--                              stock  from Production (item + how many)
--                              extra  the owner's free text ("buy wire")
--                              added  added by the person it was shared with
--
-- Stock: Production's stock goes down when the order is shared. Changing a
-- shared order's quantities moves the stock by the difference; deleting a
-- shared order (or one of its lines) puts it back. Nothing comes back on its
-- own after the event. Stock never goes below 0.
--
-- The owner does everything. The people an order is shared with only read it
-- (not while it is a draft) and change it through the functions at the end.
--
-- Run after 080. Safe to run repeatedly.
-- ============================================================================

-- 1. Tables --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_orders (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  status TEXT NOT NULL DEFAULT 'draft',
  -- The bill it was made from, and a copy of its details (no prices).
  bill_id UUID REFERENCES public.bills(id) ON DELETE SET NULL,
  bill_number TEXT,
  client_name TEXT,
  venue TEXT,
  function_date DATE,
  event_type TEXT,
  timing TEXT,
  hall_floor TEXT,
  guests TEXT,
  phone TEXT,
  alt_phone TEXT,
  address TEXT,
  -- The bill's lines, as text.
  bill_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Still to collect from the client.
  balance NUMERIC(14, 2),
  shared_at TIMESTAMPTZ,
  done_at TIMESTAMPTZ,
  done_by_name TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_production_order_status CHECK (status IN ('draft', 'shared', 'done'))
);

CREATE INDEX IF NOT EXISTS idx_production_orders_created ON public.production_orders(created_at DESC);

DROP TRIGGER IF EXISTS set_production_orders_updated_at ON public.production_orders;
CREATE TRIGGER set_production_orders_updated_at BEFORE UPDATE ON public.production_orders
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TABLE IF NOT EXISTS public.production_order_people (
  order_id UUID NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (order_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_production_order_people_user ON public.production_order_people(user_id);

CREATE TABLE IF NOT EXISTS public.production_order_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  order_id UUID NOT NULL REFERENCES public.production_orders(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  item_id UUID REFERENCES public.production_items(id) ON DELETE SET NULL,
  -- Copied from the item (or typed), so the line still reads right if the item changes or goes.
  name TEXT NOT NULL,
  photo JSONB,
  qty INTEGER,
  -- The owner's instruction for this line.
  note TEXT,
  -- The other side: ticked as gone, and their note.
  checked BOOLEAN NOT NULL DEFAULT false,
  checked_by_name TEXT,
  checked_at TIMESTAMPTZ,
  reply TEXT,
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  added_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_production_line_source CHECK (source IN ('stock', 'extra', 'added')),
  CONSTRAINT chk_production_line_name CHECK (length(trim(name)) BETWEEN 1 AND 200),
  CONSTRAINT chk_production_line_qty CHECK (qty IS NULL OR qty >= 0),
  CONSTRAINT chk_production_line_stock_qty CHECK (source <> 'stock' OR qty >= 1),
  CONSTRAINT chk_production_line_note CHECK (note IS NULL OR length(note) <= 1000),
  CONSTRAINT chk_production_line_reply CHECK (reply IS NULL OR length(reply) <= 1000)
);

CREATE INDEX IF NOT EXISTS idx_production_order_lines_order ON public.production_order_lines(order_id);

-- 2. Stock follows the order ----------------------------------------------------
-- Takes `p_qty` off an item's stock (a negative number puts it back). Never below 0.
CREATE OR REPLACE FUNCTION public.production_stock_take(p_item UUID, p_qty INTEGER)
RETURNS VOID AS $fn$
  UPDATE public.production_items SET stock = GREATEST(0, stock - p_qty) WHERE id = p_item;
$fn$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.production_stock_take(UUID, INTEGER) FROM PUBLIC, anon, authenticated;

-- A line of a shared order: its stock moves with it. Lines of a draft don't
-- count yet. A line deleted because its order is being deleted is skipped —
-- the order's own trigger (below) has already put its stock back.
CREATE OR REPLACE FUNCTION public.production_line_stock()
RETURNS TRIGGER AS $fn$
DECLARE
  st TEXT;
BEGIN
  SELECT status INTO st FROM public.production_orders
  WHERE id = COALESCE(NEW.order_id, OLD.order_id);
  IF st IS NULL OR st = 'draft' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.source = 'stock' AND OLD.item_id IS NOT NULL THEN
    PERFORM public.production_stock_take(OLD.item_id, -OLD.qty);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.source = 'stock' AND NEW.item_id IS NOT NULL THEN
    PERFORM public.production_stock_take(NEW.item_id, NEW.qty);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_production_line_stock ON public.production_order_lines;
CREATE TRIGGER trg_production_line_stock
  AFTER INSERT OR DELETE OR UPDATE OF qty, item_id, source ON public.production_order_lines
  FOR EACH ROW EXECUTE FUNCTION public.production_line_stock();

-- Sharing takes the whole order's stock; an order can't go back to draft.
-- Deleting a shared order puts its stock back here. Its lines are deleted
-- after the order row is gone, so their own trigger finds no order and leaves
-- the stock alone (no double count).
CREATE OR REPLACE FUNCTION public.production_order_stock()
RETURNS TRIGGER AS $fn$
DECLARE
  l RECORD;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'draft' AND NEW.status = 'draft' THEN
      RAISE EXCEPTION 'A shared order can''t go back to draft';
    END IF;
    IF OLD.status = 'draft' AND NEW.status <> 'draft' THEN
      FOR l IN SELECT item_id, qty FROM public.production_order_lines
               WHERE order_id = NEW.id AND source = 'stock' AND item_id IS NOT NULL LOOP
        PERFORM public.production_stock_take(l.item_id, l.qty);
      END LOOP;
    END IF;
    RETURN NEW;
  END IF;

  -- DELETE
  IF OLD.status <> 'draft' THEN
    FOR l IN SELECT item_id, qty FROM public.production_order_lines
             WHERE order_id = OLD.id AND source = 'stock' AND item_id IS NOT NULL LOOP
      PERFORM public.production_stock_take(l.item_id, -l.qty);
    END LOOP;
  END IF;
  RETURN OLD;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_production_order_stock_update ON public.production_orders;
CREATE TRIGGER trg_production_order_stock_update
  AFTER UPDATE OF status ON public.production_orders
  FOR EACH ROW EXECUTE FUNCTION public.production_order_stock();

DROP TRIGGER IF EXISTS trg_production_order_stock_delete ON public.production_orders;
CREATE TRIGGER trg_production_order_stock_delete
  BEFORE DELETE ON public.production_orders
  FOR EACH ROW EXECUTE FUNCTION public.production_order_stock();

-- 3. Who sees what ----------------------------------------------------------------
-- An order shared with me (not a draft). SECURITY DEFINER so the rules below
-- can ask without going round in circles through each other's policies.
CREATE OR REPLACE FUNCTION public.production_order_is_mine(p_order UUID)
RETURNS BOOLEAN AS $fn$
  SELECT EXISTS (
    SELECT 1
    FROM public.production_order_people p
    JOIN public.production_orders o ON o.id = p.order_id
    WHERE p.order_id = p_order AND p.user_id = auth.uid() AND o.status <> 'draft'
  );
$fn$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.production_order_is_mine(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_order_is_mine(UUID) TO authenticated;

ALTER TABLE public.production_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_order_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_order_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_all_production_orders" ON public.production_orders;
CREATE POLICY "owner_all_production_orders" ON public.production_orders
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());
DROP POLICY IF EXISTS "production_orders_mine_read" ON public.production_orders;
CREATE POLICY "production_orders_mine_read" ON public.production_orders
  FOR SELECT TO authenticated USING (public.production_order_is_mine(id));

DROP POLICY IF EXISTS "owner_all_production_order_people" ON public.production_order_people;
CREATE POLICY "owner_all_production_order_people" ON public.production_order_people
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());
DROP POLICY IF EXISTS "production_order_people_mine_read" ON public.production_order_people;
CREATE POLICY "production_order_people_mine_read" ON public.production_order_people
  FOR SELECT TO authenticated USING (public.production_order_is_mine(order_id));

DROP POLICY IF EXISTS "owner_all_production_order_lines" ON public.production_order_lines;
CREATE POLICY "owner_all_production_order_lines" ON public.production_order_lines
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());
DROP POLICY IF EXISTS "production_order_lines_mine_read" ON public.production_order_lines;
CREATE POLICY "production_order_lines_mine_read" ON public.production_order_lines
  FOR SELECT TO authenticated USING (public.production_order_is_mine(order_id));

-- 4. What the people it is shared with can do -------------------------------------
-- Each checks the order is theirs (or the caller is the owner), then changes
-- only its own part. The owner can use them too.
CREATE OR REPLACE FUNCTION public.production_line_order(p_line UUID)
RETURNS UUID AS $fn$
DECLARE
  o UUID;
BEGIN
  SELECT order_id INTO o FROM public.production_order_lines WHERE id = p_line;
  IF o IS NULL OR NOT (public.is_owner() OR public.production_order_is_mine(o)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN o;
END;
$fn$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.production_line_order(UUID) FROM PUBLIC, anon, authenticated;

-- Tick a line as gone (or untick it).
CREATE OR REPLACE FUNCTION public.production_line_tick(p_line UUID, p_checked BOOLEAN)
RETURNS public.production_order_lines AS $fn$
DECLARE
  r public.production_order_lines;
BEGIN
  PERFORM public.production_line_order(p_line);
  UPDATE public.production_order_lines
  SET checked = p_checked,
      checked_by_name = CASE WHEN p_checked THEN (SELECT full_name FROM public.profiles WHERE id = auth.uid()) END,
      checked_at = CASE WHEN p_checked THEN now() END
  WHERE id = p_line
  RETURNING * INTO r;
  RETURN r;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Their note on a line ("only 50 here, buy 50"). Empty clears it.
CREATE OR REPLACE FUNCTION public.production_line_reply(p_line UUID, p_reply TEXT)
RETURNS public.production_order_lines AS $fn$
DECLARE
  r public.production_order_lines;
BEGIN
  PERFORM public.production_line_order(p_line);
  UPDATE public.production_order_lines
  SET reply = NULLIF(left(trim(COALESCE(p_reply, '')), 1000), '')
  WHERE id = p_line
  RETURNING * INTO r;
  RETURN r;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Something extra going, added from their side, with a photo if they took one.
CREATE OR REPLACE FUNCTION public.production_line_add(
  p_order UUID,
  p_name TEXT,
  p_qty INTEGER,
  p_photo JSONB,
  p_reply TEXT
) RETURNS public.production_order_lines AS $fn$
DECLARE
  r public.production_order_lines;
BEGIN
  IF NOT (public.is_owner() OR public.production_order_is_mine(p_order)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.production_order_lines (order_id, source, name, qty, photo, reply, added_by, added_by_name)
  VALUES (
    p_order, 'added', left(trim(p_name), 200), p_qty, p_photo,
    NULLIF(left(trim(COALESCE(p_reply, '')), 1000), ''),
    auth.uid(), (SELECT full_name FROM public.profiles WHERE id = auth.uid())
  )
  RETURNING * INTO r;
  RETURN r;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Take back something they added (only their own; the owner can take any).
CREATE OR REPLACE FUNCTION public.production_line_remove(p_line UUID)
RETURNS VOID AS $fn$
BEGIN
  PERFORM public.production_line_order(p_line);
  DELETE FROM public.production_order_lines
  WHERE id = p_line AND source = 'added' AND (added_by = auth.uid() OR public.is_owner());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only what you added can be removed';
  END IF;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Everything has gone (or, undone, not yet).
CREATE OR REPLACE FUNCTION public.production_order_set_done(p_order UUID, p_done BOOLEAN)
RETURNS public.production_orders AS $fn$
DECLARE
  r public.production_orders;
BEGIN
  IF NOT (public.is_owner() OR public.production_order_is_mine(p_order)) THEN
    RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501';
  END IF;
  UPDATE public.production_orders
  SET status = CASE WHEN p_done THEN 'done' ELSE 'shared' END,
      done_at = CASE WHEN p_done THEN now() END,
      done_by_name = CASE WHEN p_done THEN (SELECT full_name FROM public.profiles WHERE id = auth.uid()) END
  WHERE id = p_order AND status <> 'draft'
  RETURNING * INTO r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  RETURN r;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.production_line_tick(UUID, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_line_reply(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_line_add(UUID, TEXT, INTEGER, JSONB, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_line_remove(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.production_order_set_done(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.production_line_tick(UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_line_reply(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_line_add(UUID, TEXT, INTEGER, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_line_remove(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.production_order_set_done(UUID, BOOLEAN) TO authenticated;

-- 5. Live updates: the owner sees ticks and notes as they come in ------------------
DO $do$
DECLARE
  t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['production_orders', 'production_order_lines'] LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END;
$do$;
