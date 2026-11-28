-- ============================================================================
-- VEBOSSO EMS — Production (080)
--
-- The godown's stock as a photo catalogue, kept by the owner.
--
--   production_categories   Flower, Machines, Welcome boards…
--   production_items        one SKU each: a photo (Cloudinary), a name, a
--                           description and how many are in stock
--
-- Owner only for now. Orders (next) will let the person an order is shared
-- with see the items on it; that comes with its own migration.
--
-- A category with items in it can't be deleted (ON DELETE RESTRICT), so a slip
-- can't wipe a hundred photos at once — the items must be removed first.
--
-- Run after 079. Safe to run repeatedly.
-- ============================================================================

-- 1. Categories ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_production_category_name CHECK (length(trim(name)) BETWEEN 1 AND 80)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_production_category_name
  ON public.production_categories(lower(trim(name)));

ALTER TABLE public.production_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_all_production_categories" ON public.production_categories;
CREATE POLICY "owner_all_production_categories" ON public.production_categories
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());

-- 2. Items (SKUs) ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.production_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  category_id UUID NOT NULL REFERENCES public.production_categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT,
  stock INTEGER NOT NULL DEFAULT 0,
  -- One picture, as the app's CloudImage: { url, public_id, width, height, bytes, added_at, added_by_name }.
  photo JSONB,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT chk_production_item_name CHECK (length(trim(name)) BETWEEN 1 AND 120),
  CONSTRAINT chk_production_item_description CHECK (description IS NULL OR length(description) <= 2000),
  CONSTRAINT chk_production_item_stock CHECK (stock >= 0)
);

CREATE INDEX IF NOT EXISTS idx_production_items_category ON public.production_items(category_id);

DROP TRIGGER IF EXISTS set_production_items_updated_at ON public.production_items;
CREATE TRIGGER set_production_items_updated_at BEFORE UPDATE ON public.production_items
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.production_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_all_production_items" ON public.production_items;
CREATE POLICY "owner_all_production_items" ON public.production_items
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());

-- 3. Stock + / − ------------------------------------------------------------------
-- Adds to (or takes from) the stock in one step, so quick taps on + / − — or
-- two phones at once — never overwrite each other. Never goes below 0.
-- SECURITY INVOKER: the row rules above still decide who may do it.
CREATE OR REPLACE FUNCTION public.adjust_production_stock(p_item UUID, p_delta INTEGER)
RETURNS public.production_items AS $fn$
DECLARE
  r public.production_items;
BEGIN
  UPDATE public.production_items
  SET stock = GREATEST(0, stock + p_delta)
  WHERE id = p_item
  RETURNING * INTO r;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Item not found';
  END IF;
  RETURN r;
END;
$fn$ LANGUAGE plpgsql SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION public.adjust_production_stock(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_production_stock(UUID, INTEGER) TO authenticated;
