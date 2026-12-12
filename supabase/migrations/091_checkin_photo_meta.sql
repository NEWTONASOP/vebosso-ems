-- ============================================================================
-- VEBOSSO EMS — Time and location stamp for check-in photos (091)
-- ============================================================================
-- Stores per-photo capture timestamp, GPS coordinates, accuracy, mock-GPS
-- flag and reverse-geocoded place name on `work_logs` so managers and owners
-- see when and where each check-in photo was taken.
-- Redefines `redo_check_in` in full (048) to accept `p_photo_meta` too.
-- Safe to run repeatedly. Run after 048.
-- ============================================================================

ALTER TABLE public.work_logs
  ADD COLUMN IF NOT EXISTS check_in_photo_meta JSONB DEFAULT '[]'::jsonb;

DROP FUNCTION IF EXISTS public.redo_check_in(DATE, TEXT, TEXT[]);

CREATE OR REPLACE FUNCTION public.redo_check_in(
  p_date DATE,
  p_plan TEXT,
  p_photos TEXT[] DEFAULT NULL,
  p_photo_meta JSONB DEFAULT '[]'::jsonb
)
RETURNS public.work_logs AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_log public.work_logs;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not signed in';
  END IF;

  -- Same window as a normal check-in (018): today, give or take the gap
  -- between the phone's date and the server's UTC date.
  IF p_date < CURRENT_DATE - 1 OR p_date > CURRENT_DATE + 1 THEN
    RAISE EXCEPTION 'You can only check in for today.';
  END IF;

  IF p_plan IS NOT NULL AND length(p_plan) > 2000 THEN
    RAISE EXCEPTION 'The plan is too long.';
  END IF;

  SELECT * INTO v_log
  FROM public.work_logs
  WHERE user_id = v_user_id AND date = p_date
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no check-in for that day to redo.';
  END IF;

  IF v_log.status <> 'rejected' THEN
    RAISE EXCEPTION 'You have already checked in today.';
  END IF;

  PERFORM set_config('vebosso.backfill_authorized', 'on', true);

  UPDATE public.work_logs
  SET status = 'pending_approval',
      check_in_time = now(),
      check_in_plan = p_plan,
      check_in_photos = p_photos,
      check_in_photo_meta = COALESCE(p_photo_meta, '[]'::jsonb),
      check_in_approved = false,
      check_in_approved_by = NULL,
      check_in_approved_at = NULL,
      rejection_reason = NULL,
      check_out_time = NULL,
      day_report = NULL,
      check_out_photos = '{}',
      check_out_approved = false,
      check_out_approved_by = NULL,
      total_hours = NULL
  WHERE id = v_log.id
  RETURNING * INTO v_log;

  PERFORM set_config('vebosso.backfill_authorized', 'off', true);

  RETURN v_log;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.redo_check_in(DATE, TEXT, TEXT[], JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redo_check_in(DATE, TEXT, TEXT[], JSONB) TO authenticated;
