import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Pool } from 'pg';
import { execSupabaseRpcSql } from '../common/supabase-http.util';

export const V5_DEFAULT_BRANCH_ID = 'main';
export const V5_DEFAULT_TIMEZONE = 'Africa/Cairo';

export interface V5SchemaCapabilities {
  employeesV5: boolean;
  attendanceLogsV5: boolean;
}

export interface V5DbAdapter {
  storageMode?: 'supabase_postgres' | 'sqlite_local';
  sqliteDb?: DatabaseSync | null;
  pgPool?: Pool | null;
  useSupabaseRpc?: boolean;
  schemaCaps?: {
    employeesV5?: boolean;
    attendanceLogsV5?: boolean;
    [key: string]: any;
  };
  queryAll<T = any>(sql: string, params?: any[]): Promise<T[]>;
  queryOne<T = any>(sql: string, params?: any[]): Promise<T | null>;
  execute(sql: string, params?: any[]): Promise<{ changes: number }>;
  executeBatch?(statements: Array<{ sql: string; params?: any[] }>): Promise<void>;
  upsertSetting?(key: string, value: string): Promise<void>;
}

/**
 * V5 DDL Statements: strictly CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS.
 * NO ALTER TABLE statements are placed here so that this list executes natively through
 * Supabase Cloud RPC Bridge (zayed_rpc_exec) as well as direct PG and local SQLite.
 */
