-- ============================================================================
-- VEBOSSO EMS — Salary slips (083)
--
-- One slip per person per month, made by the owner. Everything that went into
-- it is kept, so a slip can always be read back exactly as it was worked out:
--
--   who        name, employee ID, department, joining date (as they were)
--   basis      monthly salary; days the month is counted as (days in the
--              month, 26 or 30 — chosen on the slip)
--   attendance present, Sundays / off days, leave, paid leave, absent
--   result     unpaid days, paid days, per-day rate, earned for the month
--   extras     additions and deductions: [{ label, amount }]
--   net        what is paid
--
-- Status: draft (only the owner sees it) → issued (the person sees it too).
-- An issued slip can be changed and issued again; `revision` counts that.
-- Each slip gets a number (SS-0001…) when it is first saved.
--
-- Run after 082. Safe to run repeatedly.
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.salary_slip_seq;

CREATE TABLE IF NOT EXISTS public.salary_slips (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  number TEXT NOT NULL DEFAULT ('SS-' || lpad(nextval('public.salary_slip_seq')::text, 4, '0')),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- First day of the month the slip is for, "yyyy-MM-01".
  month DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',

  employee_name TEXT,
  employee_code TEXT,
  department TEXT,
  joining_date DATE,

  monthly_salary NUMERIC(12, 2) NOT NULL DEFAULT 0,
  day_basis TEXT NOT NULL DEFAULT 'month',
  basis_days INTEGER NOT NULL,

  present_days INTEGER NOT NULL DEFAULT 0,
  off_days INTEGER NOT NULL DEFAULT 0,
  leave_days INTEGER NOT NULL DEFAULT 0,
  paid_leave_days INTEGER NOT NULL DEFAULT 0,
  absent_days INTEGER NOT NULL DEFAULT 0,

  unpaid_days INTEGER NOT NULL DEFAULT 0,
  paid_days INTEGER NOT NULL DEFAULT 0,
  per_day NUMERIC(12, 2) NOT NULL DEFAULT 0,
  earned NUMERIC(12, 2) NOT NULL DEFAULT 0,

  additions JSONB NOT NULL DEFAULT '[]'::jsonb,
  deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
  net NUMERIC(12, 2) NOT NULL DEFAULT 0,
  note TEXT,

  issued_at TIMESTAMPTZ,
  issued_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  issued_by_name TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT uniq_salary_slip_month UNIQUE (user_id, month),
  CONSTRAINT uniq_salary_slip_number UNIQUE (number),
  CONSTRAINT chk_salary_slip_status CHECK (status IN ('draft', 'issued')),
  CONSTRAINT chk_salary_slip_basis CHECK (day_basis IN ('month', '26', '30')),
  CONSTRAINT chk_salary_slip_month CHECK (extract(day FROM month) = 1),
  CONSTRAINT chk_salary_slip_days CHECK (
    basis_days BETWEEN 1 AND 31
    AND present_days >= 0 AND off_days >= 0 AND leave_days >= 0
    AND paid_leave_days >= 0 AND absent_days >= 0 AND unpaid_days >= 0 AND paid_days >= 0
  ),
  CONSTRAINT chk_salary_slip_note CHECK (note IS NULL OR length(note) <= 1000)
);

CREATE INDEX IF NOT EXISTS idx_salary_slips_user ON public.salary_slips(user_id, month DESC);

DROP TRIGGER IF EXISTS set_salary_slips_updated_at ON public.salary_slips;
CREATE TRIGGER set_salary_slips_updated_at BEFORE UPDATE ON public.salary_slips
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.salary_slips ENABLE ROW LEVEL SECURITY;

-- The owner makes, changes and issues slips.
DROP POLICY IF EXISTS "owner_all_salary_slips" ON public.salary_slips;
CREATE POLICY "owner_all_salary_slips" ON public.salary_slips
  FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner());

-- Everyone sees their own slips once issued (never a draft, never anyone else's).
DROP POLICY IF EXISTS "salary_slips_own_read" ON public.salary_slips;
CREATE POLICY "salary_slips_own_read" ON public.salary_slips
  FOR SELECT TO authenticated USING (user_id = auth.uid() AND status = 'issued');

GRANT USAGE ON SEQUENCE public.salary_slip_seq TO authenticated;
