-- ============================================================================
-- VEBOSSO EMS — Packages can be completed; past events complete themselves (086)
--
-- 1. Packages are bookings with an event date now, so they get Pending /
--    Completed like client bills. bills_before_write (079) is redefined here
--    in full — the same function, without its "a package can't be marked
--    completed" rule. A package still can't turn into another kind of bill.
--
-- 2. A pending client bill or package whose event is over moves to Completed
--    by itself at 12:00 noon (India time) the day after the event:
--    complete_past_bills() does it, run every day at 12:00 IST by pg_cron
--    (free on Supabase). The app also calls it when Bills opens, so a missed
--    run catches up. Its history line reads "Auto-completed after the event".
--
-- Run after 085. Safe to run repeatedly.
-- ============================================================================

-- 1. The bill trigger (079), packages may be completed --------------------------
CREATE OR REPLACE FUNCTION public.bills_before_write()
RETURNS TRIGGER AS $fn$
BEGIN
  -- Packages (077): never moved into or out of another kind of bill.
  IF TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind
     AND (OLD.kind = 'package' OR NEW.kind = 'package') THEN
    RAISE EXCEPTION 'A package can''t be changed into another kind of bill, or the other way round';
  END IF;

  -- Estimate → client bill: keep the estimate's number, get a client number.
  IF TG_OP = 'UPDATE' AND OLD.kind = 'estimate' AND NEW.kind = 'client' THEN
    NEW.estimate_number := coalesce(OLD.number, NEW.estimate_number);
    NEW.number := NULL;
  END IF;

  -- First time out of draft (or just converted): hand out a number.
  IF NEW.status <> 'draft' AND NEW.number IS NULL THEN
    NEW.number := public.next_bill_number(NEW.kind);
  END IF;

  -- Remember where a trashed bill came from, so restore puts it back.
  IF TG_OP = 'UPDATE' AND NEW.status = 'trash' AND OLD.status <> 'trash' THEN
    NEW.prev_status := OLD.status;
  END IF;

  -- Printed mark.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.printed_at IS NOT NULL
       AND (NEW.edited_at IS DISTINCT FROM OLD.edited_at OR NEW.kind IS DISTINCT FROM OLD.kind) THEN
      -- Changed after printing: print again. last_printed_at stays.
      NEW.printed_at := NULL;
      NEW.printed_by_name := NULL;
    ELSIF NEW.printed_at IS NOT NULL AND OLD.printed_at IS NULL THEN
      -- Marked printed now.
      NEW.printed_at := now();
      NEW.last_printed_at := NEW.printed_at;
      SELECT full_name INTO NEW.printed_by_name FROM public.profiles WHERE id = auth.uid();
    ELSIF NEW.printed_at IS NULL THEN
      NEW.printed_by_name := NULL;
    END IF;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 2. Past events complete themselves ---------------------------------------------
-- Events up to yesterday once it is 12:00 noon in India; before noon, events
-- up to the day before yesterday. Returns how many bills it completed.
CREATE OR REPLACE FUNCTION public.complete_past_bills()
RETURNS INTEGER AS $fn$
DECLARE
  local_now TIMESTAMP := now() AT TIME ZONE 'Asia/Kolkata';
  cutoff DATE;
  ids UUID[];
BEGIN
  -- The daily job (no signed-in user), the owner, or anyone with Bills.
  IF auth.uid() IS NOT NULL AND NOT (public.is_owner() OR public.has_feature('bills')) THEN
    RETURN 0;
  END IF;

  cutoff := local_now::date - CASE WHEN local_now::time >= TIME '12:00' THEN 1 ELSE 2 END;

  WITH done AS (
    UPDATE public.bills
    SET status = 'completed'
    WHERE kind IN ('client', 'package')
      AND status = 'pending'
      AND function_date IS NOT NULL
      AND function_date <= cutoff
    RETURNING id
  )
  SELECT array_agg(id) INTO ids FROM done;

  IF ids IS NULL THEN
    RETURN 0;
  END IF;

  -- The history log (070) wrote these with no name: say what did it.
  UPDATE public.bill_edits
  SET edited_by_name = 'Auto-completed after the event'
  WHERE bill_id = ANY (ids)
    AND edited_by IS NOT DISTINCT FROM auth.uid()
    AND edited_at > now() - INTERVAL '1 minute';

  RETURN array_length(ids, 1);
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.complete_past_bills() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_past_bills() TO authenticated;

-- Every day at 12:00 IST (06:30 UTC). If pg_cron isn't available, the app's
-- call when Bills opens still does the work.
DO $do$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.schedule('complete-past-bills', '30 6 * * *', 'SELECT public.complete_past_bills()');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron not set up (%): bills complete when Bills is opened instead', SQLERRM;
END;
$do$;
