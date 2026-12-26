-- Only label the status transition written by this transaction. The old
-- one-minute window also relabelled creation and unrelated human edits.
CREATE OR REPLACE FUNCTION public.complete_past_bills()
RETURNS INTEGER AS $fn$
DECLARE
  local_now TIMESTAMP := now() AT TIME ZONE 'Asia/Kolkata';
  cutoff DATE;
  ids UUID[];
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.is_owner() OR public.has_feature('bills')) THEN
    RETURN 0;
  END IF;

  cutoff := local_now::date - CASE WHEN local_now::time >= TIME '12:00' THEN 1 ELSE 2 END;
  WITH done AS (
    UPDATE public.bills SET status = 'completed'
    WHERE kind IN ('client', 'package') AND status = 'pending'
      AND function_date <= cutoff
    RETURNING id
  )
  SELECT array_agg(id) INTO ids FROM done;

  IF ids IS NULL THEN RETURN 0; END IF;
  UPDATE public.bill_edits
  SET edited_by_name = 'Auto-completed after the event'
  WHERE bill_id = ANY(ids) AND action = 'edited'
    AND edited_by IS NOT DISTINCT FROM auth.uid()
    AND edited_at = now()
    AND changes = '[{"field":"status","from":"pending","to":"completed"}]'::jsonb;

  RETURN array_length(ids, 1);
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Reopen in the date edit itself, so the editor sees the new status
-- immediately and both changes appear in the same history entry.
CREATE OR REPLACE FUNCTION public.reopen_rescheduled_bill()
RETURNS TRIGGER AS $fn$
DECLARE
  local_now TIMESTAMP := now() AT TIME ZONE 'Asia/Kolkata';
  cutoff DATE := local_now::date - CASE WHEN local_now::time >= TIME '12:00' THEN 1 ELSE 2 END;
BEGIN
  IF NEW.function_date > cutoff AND (
    SELECT e.edited_by_name = 'Auto-completed after the event'
      AND e.changes = '[{"field":"status","from":"pending","to":"completed"}]'::jsonb
    FROM public.bill_edits e
    WHERE e.bill_id = OLD.id AND e.action = 'edited'
      AND e.changes @> '[{"field":"status"}]'::jsonb
    ORDER BY e.edited_at DESC LIMIT 1
  ) THEN
    NEW.status := 'pending';
  END IF;
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_reopen_rescheduled_bill ON public.bills;
CREATE TRIGGER trg_reopen_rescheduled_bill
BEFORE UPDATE OF function_date ON public.bills
FOR EACH ROW WHEN (
  OLD.status = 'completed' AND NEW.status = 'completed'
  AND NEW.kind IN ('client', 'package')
  AND OLD.function_date IS DISTINCT FROM NEW.function_date
)
EXECUTE FUNCTION public.reopen_rescheduled_bill();
