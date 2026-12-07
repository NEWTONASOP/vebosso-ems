-- ============================================================================
-- VEBOSSO EMS — Visit photos (088)
-- ============================================================================
-- Proof of a visit: while checked in, someone with Venues access takes a
-- photo with the camera and the app sends where the phone was at that moment.
-- The owner sees each photo on that person's day map, with how long they stayed
-- around that spot (worked out in the app from the location trail).
--
-- What the database makes sure of, whatever the app sends:
--   * the time is the server's, not the phone's (taken_at = now());
--   * a photo can only be added while checked in, by someone with Venues;
--   * every photo needs a meeting remark, and the remark can only be written or changed
--     within 2 hours of the photo — after that it is locked;
--   * nothing else about a photo can be changed afterwards, and only the owner
--     can delete one.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.visit_photos (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- India date of taken_at, like location_pings.date — the day map reads by it.
  date DATE NOT NULL,
  taken_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The phone's own clock when the photo was taken; only compared with
  -- taken_at to spot a phone whose time was changed.
  captured_at TIMESTAMPTZ,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  -- Metres of GPS error the phone reported.
  accuracy DOUBLE PRECISION,
  -- Android says when the position came from a fake-GPS app.
  mocked BOOLEAN NOT NULL DEFAULT false,
  address TEXT,
  photo JSONB NOT NULL,
  remark TEXT,
  remark_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT visit_photos_lat_range CHECK (latitude BETWEEN -90 AND 90),
  CONSTRAINT visit_photos_lng_range CHECK (longitude BETWEEN -180 AND 180),
  CONSTRAINT visit_photos_remark_len CHECK (remark IS NULL OR char_length(remark) <= 1000)
);

CREATE INDEX IF NOT EXISTS idx_visit_photos_user_date ON public.visit_photos(user_id, date);

-- ----------------------------------------------------------------------------
-- Rules on write
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.visit_photos_before_write()
RETURNS TRIGGER AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.user_id := auth.uid();
    NEW.taken_at := now();
    NEW.date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    NEW.created_at := now();
    -- Checked in (today's log, or last night's for an event past midnight).
    IF NOT EXISTS (
      SELECT 1 FROM public.work_logs w
      WHERE w.user_id = auth.uid()
        AND w.status IN ('pending_approval', 'working')
        AND w.date >= NEW.date - 1
    ) THEN
      RAISE EXCEPTION 'Check in first to take visit photos';
    END IF;
    NEW.remark := nullif(btrim(NEW.remark), '');
    NEW.remark_at := CASE WHEN NEW.remark IS NULL THEN NULL ELSE now() END;
    RETURN NEW;
  END IF;

  -- UPDATE: only the remark, only by the person who took it, only for 2 hours.
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.date IS DISTINCT FROM OLD.date
     OR NEW.taken_at IS DISTINCT FROM OLD.taken_at
     OR NEW.captured_at IS DISTINCT FROM OLD.captured_at
     OR NEW.latitude IS DISTINCT FROM OLD.latitude
     OR NEW.longitude IS DISTINCT FROM OLD.longitude
     OR NEW.accuracy IS DISTINCT FROM OLD.accuracy
     OR NEW.mocked IS DISTINCT FROM OLD.mocked
     OR NEW.address IS DISTINCT FROM OLD.address
     OR NEW.photo IS DISTINCT FROM OLD.photo
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only the meeting remark of a visit photo can be changed';
  END IF;
  NEW.remark := nullif(btrim(NEW.remark), '');
  IF NEW.remark IS DISTINCT FROM OLD.remark THEN
    IF OLD.user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Only the person who took the photo can write its meeting remark';
    END IF;
    IF now() > OLD.taken_at + INTERVAL '2 hours' THEN
      RAISE EXCEPTION 'The 2 hours to add the meeting remark to this photo are over';
    END IF;
    NEW.remark_at := CASE WHEN NEW.remark IS NULL THEN NULL ELSE now() END;
  ELSE
    NEW.remark_at := OLD.remark_at;
  END IF;
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_visit_photos_before_write ON public.visit_photos;
CREATE TRIGGER trg_visit_photos_before_write
  BEFORE INSERT OR UPDATE ON public.visit_photos
  FOR EACH ROW EXECUTE FUNCTION public.visit_photos_before_write();

-- ----------------------------------------------------------------------------
-- Who sees and does what
-- ----------------------------------------------------------------------------

ALTER TABLE public.visit_photos ENABLE ROW LEVEL SECURITY;

-- Like the location trail: your own, the owner everyone's, a manager their team's.
DROP POLICY IF EXISTS "visit_photos_read" ON public.visit_photos;
CREATE POLICY "visit_photos_read" ON public.visit_photos
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_owner() OR public.is_manager_of(user_id));

DROP POLICY IF EXISTS "visit_photos_insert" ON public.visit_photos;
CREATE POLICY "visit_photos_insert" ON public.visit_photos
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.has_feature('venues'));

-- The remark only (the trigger refuses anything else).
DROP POLICY IF EXISTS "visit_photos_remark" ON public.visit_photos;
CREATE POLICY "visit_photos_remark" ON public.visit_photos
  FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "visit_photos_owner_delete" ON public.visit_photos;
CREATE POLICY "visit_photos_owner_delete" ON public.visit_photos
  FOR DELETE TO authenticated
  USING (public.is_owner());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.visit_photos TO authenticated;