export const V5_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS branches (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_branches_active_code
    ON branches (is_active, code)`,

  `CREATE TABLE IF NOT EXISTS attendance_policies (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_policies_branch
    ON attendance_policies (branch_id)`,

  `CREATE TABLE IF NOT EXISTS attendance_shifts (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_shifts_branch_date
    ON attendance_shifts (branch_id, shift_date_key DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_shifts_emp_date
    ON attendance_shifts (employee_id, shift_date_key DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_shifts_status
    ON attendance_shifts (branch_id, status, needs_hr_review)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_shifts_odoo
    ON attendance_shifts (branch_id, status, odoo_attendance_id)`,

  `CREATE TABLE IF NOT EXISTS attendance_requests (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_requests_branch_status
    ON attendance_requests (branch_id, status, requested_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_requests_emp_date
    ON attendance_requests (employee_id, date_key DESC, status)`,

  `CREATE TABLE IF NOT EXISTS custom_roles (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_custom_roles_active
    ON custom_roles (is_active, id)`,

  `CREATE TABLE IF NOT EXISTS payroll_adjustments (
    id TEXT PRIMARY KEY,
    branch_id TEXT NOT NULL DEFAULT 'main',
    employee_id TEXT NOT NULL,
    month_key TEXT NOT NULL,
    type TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_payroll_adjustments_branch_month
    ON payroll_adjustments (branch_id, month_key, employee_id)`,

  `CREATE TABLE IF NOT EXISTS odoo_sync_configs (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_odoo_sync_configs_branch
    ON odoo_sync_configs (branch_id)`,

  `CREATE TABLE IF NOT EXISTS odoo_sync_logs (
    id TEXT PRIMARY KEY,
    branch_id TEXT NOT NULL DEFAULT 'main',
    direction TEXT NOT NULL,
    records_pushed INTEGER NOT NULL DEFAULT 0,
    records_pulled INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    triggered_by TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_odoo_sync_logs_branch_created
    ON odoo_sync_logs (branch_id, created_at DESC)`,
];

export const V5_EMPLOYEES_COLUMNS: ReadonlyArray<[string, string, string]> = [
  ['branch_id', "TEXT DEFAULT 'main'", "TEXT DEFAULT 'main'"],
  ['shift_mode', "TEXT DEFAULT 'standard'", "TEXT DEFAULT 'standard'"],
  ['shift_duration_hours', 'REAL DEFAULT 12', 'DOUBLE PRECISION DEFAULT 12'],
  ['weekly_calendar_json', "TEXT DEFAULT '{}'", "TEXT DEFAULT '{}'"],
  ['base_salary', 'REAL DEFAULT 0', 'DOUBLE PRECISION DEFAULT 0'],
  ['daily_rate', 'REAL DEFAULT 0', 'DOUBLE PRECISION DEFAULT 0'],
  ['hourly_rate', 'REAL DEFAULT 0', 'DOUBLE PRECISION DEFAULT 0'],
  ['odoo_employee_id', 'INTEGER', 'INTEGER DEFAULT NULL'],
];

export const V5_ATTENDANCE_LOGS_COLUMNS: ReadonlyArray<[string, string, string]> = [
  ['branch_id', "TEXT DEFAULT 'main'", "TEXT DEFAULT 'main'"],
  ['shift_id', "TEXT DEFAULT ''", "TEXT DEFAULT ''"],
  ['source', "TEXT DEFAULT 'direct'", "TEXT DEFAULT 'direct'"],
  ['request_id', "TEXT DEFAULT ''", "TEXT DEFAULT ''"],
  ['auto_closed', 'INTEGER DEFAULT 0', 'INTEGER DEFAULT 0'],
];

const V5_POST_ALTER_INDEXES: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS idx_employees_branch_active ON employees (branch_id, is_active)`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_logs_branch_shift ON attendance_logs (branch_id, shift_id)`,
];

function ensureSqliteV5Columns(sqliteDb: DatabaseSync): void {
  if (process.env.ZAYED_SKIP_AUTO_SCHEMA_ALTER === '1') return;

  const ensureTableCols = (
    table: string,
    colsDef: ReadonlyArray<[string, string, string]>
  ): boolean => {
    try {
      const existingRows = sqliteDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{
        name: string;
      }>;
      if (existingRows.length === 0) return false;
      const existing = new Set(existingRows.map((c) => c.name));
      for (const [col, sqliteDef] of colsDef) {
        if (!existing.has(col)) {
          sqliteDb.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${sqliteDef}`);
        }
      }
      return true;
    } catch {
      return false;
    }
  };

  const empOk = ensureTableCols('employees', V5_EMPLOYEES_COLUMNS);
  const attOk = ensureTableCols('attendance_logs', V5_ATTENDANCE_LOGS_COLUMNS);

  if (empOk) {
    try {
      sqliteDb.exec(V5_POST_ALTER_INDEXES[0]);
    } catch {
      // ignore
    }
  }
  if (attOk) {
    try {
      sqliteDb.exec(V5_POST_ALTER_INDEXES[1]);
    } catch {
      // ignore
    }
  }
}

async function seedV5Defaults(dbAdapter: V5DbAdapter): Promise<void> {
  const nowIso = new Date().toISOString();
  const seedBranchSql = `INSERT INTO branches (
    id, code, name, timezone, brand_primary_color, logo_url, address, is_active, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO NOTHING`;

  const seedPolicySql = `INSERT INTO attendance_policies (
    id, branch_id, name, late_grace_minutes, early_arrival_min_minutes, overtime_min_minutes,
    early_leave_min_minutes, auto_checkout_grace_minutes, max_break_minutes,
    bonus_perfect_attendance_days, bonus_max_late_minutes_month, overtime_rate_multiplier,
    request_timestamp_mode, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO NOTHING`;

  const branchParams = [
    V5_DEFAULT_BRANCH_ID,
    'MAIN',
    'زايد مارت — الفرع الرئيسي',
    V5_DEFAULT_TIMEZONE,
    '#22A05B',
    '',
    '',
    1,
    nowIso,
    nowIso,
  ];

  const policyParams = [
    'default',
    V5_DEFAULT_BRANCH_ID,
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
    nowIso,
  ];

  if (dbAdapter.executeBatch) {
    await dbAdapter.executeBatch([
      { sql: seedBranchSql, params: branchParams },
      { sql: seedPolicySql, params: policyParams },
    ]);
  } else {
    await dbAdapter.execute(seedBranchSql, branchParams);
    await dbAdapter.execute(seedPolicySql, policyParams);
  }
}

async function upsertSettingSafe(
  dbAdapter: V5DbAdapter,
  key: string,
  value: string
): Promise<void> {
  if (dbAdapter.upsertSetting) {
    await dbAdapter.upsertSetting(key, value);
    return;
  }
  await dbAdapter.execute(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value]
  );
}

async function introspectV5Capabilities(dbAdapter: V5DbAdapter): Promise<V5SchemaCapabilities> {
  const empColsRequired = V5_EMPLOYEES_COLUMNS.map(([name]) => name);
  const attColsRequired = V5_ATTENDANCE_LOGS_COLUMNS.map(([name]) => name);
  const hasAll = (set: Set<string> | undefined, cols: string[]): boolean =>
    Boolean(set && cols.every((c) => set.has(c)));

  const pgPool = dbAdapter.pgPool ?? ((dbAdapter as any).pgPool as Pool | null | undefined);
  const sqliteDb =
    dbAdapter.sqliteDb ?? ((dbAdapter as any).sqliteDb as DatabaseSync | null | undefined);
  const useSupabaseRpc = Boolean(
    dbAdapter.useSupabaseRpc ?? (dbAdapter as any).useSupabaseRpc
  );
  const storageMode = dbAdapter.storageMode;

  const colsByTable = new Map<string, Set<string>>();

  try {
    if (pgPool || (useSupabaseRpc && storageMode === 'supabase_postgres')) {
      const sql =
        "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('employees', 'attendance_logs')";
      const rows = pgPool
        ? await dbAdapter.queryAll<{ table_name: string; column_name: string }>(sql)
        : (await execSupabaseRpcSql<{ table_name: string; column_name: string }>(sql)).rows;

      for (const r of rows) {
        if (!colsByTable.has(r.table_name)) colsByTable.set(r.table_name, new Set());
        colsByTable.get(r.table_name)!.add(r.column_name);
      }
      return {
        employeesV5: hasAll(colsByTable.get('employees'), empColsRequired),
        attendanceLogsV5: hasAll(colsByTable.get('attendance_logs'), attColsRequired),
      };
    }

    if (sqliteDb) {
      for (const tbl of ['employees', 'attendance_logs']) {
        const info = sqliteDb.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{ name: string }>;
        colsByTable.set(tbl, new Set(info.map((c) => c.name)));
      }
      return {
        employeesV5: hasAll(colsByTable.get('employees'), empColsRequired),
        attendanceLogsV5: hasAll(colsByTable.get('attendance_logs'), attColsRequired),
      };
    }

    // Adapter without direct sqliteDb/pgPool handle: probe safely via queryAll
    if (dbAdapter.schemaCaps) {
      return {
        employeesV5: Boolean(dbAdapter.schemaCaps.employeesV5),
        attendanceLogsV5: Boolean(dbAdapter.schemaCaps.attendanceLogsV5),
      };
    }
  } catch {
    return {
      employeesV5: Boolean(dbAdapter.schemaCaps?.employeesV5),
      attendanceLogsV5: Boolean(dbAdapter.schemaCaps?.attendanceLogsV5),
    };
  }

  return { employeesV5: false, attendanceLogsV5: false };
}

/**
 * Ensures all ZayedMart 5.0 tables, indexes, seeds, and ALTER columns exist across
 * SQLite local dev, direct PostgreSQL (pgPool), and Supabase Cloud RPC Bridge.
 * Gracefully degrades on Supabase RPC if ALTER TABLE columns haven't been migrated yet,
 * tracking schemaCaps.employeesV5 and schemaCaps.attendanceLogsV5.
 */
export async function ensureV5Schema(dbAdapter: V5DbAdapter): Promise<V5SchemaCapabilities> {
  const pgPool = dbAdapter.pgPool ?? ((dbAdapter as any).pgPool as Pool | null | undefined);
  const sqliteDb =
    dbAdapter.sqliteDb ?? ((dbAdapter as any).sqliteDb as DatabaseSync | null | undefined);
  const useSupabaseRpc = Boolean(
    dbAdapter.useSupabaseRpc ?? (dbAdapter as any).useSupabaseRpc
  );
  const storageMode = dbAdapter.storageMode;

  // 1. Always keep local SQLite schema up to date if attached (primary or LAN fallback)
  if (sqliteDb) {
    for (const stmt of V5_DDL_STATEMENTS) {
      try {
        sqliteDb.exec(stmt);
      } catch {
        // ignore non-fatal DDL errors
      }
    }
    ensureSqliteV5Columns(sqliteDb);
  }

  // 2. Direct PostgreSQL Pool: run DDL + ALTER TABLE IF NOT EXISTS + post-alter indexes
  if (pgPool) {
    for (const stmt of V5_DDL_STATEMENTS) {
      await dbAdapter.execute(stmt);
    }

    const empAlter = `ALTER TABLE employees ${V5_EMPLOYEES_COLUMNS.map(
      ([col, _sqliteDef, pgDef]) => `ADD COLUMN IF NOT EXISTS ${col} ${pgDef}`
    ).join(', ')}`;
    const attAlter = `ALTER TABLE attendance_logs ${V5_ATTENDANCE_LOGS_COLUMNS.map(
      ([col, _sqliteDef, pgDef]) => `ADD COLUMN IF NOT EXISTS ${col} ${pgDef}`
    ).join(', ')}`;

    await dbAdapter.execute(empAlter).catch(() => {});
    await dbAdapter.execute(attAlter).catch(() => {});
    for (const idxSql of V5_POST_ALTER_INDEXES) {
      await dbAdapter.execute(idxSql).catch(() => {});
    }

    await seedV5Defaults(dbAdapter).catch(() => {});
    const caps = await introspectV5Capabilities(dbAdapter);
    if (dbAdapter.schemaCaps) {
      dbAdapter.schemaCaps.employeesV5 = caps.employeesV5;
      dbAdapter.schemaCaps.attendanceLogsV5 = caps.attendanceLogsV5;
    }
    return caps;
  }

  // 3. Supabase Cloud RPC Bridge (zayed_rpc_exec forbids ALTER TABLE, allows CREATE TABLE/INDEX)
  if (useSupabaseRpc && storageMode === 'supabase_postgres') {
    try {
      const marker = await dbAdapter.queryOne<{ value: string }>(
        "SELECT value FROM settings WHERE key = 'migration_v5_tables'"
      );
      if (marker?.value !== 'done') {
        if (dbAdapter.executeBatch) {
          await dbAdapter.executeBatch(V5_DDL_STATEMENTS.map((sql) => ({ sql })));
        } else {
          for (const stmt of V5_DDL_STATEMENTS) {
            await dbAdapter.execute(stmt);
          }
        }
        await upsertSettingSafe(dbAdapter, 'migration_v5_tables', 'done').catch(() => {});
      }

      await seedV5Defaults(dbAdapter).catch(() => {});
    } catch {
      // Offline or transient RPC failure: fall back gracefully below
    }

    const caps = await introspectV5Capabilities(dbAdapter);

    // Only create indexes on ALTERed columns once SQL migration has provisioned those columns
    if (caps.employeesV5) {
      await execSupabaseRpcSql(V5_POST_ALTER_INDEXES[0]).catch(() => {});
    }
    if (caps.attendanceLogsV5) {
      await execSupabaseRpcSql(V5_POST_ALTER_INDEXES[1]).catch(() => {});
    }

    if (dbAdapter.schemaCaps) {
      dbAdapter.schemaCaps.employeesV5 = caps.employeesV5;
      dbAdapter.schemaCaps.attendanceLogsV5 = caps.attendanceLogsV5;
    }
    return caps;
  }

  // 4. Pure SQLite or generic adapter mode
  if (!sqliteDb) {
    for (const stmt of V5_DDL_STATEMENTS) {
      await dbAdapter.execute(stmt).catch(() => {});
    }
  }
  await seedV5Defaults(dbAdapter).catch(() => {});
  const caps = await introspectV5Capabilities(dbAdapter);
  if (dbAdapter.schemaCaps) {
    dbAdapter.schemaCaps.employeesV5 = caps.employeesV5;
    dbAdapter.schemaCaps.attendanceLogsV5 = caps.attendanceLogsV5;
  }
  return caps;
}

// ---------------------------------------------------------------------------
// Self-contained Cairo Timezone Helpers for Idempotent Shift Backfill
// ---------------------------------------------------------------------------

interface ZonedCairoParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateKey: string;
}

function getCairoParts(date: Date, timeZone = V5_DEFAULT_TIMEZONE): ZonedCairoParts {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);

    const getNum = (type: string, fallback: number): number => {
      const raw = parts.find((p) => p.type === type)?.value;
      const n = raw ? Number(raw) : NaN;
      return Number.isFinite(n) ? n : fallback;
    };

    const year = getNum('year', date.getUTCFullYear());
    const month = getNum('month', date.getUTCMonth() + 1);
    const day = getNum('day', date.getUTCDate());
    const hour = getNum('hour', date.getUTCHours()) % 24;
    const minute = getNum('minute', date.getUTCMinutes());
    const second = getNum('second', date.getUTCSeconds());
    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(
      day
    ).padStart(2, '0')}`;

    return { year, month, day, hour, minute, second, dateKey };
  } catch {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    return {
      year,
      month,
      day,
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
      dateKey: `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(
        day
      ).padStart(2, '0')}`,
    };
  }
}

function addDaysDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

function cairoWallTimeToUtc(
  dateKey: string,
  hhmm: string,
  timeZone = V5_DEFAULT_TIMEZONE
): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = (/^\d{2}:\d{2}$/.test(hhmm) ? hhmm : '08:00').split(':').map(Number);
  const wallAsUtc = Date.UTC(y, m - 1, d, hh, mm, 0, 0);

  let guessMs = wallAsUtc;
  for (let i = 0; i < 2; i++) {
    const p = getCairoParts(new Date(guessMs), timeZone);
    const observedAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const offsetMs = observedAsUtc - guessMs;
    guessMs = wallAsUtc - offsetMs;
  }
  return new Date(guessMs);
}

function resolveShiftDurationMinutes(emp: any): { shiftMode: string; durationMinutes: number } {
  const rawMode = String(emp?.shift_mode || 'standard').trim();
  const explicitHours = Number(emp?.shift_duration_hours);
  if (rawMode === 'shift_24h') {
    const h = Number.isFinite(explicitHours) && explicitHours >= 4 && explicitHours <= 24 ? explicitHours : 24;
    return { shiftMode: 'shift_24h', durationMinutes: Math.round(h * 60) };
  }
  if (Number.isFinite(explicitHours) && explicitHours >= 4 && explicitHours <= 24) {
    return {
      shiftMode: rawMode || (explicitHours === 24 ? 'shift_24h' : 'standard'),
      durationMinutes: Math.round(explicitHours * 60),
    };
  }

  const startStr = /^\d{2}:\d{2}$/.test(String(emp?.shift_start || ''))
    ? String(emp.shift_start)
    : '08:00';
  const endStr = /^\d{2}:\d{2}$/.test(String(emp?.shift_end || ''))
    ? String(emp.shift_end)
    : '20:00';
  const [sh, sm] = startStr.split(':').map(Number);
  const [eh, em] = endStr.split(':').map(Number);
  const startMin = sh * 60 + sm;
  let endMin = eh * 60 + em;
  let inferredMode = rawMode || 'standard';
  if (endMin < startMin) {
    endMin += 24 * 60;
    if (inferredMode === 'standard') inferredMode = 'night_cross_day';
  } else if (endMin === startMin) {
    return { shiftMode: 'standard', durationMinutes: 12 * 60 };
  }

  const diff = endMin - startMin;
  return {
    shiftMode: inferredMode,
    durationMinutes: diff > 0 ? diff : 12 * 60,
  };
}

function resolveBackfillScheduledWindow(
  emp: any,
  refDate: Date,
  preferredDateKey?: string
): {
  shiftDateKey: string;
  shiftMode: string;
  scheduledStartUtc: Date;
  scheduledEndUtc: Date;
  scheduledDurationMinutes: number;
} {
  const startHHMM = /^\d{2}:\d{2}$/.test(String(emp?.shift_start || ''))
    ? String(emp.shift_start)
    : '08:00';
  const { shiftMode, durationMinutes } = resolveShiftDurationMinutes(emp);
  const baseDateKey =
    preferredDateKey && /^\d{4}-\d{2}-\d{2}$/.test(preferredDateKey)
      ? preferredDateKey
      : getCairoParts(refDate).dateKey;

  const candidates = [addDaysDateKey(baseDateKey, -1), baseDateKey, addDaysDateKey(baseDateKey, 1)];
  let bestKey = baseDateKey;
  let bestStart = cairoWallTimeToUtc(baseDateKey, startHHMM);
  let bestDist = Infinity;

  for (const dk of candidates) {
    const candStart = cairoWallTimeToUtc(dk, startHHMM);
    const dist = Math.abs(refDate.getTime() - candStart.getTime());
    if (dist < bestDist) {
      bestDist = dist;
      bestKey = dk;
      bestStart = candStart;
    }
  }

  const scheduledEndUtc = new Date(bestStart.getTime() + durationMinutes * 60000);
  return {
    shiftDateKey: preferredDateKey && /^\d{4}-\d{2}-\d{2}$/.test(preferredDateKey) ? preferredDateKey : bestKey,
    shiftMode,
    scheduledStartUtc: bestStart,
    scheduledEndUtc,
    scheduledDurationMinutes: durationMinutes,
  };
}

function deterministicShiftId(seed: string): string {
  const hash = crypto.createHash('sha256').update(`zayed-v5-shift:${seed}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20
  )}-${hex.slice(20, 32)}`;
}

interface ReconstructedShiftSession {
  employeeId: string;
  employeeName: string;
  department: string;
  branchId: string;
  checkInLog: any | null;
  checkOutLog: any | null;
  logIds: string[];
  totalBreakMinutes: number;
  autoClosed: boolean;
  autoCloseReason: string;
  needsHrReview: boolean;
}

/**
 * Idempotently reconstructs attendance_shifts from existing attendance_logs.
 * Guarded by settings.migration_attendance_shifts_v5 = 'done'.
 */
export async function backfillAttendanceShifts(
  dbAdapter: V5DbAdapter
): Promise<{ skipped: boolean; shiftsCreated: number; logsLinked: number }> {
  const guard = await dbAdapter
    .queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_attendance_shifts_v5'"
    )
    .catch(() => null);
  if (guard?.value === 'done') {
    return { skipped: true, shiftsCreated: 0, logsLinked: 0 };
  }

  const policyRow = await dbAdapter
    .queryOne<any>("SELECT * FROM attendance_policies WHERE id = 'default' LIMIT 1")
    .catch(() => null);

  const lateGraceMinutes = Number(policyRow?.late_grace_minutes ?? 10);
  const earlyArrivalMin = Number(policyRow?.early_arrival_min_minutes ?? 5);
  const overtimeMin = Number(policyRow?.overtime_min_minutes ?? 15);
  const earlyLeaveMin = Number(policyRow?.early_leave_min_minutes ?? 10);
  const autoCheckoutGraceMinutes = Number(policyRow?.auto_checkout_grace_minutes ?? 120);

  const employees = await dbAdapter.queryAll<any>('SELECT * FROM employees').catch(() => []);
  const empById = new Map<string, any>(employees.map((e) => [String(e.id), e]));

  const logs = await dbAdapter
    .queryAll<any>('SELECT * FROM attendance_logs ORDER BY timestamp ASC, id ASC')
    .catch(() => []);

  const logsByEmp = new Map<string, any[]>();
  for (const log of logs) {
    const empId = String(log.employee_id || '');
    if (!empId) continue;
    if (!logsByEmp.has(empId)) logsByEmp.set(empId, []);
    logsByEmp.get(empId)!.push(log);
  }

  const sessions: ReconstructedShiftSession[] = [];
  const nowMs = Date.now();

  for (const [empId, empLogs] of logsByEmp.entries()) {
    const emp = empById.get(empId);
    let active: ReconstructedShiftSession | null = null;
    let openBreakStartMs: number | null = null;

    for (const log of empLogs) {
      const action = String(log.action_type || '');
      const tsMs = new Date(log.timestamp).getTime();
      const logBranch = String(log.branch_id || emp?.branch_id || V5_DEFAULT_BRANCH_ID);

      if (action === 'check_in') {
        if (active) {
          // Prior check-in had no check-out before next check-in -> auto-close dangling session
          active.autoClosed = true;
          active.autoCloseReason = 'backfill_superseded_by_next_checkin';
          active.needsHrReview = true;
          sessions.push(active);
        }
        active = {
          employeeId: empId,
          employeeName: String(log.employee_name || emp?.name || ''),
          department: String(log.department || emp?.department || ''),
          branchId: logBranch,
          checkInLog: log,
          checkOutLog: null,
          logIds: [String(log.id)],
          totalBreakMinutes: 0,
          autoClosed: false,
          autoCloseReason: '',
          needsHrReview: false,
        };
        openBreakStartMs = null;
      } else if (action === 'break_start') {
        if (active) {
          active.logIds.push(String(log.id));
          openBreakStartMs = Number.isFinite(tsMs) ? tsMs : null;
        }
      } else if (action === 'break_end') {
        if (active) {
          active.logIds.push(String(log.id));
          const recordedBreak = Number(log.break_duration_minutes || 0);
          if (recordedBreak > 0) {
            active.totalBreakMinutes += Math.round(recordedBreak);
          } else if (openBreakStartMs !== null && Number.isFinite(tsMs) && tsMs > openBreakStartMs) {
            active.totalBreakMinutes += Math.max(1, Math.round((tsMs - openBreakStartMs) / 60000));
          }
          openBreakStartMs = null;
        }
      } else if (action === 'check_out') {
        if (active) {
          active.logIds.push(String(log.id));
          const recordedBreak = Number(log.break_duration_minutes || 0);
          if (openBreakStartMs !== null) {
            if (recordedBreak > 0) {
              active.totalBreakMinutes += Math.round(recordedBreak);
            } else if (Number.isFinite(tsMs) && tsMs > openBreakStartMs) {
              active.totalBreakMinutes += Math.max(1, Math.round((tsMs - openBreakStartMs) / 60000));
            }
            openBreakStartMs = null;
          }
          active.checkOutLog = log;
          sessions.push(active);
          active = null;
        } else {
          // Orphan check_out with no preceding check_in
          sessions.push({
            employeeId: empId,
            employeeName: String(log.employee_name || emp?.name || ''),
            department: String(log.department || emp?.department || ''),
            branchId: logBranch,
            checkInLog: null,
            checkOutLog: log,
            logIds: [String(log.id)],
            totalBreakMinutes: 0,
            autoClosed: false,
            autoCloseReason: '',
            needsHrReview: true,
          });
        }
      }
    }

    if (active) {
      sessions.push(active);
    }
  }

  const insertSql = `INSERT INTO attendance_shifts (
    id, branch_id, employee_id, employee_name, department, shift_date_key, shift_mode,
    scheduled_start, scheduled_end, scheduled_duration_minutes, check_in_at, check_out_at,
    status, punctuality_status, late_minutes, early_arrival_minutes, early_leave_minutes,
    overtime_minutes, total_break_minutes, net_worked_minutes, auto_closed, auto_close_reason,
    needs_hr_review, hr_reviewed_by, hr_reviewed_at, hr_review_note,
    check_in_log_id, check_out_log_id, odoo_attendance_id, odoo_synced_at, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO NOTHING`;

  const statements: Array<{ sql: string; params: any[] }> = [];
  const logLinks: Array<{ shiftId: string; logIds: string[] }> = [];
  const nowIso = new Date().toISOString();

  for (const session of sessions) {
    const emp = empById.get(session.employeeId) || {
      id: session.employeeId,
      name: session.employeeName,
      department: session.department,
      shift_start: '08:00',
      shift_end: '20:00',
    };

    const refIso = session.checkInLog?.timestamp || session.checkOutLog?.timestamp || nowIso;
    const refDate = new Date(refIso);
    const validRefDate = Number.isNaN(refDate.getTime()) ? new Date() : refDate;
    const preferredDateKey = String(
      session.checkInLog?.shift_date_key ||
        session.checkInLog?.date_key ||
        session.checkOutLog?.shift_date_key ||
        session.checkOutLog?.date_key ||
        ''
    ).trim();

    const win = resolveBackfillScheduledWindow(emp, validRefDate, preferredDateKey);
    const schedStartMs = win.scheduledStartUtc.getTime();
    const schedEndMs = win.scheduledEndUtc.getTime();

    const checkInIso = session.checkInLog?.timestamp ? String(session.checkInLog.timestamp) : '';
    const checkInMs = checkInIso ? new Date(checkInIso).getTime() : NaN;

    let checkOutIso = session.checkOutLog?.timestamp ? String(session.checkOutLog.timestamp) : '';
    let autoClosed = session.autoClosed;
    let autoCloseReason = session.autoCloseReason;
    let needsHrReview = session.needsHrReview;

    if (!checkOutIso && autoClosed) {
      checkOutIso = win.scheduledEndUtc.toISOString();
    } else if (!checkOutIso && !autoClosed) {
      const autoCloseDeadlineMs = schedEndMs + autoCheckoutGraceMinutes * 60000;
      if (nowMs > autoCloseDeadlineMs) {
        autoClosed = true;
        autoCloseReason = 'backfill_overdue_auto_checkout';
        needsHrReview = true;
        checkOutIso = win.scheduledEndUtc.toISOString();
      }
    }

    const checkOutMs = checkOutIso ? new Date(checkOutIso).getTime() : NaN;

    let lateMinutes = 0;
    let earlyArrivalMinutes = 0;
    if (Number.isFinite(checkInMs)) {
      const arrivalDiffMin = Math.round((checkInMs - schedStartMs) / 60000);
      if (arrivalDiffMin > lateGraceMinutes) {
        lateMinutes = arrivalDiffMin;
      } else if (arrivalDiffMin < -earlyArrivalMin) {
        earlyArrivalMinutes = Math.min(60, Math.abs(arrivalDiffMin));
      }
    }

    let earlyLeaveMinutes = 0;
    let overtimeMinutes = 0;
    let netWorkedMinutes = 0;
    if (Number.isFinite(checkInMs) && Number.isFinite(checkOutMs) && checkOutMs >= checkInMs) {
      const grossMinutes = Math.round((checkOutMs - checkInMs) / 60000);
      netWorkedMinutes = Math.max(0, grossMinutes - session.totalBreakMinutes);

      if (!autoClosed) {
        const leaveDiffMin = Math.round((checkOutMs - schedEndMs) / 60000);
        if (leaveDiffMin < -earlyLeaveMin) {
          earlyLeaveMinutes = Math.abs(leaveDiffMin);
        } else if (leaveDiffMin >= overtimeMin) {
          overtimeMinutes = leaveDiffMin;
        }
      }
    }

    const status = checkOutIso ? (autoClosed ? 'auto_closed' : 'closed') : 'open';
    const punctualityStatus = autoClosed
      ? 'auto_closed'
      : lateMinutes > 0
      ? 'late'
      : earlyArrivalMinutes > 0
      ? 'early'
      : 'on_time';

    const seedKey = `${session.employeeId}:${session.checkInLog?.id || session.checkOutLog?.id}`;
    const shiftId = deterministicShiftId(seedKey);

    statements.push({
      sql: insertSql,
      params: [
        shiftId,
        session.branchId || V5_DEFAULT_BRANCH_ID,
        session.employeeId,
        session.employeeName,
        session.department,
        win.shiftDateKey,
        win.shiftMode,
        win.scheduledStartUtc.toISOString(),
        win.scheduledEndUtc.toISOString(),
        win.scheduledDurationMinutes,
        checkInIso,
        checkOutIso,
        status,
        punctualityStatus,
        lateMinutes,
        earlyArrivalMinutes,
        earlyLeaveMinutes,
        overtimeMinutes,
        session.totalBreakMinutes,
        netWorkedMinutes,
        autoClosed ? 1 : 0,
        autoCloseReason,
        needsHrReview ? 1 : 0,
        '',
        '',
        '',
        session.checkInLog?.id ? String(session.checkInLog.id) : '',
        session.checkOutLog?.id ? String(session.checkOutLog.id) : '',
        null,
        '',
        checkInIso || checkOutIso || nowIso,
        nowIso,
      ],
    });

    if (session.logIds.length > 0) {
      logLinks.push({ shiftId, logIds: session.logIds });
    }
  }

  // Execute inserts in chunks of 50 to avoid large batch payloads
  const CHUNK_SIZE = 50;
  for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
    const chunk = statements.slice(i, i + CHUNK_SIZE);
    if (dbAdapter.executeBatch) {
      await dbAdapter.executeBatch(chunk);
    } else {
      for (const st of chunk) {
        await dbAdapter.execute(st.sql, st.params);
      }
    }
  }

  // Link attendance_logs.shift_id if column exists
  let logsLinked = 0;
  const canLinkLogs = Boolean(dbAdapter.schemaCaps?.attendanceLogsV5 || dbAdapter.sqliteDb);
  if (canLinkLogs && logLinks.length > 0) {
    const linkStmts: Array<{ sql: string; params: any[] }> = [];
    for (const { shiftId, logIds } of logLinks) {
      const placeholders = logIds.map(() => '?').join(', ');
      linkStmts.push({
        sql: `UPDATE attendance_logs SET shift_id = ? WHERE id IN (${placeholders}) AND (shift_id IS NULL OR shift_id = '')`,
        params: [shiftId, ...logIds],
      });
      logsLinked += logIds.length;
    }
    for (let i = 0; i < linkStmts.length; i += CHUNK_SIZE) {
      const chunk = linkStmts.slice(i, i + CHUNK_SIZE);
      try {
        if (dbAdapter.executeBatch) {
          await dbAdapter.executeBatch(chunk);
        } else {
          for (const st of chunk) {
            await dbAdapter.execute(st.sql, st.params);
          }
        }
      } catch {
        logsLinked = 0;
        break;
      }
    }
  }

  await upsertSettingSafe(dbAdapter, 'migration_attendance_shifts_v5', 'done');

  return {
    skipped: false,
    shiftsCreated: statements.length,
    logsLinked,
  };
}
