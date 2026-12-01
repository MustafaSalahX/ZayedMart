import type { V5DbAdapter } from './schema-v5';

export const V6_TABLE_NAMES = [
  'attendance_absences',
  'chef_prep_tasks',
  'chef_kitchen_logs',
  'customer_service_tickets',
] as const;

export type V6TableName = (typeof V6_TABLE_NAMES)[number];

/**
 * Builds V6 DDL statements using only CREATE TABLE IF NOT EXISTS and
 * CREATE INDEX IF NOT EXISTS so they execute cleanly across local SQLite,
 * direct PostgreSQL, and Supabase Cloud RPC (zayed_rpc_exec).
 */
function buildV6DdlStatements(floatType: 'REAL' | 'DOUBLE PRECISION'): readonly string[] {
  return [
    `CREATE TABLE IF NOT EXISTS attendance_absences (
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
    )`,
    `CREATE INDEX IF NOT EXISTS idx_attendance_absences_branch_date
      ON attendance_absences (branch_id, date_key)`,
    `CREATE INDEX IF NOT EXISTS idx_attendance_absences_emp_date
      ON attendance_absences (employee_id, date_key)`,
    `CREATE INDEX IF NOT EXISTS idx_attendance_absences_status_date
      ON attendance_absences (status, date_key)`,

    `CREATE TABLE IF NOT EXISTS chef_prep_tasks (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL DEFAULT 'main',
      date_key TEXT NOT NULL,
      station TEXT NOT NULL DEFAULT 'general',
      item_name TEXT NOT NULL,
      target_qty ${floatType} NOT NULL DEFAULT 1,
      done_qty ${floatType} NOT NULL DEFAULT 0,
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
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chef_prep_tasks_branch_date_status
      ON chef_prep_tasks (branch_id, date_key, status)`,
    `CREATE INDEX IF NOT EXISTS idx_chef_prep_tasks_source_ticket
      ON chef_prep_tasks (source_ticket_id)`,

    `CREATE TABLE IF NOT EXISTS chef_kitchen_logs (
      id TEXT PRIMARY KEY,
      branch_id TEXT NOT NULL DEFAULT 'main',
      date_key TEXT NOT NULL,
      log_type TEXT NOT NULL DEFAULT 'hygiene',
      title TEXT NOT NULL,
      item_name TEXT NOT NULL DEFAULT '',
      quantity ${floatType} NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT '',
      temperature_c TEXT NOT NULL DEFAULT '',
      expiry_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'ok',
      notes TEXT NOT NULL DEFAULT '',
      recorded_by_user_id TEXT NOT NULL DEFAULT '',
      recorded_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chef_kitchen_logs_branch_date_type
      ON chef_kitchen_logs (branch_id, date_key, log_type)`,

    `CREATE TABLE IF NOT EXISTS customer_service_tickets (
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
    )`,
    `CREATE INDEX IF NOT EXISTS idx_customer_service_tickets_branch_status_created
      ON customer_service_tickets (branch_id, status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_customer_service_tickets_date
      ON customer_service_tickets (date_key)`,
  ];
}

export const V6_SQLITE_DDL_STATEMENTS: readonly string[] = buildV6DdlStatements('REAL');

export const V6_POSTGRES_DDL_STATEMENTS: readonly string[] = buildV6DdlStatements('DOUBLE PRECISION');

async function executeStatements(
  dbAdapter: V5DbAdapter,
  statements: readonly string[]
): Promise<void> {
  if (dbAdapter.executeBatch) {
    await dbAdapter.executeBatch(statements.map((sql) => ({ sql })));
    return;
  }
  for (const stmt of statements) {
    await dbAdapter.execute(stmt);
  }
}

async function upsertV6Marker(dbAdapter: V5DbAdapter, key: string, value: string): Promise<void> {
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

/**
 * Ensures all ZayedMart 6.0 tables and indexes exist across local SQLite,
 * direct PostgreSQL (pgPool), and Supabase Cloud RPC Bridge.
 */
export async function ensureV6Schema(dbAdapter: V5DbAdapter): Promise<void> {
  const pgPool = dbAdapter.pgPool ?? null;
  const sqliteDb = dbAdapter.sqliteDb ?? null;
  const useSupabaseRpc = Boolean(dbAdapter.useSupabaseRpc);
  const storageMode = dbAdapter.storageMode;

  if (sqliteDb) {
    for (const stmt of V6_SQLITE_DDL_STATEMENTS) {
      try {
        sqliteDb.exec(stmt);
      } catch {
        // ignore non-fatal DDL errors
      }
    }
  }

  if (pgPool) {
    await executeStatements(dbAdapter, V6_POSTGRES_DDL_STATEMENTS);
    return;
  }

  if (useSupabaseRpc && storageMode === 'supabase_postgres') {
    try {
      const marker = await dbAdapter.queryOne<{ value: string }>(
        "SELECT value FROM settings WHERE key = 'migration_v6_tables'"
      );
      if (marker?.value !== 'done') {
        await executeStatements(dbAdapter, V6_POSTGRES_DDL_STATEMENTS);
        await upsertV6Marker(dbAdapter, 'migration_v6_tables', 'done').catch(() => {});
      }
    } catch {
      // Offline or transient RPC failure: fall back gracefully
    }
    return;
  }

  if (!sqliteDb) {
    for (const stmt of V6_SQLITE_DDL_STATEMENTS) {
      await dbAdapter.execute(stmt).catch(() => {});
    }
  }
}
