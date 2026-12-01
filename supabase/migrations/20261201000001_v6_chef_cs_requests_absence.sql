-- ZayedMart 6.0 — Attendance Absences, Chef Prep & Kitchen Logs, Customer Service Tickets, and Attendance Requests Break Approval
-- Project: ZayedMart (efeioijgxjyyqplfusub)

-- 1. Attendance Absences (Formal Absence Marking & Excused/Unexcused Tracking)
CREATE TABLE IF NOT EXISTS public.attendance_absences (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  employee_id TEXT NOT NULL,
  employee_name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  date_key TEXT NOT NULL,
  absence_type TEXT NOT NULL DEFAULT 'unexcused',
  reason TEXT NOT NULL DEFAULT '',
  recorded_by_user_id TEXT NOT NULL DEFAULT '',
  recorded_by_name TEXT NOT NULL DEFAULT '',
  recorded_by_role TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  cancelled_by_name TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attendance_absences_branch_date
  ON public.attendance_absences (branch_id, date_key);
CREATE INDEX IF NOT EXISTS idx_attendance_absences_emp_date
  ON public.attendance_absences (employee_id, date_key);
CREATE INDEX IF NOT EXISTS idx_attendance_absences_status_date
  ON public.attendance_absences (status, date_key);

-- 2. Chef Prep Tasks (Daily Prep Board & Custom Order Routing)
CREATE TABLE IF NOT EXISTS public.chef_prep_tasks (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  date_key TEXT NOT NULL,
  station TEXT NOT NULL DEFAULT 'general',
  item_name TEXT NOT NULL,
  target_qty DOUBLE PRECISION NOT NULL DEFAULT 1,
  done_qty DOUBLE PRECISION NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'كجم',
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'pending',
  source_ticket_id TEXT NOT NULL DEFAULT '',
  due_time TEXT NOT NULL DEFAULT '',
  assigned_to_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chef_prep_tasks_branch_date_status
  ON public.chef_prep_tasks (branch_id, date_key, status);
CREATE INDEX IF NOT EXISTS idx_chef_prep_tasks_source_ticket
  ON public.chef_prep_tasks (source_ticket_id);

-- 3. Chef Kitchen Logs (Hygiene, Expiry, Waste, Temperature & Compliance)
CREATE TABLE IF NOT EXISTS public.chef_kitchen_logs (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  date_key TEXT NOT NULL,
  log_type TEXT NOT NULL DEFAULT 'hygiene',
  title TEXT NOT NULL,
  item_name TEXT NOT NULL DEFAULT '',
  quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT '',
  temperature_c TEXT NOT NULL DEFAULT '',
  expiry_date TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ok',
  notes TEXT NOT NULL DEFAULT '',
  recorded_by_user_id TEXT NOT NULL DEFAULT '',
  recorded_by_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chef_kitchen_logs_branch_date_type
  ON public.chef_kitchen_logs (branch_id, date_key, log_type);

-- 4. Customer Service Tickets (Complaints, Returns, Exchanges & Custom Order Routing)
CREATE TABLE IF NOT EXISTS public.customer_service_tickets (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL DEFAULT 'main',
  date_key TEXT NOT NULL,
  ticket_no TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'complaint',
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  invoice_ref TEXT NOT NULL DEFAULT '',
  department_target TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  resolution_note TEXT NOT NULL DEFAULT '',
  routed_to TEXT NOT NULL DEFAULT '',
  routed_ref_id TEXT NOT NULL DEFAULT '',
  created_by_user_id TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  resolved_by_name TEXT NOT NULL DEFAULT '',
  resolved_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_customer_service_tickets_branch_status_created
  ON public.customer_service_tickets (branch_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_customer_service_tickets_date
  ON public.customer_service_tickets (date_key);

-- 5. Extend public.attendance_requests with approved break duration override
ALTER TABLE public.attendance_requests
  ADD COLUMN IF NOT EXISTS approved_break_minutes INTEGER;

-- 6. Hardened Row Level Security (Service Role Only — Zero Direct Public Access)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'attendance_absences',
    'chef_prep_tasks',
    'chef_kitchen_logs',
    'customer_service_tickets'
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

-- 7. Migration Markers
INSERT INTO public.settings (key, value)
VALUES
  ('migration_v6_tables', 'done'),
  ('migration_v6_schema', 'done')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
