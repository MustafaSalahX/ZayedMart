-- ZayedMart 5.0 — Odoo-Grade Attendance Engine, Multi-Branch, Dynamic RBAC, HR & Payroll Migration
-- Project: ZayedMart (efeioijgxjyyqplfusub)

-- 1. Branches (Multi-Branch & White-Label Foundation)
CREATE TABLE IF NOT EXISTS public.branches (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  brand_primary_color TEXT NOT NULL DEFAULT '#22A05B',
  logo_url TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_branches_active_code
  ON public.branches (is_active, code);

-- 2. Attendance Policies (Configurable Shift Grace, Auto-Checkout & Bonus Rules)
CREATE TABLE IF NOT EXISTS public.attendance_policies (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  name TEXT NOT NULL DEFAULT 'سياسة الحضور الافتراضية',
  late_grace_minutes INTEGER NOT NULL DEFAULT 10,
  early_arrival_min_minutes INTEGER NOT NULL DEFAULT 5,
  overtime_min_minutes INTEGER NOT NULL DEFAULT 15,
  early_leave_min_minutes INTEGER NOT NULL DEFAULT 10,
  auto_checkout_grace_minutes INTEGER NOT NULL DEFAULT 120,
  max_break_minutes INTEGER NOT NULL DEFAULT 30,
  bonus_perfect_attendance_days INTEGER NOT NULL DEFAULT 26,
  bonus_max_late_minutes_month INTEGER NOT NULL DEFAULT 30,
  overtime_rate_multiplier DOUBLE PRECISION NOT NULL DEFAULT 1.5,
  request_timestamp_mode TEXT NOT NULL DEFAULT 'employee_submit',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_policies_branch
  ON public.attendance_policies (branch_id);

-- 3. Attendance Shifts (Odoo hr.attendance Shift Rollups)
CREATE TABLE IF NOT EXISTS public.attendance_shifts (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  shift_date_key TEXT NOT NULL,
  shift_mode TEXT NOT NULL DEFAULT 'standard',
  scheduled_start TEXT NOT NULL DEFAULT '',
  scheduled_end TEXT NOT NULL DEFAULT '',
  scheduled_duration_minutes INTEGER NOT NULL DEFAULT 720,
  check_in_at TEXT NOT NULL DEFAULT '',
  check_out_at TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  punctuality_status TEXT NOT NULL DEFAULT 'on_time',
  late_minutes INTEGER NOT NULL DEFAULT 0,
  early_arrival_minutes INTEGER NOT NULL DEFAULT 0,
  early_leave_minutes INTEGER NOT NULL DEFAULT 0,
  overtime_minutes INTEGER NOT NULL DEFAULT 0,
  total_break_minutes INTEGER NOT NULL DEFAULT 0,
  net_worked_minutes INTEGER NOT NULL DEFAULT 0,
  auto_closed INTEGER NOT NULL DEFAULT 0,
  auto_close_reason TEXT NOT NULL DEFAULT '',
  needs_hr_review INTEGER NOT NULL DEFAULT 0,
  hr_reviewed_by TEXT NOT NULL DEFAULT '',
  hr_reviewed_at TEXT NOT NULL DEFAULT '',
  hr_review_note TEXT NOT NULL DEFAULT '',
  check_in_log_id TEXT NOT NULL DEFAULT '',
  check_out_log_id TEXT NOT NULL DEFAULT '',
  odoo_attendance_id INTEGER DEFAULT NULL,
  odoo_synced_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_shifts_branch_date
  ON public.attendance_shifts (branch_id, shift_date_key DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_shifts_emp_date
  ON public.attendance_shifts (employee_id, shift_date_key DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_shifts_status
  ON public.attendance_shifts (branch_id, status, needs_hr_review);
CREATE INDEX IF NOT EXISTS idx_attendance_shifts_odoo
  ON public.attendance_shifts (branch_id, status, odoo_attendance_id);

-- 4. Attendance Requests (Employee Self-Request & Security/CCTV Approval Queue)
CREATE TABLE IF NOT EXISTS public.attendance_requests (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  requester_user_id TEXT NOT NULL DEFAULT '',
  request_type TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  date_key TEXT NOT NULL,
  requested_break_minutes INTEGER NOT NULL DEFAULT 0,
  break_reason TEXT NOT NULL DEFAULT '',
  employee_note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by_user_id TEXT NOT NULL DEFAULT '',
  reviewed_by_name TEXT NOT NULL DEFAULT '',
  reviewed_by_role TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT NOT NULL DEFAULT '',
  approved_effective_at TEXT NOT NULL DEFAULT '',
  rejection_reason TEXT NOT NULL DEFAULT '',
  resulting_log_id TEXT NOT NULL DEFAULT '',
  resulting_shift_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_requests_branch_status
  ON public.attendance_requests (branch_id, status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_requests_emp_date
  ON public.attendance_requests (employee_id, date_key DESC, status);

-- 5. Dynamic Custom Roles
CREATE TABLE IF NOT EXISTS public.custom_roles (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  short_label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'badge',
  color TEXT NOT NULL DEFAULT '#22A05B',
  is_system INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_custom_roles_active
  ON public.custom_roles (is_active, id);

-- 6. Payroll Adjustments (Bonuses, Deductions, Salary Advances)
CREATE TABLE IF NOT EXISTS public.payroll_adjustments (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  month_key TEXT NOT NULL,
  type TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_payroll_adjustments_branch_month
  ON public.payroll_adjustments (branch_id, month_key, employee_id);

-- 7. Odoo JSON-RPC Sync Configs (Optional Connector)
CREATE TABLE IF NOT EXISTS public.odoo_sync_configs (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  enabled INTEGER NOT NULL DEFAULT 0,
  base_url TEXT NOT NULL DEFAULT '',
  db_name TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  api_key_cipher TEXT NOT NULL DEFAULT '',
  sync_mode TEXT NOT NULL DEFAULT 'manual',
  last_sync_at TEXT NOT NULL DEFAULT '',
  last_sync_status TEXT NOT NULL DEFAULT '',
  last_sync_message TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_odoo_sync_configs_branch
  ON public.odoo_sync_configs (branch_id);

-- 8. Odoo JSON-RPC Sync Audit Logs
CREATE TABLE IF NOT EXISTS public.odoo_sync_logs (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  direction TEXT NOT NULL,
  records_pushed INTEGER NOT NULL DEFAULT 0,
  records_pulled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  triggered_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_odoo_sync_logs_branch_created
  ON public.odoo_sync_logs (branch_id, created_at DESC);

-- 9. Extend public.employees with v5 branch, shift mode, calendar, payroll & Odoo mapping columns
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS branch_id TEXT DEFAULT 'main',
  ADD COLUMN IF NOT EXISTS shift_mode TEXT DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS shift_duration_hours DOUBLE PRECISION DEFAULT 12,
  ADD COLUMN IF NOT EXISTS weekly_calendar_json TEXT DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS base_salary DOUBLE PRECISION DEFAULT 0,
  ADD COLUMN IF NOT EXISTS daily_rate DOUBLE PRECISION DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hourly_rate DOUBLE PRECISION DEFAULT 0,
  ADD COLUMN IF NOT EXISTS odoo_employee_id INTEGER DEFAULT NULL;

CREATE INDEX IF NOT EXISTS idx_employees_branch_active
  ON public.employees (branch_id, is_active);

-- 10. Extend public.attendance_logs with v5 branch, shift linkage, request origin & auto-close metadata
ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS branch_id TEXT DEFAULT 'main',
  ADD COLUMN IF NOT EXISTS shift_id TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS source TEXT DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS request_id TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS auto_closed INTEGER DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_attendance_logs_branch_shift
  ON public.attendance_logs (branch_id, shift_id);

-- 11. Hardened Row Level Security (Service Role Only — Zero Direct Public Access)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'branches',
    'attendance_policies',
    'attendance_shifts',
    'attendance_requests',
    'custom_roles',
    'payroll_adjustments',
    'odoo_sync_configs',
    'odoo_sync_logs'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "service_role_only_%s" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "service_role_only_%s" ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true);',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- 12. Idempotent Seeds: Main Branch & Default Attendance Policy
INSERT INTO public.branches (
  id, code, name, timezone, brand_primary_color, logo_url, address, is_active, created_at, updated_at
) VALUES (
  'main',
  'MAIN',
  'زايد مارت — الفرع الرئيسي',
  'Africa/Cairo',
  '#22A05B',
  '',
  '',
  1,
  to_char(timezone('UTC', now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  to_char(timezone('UTC', now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.attendance_policies (
  id,
  branch_id,
  name,
  late_grace_minutes,
  early_arrival_min_minutes,
  overtime_min_minutes,
  early_leave_min_minutes,
  auto_checkout_grace_minutes,
  max_break_minutes,
  bonus_perfect_attendance_days,
  bonus_max_late_minutes_month,
  overtime_rate_multiplier,
  request_timestamp_mode,
  updated_at
) VALUES (
  'default',
  'main',
  'سياسة الحضور الافتراضية',
  10,
  5,
  15,
  10,
  120,
  30,
  26,
  30,
  1.5,
  'employee_submit',
  to_char(timezone('UTC', now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
)
ON CONFLICT (id) DO NOTHING;

-- 13. Idempotent RBAC Role Policies Seed & Backfill (HR, Accountant, Security/CCTV, Operational Roles)
DO $$
DECLARE
  v_now TEXT := to_char(timezone('UTC', now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_role TEXT;
  v_existing TEXT;
  v_arr JSONB;
  v_add TEXT[];
  v_perm TEXT;
  v_hr_perms JSONB := jsonb_build_array(
    'attendance:read',
    'attendance:write',
    'attendance:self_request',
    'attendance:hr_review',
    'attendance:policy_manage',
    'staff:manage',
    'schedule:read',
    'schedule:manage',
    'schedule:swap_request',
    'reports:view',
    'reports:export',
    'audit:view',
    'records:manage',
    'profile:view',
    'profile:edit_self',
    'chat:read',
    'chat:write'
  );
  v_accountant_perms JSONB := jsonb_build_array(
    'attendance:read',
    'attendance:self_request',
    'payroll:read',
    'payroll:manage',
    'payroll:export',
    'reports:view',
    'reports:export',
    'profile:view',
    'profile:edit_self',
    'chat:read',
    'chat:write'
  );
  v_role_additions JSONB := jsonb_build_object(
    'owner', jsonb_build_array(
      'attendance:self_request',
      'attendance:requests_approve',
      'attendance:hr_review',
      'attendance:policy_manage',
      'payroll:read',
      'payroll:manage',
      'payroll:export',
      'roles:manage'
    ),
    'manager', jsonb_build_array(
      'attendance:self_request',
      'attendance:requests_approve',
      'attendance:hr_review',
      'attendance:policy_manage',
      'payroll:read',
      'payroll:manage',
      'payroll:export',
      'roles:manage',
      'profile:view',
      'profile:edit_self'
    ),
    'supervisor', jsonb_build_array(
      'attendance:self_request',
      'attendance:requests_approve',
      'profile:view',
      'profile:edit_self'
    ),
    'security', jsonb_build_array(
      'attendance:kiosk',
      'attendance:requests_approve',
      'attendance:self_request',
      'profile:view',
      'profile:edit_self'
    ),
    'cctv', jsonb_build_array(
      'attendance:kiosk',
      'attendance:requests_approve',
      'attendance:self_request',
      'profile:view',
      'profile:edit_self'
    ),
    'cashier', jsonb_build_array(
      'attendance:self_request',
      'profile:view',
      'profile:edit_self'
    ),
    'hall', jsonb_build_array(
      'attendance:self_request',
      'profile:view',
      'profile:edit_self'
    ),
    'warehouse', jsonb_build_array(
      'attendance:self_request',
      'profile:view',
      'profile:edit_self'
    ),
    'delivery', jsonb_build_array(
      'attendance:self_request',
      'profile:view',
      'profile:edit_self'
    )
  );
BEGIN
  -- Seed HR role policy idempotently
  INSERT INTO public.role_policies (role, permissions_json, avatar_url, avatar_preset, avatar_color, updated_at)
  VALUES ('hr', v_hr_perms::text, '', '', '#007B83', v_now)
  ON CONFLICT (role) DO NOTHING;

  -- Seed Accountant role policy idempotently
  INSERT INTO public.role_policies (role, permissions_json, avatar_url, avatar_preset, avatar_color, updated_at)
  VALUES ('accountant', v_accountant_perms::text, '', '', '#0F9D58', v_now)
  ON CONFLICT (role) DO NOTHING;

  -- Ensure existing roles have new v5 operational permissions merged cleanly
  FOR v_role IN SELECT jsonb_object_keys(v_role_additions)
  LOOP
    SELECT permissions_json INTO v_existing
    FROM public.role_policies
    WHERE role = v_role;

    IF FOUND THEN
      BEGIN
        v_arr := COALESCE(v_existing::jsonb, '[]'::jsonb);
        IF jsonb_typeof(v_arr) <> 'array' THEN
          v_arr := '[]'::jsonb;
        END IF;

        SELECT ARRAY(SELECT jsonb_array_elements_text(v_role_additions -> v_role)) INTO v_add;
        FOREACH v_perm IN ARRAY v_add
        LOOP
          IF NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(v_arr) AS elem(val) WHERE elem.val = v_perm
          ) THEN
            v_arr := v_arr || to_jsonb(v_perm);
          END IF;
        END LOOP;

        UPDATE public.role_policies
        SET permissions_json = v_arr::text,
            updated_at = v_now
        WHERE role = v_role;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;
  END LOOP;
END $$;

-- 14. Migration Markers
INSERT INTO public.settings (key, value)
VALUES
  ('migration_v5_tables', 'done'),
  ('migration_v5_schema', 'done'),
  ('migration_rbac_v5', 'done')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
