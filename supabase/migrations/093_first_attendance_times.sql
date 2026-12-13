-- Keep attendance boundaries separate from the submission history (075).
BEGIN;

CREATE OR REPLACE FUNCTION public.keep_first_attendance_times()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status = 'rejected' AND NEW.status = 'pending_approval' THEN
    NEW.check_in_time := COALESCE(OLD.check_in_time, NEW.check_in_time);
  END IF;
  IF OLD.status = 'working' AND NEW.status IN ('pending_checkout', 'done')
     AND OLD.check_out_time IS NOT NULL THEN
    NEW.check_out_time := OLD.check_out_time;
  END IF;
  RETURN NEW;
END;
$$;

-- PostgreSQL orders BEFORE triggers alphabetically. Run before compute_work_log_hours (011).
DROP TRIGGER IF EXISTS attendance_retry_times ON public.work_logs;
CREATE TRIGGER attendance_retry_times BEFORE UPDATE ON public.work_logs
FOR EACH ROW EXECUTE FUNCTION public.keep_first_attendance_times();

CREATE OR REPLACE FUNCTION public.log_work_log_events()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.check_in_time IS NOT NULL THEN
      PERFORM public.add_work_log_event(NEW.id, 'check_in', NEW.check_in_plan, NEW.user_id, NEW.check_in_time);
    END IF;
    -- A back-dated day (backfill) arrives already checked out.
    IF NEW.check_out_time IS NOT NULL THEN
      PERFORM public.add_work_log_event(NEW.id, 'check_out', NEW.day_report, NEW.user_id, NEW.check_out_time);
    END IF;
    RETURN NEW;
  END IF;

  -- Check-in sent back by an owner / manager.
  IF NEW.status = 'rejected' AND OLD.status IS DISTINCT FROM 'rejected' THEN
    PERFORM public.add_work_log_event(
      NEW.id, 'check_in_sent_back', NEW.rejection_reason,
      COALESCE(NEW.check_in_approved_by, auth.uid()), now());
  END IF;

  -- Check-in sent again after being sent back (redo_check_in, 048) …
  IF OLD.status = 'rejected' AND NEW.status = 'pending_approval' THEN
    PERFORM public.add_work_log_event(
      NEW.id, 'check_in', NEW.check_in_plan, NEW.user_id, now());
  -- … or just the plan changed.
  ELSIF NEW.check_in_plan IS DISTINCT FROM OLD.check_in_plan THEN
    PERFORM public.add_work_log_event(
      NEW.id, 'plan_updated', NEW.check_in_plan, COALESCE(auth.uid(), NEW.user_id), now());
  END IF;

  -- Check-out sent (or sent again).
  IF OLD.check_out_time IS NOT NULL AND OLD.status = 'working'
     AND NEW.status IN ('pending_checkout', 'done') THEN
    PERFORM public.add_work_log_event(NEW.id, 'check_out', NEW.day_report, NEW.user_id, now());
  ELSIF NEW.check_out_time IS NOT NULL AND NEW.check_out_time IS DISTINCT FROM OLD.check_out_time THEN
    PERFORM public.add_work_log_event(
      NEW.id, 'check_out', NEW.day_report, NEW.user_id, NEW.check_out_time);
  END IF;

  -- Check-out sent back: the day goes from pending_checkout back to working
  -- and the reason is kept. (Needs a reason, so a stray status change is not logged.)
  IF OLD.status = 'pending_checkout' AND NEW.status = 'working' AND NEW.rejection_reason IS NOT NULL THEN
    PERFORM public.add_work_log_event(
      NEW.id, 'check_out_sent_back', NEW.rejection_reason,
      COALESCE(NEW.check_out_approved_by, auth.uid()), now());
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

COMMIT;
