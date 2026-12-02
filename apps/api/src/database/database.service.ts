import { BadRequestException, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  ALL_PERMISSIONS,
  AttendancePolicyConfig,
  computeLateMinutes,
  computeShiftDurationHours,
  computeShiftMetrics,
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_TIMEZONE,
  evaluateNextCheckInAvailability,
  formatShiftDurationArabic,
  getLocalDateKey,
  getLocalTimeHMS,
  getPreviousDateKey,
  getSaturdayWeekStart,
  getWeekdayCodeFromDateKey,
  getZonedParts,
  inferDefaultRoleFromDepartment,
  inferScheduleTeam,
  isScheduleTeamGroup,
  isScheduleWeekday,
  isShiftOverdueForAutoCheckout,
  normalizeDigits,
  resolveEmployeeShiftConfig,
  resolveScheduledShiftWindow,
  ROLES_METADATA,
  ScheduleTeamGroup,
  ScheduleWeekday,
  ZAYED_SUPABASE_ANON_KEY,
  ZAYED_SUPABASE_URL,
} from '@zayed-mart/shared';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Pool, PoolClient } from 'pg';
import {
  decryptPasswordForAdmin,
  deterministicSaltHex,
  deterministicUuidFromSeed,
  encryptPasswordForAdmin,
  hashPin,
  signSessionToken,
  verifyPinHash,
  verifySignedTokenFormat,
} from '../common/crypto.util';
import { AuthContext } from '../common/decorators';
import { execSupabaseRpcBatch, execSupabaseRpcSql } from '../common/supabase-http.util';
import {
  backfillAttendanceShifts,
  ensureV5Schema,
  V5_ATTENDANCE_LOGS_COLUMNS,
  V5_DEFAULT_BRANCH_ID,
  V5_DDL_STATEMENTS,
  V5_EMPLOYEES_COLUMNS,
} from './schema-v5';
import { ensureV6Schema } from './schema-v6';

export const VALID_THEMES = new Set([
  'zayed-fresh',
  'classic',
  'minimal',
  'liquid-glass',
  'elegant',
  'modern',
]);

export const LEGACY_THEME_ALIAS_MAP: Record<string, string> = {
  nordic: 'minimal',
  'cyber-ops': 'modern',
  'desert-sand': 'elegant',
};

export function normalizeServerTheme(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const mapped = LEGACY_THEME_ALIAS_MAP[trimmed] || trimmed;
  return VALID_THEMES.has(mapped) ? mapped : null;
}

const LEGACY_FAKE_USER_IDS = [
  '34cfe3c6-ebd0-4a8a-82e8-5eec90d82753',
  'd5b46bc6-7133-478c-88e6-a7b5e1b234b1',
  'aced9496-4de6-4c96-8b77-d9c9c767b15b',
  'b72805fd-1bbc-46e4-be0b-6dfde9265fc8',
  'de78d971-c394-43da-bbbc-f192787c45d4',
];

const LEGACY_FAKE_EMPLOYEE_IDS = [
  '6c058b52-c494-4fcc-b611-055defd26ead',
  '7beb37db-3cd9-4eea-b151-4dcc89e3315f',
  'a8db792c-9fcf-4162-9291-a91d45b4794b',
  'c048a0b9-2597-4df7-b31f-b090310f54e8',
  'a02bccd7-e4ab-4177-97e2-ac876af930fa',
  '435d24f9-e1dd-4d37-9e35-80a1a81f76fd',
  '7a142940-8ce3-40bd-93aa-91d511914fc6',
  '35b9ad92-7402-49e0-8c1c-7a851d2bf883',
  'aecff9f9-9f1c-4a7a-841e-9a974be11889',
];

const SCHEDULE_DDL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS employee_dayoff_defaults (
    employee_id TEXT PRIMARY KEY,
    team_group TEXT NOT NULL CHECK (team_group IN ('cashiers', 'hall', 'security_cctv')),
    day_of_week TEXT NOT NULL CHECK (day_of_week IN ('sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri')),
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS weekly_dayoff_overrides (
    id TEXT PRIMARY KEY,
    week_start_date TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    team_group TEXT NOT NULL CHECK (team_group IN ('cashiers', 'hall', 'security_cctv')),
    day_of_week TEXT NOT NULL CHECK (day_of_week IN ('sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri')),
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'swap', 'move', 'revert')),
    swap_request_id TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    UNIQUE(week_start_date, employee_id)
  )`,
  `CREATE TABLE IF NOT EXISTS dayoff_swap_requests (
    id TEXT PRIMARY KEY,
    request_type TEXT NOT NULL DEFAULT 'swap' CHECK (request_type IN ('swap', 'move')),
    scope TEXT NOT NULL DEFAULT 'week' CHECK (scope IN ('week', 'permanent')),
    week_start_date TEXT NOT NULL,
    team_group TEXT NOT NULL CHECK (team_group IN ('cashiers', 'hall', 'security_cctv')),
    requester_employee_id TEXT NOT NULL,
    requester_from_day TEXT NOT NULL CHECK (requester_from_day IN ('sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri')),
    target_employee_id TEXT NOT NULL DEFAULT '',
    target_from_day TEXT NOT NULL CHECK (target_from_day IN ('sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri')),
    reason TEXT NOT NULL DEFAULT '',
    requester_approved INTEGER NOT NULL DEFAULT 0,
    requester_approved_at TEXT NOT NULL DEFAULT '',
    target_approved INTEGER NOT NULL DEFAULT 0,
    target_approved_at TEXT NOT NULL DEFAULT '',
    manager_approved INTEGER NOT NULL DEFAULT 0,
    manager_approved_by TEXT NOT NULL DEFAULT '',
    manager_approved_at TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending_peer' CHECK (status IN ('pending_requester', 'pending_peer', 'pending_manager', 'approved', 'rejected', 'cancelled', 'reverted')),
    rejection_reason TEXT NOT NULL DEFAULT '',
    created_by_user_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_dayoff_defaults_team ON employee_dayoff_defaults(team_group, day_of_week)`,
  `CREATE INDEX IF NOT EXISTS idx_dayoff_overrides_week_team ON weekly_dayoff_overrides(week_start_date, team_group)`,
  `CREATE INDEX IF NOT EXISTS idx_dayoff_overrides_emp ON weekly_dayoff_overrides(employee_id, week_start_date)`,
  `CREATE INDEX IF NOT EXISTS idx_dayoff_swaps_week_status ON dayoff_swap_requests(week_start_date, status)`,
  `CREATE INDEX IF NOT EXISTS idx_dayoff_swaps_requester_pending ON dayoff_swap_requests(requester_employee_id, week_start_date) WHERE status IN ('pending_requester', 'pending_peer', 'pending_manager')`,
  `CREATE INDEX IF NOT EXISTS idx_dayoff_swaps_target_pending ON dayoff_swap_requests(target_employee_id, week_start_date) WHERE status IN ('pending_requester', 'pending_peer', 'pending_manager')`,
];

const PROFILE_AVATARS_DDL_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS profile_avatars (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    avatar_url TEXT DEFAULT '',
    avatar_preset TEXT DEFAULT '',
    avatar_color TEXT DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (entity_type, entity_id)
  )`,
];

export interface ScheduleSettings {
  swapRequiresManagerApproval: boolean;
  minOnDuty: {
    cashiers: number;
    hall: number;
    security_cctv: number;
  };
}

export interface EffectiveScheduleEmployee {
  [key: string]: any;
  team_group: ScheduleTeamGroup;
  default_day_of_week: ScheduleWeekday | null;
  effective_day_of_week: ScheduleWeekday | null;
  is_override: boolean;
  override_source: string | null;
  swap_request_id: string | null;
}

export interface SchemaCapabilities {
  systemUsersRoleProfiles: boolean;
  rolePoliciesAvatars: boolean;
  employeesAvatars: boolean;
  attendanceCctvMeta: boolean;
  walkiePresenceAvatar: boolean;
  employeesV5: boolean;
  attendanceLogsV5: boolean;
}

function convertPlaceholdersToPg(sql: string): string {
  let idx = 0;
  let inSingleQuote = false;
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      idx += 1;
      out += `$${idx}`;
    } else {
      out += ch;
    }
  }
  return out;
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private pgPool: Pool | null = null;
  private sqliteDb: DatabaseSync | null = null;
  private useSupabaseRpc = false;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private cachedSessionSecret = '';
  private profileAvatarsRemoteReady = false;
  private profileAvatarsSqliteReady = false;
  private readonly authCache = new Map<string, { auth: AuthContext; expiresAt: number }>();
  private readonly decryptedPinCache = new Map<string, string>();
  private readonly lastSweepByBranch = new Map<string, number>();
  private readonly sweepInFlight = new Map<
    string,
    Promise<{ sweptCount: number; closedShiftIds: string[] }>
  >();

  public storageMode: 'supabase_postgres' | 'sqlite_local';
  public readonly dbBootId: string = crypto.randomUUID();
  public readonly isServerless: boolean;
  public mutationSeq = 0;
  public lastMutationAt: string = new Date().toISOString();
  public schemaCaps: SchemaCapabilities = {
    systemUsersRoleProfiles: true,
    rolePoliciesAvatars: true,
    employeesAvatars: true,
    attendanceCctvMeta: true,
    walkiePresenceAvatar: true,
    employeesV5: true,
    attendanceLogsV5: true,
  };

  public get hasPendingSchemaMigration(): boolean {
    return !(
      this.schemaCaps.systemUsersRoleProfiles &&
      this.schemaCaps.rolePoliciesAvatars &&
      this.schemaCaps.employeesAvatars &&
      this.schemaCaps.attendanceCctvMeta &&
      this.schemaCaps.walkiePresenceAvatar &&
      this.schemaCaps.employeesV5 &&
      this.schemaCaps.attendanceLogsV5
    );
  }

  public get needsProfileAvatarFallback(): boolean {
    return !(
      this.schemaCaps.systemUsersRoleProfiles &&
      this.schemaCaps.rolePoliciesAvatars &&
      this.schemaCaps.employeesAvatars
    );
  }

  constructor() {
    this.isServerless = Boolean(
      process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
    );

    const testDbPath = (process.env.ZAYED_TEST_DB_PATH || '').trim();
    const forceLocalSqlite = process.env.ZAYED_FORCE_LOCAL_SQLITE === 'true';
    const pgUrl =
      testDbPath || forceLocalSqlite
        ? ''
        : (
            process.env.DATABASE_URL ||
            process.env.POSTGRES_URL ||
            process.env.POSTGRES_PRISMA_URL ||
            process.env.POSTGRES_URL_NON_POOLING ||
            ''
          ).trim();

    if (pgUrl) {
      this.storageMode = 'supabase_postgres';
      // Strip sslmode from query string if present so explicit ssl object controls TLS cleanly
      const cleanPgUrl = pgUrl.replace(/([?&])sslmode=[^&]+(&?)/i, (_m, p1, p2) =>
        p2 ? p1 : ''
      );
      this.pgPool = new Pool({
        connectionString: cleanPgUrl,
        max: this.isServerless ? 3 : 10,
        idleTimeoutMillis: 20000,
        connectionTimeoutMillis: 10000,
        ssl:
          cleanPgUrl.includes('localhost') || cleanPgUrl.includes('127.0.0.1')
            ? undefined
            : { rejectUnauthorized: false },
      });
    } else if (!testDbPath && !forceLocalSqlite) {
      // Automatic Cloud PostgreSQL via Supabase HTTPS RPC Bridge (works on Vercel & Local PC with zero extra env config!)
      this.useSupabaseRpc = true;
      this.storageMode = 'supabase_postgres';
    } else {
      this.storageMode = 'sqlite_local';
    }

    // Always initialize local SQLite either as primary (in test/offline mode) or as local LAN fallback
    if (!this.pgPool) {
      const sqlitePath = testDbPath || this.resolveDefaultSqlitePath();
      this.sqliteDb = new DatabaseSync(sqlitePath);
      if (sqlitePath !== ':memory:') {
        try {
          this.sqliteDb.exec(
            this.isServerless ? 'PRAGMA journal_mode = DELETE;' : 'PRAGMA journal_mode = WAL;'
          );
        } catch {
          // ignore
        }
      }
      this.sqliteDb.exec('PRAGMA foreign_keys = OFF;');
    }
  }

  private resolveDefaultSqlitePath(): string {
    if (!this.isServerless) {
      try {
        const repoRoot = path.resolve(__dirname, '../../../..');
        const dataDir = path.join(repoRoot, 'data');
        fs.mkdirSync(dataDir, { recursive: true });
        return path.join(dataDir, 'zayed_mart.db');
      } catch {
        // fallback below
      }
    }
    const tmpDir = path.join(os.tmpdir(), 'zayed-mart-data');
    fs.mkdirSync(tmpDir, { recursive: true });
    return path.join(tmpDir, 'zayed_mart.db');
  }

  async onModuleInit(): Promise<void> {
    await this.ensureInitialized();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end().catch(() => {});
      this.pgPool = null;
    }
    if (this.sqliteDb) {
      try {
        this.sqliteDb.close();
      } catch {
        // ignore
      }
      this.sqliteDb = null;
    }
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.bootstrapSchemaAndDefaults().finally(() => {
      this.initialized = true;
    });
    return this.initPromise;
  }

  public invalidateAuthCache(): void {
    this.authCache.clear();
    this.decryptedPinCache.clear();
  }

  private decryptPinCached(userId: string, pinCipher: string, secretHex: string): string {
    if (!pinCipher) return '';
    const cacheKey = `${userId}:${pinCipher}`;
    const cached = this.decryptedPinCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const decrypted = decryptPasswordForAdmin(pinCipher, secretHex) || '';
    if (this.decryptedPinCache.size > 500) {
      this.decryptedPinCache.clear();
    }
    this.decryptedPinCache.set(cacheKey, decrypted);
    return decrypted;
  }

  async getSyncDigest(dateKey?: string): Promise<{
    dbBootId: string;
    cacheEpoch: string;
    mutationSeq: number;
    lastMutationAt: string;
    digest: string;
    storageMode: string;
    serverTime: string;
  }> {
    const targetDate =
      dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : getLocalDateKey();
    const row = await this.queryOne<any>(
      `SELECT
        (SELECT value FROM settings WHERE key = 'cache_epoch') AS epoch,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(timestamp), '') FROM attendance_logs WHERE date_key = ? OR shift_date_key = ?) AS att,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM shortages WHERE status IN ('open', 'ordered') OR date_key = ?) AS sht,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(arrival_time), '') || ':' || COALESCE(MAX(departure_time), '') FROM truck_logs WHERE status = 'unloading' OR date_key = ?) AS trk,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(timestamp), '') || ':' || COALESCE(MAX(resolved_at), '') FROM notes WHERE is_open_handover = 1 OR date_key = ?) AS nts,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(timestamp), '') FROM team_messages) AS msg,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(timestamp), '') || ':' || COALESCE(SUM(acknowledged), 0) FROM shift_handovers) AS hnd,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM employee_dayoff_defaults) AS do_def,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM weekly_dayoff_overrides) AS do_ovr,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM dayoff_swap_requests) AS do_swp,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM system_users) AS usr,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM role_policies) AS rp,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM attendance_requests) AS att_req,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM attendance_shifts) AS att_shf,
        (SELECT COUNT(*) || ':' || COALESCE(MAX(updated_at), '') FROM custom_roles) AS c_roles`,
      [targetDate, targetDate, targetDate, targetDate, targetDate]
    );
    const cacheEpoch = String(row?.epoch || '2026-11-06-clean-v2');
    const digest = [
      this.dbBootId,
      cacheEpoch,
      targetDate,
      row?.att || '',
      row?.sht || '',
      row?.trk || '',
      row?.nts || '',
      row?.msg || '',
      row?.hnd || '',
      row?.do_def || '',
      row?.do_ovr || '',
      row?.do_swp || '',
      row?.usr || '',
      row?.rp || '',
      row?.att_req || '',
      row?.att_shf || '',
      row?.c_roles || '',
    ].join('|');

    return {
      dbBootId: this.dbBootId,
      cacheEpoch,
      mutationSeq: this.mutationSeq,
      lastMutationAt: this.lastMutationAt,
      digest,
      storageMode: this.storageMode,
      serverTime: new Date().toISOString(),
    };
  }

  private invalidateCachesForSql(sql: string): void {
    const upper = sql.toUpperCase();
    if (
      upper.includes('SYSTEM_USERS') ||
      upper.includes('USER_SESSIONS') ||
      upper.includes('ROLE_POLICIES') ||
      upper.includes('SETTINGS')
    ) {
      this.authCache.clear();
      if (upper.includes('SYSTEM_USERS') || upper.includes('SETTINGS')) {
        this.decryptedPinCache.clear();
      }
    }
  }

  private normalizeSqliteParams(params: any[] = []): any[] {
    return (params || []).map((p) => {
      if (p === undefined) return null;
      if (typeof p === 'boolean') return p ? 1 : 0;
      return p;
    });
  }

  async queryAll<T = any>(sql: string, params: any[] = [], client?: PoolClient): Promise<T[]> {
    if (this.pgPool) {
      const pgSql = convertPlaceholdersToPg(sql);
      const runner = client || this.pgPool;
      const res = await runner.query(pgSql, params);
      return res.rows as T[];
    }
    if (this.useSupabaseRpc) {
      try {
        const res = await execSupabaseRpcSql<T>(sql, params);
        this.storageMode = 'supabase_postgres';
        return res.rows;
      } catch (err) {
        if (!this.isServerless && this.sqliteDb) {
          this.storageMode = 'sqlite_local';
          const stmt = this.sqliteDb.prepare(sql);
          return stmt.all(...params) as T[];
        }
        throw err;
      }
    }
    const stmt = this.sqliteDb!.prepare(sql);
    return stmt.all(...params) as T[];
  }

  async queryOne<T = any>(
    sql: string,
    params: any[] = [],
    client?: PoolClient
  ): Promise<T | null> {
    const rows = await this.queryAll<T>(sql, params, client);
    return rows.length > 0 ? rows[0] : null;
  }

  async execute(
    sql: string,
    params: any[] = [],
    client?: PoolClient
  ): Promise<{ changes: number }> {
    this.mutationSeq += 1;
    this.lastMutationAt = new Date().toISOString();
    this.invalidateCachesForSql(sql);

    if (this.pgPool) {
      const pgSql = convertPlaceholdersToPg(sql);
      const runner = client || this.pgPool;
      const res = await runner.query(pgSql, params);
      return { changes: res.rowCount || 0 };
    }
    if (this.useSupabaseRpc) {
      try {
        const res = await execSupabaseRpcSql(sql, params);
        this.storageMode = 'supabase_postgres';
        if (!this.isServerless && this.sqliteDb) {
          try {
            this.sqliteDb.prepare(sql).run(...params);
          } catch {
            // Best-effort local SQLite mirror
          }
        }
        return { changes: res.changes };
      } catch (err) {
        if (!this.isServerless && this.sqliteDb) {
          this.storageMode = 'sqlite_local';
          const info = this.sqliteDb.prepare(sql).run(...params);
          return { changes: Number(info.changes || 0) };
        }
        throw err;
      }
    }
    const stmt = this.sqliteDb!.prepare(sql);
    const info = stmt.run(...params);
    return { changes: Number(info.changes || 0) };
  }

  async withTransaction<T>(fn: (client?: PoolClient) => Promise<T>): Promise<T> {
    if (this.pgPool) {
      const client = await this.pgPool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    if (this.useSupabaseRpc) {
      return await fn(undefined);
    }

    this.sqliteDb!.exec('BEGIN TRANSACTION');
    try {
      const result = await fn(undefined);
      this.sqliteDb!.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.sqliteDb!.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  /**
   * Executes multiple SQL statements atomically across all 3 storage modes:
   * Supabase RPC batch (single PL/pgSQL transaction), direct PG pool, or local SQLite.
   */
  async executeBatch(statements: Array<{ sql: string; params?: any[] }>): Promise<void> {
    if (!statements || statements.length === 0) return;
    this.mutationSeq += 1;
    this.lastMutationAt = new Date().toISOString();
    for (const stmt of statements) {
      this.invalidateCachesForSql(stmt.sql);
    }

    if (this.pgPool) {
      await this.withTransaction(async (client) => {
        for (const stmt of statements) {
          const pgSql = convertPlaceholdersToPg(stmt.sql);
          await client!.query(pgSql, stmt.params || []);
        }
      });
      return;
    }

    if (this.useSupabaseRpc) {
      try {
        await execSupabaseRpcBatch(statements);
        this.storageMode = 'supabase_postgres';
        if (!this.isServerless && this.sqliteDb) {
          this.sqliteDb.exec('BEGIN TRANSACTION');
          try {
            for (const stmt of statements) {
              this.sqliteDb
                .prepare(stmt.sql)
                .run(...this.normalizeSqliteParams(stmt.params || []));
            }
            this.sqliteDb.exec('COMMIT');
          } catch {
            try {
              this.sqliteDb.exec('ROLLBACK');
            } catch {
              // ignore
            }
          }
        }
        return;
      } catch (err) {
        if (!this.isServerless && this.sqliteDb) {
          this.storageMode = 'sqlite_local';
          this.sqliteDb.exec('BEGIN TRANSACTION');
          try {
            for (const stmt of statements) {
              this.sqliteDb
                .prepare(stmt.sql)
                .run(...this.normalizeSqliteParams(stmt.params || []));
            }
            this.sqliteDb.exec('COMMIT');
            return;
          } catch (sqliteErr) {
            try {
              this.sqliteDb.exec('ROLLBACK');
            } catch {
              // ignore
            }
            throw sqliteErr;
          }
        }
        throw err;
      }
    }

    await this.withTransaction(async () => {
      for (const stmt of statements) {
        this.sqliteDb!
          .prepare(stmt.sql)
          .run(...this.normalizeSqliteParams(stmt.params || []));
      }
    });
  }

  private async bootstrapSchemaAndDefaults(): Promise<void> {
    const ddlStatements = [
      `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS system_users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL,
        pin_salt TEXT NOT NULL,
        pin_hash TEXT NOT NULL,
        pin_cipher TEXT DEFAULT '',
        avatar_color TEXT DEFAULT '#0B57D0',
        avatar_url TEXT DEFAULT '',
        avatar_preset TEXT DEFAULT '',
        preferences_json TEXT DEFAULT '{}',
        session_version INTEGER DEFAULT 1,
        password_changed_at TEXT DEFAULT '',
        username_changed_at TEXT DEFAULT '',
        is_active INTEGER DEFAULT 1,
        employee_id TEXT DEFAULT '',
        custom_permissions_json TEXT DEFAULT '[]',
        last_login_at TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS role_policies (
        role TEXT PRIMARY KEY,
        permissions_json TEXT NOT NULL,
        avatar_url TEXT DEFAULT '',
        avatar_preset TEXT DEFAULT '',
        avatar_color TEXT DEFAULT '',
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS user_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        ip_address TEXT DEFAULT '',
        user_agent TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked INTEGER DEFAULT 0
      )`,
      `CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT DEFAULT '',
        user_name TEXT NOT NULL,
        role TEXT DEFAULT '',
        action TEXT NOT NULL,
        details TEXT DEFAULT '',
        ip_address TEXT DEFAULT '',
        severity TEXT DEFAULT 'info',
        timestamp TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        emp_code TEXT DEFAULT '',
        name TEXT NOT NULL,
        department TEXT NOT NULL,
        role_title TEXT DEFAULT '',
        shift_start TEXT DEFAULT '08:00',
        shift_end TEXT DEFAULT '20:00',
        avatar_color TEXT DEFAULT '#0B57D0',
        avatar_url TEXT DEFAULT '',
        avatar_preset TEXT DEFAULT '',
        phone TEXT DEFAULT '',
        is_active INTEGER DEFAULT 1,
        system_role TEXT DEFAULT '',
        login_enabled INTEGER DEFAULT 1,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS attendance_logs (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        department TEXT NOT NULL,
        action_type TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        date_key TEXT NOT NULL,
        shift_date_key TEXT DEFAULT '',
        late_minutes INTEGER DEFAULT 0,
        allowed_break_minutes INTEGER DEFAULT 0,
        break_duration_minutes INTEGER DEFAULT 0,
        break_reason TEXT DEFAULT '',
        note TEXT DEFAULT '',
        proof_url TEXT DEFAULT '',
        recorded_by TEXT NOT NULL,
        verified_by_cctv INTEGER DEFAULT 0,
        verified_at TEXT DEFAULT '',
        verified_by TEXT DEFAULT '',
        cctv_status TEXT DEFAULT 'pending',
        cctv_observed_time TEXT DEFAULT '',
        cctv_note TEXT DEFAULT '',
        synced INTEGER DEFAULT 1
      )`,
      `CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        icon TEXT DEFAULT 'local_shipping',
        color TEXT DEFAULT '#0B57D0',
        has_pending_return INTEGER DEFAULT 0,
        pending_return_note TEXT DEFAULT '',
        phone TEXT DEFAULT '',
        is_active INTEGER DEFAULT 1,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS truck_logs (
        id TEXT PRIMARY KEY,
        supplier_id TEXT DEFAULT '',
        supplier_name TEXT NOT NULL,
        category TEXT NOT NULL,
        plate_or_driver TEXT DEFAULT '',
        status TEXT NOT NULL,
        arrival_time TEXT NOT NULL,
        departure_time TEXT DEFAULT '',
        duration_minutes INTEGER DEFAULT 0,
        date_key TEXT NOT NULL,
        delivery_condition TEXT DEFAULT 'pending',
        invoice_number TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        arrival_proof_url TEXT DEFAULT '',
        completion_proof_url TEXT DEFAULT '',
        recorded_by TEXT NOT NULL,
        verified_by_cctv INTEGER DEFAULT 0,
        synced INTEGER DEFAULT 1
      )`,
      `CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        location_tag TEXT NOT NULL,
        category_tag TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'normal',
        dvr_timestamp TEXT NOT NULL,
        content TEXT NOT NULL,
        proof_url TEXT DEFAULT '',
        recorded_by TEXT NOT NULL,
        is_open_handover INTEGER DEFAULT 0,
        resolved_by TEXT DEFAULT '',
        resolved_at TEXT DEFAULT '',
        timestamp TEXT NOT NULL,
        date_key TEXT NOT NULL,
        synced INTEGER DEFAULT 1
      )`,
      `CREATE TABLE IF NOT EXISTS shift_handovers (
        id TEXT PRIMARY KEY,
        from_operator TEXT NOT NULL,
        to_operator TEXT NOT NULL,
        shift_name TEXT NOT NULL,
        summary_note TEXT DEFAULT '',
        open_items_json TEXT DEFAULT '[]',
        open_trucks_count INTEGER DEFAULT 0,
        open_notes_count INTEGER DEFAULT 0,
        present_staff_count INTEGER DEFAULT 0,
        acknowledged INTEGER DEFAULT 0,
        acknowledged_at TEXT DEFAULT '',
        from_role TEXT DEFAULT '',
        target_role TEXT DEFAULT '',
        timestamp TEXT NOT NULL,
        date_key TEXT NOT NULL,
        synced INTEGER DEFAULT 1
      )`,
      `CREATE TABLE IF NOT EXISTS product_catalog (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'بقالة جافة',
        default_unit TEXT DEFAULT '',
        supplier_id TEXT DEFAULT '',
        usage_count INTEGER DEFAULT 1,
        is_active INTEGER DEFAULT 1,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS shortages (
        id TEXT PRIMARY KEY,
        product_id TEXT DEFAULT '',
        item_name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'بقالة جافة',
        requested_qty DOUBLE PRECISION DEFAULT NULL,
        unit TEXT DEFAULT '',
        urgency TEXT NOT NULL DEFAULT 'out_of_stock',
        status TEXT NOT NULL DEFAULT 'open',
        is_suggestion INTEGER DEFAULT 0,
        supplier_id TEXT DEFAULT '',
        supplier_name TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        recorded_by TEXT NOT NULL,
        recorded_by_role TEXT DEFAULT '',
        updated_by TEXT DEFAULT '',
        resolved_by TEXT DEFAULT '',
        resolved_at TEXT DEFAULT '',
        timestamp TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        date_key TEXT NOT NULL,
        synced INTEGER DEFAULT 1
      )`,
      `CREATE TABLE IF NOT EXISTS team_messages (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL DEFAULT 'general',
        sender_id TEXT DEFAULT '',
        sender_name TEXT NOT NULL,
        sender_role TEXT DEFAULT '',
        content TEXT NOT NULL,
        is_urgent INTEGER DEFAULT 0,
        is_pinned INTEGER DEFAULT 0,
        timestamp TEXT NOT NULL,
        date_key TEXT NOT NULL,
        synced INTEGER DEFAULT 1
      )`,
      `CREATE TABLE IF NOT EXISTS walkie_calls (
        id TEXT PRIMARY KEY,
        channel TEXT NOT NULL DEFAULT 'security',
        kind TEXT NOT NULL DEFAULT 'voice',
        sender_id TEXT DEFAULT '',
        sender_name TEXT NOT NULL,
        sender_role TEXT DEFAULT '',
        audio_data TEXT DEFAULT '',
        mime_type TEXT DEFAULT 'audio/webm',
        duration_sec DOUBLE PRECISION DEFAULT 0,
        is_emergency INTEGER DEFAULT 0,
        timestamp TEXT NOT NULL,
        date_key TEXT NOT NULL,
        synced INTEGER DEFAULT 1
      )`,
      `CREATE TABLE IF NOT EXISTS walkie_presence (
        presence_key TEXT PRIMARY KEY,
        peer_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL,
        role_label TEXT DEFAULT '',
        avatar_color TEXT DEFAULT '#146C2E',
        avatar_url TEXT DEFAULT '',
        channel TEXT NOT NULL DEFAULT 'security',
        status TEXT NOT NULL DEFAULT 'listening',
        live_on INTEGER DEFAULT 1,
        mic_mode TEXT DEFAULT 'vad',
        updated_at_ms BIGINT NOT NULL
      )`,
      ...SCHEDULE_DDL_STATEMENTS,
      ...PROFILE_AVATARS_DDL_STATEMENTS,
      ...V5_DDL_STATEMENTS,
    ];

    if (this.sqliteDb) {
      for (const stmt of ddlStatements) {
        try {
          this.sqliteDb.exec(stmt);
        } catch {
          // ignore
        }
      }
      this.profileAvatarsSqliteReady = true;
      if (process.env.ZAYED_SKIP_AUTO_SCHEMA_ALTER !== '1') {
        this.ensureCctvColumnsOnSqlite();
        this.ensureRoleProfilesColumnsOnSqlite();
      }
    }

    if (this.useSupabaseRpc || this.pgPool) {
      try {
        const rows = this.useSupabaseRpc
          ? (
              await execSupabaseRpcSql<{ key: string; value: string }>(
                "SELECT key, value FROM settings WHERE key IN ('session_hmac_secret', 'migration_rbac_walkie_v38', 'migration_schedule_tables_v41', 'migration_rbac_schedule_v41', 'migration_cctv_verify_v42', 'migration_rbac_attendance_strict_v42', 'migration_role_profiles_v43', 'migration_rbac_profile_self_v43', 'migration_profile_avatars_table_v44', 'migration_v5_tables', 'migration_rbac_v5', 'migration_attendance_shifts_v5', 'migration_v6_tables', 'migration_rbac_v6')"
              )
            ).rows
          : await this.queryAll<{ key: string; value: string }>(
              "SELECT key, value FROM settings WHERE key IN ('session_hmac_secret', 'migration_rbac_walkie_v38', 'migration_schedule_tables_v41', 'migration_rbac_schedule_v41', 'migration_cctv_verify_v42', 'migration_rbac_attendance_strict_v42', 'migration_role_profiles_v43', 'migration_rbac_profile_self_v43', 'migration_profile_avatars_table_v44', 'migration_v5_tables', 'migration_rbac_v5', 'migration_attendance_shifts_v5', 'migration_v6_tables', 'migration_rbac_v6')"
            );
        const secretRow = rows.find((r) => r.key === 'session_hmac_secret');
        if (secretRow?.value) {
          this.cachedSessionSecret = secretRow.value;
          this.storageMode = 'supabase_postgres';
          await this.refreshSchemaCapabilities();

          const scheduleTablesMigrated = rows.find(
            (r) => r.key === 'migration_schedule_tables_v41'
          );
          if (scheduleTablesMigrated?.value !== 'done') {
            try {
              await this.executeBatch(SCHEDULE_DDL_STATEMENTS.map((sql) => ({ sql })));
              await this.upsertSetting('migration_schedule_tables_v41', 'done');
            } catch {
              // ignore non-fatal DDL migration if already provisioned or offline
            }
          }
          const profileAvatarsMigrated = rows.find(
            (r) => r.key === 'migration_profile_avatars_table_v44'
          );
          if (profileAvatarsMigrated?.value !== 'done' || this.needsProfileAvatarFallback) {
            const ready = await this.ensureProfileAvatarsTable();
            if (ready && profileAvatarsMigrated?.value !== 'done') {
              await this.upsertSetting('migration_profile_avatars_table_v44', 'done').catch(() => {});
            }
          }
          const cctvMigrated = rows.find((r) => r.key === 'migration_cctv_verify_v42');
          if (cctvMigrated?.value !== 'done' || !this.schemaCaps.attendanceCctvMeta) {
            await this.ensureCctvVerifyV42Migration().catch(() => {});
          }
          const roleProfilesMigrated = rows.find((r) => r.key === 'migration_role_profiles_v43');
          if (
            roleProfilesMigrated?.value !== 'done' ||
            !this.schemaCaps.systemUsersRoleProfiles ||
            !this.schemaCaps.rolePoliciesAvatars ||
            !this.schemaCaps.employeesAvatars ||
            !this.schemaCaps.walkiePresenceAvatar
          ) {
            await this.ensureRoleProfilesV43Migration().catch(() => {});
          }
          const v5TablesMigrated = rows.find((r) => r.key === 'migration_v5_tables');
          if (
            v5TablesMigrated?.value !== 'done' ||
            !this.schemaCaps.employeesV5 ||
            !this.schemaCaps.attendanceLogsV5
          ) {
            await ensureV5Schema(this as any).catch(() => {});
          }
          const v6TablesMigrated = rows.find((r) => r.key === 'migration_v6_tables');
          if (v6TablesMigrated?.value !== 'done' || Boolean(this.sqliteDb) || Boolean(this.pgPool)) {
            await ensureV6Schema(this as any).catch(() => {});
          }
          const migratedWalkie = rows.find((r) => r.key === 'migration_rbac_walkie_v38');
          const migratedScheduleRbac = rows.find((r) => r.key === 'migration_rbac_schedule_v41');
          const migratedStrictAttendance = rows.find(
            (r) => r.key === 'migration_rbac_attendance_strict_v42'
          );
          const migratedProfileSelf = rows.find(
            (r) => r.key === 'migration_rbac_profile_self_v43'
          );
          const migratedRbacV5 = rows.find((r) => r.key === 'migration_rbac_v5');
          const migratedRbacV6 = rows.find((r) => r.key === 'migration_rbac_v6');
          if (
            migratedWalkie?.value !== 'done' ||
            migratedScheduleRbac?.value !== 'done' ||
            migratedStrictAttendance?.value !== 'done' ||
            migratedProfileSelf?.value !== 'done' ||
            migratedRbacV5?.value !== 'done' ||
            migratedRbacV6?.value !== 'done'
          ) {
            await this.ensureRolePoliciesUpToDate(new Date().toISOString()).catch(() => {});
          }
          const shiftsBackfilled = rows.find((r) => r.key === 'migration_attendance_shifts_v5');
          if (shiftsBackfilled?.value !== 'done') {
            await backfillAttendanceShifts(this as any).catch(() => {});
          }
          await this.refreshSchemaCapabilities();
          return;
        }
      } catch {
        if (this.useSupabaseRpc && !this.isServerless && this.sqliteDb) {
          this.storageMode = 'sqlite_local';
        }
      }
    }

    if (this.pgPool) {
      for (const stmt of ddlStatements) {
        await this.execute(stmt);
      }
    }

    await this.refreshSchemaCapabilities();

    const defaultSessionSecret = crypto
      .createHash('sha256')
      .update(process.env.SESSION_SECRET || 'zayed-mart-ops-default-session-secret-v3')
      .digest('hex');

    const envSupabaseUrl = (
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      ZAYED_SUPABASE_URL
    ).trim();
    const envSupabaseKey = (
      process.env.SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      ZAYED_SUPABASE_ANON_KEY
    ).trim();

    const defaultSettings: Record<string, string> = {
      store_name: 'زايد مارت',
      branch_name: 'الفرع الرئيسي',
      session_hmac_secret: defaultSessionSecret,
      max_break_minutes: '30',
      max_unload_minutes: '60',
      supabase_url: envSupabaseUrl,
      supabase_anon_key: envSupabaseKey,
      cloud_sync_enabled: 'true',
      last_cloud_sync: '',
      login_show_role_cards: 'true',
      password_min_length: '4',
      migration_schedule_tables_v41: 'done',
    };

    for (const [k, v] of Object.entries(defaultSettings)) {
      await this.execute(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING',
        [k, v]
      );
    }

    const nowIso = new Date().toISOString();
    await this.ensureCctvVerifyV42Migration();
    await this.ensureRoleProfilesV43Migration();
    await ensureV5Schema(this as any).catch(() => {});
    await ensureV6Schema(this as any).catch(() => {});
    await this.refreshSchemaCapabilities();
    await this.ensureRolePoliciesUpToDate(nowIso);
    await backfillAttendanceShifts(this as any).catch(() => {});

    // Ensure default Owner ('123') exists
    const ownerRow = await this.queryOne<{ id: string }>(
      "SELECT id FROM system_users WHERE role = 'owner' AND is_active = 1 LIMIT 1"
    );
    if (!ownerRow) {
      const secretHex = await this.getSessionSecret();
      const adminId = 'cabc0e04-6b8f-4f68-9d6f-8d824cfd0ae9';
      const saltHex = deterministicSaltHex(`role-user:${adminId}:123`);
      const { hashHex } = hashPin('123', saltHex);
      const cipher = encryptPasswordForAdmin('123', secretHex);
      await this.execute(
        `INSERT INTO system_users (
          id, username, display_name, role, pin_salt, pin_hash, pin_cipher, avatar_color, is_active, employee_id, custom_permissions_json, created_at, updated_at
        ) VALUES (?, 'admin', 'إدارة زايد مارت (Admin)', 'owner', ?, ?, ?, '#7627BB', 1, '', '[]', ?, ?)
        ON CONFLICT (id) DO NOTHING`,
        [adminId, saltHex, hashHex, cipher, nowIso, nowIso]
      );
    }

    // Ensure active employees have synced login accounts
    try {
      const activeEmployees = await this.queryAll('SELECT * FROM employees WHERE is_active = 1');
      for (const emp of activeEmployees) {
        await this.syncEmployeeLoginAccount(emp);
      }
    } catch {
      // ignore non-fatal startup sync
    }
  }

  public async refreshSchemaCapabilities(): Promise<SchemaCapabilities> {
    const hasAll = (set: Set<string> | undefined, cols: string[]): boolean => {
      if (!set) return false;
      return cols.every((c) => set.has(c));
    };

    try {
      const colsByTable = new Map<string, Set<string>>();
      if (this.pgPool || (this.useSupabaseRpc && this.storageMode === 'supabase_postgres')) {
        const sql =
          "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('system_users', 'role_policies', 'employees', 'attendance_logs', 'walkie_presence')";
        const rows = this.pgPool
          ? await this.queryAll<{ table_name: string; column_name: string }>(sql)
          : (await execSupabaseRpcSql<{ table_name: string; column_name: string }>(sql)).rows;
        for (const r of rows) {
          if (!colsByTable.has(r.table_name)) colsByTable.set(r.table_name, new Set());
          colsByTable.get(r.table_name)!.add(r.column_name);
        }
      } else if (this.sqliteDb) {
        for (const tbl of [
          'system_users',
          'role_policies',
          'employees',
          'attendance_logs',
          'walkie_presence',
        ]) {
          const info = this.sqliteDb.prepare(`PRAGMA table_info(${tbl})`).all() as Array<{
            name: string;
          }>;
          colsByTable.set(tbl, new Set(info.map((c) => c.name)));
        }
      } else {
        return this.schemaCaps;
      }

      if (colsByTable.size > 0) {
        this.schemaCaps = {
          systemUsersRoleProfiles: hasAll(colsByTable.get('system_users'), [
            'avatar_url',
            'avatar_preset',
            'preferences_json',
            'session_version',
            'password_changed_at',
            'username_changed_at',
          ]),
          rolePoliciesAvatars: hasAll(colsByTable.get('role_policies'), [
            'avatar_url',
            'avatar_preset',
            'avatar_color',
          ]),
          employeesAvatars: hasAll(colsByTable.get('employees'), ['avatar_url', 'avatar_preset']),
          attendanceCctvMeta: hasAll(colsByTable.get('attendance_logs'), [
            'verified_by',
            'cctv_status',
            'cctv_observed_time',
            'cctv_note',
          ]),
          walkiePresenceAvatar: hasAll(colsByTable.get('walkie_presence'), ['avatar_url']),
          employeesV5: hasAll(
            colsByTable.get('employees'),
            V5_EMPLOYEES_COLUMNS.map(([col]) => col)
          ),
          attendanceLogsV5: hasAll(
            colsByTable.get('attendance_logs'),
            V5_ATTENDANCE_LOGS_COLUMNS.map(([col]) => col)
          ),
        };
      }
    } catch {
      // Keep existing capabilities on transient introspection failure
    }
    return this.schemaCaps;
  }

  private ensureCctvColumnsOnSqlite(): void {
    if (!this.sqliteDb || process.env.ZAYED_SKIP_AUTO_SCHEMA_ALTER === '1') return;
    try {
      const cols = this.sqliteDb.prepare('PRAGMA table_info(attendance_logs)').all() as Array<{
        name: string;
      }>;
      const existing = new Set(cols.map((c) => c.name));
      const alterations: Array<[string, string]> = [
        ['verified_by', "TEXT DEFAULT ''"],
        ['cctv_status', "TEXT DEFAULT 'pending'"],
        ['cctv_observed_time', "TEXT DEFAULT ''"],
        ['cctv_note', "TEXT DEFAULT ''"],
      ];
      for (const [col, def] of alterations) {
        if (!existing.has(col)) {
          this.sqliteDb.exec(`ALTER TABLE attendance_logs ADD COLUMN ${col} ${def}`);
        }
      }
      this.sqliteDb.exec(
        "CREATE INDEX IF NOT EXISTS idx_attendance_logs_cctv_status ON attendance_logs (date_key, cctv_status) WHERE cctv_status <> 'confirmed'"
      );
    } catch {
      // ignore
    }
  }

  private async ensureCctvVerifyV42Migration(): Promise<void> {
    this.ensureCctvColumnsOnSqlite();

    const migratedRow = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_cctv_verify_v42'"
    );
    if (migratedRow?.value === 'done' && this.schemaCaps.attendanceCctvMeta) return;

    if (this.pgPool) {
      const pgStatements = [
        `ALTER TABLE attendance_logs
           ADD COLUMN IF NOT EXISTS verified_by TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS cctv_status TEXT DEFAULT 'pending',
           ADD COLUMN IF NOT EXISTS cctv_observed_time TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS cctv_note TEXT DEFAULT ''`,
        `UPDATE attendance_logs
         SET cctv_status = 'confirmed'
         WHERE verified_by_cctv = 1 AND COALESCE(cctv_status, 'pending') <> 'confirmed'`,
        `UPDATE attendance_logs
         SET cctv_status = 'pending'
         WHERE cctv_status IS NULL OR cctv_status = ''`,
        `CREATE INDEX IF NOT EXISTS idx_attendance_logs_cctv_status
         ON attendance_logs (date_key, cctv_status)
         WHERE cctv_status <> 'confirmed'`,
      ];
      for (const sql of pgStatements) {
        await this.execute(sql);
      }
      await this.refreshSchemaCapabilities();
      if (this.schemaCaps.attendanceCctvMeta) {
        await this.upsertSetting('migration_cctv_verify_v42', 'done');
      }
      return;
    }

    if (this.useSupabaseRpc && this.storageMode === 'supabase_postgres') {
      // NOTE: zayed_rpc_exec intentionally blocks ALTER TABLE DDL for security.
      // Only run backfill & index once columns exist on Supabase (via SQL migration).
      if (!this.schemaCaps.attendanceCctvMeta) {
        return;
      }
      const postAlterStatements = [
        `UPDATE attendance_logs
         SET cctv_status = 'confirmed'
         WHERE verified_by_cctv = 1 AND COALESCE(cctv_status, 'pending') <> 'confirmed'`,
        `UPDATE attendance_logs
         SET cctv_status = 'pending'
         WHERE cctv_status IS NULL OR cctv_status = ''`,
        `CREATE INDEX IF NOT EXISTS idx_attendance_logs_cctv_status
         ON attendance_logs (date_key, cctv_status)
         WHERE cctv_status <> 'confirmed'`,
      ];
      for (const sql of postAlterStatements) {
        await execSupabaseRpcSql(sql).catch(() => {});
      }
      await this.upsertSetting('migration_cctv_verify_v42', 'done');
      return;
    }

    if (this.schemaCaps.attendanceCctvMeta) {
      await this.execute(
        `UPDATE attendance_logs
         SET cctv_status = 'confirmed'
         WHERE verified_by_cctv = 1 AND COALESCE(cctv_status, 'pending') <> 'confirmed'`
      );
      await this.execute(
        `UPDATE attendance_logs
         SET cctv_status = 'pending'
         WHERE cctv_status IS NULL OR cctv_status = ''`
      );
      await this.execute(
        `CREATE INDEX IF NOT EXISTS idx_attendance_logs_cctv_status
         ON attendance_logs (date_key, cctv_status)
         WHERE cctv_status <> 'confirmed'`
      );
      await this.upsertSetting('migration_cctv_verify_v42', 'done');
    }
  }

  private ensureRoleProfilesColumnsOnSqlite(): void {
    if (!this.sqliteDb || process.env.ZAYED_SKIP_AUTO_SCHEMA_ALTER === '1') return;
    const ensureCols = (table: string, alterations: Array<[string, string]>) => {
      try {
        const cols = this.sqliteDb!.prepare(`PRAGMA table_info(${table})`).all() as Array<{
          name: string;
        }>;
        const existing = new Set(cols.map((c) => c.name));
        for (const [col, def] of alterations) {
          if (!existing.has(col)) {
            this.sqliteDb!.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
          }
        }
      } catch {
        // ignore
      }
    };

    ensureCols('system_users', [
      ['avatar_url', "TEXT DEFAULT ''"],
      ['avatar_preset', "TEXT DEFAULT ''"],
      ['preferences_json', "TEXT DEFAULT '{}'"],
      ['session_version', 'INTEGER DEFAULT 1'],
      ['password_changed_at', "TEXT DEFAULT ''"],
      ['username_changed_at', "TEXT DEFAULT ''"],
    ]);
    ensureCols('employees', [
      ['avatar_url', "TEXT DEFAULT ''"],
      ['avatar_preset', "TEXT DEFAULT ''"],
    ]);
    ensureCols('role_policies', [
      ['avatar_url', "TEXT DEFAULT ''"],
      ['avatar_preset', "TEXT DEFAULT ''"],
      ['avatar_color', "TEXT DEFAULT ''"],
    ]);
    ensureCols('walkie_presence', [['avatar_url', "TEXT DEFAULT ''"]]);

    try {
      this.sqliteDb.exec(
        "UPDATE system_users SET username = LOWER(TRIM(username)) WHERE username <> LOWER(TRIM(username))"
      );
      this.sqliteDb.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_system_users_username_lower ON system_users (LOWER(username))'
      );
    } catch {
      // ignore if duplicate legacy username prevents index creation
    }
  }

  private async ensureRoleProfilesV43Migration(): Promise<void> {
    this.ensureRoleProfilesColumnsOnSqlite();

    const allRoleProfileColsReady =
      this.schemaCaps.systemUsersRoleProfiles &&
      this.schemaCaps.rolePoliciesAvatars &&
      this.schemaCaps.employeesAvatars &&
      this.schemaCaps.walkiePresenceAvatar;

    const migratedRow = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_role_profiles_v43'"
    );
    if (migratedRow?.value === 'done' && allRoleProfileColsReady) return;

    await this.execute(
      `INSERT INTO settings (key, value) VALUES ('login_show_role_cards', 'true') ON CONFLICT (key) DO NOTHING`
    ).catch(() => {});
    await this.execute(
      `INSERT INTO settings (key, value) VALUES ('password_min_length', '4') ON CONFLICT (key) DO NOTHING`
    ).catch(() => {});

    if (this.pgPool) {
      const pgStatements = [
        `ALTER TABLE system_users
           ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS avatar_preset TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS preferences_json TEXT DEFAULT '{}',
           ADD COLUMN IF NOT EXISTS session_version INTEGER DEFAULT 1,
           ADD COLUMN IF NOT EXISTS password_changed_at TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS username_changed_at TEXT DEFAULT ''`,
        `ALTER TABLE employees
           ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS avatar_preset TEXT DEFAULT ''`,
        `ALTER TABLE role_policies
           ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS avatar_preset TEXT DEFAULT '',
           ADD COLUMN IF NOT EXISTS avatar_color TEXT DEFAULT ''`,
        `ALTER TABLE walkie_presence
           ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT ''`,
        `UPDATE system_users
         SET avatar_url = COALESCE(avatar_url, ''),
             avatar_preset = COALESCE(avatar_preset, ''),
             preferences_json = COALESCE(NULLIF(preferences_json, ''), '{}'),
             session_version = COALESCE(session_version, 1),
             password_changed_at = COALESCE(password_changed_at, ''),
             username_changed_at = COALESCE(username_changed_at, ''),
             username = LOWER(TRIM(username))`,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_system_users_username_lower
         ON system_users (LOWER(username))`,
      ];
      for (const sql of pgStatements) {
        try {
          await this.execute(sql);
        } catch {
          // ignore non-fatal DDL if already applied
        }
      }
      await this.refreshSchemaCapabilities();
      if (
        this.schemaCaps.systemUsersRoleProfiles &&
        this.schemaCaps.rolePoliciesAvatars &&
        this.schemaCaps.employeesAvatars &&
        this.schemaCaps.walkiePresenceAvatar
      ) {
        await this.upsertSetting('migration_role_profiles_v43', 'done');
      }
      return;
    }

    if (this.useSupabaseRpc && this.storageMode === 'supabase_postgres') {
      // NOTE: zayed_rpc_exec intentionally forbids ALTER TABLE.
      // Never mark v43 done unless the columns actually exist in information_schema.
      if (!allRoleProfileColsReady) {
        return;
      }
      await execSupabaseRpcSql(
        `UPDATE system_users
         SET avatar_url = COALESCE(avatar_url, ''),
             avatar_preset = COALESCE(avatar_preset, ''),
             preferences_json = COALESCE(NULLIF(preferences_json, ''), '{}'),
             session_version = COALESCE(session_version, 1),
             password_changed_at = COALESCE(password_changed_at, ''),
             username_changed_at = COALESCE(username_changed_at, ''),
             username = LOWER(TRIM(username))`
      ).catch(() => {});
      await execSupabaseRpcSql(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_system_users_username_lower
         ON system_users (LOWER(username))`
      ).catch(() => {});
      await this.upsertSetting('migration_role_profiles_v43', 'done');
      return;
    }

    if (allRoleProfileColsReady) {
      await this.upsertSetting('migration_role_profiles_v43', 'done');
    }
  }

  private async mergeRolePolicyPermissions(
    additions: Record<string, string[]>,
    nowIso: string
  ): Promise<void> {
    for (const [roleId, extraPerms] of Object.entries(additions)) {
      const row = await this.queryOne<{ permissions_json: string }>(
        'SELECT permissions_json FROM role_policies WHERE role = ?',
        [roleId]
      );
      if (row?.permissions_json) {
        try {
          const parsed = JSON.parse(row.permissions_json);
          if (Array.isArray(parsed)) {
            const merged = Array.from(new Set([...parsed, ...extraPerms]));
            await this.execute(
              'UPDATE role_policies SET permissions_json = ?, updated_at = ? WHERE role = ?',
              [JSON.stringify(merged), nowIso, roleId]
            );
          }
        } catch {
          // ignore
        }
      }
    }
  }

  private async stripRolePolicyPermissions(
    removals: Record<string, string[]>,
    nowIso: string
  ): Promise<void> {
    for (const [roleId, removePerms] of Object.entries(removals)) {
      const removeSet = new Set(removePerms);
      const row = await this.queryOne<{ permissions_json: string }>(
        'SELECT permissions_json FROM role_policies WHERE role = ?',
        [roleId]
      );
      if (row?.permissions_json) {
        try {
          const parsed = JSON.parse(row.permissions_json);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter((p) => !removeSet.has(p));
            if (filtered.length !== parsed.length) {
              await this.execute(
                'UPDATE role_policies SET permissions_json = ?, updated_at = ? WHERE role = ?',
                [JSON.stringify(filtered), nowIso, roleId]
              );
            }
          }
        } catch {
          // ignore
        }
      }
    }
  }

  private async ensureRolePoliciesUpToDate(nowIso: string): Promise<void> {
    const roleEntries = Object.entries(DEFAULT_ROLE_PERMISSIONS);
    if (roleEntries.length > 0) {
      const placeholders = roleEntries.map(() => '(?, ?, ?)').join(', ');
      const params: string[] = [];
      for (const [role, perms] of roleEntries) {
        params.push(role, JSON.stringify(perms), nowIso);
      }
      await this.execute(
        `INSERT INTO role_policies (role, permissions_json, updated_at) VALUES ${placeholders} ON CONFLICT (role) DO NOTHING`,
        params
      );
    }

    const migratedV38 = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_rbac_walkie_v38'"
    );
    if (!migratedV38?.value) {
      await this.mergeRolePolicyPermissions(
        {
          manager: ['attendance:self', 'walkie:use', 'walkie:all_channels', 'profile:view', 'chat:read', 'chat:write'],
          supervisor: ['attendance:self', 'walkie:use', 'walkie:all_channels', 'profile:view', 'chat:read', 'chat:write'],
          cctv: ['attendance:self', 'walkie:use', 'walkie:all_channels', 'profile:view', 'chat:read', 'chat:write'],
          security: ['attendance:self', 'walkie:use', 'walkie:all_channels', 'shortages:read', 'notes:read', 'notes:write', 'profile:view', 'chat:read', 'chat:write'],
          cashier: [
            'attendance:self',
            'attendance:read',
            'shortages:read',
            'shortages:write',
            'notes:read',
            'notes:write',
            'handover:manage',
            'chat:read',
            'chat:write',
            'walkie:use',
            'profile:view',
          ],
          hall: [
            'attendance:self',
            'shortages:read',
            'shortages:write',
            'notes:read',
            'notes:write',
            'handover:manage',
            'chat:read',
            'chat:write',
            'walkie:use',
            'profile:view',
          ],
          warehouse: ['attendance:self', 'walkie:use', 'profile:view', 'chat:read', 'chat:write'],
          delivery: ['attendance:self', 'walkie:use', 'profile:view', 'chat:read', 'chat:write'],
        },
        nowIso
      );
      await this.upsertSetting('migration_rbac_walkie_v38', 'done');
    }

    const migratedScheduleV41 = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_rbac_schedule_v41'"
    );
    if (!migratedScheduleV41?.value) {
      await this.mergeRolePolicyPermissions(
        {
          owner: ['schedule:read', 'schedule:manage', 'schedule:swap_request'],
          manager: ['schedule:read', 'schedule:manage', 'schedule:swap_request'],
          supervisor: ['schedule:read', 'schedule:manage', 'schedule:swap_request'],
          cashier: ['schedule:read', 'schedule:swap_request'],
          hall: ['schedule:read'],
          cctv: ['schedule:read'],
          security: ['schedule:read'],
          warehouse: ['schedule:read'],
          delivery: ['schedule:read'],
        },
        nowIso
      );
      await this.upsertSetting('migration_rbac_schedule_v41', 'done');
    }

    const migratedAttendanceStrictV42 = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_rbac_attendance_strict_v42'"
    );
    if (migratedAttendanceStrictV42?.value !== 'done') {
      await this.stripRolePolicyPermissions(
        {
          manager: ['attendance:self', 'attendance:kiosk'],
          supervisor: ['attendance:self', 'attendance:kiosk'],
          cctv: ['attendance:self', 'attendance:kiosk'],
          security: ['attendance:self', 'attendance:kiosk'],
          cashier: ['attendance:self', 'attendance:kiosk', 'attendance:write'],
          hall: ['attendance:self', 'attendance:kiosk', 'attendance:write'],
          warehouse: ['attendance:self', 'attendance:kiosk', 'attendance:write'],
          delivery: ['attendance:self', 'attendance:kiosk', 'attendance:write'],
        },
        nowIso
      );
      await this.mergeRolePolicyPermissions(
        {
          manager: ['attendance:write', 'attendance:verify'],
          supervisor: ['attendance:write', 'attendance:verify'],
          cctv: ['attendance:write', 'attendance:verify'],
          security: ['attendance:write'],
        },
        nowIso
      );
      await this.upsertSetting('migration_rbac_attendance_strict_v42', 'done');
    }

    const migratedProfileSelfV43 = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_rbac_profile_self_v43'"
    );
    if (migratedProfileSelfV43?.value !== 'done') {
      await this.mergeRolePolicyPermissions(
        {
          manager: ['profile:edit_self'],
          supervisor: ['profile:edit_self'],
          cashier: ['profile:edit_self'],
          cctv: ['profile:edit_self'],
          security: ['profile:edit_self'],
          hall: ['profile:edit_self'],
          warehouse: ['profile:edit_self'],
          delivery: ['profile:edit_self'],
        },
        nowIso
      );
      await this.upsertSetting('migration_rbac_profile_self_v43', 'done');
    }

    const migratedRbacV5 = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_rbac_v5'"
    );
    if (migratedRbacV5?.value !== 'done') {
      const hrDefaultPerms = [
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
        'chat:write',
      ];
      const accountantDefaultPerms = [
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
        'chat:write',
      ];
      await this.execute(
        `INSERT INTO role_policies (role, permissions_json, avatar_url, avatar_preset, avatar_color, updated_at)
         VALUES ('hr', ?, '', '', '#0F766E', ?) ON CONFLICT (role) DO NOTHING`,
        [JSON.stringify(hrDefaultPerms), nowIso]
      ).catch(() => {});
      await this.execute(
        `INSERT INTO role_policies (role, permissions_json, avatar_url, avatar_preset, avatar_color, updated_at)
         VALUES ('accountant', ?, '', '', '#1D4ED8', ?) ON CONFLICT (role) DO NOTHING`,
        [JSON.stringify(accountantDefaultPerms), nowIso]
      ).catch(() => {});

      await this.mergeRolePolicyPermissions(
        {
          owner: [
            'attendance:self_request',
            'attendance:requests_approve',
            'attendance:hr_review',
            'attendance:policy_manage',
            'payroll:read',
            'payroll:manage',
            'payroll:export',
            'roles:manage',
          ],
          manager: [
            'attendance:self_request',
            'attendance:requests_approve',
            'attendance:hr_review',
            'attendance:policy_manage',
            'payroll:read',
            'payroll:manage',
            'payroll:export',
            'roles:manage',
            'profile:view',
            'profile:edit_self',
          ],
          supervisor: [
            'attendance:self_request',
            'attendance:requests_approve',
            'profile:view',
            'profile:edit_self',
          ],
          security: [
            'attendance:kiosk',
            'attendance:requests_approve',
            'attendance:self_request',
            'profile:view',
            'profile:edit_self',
          ],
          cctv: [
            'attendance:kiosk',
            'attendance:requests_approve',
            'attendance:self_request',
            'profile:view',
            'profile:edit_self',
          ],
          cashier: ['attendance:self_request', 'profile:view', 'profile:edit_self'],
          hall: ['attendance:self_request', 'profile:view', 'profile:edit_self'],
          warehouse: ['attendance:self_request', 'profile:view', 'profile:edit_self'],
          delivery: ['attendance:self_request', 'profile:view', 'profile:edit_self'],
        },
        nowIso
      );
      await this.upsertSetting('migration_rbac_v5', 'done');
    }

    const migratedRbacV6 = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'migration_rbac_v6'"
    );
    if (migratedRbacV6?.value !== 'done') {
      await this.mergeRolePolicyPermissions(
        {
          owner: ['attendance:mark_absent', 'chef:read', 'chef:write', 'cs:read', 'cs:write'],
          manager: ['attendance:mark_absent', 'chef:read', 'chef:write', 'cs:read', 'cs:write'],
          supervisor: ['attendance:mark_absent', 'chef:read', 'chef:write', 'cs:read', 'cs:write'],
          hr: ['attendance:mark_absent'],
          cctv: ['attendance:mark_absent'],
          security: ['attendance:mark_absent'],
        },
        nowIso
      );
      await this.upsertSetting('migration_rbac_v6', 'done');
    }
  }

  async getSettingsMap(): Promise<Record<string, string>> {
    const rows = await this.queryAll<{ key: string; value: string }>(
      'SELECT key, value FROM settings'
    );
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async upsertSetting(key: string, value: string): Promise<void> {
    await this.execute(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, value]
    );
  }

  async getSessionSecret(): Promise<string> {
    if (this.cachedSessionSecret) return this.cachedSessionSecret;
    const row = await this.queryOne<{ value: string }>(
      "SELECT value FROM settings WHERE key = 'session_hmac_secret'"
    );
    if (row?.value) {
      this.cachedSessionSecret = row.value;
    }
    return row?.value || '';
  }

  async getRolePermissions(role: string, customPermsJson = ''): Promise<string[]> {
    if (role === 'owner') {
      return ALL_PERMISSIONS.map((p) => p.id);
    }

    if (!ROLES_METADATA[role]) {
      const customRoleRow = await this.queryOne<{ is_active: number }>(
        'SELECT is_active FROM custom_roles WHERE id = ? LIMIT 1',
        [role]
      ).catch(() => null);
      if (customRoleRow && Number(customRoleRow.is_active) === 0) {
        return [];
      }
    }

    let basePerms: string[] = [];
    const row = await this.queryOne<{ permissions_json: string }>(
      'SELECT permissions_json FROM role_policies WHERE role = ?',
      [role]
    );
    if (row?.permissions_json) {
      try {
        basePerms = JSON.parse(row.permissions_json);
      } catch {
        basePerms = DEFAULT_ROLE_PERMISSIONS[role] || [];
      }
    } else {
      basePerms = DEFAULT_ROLE_PERMISSIONS[role] || [];
    }

    let customPerms: string[] = [];
    if (customPermsJson) {
      try {
        const parsed =
          typeof customPermsJson === 'string' ? JSON.parse(customPermsJson) : customPermsJson;
        if (Array.isArray(parsed)) customPerms = parsed;
      } catch {
        // ignore
      }
    }

    return Array.from(new Set([...basePerms, ...customPerms]));
  }

  async getAttendancePolicy(
    branchId: string = V5_DEFAULT_BRANCH_ID
  ): Promise<AttendancePolicyConfig & Record<string, any>> {
    const cleanBranch = String(branchId || V5_DEFAULT_BRANCH_ID).trim() || V5_DEFAULT_BRANCH_ID;
    const defaults = {
      id: 'default',
      branch_id: cleanBranch,
      name: 'سياسة الحضور الافتراضية',
      late_grace_minutes: 10,
      early_arrival_min_minutes: 5,
      overtime_min_minutes: 15,
      early_leave_min_minutes: 10,
      auto_checkout_grace_minutes: 120,
      max_break_minutes: 30,
      bonus_perfect_attendance_days: 26,
      bonus_max_late_minutes_month: 30,
      overtime_rate_multiplier: 1.5,
      request_timestamp_mode: 'employee_submit',
    };

    try {
      const row = await this.queryOne<any>(
        `SELECT * FROM attendance_policies
         WHERE branch_id = ? OR id = 'default'
         ORDER BY CASE WHEN branch_id = ? AND id <> 'default' THEN 0 WHEN branch_id = ? THEN 1 ELSE 2 END
         LIMIT 1`,
        [cleanBranch, cleanBranch, cleanBranch]
      );
      if (!row) return defaults;
      return {
        ...defaults,
        ...row,
        late_grace_minutes: Number(row.late_grace_minutes ?? defaults.late_grace_minutes),
        early_arrival_min_minutes: Number(
          row.early_arrival_min_minutes ?? defaults.early_arrival_min_minutes
        ),
        overtime_min_minutes: Number(row.overtime_min_minutes ?? defaults.overtime_min_minutes),
        early_leave_min_minutes: Number(
          row.early_leave_min_minutes ?? defaults.early_leave_min_minutes
        ),
        auto_checkout_grace_minutes: Number(
          row.auto_checkout_grace_minutes ?? defaults.auto_checkout_grace_minutes
        ),
        max_break_minutes: Number(row.max_break_minutes ?? defaults.max_break_minutes),
        bonus_perfect_attendance_days: Number(
          row.bonus_perfect_attendance_days ?? defaults.bonus_perfect_attendance_days
        ),
        bonus_max_late_minutes_month: Number(
          row.bonus_max_late_minutes_month ?? defaults.bonus_max_late_minutes_month
        ),
        overtime_rate_multiplier: Number(
          row.overtime_rate_multiplier ?? defaults.overtime_rate_multiplier
        ),
      };
    } catch {
      return defaults;
    }
  }

  async sweepOverdueOpenShifts(
    branchId: string = V5_DEFAULT_BRANCH_ID,
    options?: { force?: boolean }
  ): Promise<{ sweptCount: number; closedShiftIds: string[] }> {
    const cleanBranch = String(branchId || V5_DEFAULT_BRANCH_ID).trim() || V5_DEFAULT_BRANCH_ID;
    const nowMs = Date.now();
    const lastSweep = this.lastSweepByBranch.get(cleanBranch) || 0;
    if (!options?.force && nowMs - lastSweep < 60_000) {
      return { sweptCount: 0, closedShiftIds: [] };
    }

    const existingFlight = this.sweepInFlight.get(cleanBranch);
    if (existingFlight) {
      return existingFlight;
    }

    const runSweep = async (): Promise<{ sweptCount: number; closedShiftIds: string[] }> => {
      try {
        this.lastSweepByBranch.set(cleanBranch, Date.now());
        const policy = await this.getAttendancePolicy(cleanBranch);
        const openShifts = await this.queryAll<any>(
          `SELECT * FROM attendance_shifts
           WHERE status IN ('open', 'on_break') AND (branch_id = ? OR ? = 'main')`,
          [cleanBranch, cleanBranch]
        ).catch(() => []);

        if (openShifts.length === 0) {
          return { sweptCount: 0, closedShiftIds: [] };
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const graceMin = Math.max(
          15,
          Number(policy?.auto_checkout_grace_minutes ?? 120) || 120
        );
        const graceLabel =
          graceMin === 120
            ? '+2 ساعة'
            : graceMin % 60 === 0
            ? `+${graceMin / 60} ساعة`
            : `+${graceMin} دقيقة`;
        const autoCloseReason = `إغلاق تلقائي لانتهاء الشفت (${graceLabel} سماحية) — نسيان تسجيل الانصراف`;
        const closedShiftIds: string[] = [];

        for (const shift of openShifts) {
          const normalizedForCheck = { ...shift, status: 'open' };
          if (!isShiftOverdueForAutoCheckout(normalizedForCheck, now, policy)) {
            continue;
          }

          const schedStartIso =
            shift.scheduled_start || shift.check_in_at || nowIso;
          const durMin = Number(shift.scheduled_duration_minutes || 720);
          const schedEndIso =
            shift.scheduled_end ||
            new Date(new Date(schedStartIso).getTime() + durMin * 60000).toISOString();
          const graceMs = graceMin * 60_000;
          const deadlineIso = new Date(
            new Date(schedEndIso).getTime() + graceMs
          ).toISOString();
          const anchorInIso = shift.check_in_at || schedStartIso;

          // 1) Reconcile if a real manual check_out already exists for this shift
          const manualOut = this.schemaCaps.attendanceLogsV5
            ? await this.queryOne<any>(
                `SELECT * FROM attendance_logs
                 WHERE employee_id = ?
                   AND action_type = 'check_out'
                   AND COALESCE(auto_closed, 0) = 0
                   AND ((shift_id = ? AND ? <> '') OR (timestamp > ? AND timestamp <= ?))
                 ORDER BY timestamp ASC LIMIT 1`,
                [
                  shift.employee_id,
                  shift.id || '',
                  shift.id || '',
                  anchorInIso,
                  deadlineIso,
                ]
              ).catch(() => null)
            : await this.queryOne<any>(
                `SELECT * FROM attendance_logs
                 WHERE employee_id = ?
                   AND action_type = 'check_out'
                   AND COALESCE(recorded_by, '') NOT LIKE '%إغلاق تلقائي%'
                   AND timestamp > ?
                   AND timestamp <= ?
                 ORDER BY timestamp ASC LIMIT 1`,
                [shift.employee_id, anchorInIso, deadlineIso]
              ).catch(() => null);

          if (manualOut) {
            const manualMetrics = computeShiftMetrics({
              scheduledStartUtc: schedStartIso,
              scheduledEndUtc: schedEndIso,
              actualCheckInUtc: anchorInIso,
              actualCheckOutUtc: manualOut.timestamp,
              totalBreakMinutes: Number(shift.total_break_minutes || 0),
              autoClosed: false,
              policy,
            });
            await this.execute(
              `UPDATE attendance_shifts
               SET check_out_at = ?,
                   check_out_log_id = ?,
                   status = 'closed',
                   punctuality_status = ?,
                   late_minutes = ?,
                   early_arrival_minutes = ?,
                   early_leave_minutes = ?,
                   overtime_minutes = ?,
                   net_worked_minutes = ?,
                   auto_closed = 0,
                   auto_close_reason = '',
                   needs_hr_review = 0,
                   updated_at = ?
               WHERE id = ? AND status IN ('open', 'on_break')`,
              [
                manualOut.timestamp,
                manualOut.id || '',
                manualMetrics.punctualityStatus,
                shift.late_minutes ?? manualMetrics.lateMinutes,
                shift.early_arrival_minutes ?? manualMetrics.earlyArrivalMinutes,
                manualMetrics.earlyLeaveMinutes,
                manualMetrics.overtimeMinutes,
                manualMetrics.netWorkedMinutes,
                nowIso,
                shift.id,
              ]
            );
            continue;
          }

          // 2) Idempotency guard: if an auto_checkout log already exists for this shift, repair row only
          const existingAutoOut = this.schemaCaps.attendanceLogsV5
            ? await this.queryOne<any>(
                `SELECT id, timestamp FROM attendance_logs
                 WHERE employee_id = ? AND shift_id = ? AND action_type = 'check_out'
                 ORDER BY timestamp ASC LIMIT 1`,
                [shift.employee_id, shift.id]
              ).catch(() => null)
            : await this.queryOne<any>(
                `SELECT id, timestamp FROM attendance_logs
                 WHERE employee_id = ?
                   AND action_type = 'check_out'
                   AND COALESCE(recorded_by, '') LIKE '%إغلاق تلقائي%'
                   AND date_key = ?
                 ORDER BY timestamp ASC LIMIT 1`,
                [shift.employee_id, shift.shift_date_key || getZonedParts(new Date(schedEndIso), DEFAULT_TIMEZONE).dateKey]
              ).catch(() => null);

          const metrics = computeShiftMetrics({
            scheduledStartUtc: schedStartIso,
            scheduledEndUtc: schedEndIso,
            actualCheckInUtc: anchorInIso,
            actualCheckOutUtc: schedEndIso,
            totalBreakMinutes: Number(shift.total_break_minutes || 0),
            autoClosed: true,
            policy,
          });

          if (existingAutoOut) {
            await this.execute(
              `UPDATE attendance_shifts
               SET check_out_at = ?,
                   check_out_log_id = ?,
                   status = 'auto_closed',
                   punctuality_status = 'auto_closed',
                   late_minutes = ?,
                   early_arrival_minutes = ?,
                   early_leave_minutes = ?,
                   overtime_minutes = 0,
                   net_worked_minutes = ?,
                   auto_closed = 1,
                   auto_close_reason = ?,
                   needs_hr_review = 1,
                   updated_at = ?
               WHERE id = ? AND status IN ('open', 'on_break')`,
              [
                existingAutoOut.timestamp || schedEndIso,
                existingAutoOut.id,
                metrics.lateMinutes,
                metrics.earlyArrivalMinutes,
                metrics.earlyLeaveMinutes,
                metrics.netWorkedMinutes,
                autoCloseReason,
                nowIso,
                shift.id,
              ]
            );
            continue;
          }

          // 3) Atomically claim this open shift BEFORE inserting any attendance_logs row
          const checkOutLogId = crypto.randomUUID();
          const claimRes = await this.execute(
            `UPDATE attendance_shifts
             SET check_out_at = ?,
                 check_out_log_id = ?,
                 status = 'auto_closed',
                 punctuality_status = 'auto_closed',
                 late_minutes = ?,
                 early_arrival_minutes = ?,
                 early_leave_minutes = ?,
                 overtime_minutes = 0,
                 net_worked_minutes = ?,
                 auto_closed = 1,
                 auto_close_reason = ?,
                 needs_hr_review = 1,
                 updated_at = ?
             WHERE id = ? AND status IN ('open', 'on_break')`,
            [
              schedEndIso,
              checkOutLogId,
              metrics.lateMinutes,
              metrics.earlyArrivalMinutes,
              metrics.earlyLeaveMinutes,
              metrics.netWorkedMinutes,
              autoCloseReason,
              nowIso,
              shift.id,
            ]
          );

          if (!claimRes || Number(claimRes.changes || 0) === 0) {
            continue;
          }

          const outParts = getZonedParts(new Date(schedEndIso), DEFAULT_TIMEZONE);
          const shiftBranch = String(shift.branch_id || cleanBranch || V5_DEFAULT_BRANCH_ID);

          if (this.schemaCaps.attendanceLogsV5 && this.schemaCaps.attendanceCctvMeta) {
            await this.execute(
              `INSERT INTO attendance_logs (
                id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
                late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
                note, proof_url, recorded_by, verified_by_cctv, verified_at,
                verified_by, cctv_status, cctv_observed_time, cctv_note,
                branch_id, shift_id, source, request_id, auto_closed, synced
              ) VALUES (?, ?, ?, ?, 'check_out', ?, ?, ?, 0, 0, 0, '', ?, '', 'النظام (إغلاق تلقائي)', 0, '', '', 'pending', '', '', ?, ?, 'auto_checkout', '', 1, 1)`,
              [
                checkOutLogId,
                shift.employee_id,
                shift.employee_name || '',
                shift.department || '',
                schedEndIso,
                outParts.dateKey,
                shift.shift_date_key || outParts.dateKey,
                autoCloseReason,
                shiftBranch,
                shift.id,
              ]
            );
          } else if (this.schemaCaps.attendanceCctvMeta) {
            await this.execute(
              `INSERT INTO attendance_logs (
                id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
                late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
                note, proof_url, recorded_by, verified_by_cctv, verified_at,
                verified_by, cctv_status, cctv_observed_time, cctv_note, synced
              ) VALUES (?, ?, ?, ?, 'check_out', ?, ?, ?, 0, 0, 0, '', ?, '', 'النظام (إغلاق تلقائي)', 0, '', '', 'pending', '', '', 1)`,
              [
                checkOutLogId,
                shift.employee_id,
                shift.employee_name || '',
                shift.department || '',
                schedEndIso,
                outParts.dateKey,
                shift.shift_date_key || outParts.dateKey,
                autoCloseReason,
              ]
            );
          } else {
            await this.execute(
              `INSERT INTO attendance_logs (
                id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
                late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
                note, proof_url, recorded_by, verified_by_cctv, verified_at, synced
              ) VALUES (?, ?, ?, ?, 'check_out', ?, ?, ?, 0, 0, 0, '', ?, '', 'النظام (إغلاق تلقائي)', 0, '', 1)`,
              [
                checkOutLogId,
                shift.employee_id,
                shift.employee_name || '',
                shift.department || '',
                schedEndIso,
                outParts.dateKey,
                shift.shift_date_key || outParts.dateKey,
                autoCloseReason,
              ]
            );
          }

          await this.recordAuditLog({
            userId: 'system',
            userName: 'النظام (إغلاق تلقائي)',
            role: 'system',
            action: 'إغلاق تلقائي لوردية مفتوحة',
            details: `الموظف "${shift.employee_name || shift.employee_id}" (${shift.department || ''}) — شفت ${shift.shift_date_key} — ${autoCloseReason}`,
            severity: 'warning',
          });

          closedShiftIds.push(shift.id);
        }

        return { sweptCount: closedShiftIds.length, closedShiftIds };
      } catch {
        return { sweptCount: 0, closedShiftIds: [] };
      } finally {
        this.sweepInFlight.delete(cleanBranch);
      }
    };

    const promise = runSweep();
    this.sweepInFlight.set(cleanBranch, promise);
    return promise;
  }

  async recordAuditLog({
    userId = '',
    userName = 'النظام',
    role = '',
    action,
    details = '',
    ip = '',
    severity = 'info',
  }: {
    userId?: string;
    userName?: string;
    role?: string;
    action: string;
    details?: string;
    ip?: string;
    severity?: string;
  }): Promise<void> {
    try {
      await this.execute(
        `INSERT INTO audit_logs (id, user_id, user_name, role, action, details, ip_address, severity, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          userId,
          userName,
          role,
          action,
          details,
          ip,
          severity,
          new Date().toISOString(),
        ]
      );
    } catch {
      // non-fatal
    }
  }

  parsePreferencesJson(raw?: string | Record<string, any> | null): Record<string, any> {
    if (!raw) return {};
    let parsed: Record<string, any>;
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      parsed = { ...raw };
    } else {
      try {
        const obj = JSON.parse(String(raw));
        parsed = obj && typeof obj === 'object' && !Array.isArray(obj) ? { ...obj } : {};
      } catch {
        return {};
      }
    }
    if (parsed.theme !== undefined) {
      const normalizedTheme = normalizeServerTheme(parsed.theme);
      if (normalizedTheme) {
        parsed.theme = normalizedTheme;
      } else {
        delete parsed.theme;
      }
    }
    return parsed;
  }

  async loadUserPreferences(userRow: any): Promise<Record<string, any>> {
    if (userRow?.preferences_json !== undefined && userRow?.preferences_json !== null) {
      return this.parsePreferencesJson(userRow.preferences_json);
    }
    if (!this.schemaCaps.systemUsersRoleProfiles && userRow?.id) {
      const fallbackRow = await this.queryOne<{ value: string }>(
        'SELECT value FROM settings WHERE key = ? LIMIT 1',
        [`user_prefs:${userRow.id}`]
      );
      if (fallbackRow?.value) {
        return this.parsePreferencesJson(fallbackRow.value);
      }
    }
    return {};
  }

  async saveUserPreferences(userId: string, serialized: string, nowIso: string): Promise<void> {
    if (this.schemaCaps.systemUsersRoleProfiles) {
      await this.execute(
        'UPDATE system_users SET preferences_json = ?, updated_at = ? WHERE id = ?',
        [serialized, nowIso, userId]
      );
      return;
    }
    await this.upsertSetting(`user_prefs:${userId}`, serialized);
  }

  async ensureProfileAvatarsTable(): Promise<boolean> {
    try {
      if (this.pgPool) {
        if (this.profileAvatarsRemoteReady) return true;
        for (const sql of PROFILE_AVATARS_DDL_STATEMENTS) {
          await this.execute(sql);
        }
        this.profileAvatarsRemoteReady = true;
        return true;
      }
      if (this.useSupabaseRpc && this.storageMode === 'supabase_postgres') {
        if (this.profileAvatarsRemoteReady) return true;
        for (const sql of PROFILE_AVATARS_DDL_STATEMENTS) {
          await execSupabaseRpcSql(sql);
        }
        this.profileAvatarsRemoteReady = true;
        return true;
      }
      if (this.sqliteDb) {
        if (this.profileAvatarsSqliteReady) return true;
        for (const sql of PROFILE_AVATARS_DDL_STATEMENTS) {
          this.sqliteDb.exec(sql);
        }
        this.profileAvatarsSqliteReady = true;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async saveProfileAvatar(
    entityType: 'user' | 'employee' | 'role',
    entityId: string,
    patch: { avatar_url?: string; avatar_preset?: string; avatar_color?: string },
    nowIso = new Date().toISOString()
  ): Promise<void> {
    if (!entityId) return;
    const ready = await this.ensureProfileAvatarsTable();
    if (!ready) return;
    const existing = await this.queryOne<{
      avatar_url: string;
      avatar_preset: string;
      avatar_color: string;
    }>(
      'SELECT avatar_url, avatar_preset, avatar_color FROM profile_avatars WHERE entity_type = ? AND entity_id = ? LIMIT 1',
      [entityType, entityId]
    );
    const nextUrl =
      patch.avatar_url !== undefined
        ? String(patch.avatar_url || '').trim()
        : String(existing?.avatar_url || '').trim();
    const nextPreset =
      patch.avatar_preset !== undefined
        ? String(patch.avatar_preset || '').trim()
        : String(existing?.avatar_preset || '').trim();
    const nextColor =
      patch.avatar_color !== undefined
        ? String(patch.avatar_color || '').trim()
        : String(existing?.avatar_color || '').trim();

    await this.execute(
      `INSERT INTO profile_avatars (entity_type, entity_id, avatar_url, avatar_preset, avatar_color, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (entity_type, entity_id) DO UPDATE SET
         avatar_url = EXCLUDED.avatar_url,
         avatar_preset = EXCLUDED.avatar_preset,
         avatar_color = EXCLUDED.avatar_color,
         updated_at = EXCLUDED.updated_at`,
      [entityType, entityId, nextUrl, nextPreset, nextColor, nowIso]
    );
  }

  async loadProfileAvatarsMap(): Promise<
    Map<string, { avatar_url: string; avatar_preset: string; avatar_color: string }>
  > {
    const map = new Map<
      string,
      { avatar_url: string; avatar_preset: string; avatar_color: string }
    >();
    if (!this.needsProfileAvatarFallback) return map;
    const ready = await this.ensureProfileAvatarsTable();
    if (!ready) return map;
    const rows = await this.queryAll<{
      entity_type: string;
      entity_id: string;
      avatar_url: string;
      avatar_preset: string;
      avatar_color: string;
    }>('SELECT entity_type, entity_id, avatar_url, avatar_preset, avatar_color FROM profile_avatars');
    for (const r of rows) {
      map.set(`${r.entity_type}:${r.entity_id}`, {
        avatar_url: String(r.avatar_url || '').trim(),
        avatar_preset: String(r.avatar_preset || '').trim(),
        avatar_color: String(r.avatar_color || '').trim(),
      });
    }
    return map;
  }

  applyProfileAvatarMap(
    avatarMap: Map<string, { avatar_url: string; avatar_preset: string; avatar_color: string }>,
    targets: { users?: any[]; employees?: any[]; rolePolicies?: any[] }
  ): void {
    if (!avatarMap || avatarMap.size === 0) return;
    if (!this.schemaCaps.systemUsersRoleProfiles && Array.isArray(targets.users)) {
      for (const u of targets.users) {
        if (!u?.id) continue;
        const entry = avatarMap.get(`user:${u.id}`);
        if (entry) {
          u.avatar_url = entry.avatar_url;
          u.avatar_preset = entry.avatar_preset;
          if (entry.avatar_color) u.avatar_color = entry.avatar_color;
        }
      }
    }
    if (!this.schemaCaps.employeesAvatars && Array.isArray(targets.employees)) {
      for (const e of targets.employees) {
        if (!e?.id) continue;
        const entry = avatarMap.get(`employee:${e.id}`);
        if (entry) {
          e.avatar_url = entry.avatar_url;
          e.avatar_preset = entry.avatar_preset;
          if (entry.avatar_color) e.avatar_color = entry.avatar_color;
        }
      }
    }
    if (!this.schemaCaps.rolePoliciesAvatars && Array.isArray(targets.rolePolicies)) {
      for (const rp of targets.rolePolicies) {
        if (!rp?.role) continue;
        const entry = avatarMap.get(`role:${rp.role}`);
        if (entry) {
          rp.avatar_url = entry.avatar_url;
          rp.avatar_preset = entry.avatar_preset;
          if (entry.avatar_color) rp.avatar_color = entry.avatar_color;
        }
      }
    }
  }

  buildRolePoliciesMapWithFallback(
    rolePoliciesRows: any[],
    avatarMap: Map<string, { avatar_url: string; avatar_preset: string; avatar_color: string }>
  ): Map<string, any> {
    const map = new Map<string, any>(
      (rolePoliciesRows || []).map((rp) => [rp.role, { ...rp }])
    );
    if (!this.schemaCaps.rolePoliciesAvatars && avatarMap && avatarMap.size > 0) {
      for (const [key, entry] of avatarMap.entries()) {
        if (!key.startsWith('role:')) continue;
        const roleId = key.slice('role:'.length);
        const existing = map.get(roleId);
        if (existing) {
          existing.avatar_url = entry.avatar_url;
          existing.avatar_preset = entry.avatar_preset;
          if (entry.avatar_color) existing.avatar_color = entry.avatar_color;
        } else {
          map.set(roleId, {
            role: roleId,
            avatar_url: entry.avatar_url,
            avatar_preset: entry.avatar_preset,
            avatar_color: entry.avatar_color,
          });
        }
      }
    }
    return map;
  }

  async hydrateUserBundle(
    userRow: any,
    empRow?: any,
    rolePolicyRow?: any,
    roleName?: string
  ): Promise<{ userRow: any; empRow: any; rolePolicyRow: any }> {
    if (!this.needsProfileAvatarFallback) {
      return { userRow, empRow, rolePolicyRow };
    }
    const ready = await this.ensureProfileAvatarsTable();
    if (!ready) {
      return { userRow, empRow, rolePolicyRow };
    }

    const conditions: string[] = [];
    const params: any[] = [];
    if (userRow?.id && !this.schemaCaps.systemUsersRoleProfiles) {
      conditions.push("(entity_type = 'user' AND entity_id = ?)");
      params.push(userRow.id);
    }
    const empId = empRow?.id || userRow?.employee_id || '';
    if (empRow && empId && !this.schemaCaps.employeesAvatars) {
      conditions.push("(entity_type = 'employee' AND entity_id = ?)");
      params.push(empId);
    }
    const resolvedRole = roleName || userRow?.role || rolePolicyRow?.role || '';
    if (resolvedRole && !this.schemaCaps.rolePoliciesAvatars) {
      conditions.push("(entity_type = 'role' AND entity_id = ?)");
      params.push(resolvedRole);
    }

    if (conditions.length === 0) {
      return { userRow, empRow, rolePolicyRow };
    }

    const rows = await this.queryAll<{
      entity_type: string;
      entity_id: string;
      avatar_url: string;
      avatar_preset: string;
      avatar_color: string;
    }>(
      `SELECT entity_type, entity_id, avatar_url, avatar_preset, avatar_color
       FROM profile_avatars
       WHERE ${conditions.join(' OR ')}`,
      params
    );

    const byKey = new Map(rows.map((r) => [`${r.entity_type}:${r.entity_id}`, r]));
    let nextUser = userRow;
    let nextEmp = empRow;
    let nextRolePolicy = rolePolicyRow;

    if (userRow?.id && !this.schemaCaps.systemUsersRoleProfiles) {
      const uEntry = byKey.get(`user:${userRow.id}`);
      if (uEntry) {
        nextUser = {
          ...userRow,
          avatar_url: String(uEntry.avatar_url || '').trim(),
          avatar_preset: String(uEntry.avatar_preset || '').trim(),
          ...(uEntry.avatar_color ? { avatar_color: String(uEntry.avatar_color).trim() } : {}),
        };
      }
    }

    if (empRow && empId && !this.schemaCaps.employeesAvatars) {
      const eEntry = byKey.get(`employee:${empId}`);
      if (eEntry) {
        nextEmp = {
          ...empRow,
          avatar_url: String(eEntry.avatar_url || '').trim(),
          avatar_preset: String(eEntry.avatar_preset || '').trim(),
          ...(eEntry.avatar_color ? { avatar_color: String(eEntry.avatar_color).trim() } : {}),
        };
      }
    }

    if (resolvedRole && !this.schemaCaps.rolePoliciesAvatars) {
      const rEntry = byKey.get(`role:${resolvedRole}`);
      if (rEntry) {
        nextRolePolicy = {
          ...(rolePolicyRow || { role: resolvedRole }),
          avatar_url: String(rEntry.avatar_url || '').trim(),
          avatar_preset: String(rEntry.avatar_preset || '').trim(),
          ...(rEntry.avatar_color ? { avatar_color: String(rEntry.avatar_color).trim() } : {}),
        };
      }
    }

    return { userRow: nextUser, empRow: nextEmp, rolePolicyRow: nextRolePolicy };
  }

  resolveEffectiveAvatarUrl(user?: any, emp?: any, rolePolicy?: any): string {
    const uUrl = String(user?.avatar_url || '').trim();
    if (uUrl) return uUrl;
    const eUrl = String(emp?.avatar_url || '').trim();
    if (eUrl) return eUrl;
    const explicitPreset = String(user?.avatar_preset || emp?.avatar_preset || '').trim();
    if (explicitPreset && explicitPreset !== 'role_default') return '';
    const rUrl = String(rolePolicy?.avatar_url || '').trim();
    if (rUrl) return rUrl;
    return '';
  }

  buildPublicUserPayload(userRow: any, empRow?: any, rolePolicyRow?: any) {
    const roleMeta = ROLES_METADATA[userRow.role] || {
      label: userRow.role,
      shortLabel: userRow.role,
      color: '#0B57D0',
    };
    const effectiveAvatar = this.resolveEffectiveAvatarUrl(userRow, empRow, rolePolicyRow);
    return {
      id: userRow.id,
      username: userRow.username,
      display_name: userRow.display_name,
      role: userRow.role,
      role_label: roleMeta.label || userRow.role,
      avatar_color: userRow.avatar_color || rolePolicyRow?.avatar_color || roleMeta.color || '#0B57D0',
      avatar_url: effectiveAvatar,
      effective_avatar_url: effectiveAvatar,
      own_avatar_url: String(userRow.avatar_url || '').trim(),
      role_default_avatar_url: String(rolePolicyRow?.avatar_url || '').trim(),
      avatar_preset: String(userRow.avatar_preset || empRow?.avatar_preset || rolePolicyRow?.avatar_preset || '').trim(),
      employee_id: userRow.employee_id || '',
      preferences: this.parsePreferencesJson(userRow.preferences_json),
      password_changed_at: userRow.password_changed_at || '',
      username_changed_at: userRow.username_changed_at || '',
    };
  }

  async issueSessionForUser(
    user: { id: string; session_version?: number },
    ip: string,
    userAgent: string,
    durationHours = 24 * 365 * 5
  ): Promise<string> {
    let version = Number(user.session_version || 0);
    if (!version && user.id !== '__DEVICE_KIOSK__' && this.schemaCaps.systemUsersRoleProfiles) {
      const row = await this.queryOne<{ session_version?: number }>(
        'SELECT session_version FROM system_users WHERE id = ? LIMIT 1',
        [user.id]
      );
      version = Number(row?.session_version || 1);
    }
    if (!version || version < 1) version = 1;

    const sessionId = `${crypto.randomUUID()}:${user.id}:v${version}`;
    const now = new Date();
    const expires = new Date(now.getTime() + durationHours * 3600 * 1000);
    await this.execute(
      `INSERT INTO user_sessions (id, user_id, ip_address, user_agent, created_at, expires_at, revoked)
       VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT (id) DO NOTHING`,
      [sessionId, user.id, ip, String(userAgent || '').slice(0, 200), now.toISOString(), expires.toISOString()]
    );
    const secret = await this.getSessionSecret();
    return signSessionToken(sessionId, secret);
  }

  async resolveAuthFromToken(rawToken: string): Promise<AuthContext | null> {
    if (!rawToken) return null;
    const cached = this.authCache.get(rawToken);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.auth;
    }

    await this.ensureInitialized();
    const secret = await this.getSessionSecret();
    const sessionId = verifySignedTokenFormat(rawToken, secret);
    if (!sessionId) return null;

    const sessionParts = sessionId.split(':');
    const embeddedUserId = sessionParts.length >= 2 ? sessionParts[1].trim() : '';
    const tokenVersion =
      sessionParts.length >= 3 && sessionParts[2].startsWith('v')
        ? Math.max(1, Number(sessionParts[2].slice(1)) || 1)
        : 1;

    let session = await this.queryOne<any>('SELECT * FROM user_sessions WHERE id = ?', [sessionId]);
    if (session) {
      if (Number(session.revoked) === 1) return null;
      if (new Date(session.expires_at).getTime() <= Date.now()) return null;
    } else if (embeddedUserId) {
      if (embeddedUserId !== '__DEVICE_KIOSK__') {
        const activeUser = await this.queryOne<any>(
          'SELECT * FROM system_users WHERE id = ? AND is_active = 1',
          [embeddedUserId]
        );
        if (!activeUser) return null;
        if (tokenVersion < Number(activeUser.session_version || 1)) {
          return null;
        }
      }

      const now = new Date();
      const expires = new Date(now.getTime() + 24 * 365 * 5 * 3600 * 1000);
      await this.execute(
        `INSERT INTO user_sessions (id, user_id, ip_address, user_agent, created_at, expires_at, revoked)
         VALUES (?, ?, 'serverless', 'rehydrated', ?, ?, 0)
         ON CONFLICT (id) DO NOTHING`,
        [sessionId, embeddedUserId, now.toISOString(), expires.toISOString()]
      );
      session = await this.queryOne<any>(
        'SELECT * FROM user_sessions WHERE id = ? AND revoked = 0',
        [sessionId]
      );
      if (!session) return null;
    } else {
      return null;
    }

    if (session.user_id === '__DEVICE_KIOSK__') {
      const permissions = await this.getRolePermissions('kiosk');
      const kioskAuth: AuthContext = {
        sessionId: session.id,
        user: {
          id: '__DEVICE_KIOSK__',
          username: 'kiosk_device',
          display_name: 'شاشة كشك حضور العمال',
          role: 'kiosk',
          role_label: ROLES_METADATA.kiosk.label,
          avatar_color: '#E37400',
          avatar_url: '',
          avatar_preset: '',
          preferences: {},
        },
        permissions,
        actorLabel: 'كشك العمال',
        has(perm: string) {
          return permissions.includes(perm);
        },
      };
      this.authCache.set(rawToken, { auth: kioskAuth, expiresAt: Date.now() + 10000 });
      return kioskAuth;
    }

    const user = await this.queryOne<any>(
      'SELECT * FROM system_users WHERE id = ? AND is_active = 1',
      [session.user_id]
    );
    if (!user) return null;

    if (tokenVersion < Number(user.session_version || 1)) {
      await this.execute('UPDATE user_sessions SET revoked = 1 WHERE id = ?', [session.id]).catch(
        () => {}
      );
      return null;
    }

    const [permissions, rolePolicyRowRaw, empRowRaw, preferences] = await Promise.all([
      this.getRolePermissions(user.role, user.custom_permissions_json),
      this.queryOne<any>('SELECT * FROM role_policies WHERE role = ? LIMIT 1', [user.role]),
      user.employee_id
        ? this.queryOne<any>('SELECT * FROM employees WHERE id = ? LIMIT 1', [user.employee_id])
        : Promise.resolve(null),
      this.loadUserPreferences(user),
    ]);

    const {
      userRow: hydratedUser,
      empRow,
      rolePolicyRow,
    } = await this.hydrateUserBundle(user, empRowRaw, rolePolicyRowRaw, user.role);

    const roleMeta = ROLES_METADATA[hydratedUser.role] || {
      shortLabel: hydratedUser.role,
      label: hydratedUser.role,
    };
    const actorLabel =
      hydratedUser.role === 'kiosk'
        ? 'كشك العمال'
        : `${hydratedUser.display_name} (${roleMeta.shortLabel})`;
    const effectiveAvatarUrl = this.resolveEffectiveAvatarUrl(
      hydratedUser,
      empRow,
      rolePolicyRow
    );

    const resolvedAuth: AuthContext = {
      sessionId: session.id,
      user: {
        id: hydratedUser.id,
        username: hydratedUser.username,
        display_name: hydratedUser.display_name,
        role: hydratedUser.role,
        role_label: roleMeta.label || hydratedUser.role,
        avatar_color: hydratedUser.avatar_color || rolePolicyRow?.avatar_color || '#0B57D0',
        avatar_url: effectiveAvatarUrl,
        avatar_preset: String(
          hydratedUser.avatar_preset || empRow?.avatar_preset || rolePolicyRow?.avatar_preset || ''
        ).trim(),
        employee_id: hydratedUser.employee_id || '',
        preferences,
      },
      permissions,
      actorLabel,
      has(perm: string) {
        return hydratedUser.role === 'owner' || permissions.includes(perm);
      },
    };
    this.authCache.set(rawToken, { auth: resolvedAuth, expiresAt: Date.now() + 10000 });
    return resolvedAuth;
  }

  async findPasswordConflict(rawPassword: string, excludeUserId = ''): Promise<any | null> {
    const clean = String(rawPassword || '').trim();
    if (!clean) return null;
    const rows = await this.queryAll<any>('SELECT * FROM system_users WHERE id != ?', [
      excludeUserId,
    ]);
    for (const u of rows) {
      if (verifyPinHash(clean, u.pin_salt, u.pin_hash)) {
        return u;
      }
    }
    return null;
  }

  async generateNextEmpCode(): Promise<string> {
    const rows = await this.queryAll<{ emp_code: string }>('SELECT emp_code FROM employees');
    let maxNum = 100;
    for (const r of rows) {
      const num = parseInt(r.emp_code, 10);
      if (!Number.isNaN(num) && num > maxNum) maxNum = num;
    }
    return String(maxNum + 1);
  }

  async syncEmployeeLoginAccount(emp: any, options: any = {}): Promise<any | null> {
    if (!emp || !emp.id) return null;
    const secretHex = await this.getSessionSecret();
    const nowIso = new Date().toISOString();

    const validRoles = new Set([...Object.keys(ROLES_METADATA), 'none']);
    const explicitRole = String(options.system_role ?? emp.system_role ?? '').trim();
    const resolvedRole = validRoles.has(explicitRole)
      ? explicitRole
      : inferDefaultRoleFromDepartment(emp.department, emp.role_title);

    const loginEnabled =
      options.login_enabled !== undefined
        ? options.login_enabled
          ? 1
          : 0
        : emp.login_enabled !== undefined && emp.login_enabled !== null
        ? Number(emp.login_enabled)
        : 1;

    if (emp.system_role !== resolvedRole || Number(emp.login_enabled) !== loginEnabled) {
      await this.execute('UPDATE employees SET system_role = ?, login_enabled = ? WHERE id = ?', [
        resolvedRole,
        loginEnabled,
        emp.id,
      ]);
    }

    const existingLinked = await this.queryOne<any>(
      'SELECT * FROM system_users WHERE employee_id = ? LIMIT 1',
      [emp.id]
    );

    if (!Number(emp.is_active) || !loginEnabled || resolvedRole === 'none') {
      if (existingLinked) {
        await this.execute('UPDATE system_users SET is_active = 0, updated_at = ? WHERE id = ?', [
          nowIso,
          existingLinked.id,
        ]);
        await this.execute('UPDATE user_sessions SET revoked = 1 WHERE user_id = ?', [
          existingLinked.id,
        ]);
      }
      return null;
    }

    const rawPass = normalizeDigits(String(options.password ?? emp.emp_code ?? '').trim());

    const hasConflict = async (candidatePass: string, excludeUserId = '') => {
      if (!candidatePass) return true;
      const others = await this.queryAll<any>(
        'SELECT id, pin_salt, pin_hash FROM system_users WHERE id != ? AND is_active = 1',
        [excludeUserId]
      );
      for (const u of others) {
        if (verifyPinHash(candidatePass, u.pin_salt, u.pin_hash)) return true;
      }
      return false;
    };

    if (existingLinked) {
      let saltHex = existingLinked.pin_salt;
      let hashHex = existingLinked.pin_hash;
      let cipher = existingLinked.pin_cipher || '';

      if (
        options.updatePassword &&
        rawPass &&
        !(await hasConflict(rawPass, existingLinked.id))
      ) {
        const hashed = hashPin(rawPass);
        saltHex = hashed.saltHex;
        hashHex = hashed.hashHex;
        cipher = encryptPasswordForAdmin(rawPass, secretHex);
      }

      const nextAvatarUrl = existingLinked.avatar_url || emp.avatar_url || '';
      const nextAvatarPreset = existingLinked.avatar_preset || emp.avatar_preset || '';
      const nextAvatarColor = existingLinked.avatar_color || emp.avatar_color || '#0B57D0';

      if (this.schemaCaps.systemUsersRoleProfiles) {
        await this.execute(
          `UPDATE system_users
           SET display_name = ?, role = ?, pin_salt = ?, pin_hash = ?, pin_cipher = ?, avatar_color = ?, avatar_url = ?, avatar_preset = ?, is_active = 1, updated_at = ?
           WHERE id = ?`,
          [
            emp.name.trim(),
            resolvedRole,
            saltHex,
            hashHex,
            cipher,
            nextAvatarColor,
            nextAvatarUrl,
            nextAvatarPreset,
            nowIso,
            existingLinked.id,
          ]
        );
      } else {
        await this.execute(
          `UPDATE system_users
           SET display_name = ?, role = ?, pin_salt = ?, pin_hash = ?, pin_cipher = ?, avatar_color = ?, is_active = 1, updated_at = ?
           WHERE id = ?`,
          [
            emp.name.trim(),
            resolvedRole,
            saltHex,
            hashHex,
            cipher,
            nextAvatarColor,
            nowIso,
            existingLinked.id,
          ]
        );
      }
      return this.queryOne('SELECT * FROM system_users WHERE id = ?', [existingLinked.id]);
    }

    let finalPass = rawPass;
    if (!finalPass || (await hasConflict(finalPass))) {
      for (let attempt = 0; attempt < 50; attempt++) {
        const candidate = String(1000 + Math.floor(Math.random() * 8999));
        if (!(await hasConflict(candidate))) {
          finalPass = candidate;
          break;
        }
      }
      if (!finalPass || (await hasConflict(finalPass))) {
        return null;
      }
    }

    const saltSeed = deterministicSaltHex(`emp-user:${emp.id}:${finalPass}`);
    const { saltHex, hashHex } = hashPin(finalPass, saltSeed);
    const cipher = encryptPasswordForAdmin(finalPass, secretHex);
    const candidateUserId = deterministicUuidFromSeed(`emp-user:${emp.id}`);
    const idCollision = await this.queryOne('SELECT id FROM system_users WHERE id = ?', [
      candidateUserId,
    ]);
    const newUserId = idCollision ? crypto.randomUUID() : candidateUserId;
    const baseUsername = `emp_${finalPass.replace(/[^a-z0-9]/gi, '') || emp.id.slice(0, 6)}`.toLowerCase();
    const usernameExists = await this.queryOne(
      'SELECT id FROM system_users WHERE LOWER(username) = LOWER(?)',
      [baseUsername]
    );
    const finalUsername = usernameExists
      ? `${baseUsername}_${crypto.randomBytes(2).toString('hex')}`
      : baseUsername;

    if (this.schemaCaps.systemUsersRoleProfiles) {
      await this.execute(
        `INSERT INTO system_users (
          id, username, display_name, role, pin_salt, pin_hash, pin_cipher, avatar_color, avatar_url, avatar_preset, is_active, employee_id, custom_permissions_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '[]', ?, ?)`,
        [
          newUserId,
          finalUsername,
          emp.name.trim(),
          resolvedRole,
          saltHex,
          hashHex,
          cipher,
          emp.avatar_color || '#0B57D0',
          emp.avatar_url || '',
          emp.avatar_preset || '',
          emp.id,
          nowIso,
          nowIso,
        ]
      );
    } else {
      await this.execute(
        `INSERT INTO system_users (
          id, username, display_name, role, pin_salt, pin_hash, pin_cipher, avatar_color, is_active, employee_id, custom_permissions_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '[]', ?, ?)`,
        [
          newUserId,
          finalUsername,
          emp.name.trim(),
          resolvedRole,
          saltHex,
          hashHex,
          cipher,
          emp.avatar_color || '#0B57D0',
          emp.id,
          nowIso,
          nowIso,
        ]
      );
    }

    return this.queryOne('SELECT * FROM system_users WHERE id = ?', [newUserId]);
  }

  async findOpenShiftForEmployee(employeeId: string, refDate: Date = new Date()) {
    const emp = await this.queryOne<any>('SELECT * FROM employees WHERE id = ? LIMIT 1', [
      employeeId,
    ]).catch(() => null);
    const branchId = String(emp?.branch_id || V5_DEFAULT_BRANCH_ID).trim() || V5_DEFAULT_BRANCH_ID;
    await this.sweepOverdueOpenShifts(branchId).catch(() => {});

    const refIso = refDate.toISOString();
    const openShiftRow = await this.queryOne<any>(
      `SELECT * FROM attendance_shifts
       WHERE employee_id = ? AND status IN ('open', 'on_break')
       ORDER BY check_in_at DESC LIMIT 1`,
      [employeeId]
    ).catch(() => null);

    const recentLogs = await this.queryAll<any>(
      'SELECT * FROM attendance_logs WHERE employee_id = ? AND timestamp <= ? ORDER BY timestamp DESC LIMIT 15',
      [employeeId, refIso]
    );

    if (recentLogs.length === 0) {
      return {
        isOpen: false,
        shiftDateKey: getLocalDateKey(refDate, DEFAULT_TIMEZONE),
        latestLog: null,
        checkInLog: null,
        shiftId: null as string | null,
      };
    }

    const latestLog = recentLogs[0];
    if (latestLog.action_type !== 'check_out') {
      let checkInLog: any = null;
      for (const l of recentLogs) {
        if (l.action_type === 'check_out') break;
        if (l.action_type === 'check_in') {
          checkInLog = l;
          break;
        }
      }

      const policy = await this.getAttendancePolicy(branchId);
      let isOverdue = false;
      if (openShiftRow) {
        isOverdue = isShiftOverdueForAutoCheckout({ ...openShiftRow, status: 'open' }, refDate, policy);
      } else {
        const anchorIso = checkInLog?.timestamp || latestLog.timestamp;
        const win = resolveScheduledShiftWindow(emp, new Date(anchorIso), DEFAULT_TIMEZONE);
        isOverdue = isShiftOverdueForAutoCheckout(
          { status: 'open', scheduled_end: win.scheduledEndIso },
          refDate,
          policy
        );
      }

      if (!isOverdue) {
        const shiftDateKey =
          openShiftRow?.shift_date_key ||
          checkInLog?.shift_date_key ||
          checkInLog?.date_key ||
          latestLog.shift_date_key ||
          latestLog.date_key ||
          getLocalDateKey(refDate, DEFAULT_TIMEZONE);
        return {
          isOpen: true,
          shiftDateKey,
          latestLog,
          checkInLog,
          shiftId: (openShiftRow?.id || latestLog.shift_id || null) as string | null,
        };
      }
    }

    return {
      isOpen: false,
      shiftDateKey: getLocalDateKey(refDate, DEFAULT_TIMEZONE),
      latestLog,
      checkInLog: null,
      shiftId: null as string | null,
    };
  }

  async insertAttendanceLog({
    id: requestedId,
    emp,
    action_type,
    note = '',
    proof_url = '',
    recorded_by,
    autoVerified = false,
    verified_by = '',
    cctv_status,
    cctv_observed_time = '',
    cctv_note = '',
    timestamp,
    allowed_break_minutes = 0,
    break_reason = '',
    allow_reopen_shift = false,
    extra_shift = false,
    check_in_mode,
    source = 'direct',
    request_id = '',
    auto_closed = 0,
    actorUser = null,
    ip = '',
  }: {
    id?: string;
    emp: any;
    action_type: string;
    note?: string;
    proof_url?: string;
    recorded_by: string;
    autoVerified?: boolean | number;
    verified_by?: string;
    cctv_status?: 'pending' | 'confirmed' | 'mismatch';
    cctv_observed_time?: string;
    cctv_note?: string;
    timestamp?: string;
    allowed_break_minutes?: number | string;
    break_reason?: string;
    allow_reopen_shift?: boolean;
    extra_shift?: boolean;
    check_in_mode?: 'normal' | 'reopen_new_shift' | 'extra_shift';
    source?: string;
    request_id?: string;
    auto_closed?: boolean | number;
    actorUser?: any;
    ip?: string;
  }) {
    if (requestedId) {
      const existingById = await this.queryOne<any>(
        'SELECT * FROM attendance_logs WHERE id = ? LIMIT 1',
        [String(requestedId)]
      );
      if (existingById) return existingById;
    }

    const branchId = String(emp?.branch_id || V5_DEFAULT_BRANCH_ID).trim() || V5_DEFAULT_BRANCH_ID;
    await this.sweepOverdueOpenShifts(branchId).catch(() => {});

    const eventDate = timestamp ? new Date(timestamp) : new Date();
    const isoTime = eventDate.toISOString();
    const dateKey = getLocalDateKey(eventDate, DEFAULT_TIMEZONE);
    const openShift = await this.findOpenShiftForEmployee(emp.id, eventDate);
    const policy = await this.getAttendancePolicy(branchId);

    const resolvedCheckInMode: 'normal' | 'reopen_new_shift' | 'extra_shift' =
      action_type !== 'check_in'
        ? 'normal'
        : check_in_mode === 'reopen_new_shift' || check_in_mode === 'extra_shift'
        ? check_in_mode
        : extra_shift
        ? 'extra_shift'
        : allow_reopen_shift
        ? 'reopen_new_shift'
        : 'normal';
    const isSpecialNewShiftCheckIn =
      resolvedCheckInMode === 'reopen_new_shift' || resolvedCheckInMode === 'extra_shift';

    // Strict Attendance State Machine Validation (when not replaying a historical offline timestamp)
    if (!timestamp) {
      if (openShift.isOpen) {
        const lastAction = openShift.latestLog?.action_type;
        if (lastAction === 'break_start') {
          if (action_type === 'break_start') {
            throw new BadRequestException(
              'الموظف في استراحة (بريك) بالفعل حالياً — لا يمكن إعطاء بريك فوق البريك، يجب تسجيل "عودة من البريك" أولاً'
            );
          }
          if (action_type === 'check_in') {
            throw new BadRequestException(
              'الموظف مسجل حضور بالفعل وحالياً في بريك — يرجى الضغط على "عودة من البريك"'
            );
          }
        } else if (lastAction === 'check_in' || lastAction === 'break_end') {
          if (action_type === 'check_in') {
            throw new BadRequestException('الموظف مسجل "حاضر" بالفعل في الوردية الحالية');
          }
          if (action_type === 'break_end') {
            throw new BadRequestException('الموظف ليس في بريك حالياً لتسجيل عودة من البريك');
          }
        }
      } else {
        if (action_type === 'break_start') {
          throw new BadRequestException('لا يمكن بدء بريك لموظف غير حاضر — يجب تسجيل الحضور أولاً');
        }
        if (action_type === 'break_end') {
          throw new BadRequestException('الموظف ليس في بريك حالياً');
        }
        if (action_type === 'check_out') {
          throw new BadRequestException('الموظف منصرف بالفعل أو لم يسجل حضور في هذه الوردية');
        }
        if (action_type === 'check_in' && openShift.latestLog?.action_type === 'check_out') {
          if (!isSpecialNewShiftCheckIn && !allow_reopen_shift && !extra_shift) {
            const lastShiftKey =
              openShift.latestLog.shift_date_key || openShift.latestLog.date_key || dateKey;
            const lastCheckIn = await this.queryOne<any>(
              `SELECT timestamp FROM attendance_logs
               WHERE employee_id = ? AND (shift_date_key = ? OR date_key = ?) AND action_type = 'check_in'
               ORDER BY timestamp DESC LIMIT 1`,
              [emp.id, lastShiftKey, lastShiftKey]
            );
            const availability = evaluateNextCheckInAvailability({
              shiftStart: emp.shift_start,
              shiftEnd: emp.shift_end,
              shiftMode: emp.shift_mode,
              shiftDurationHours: emp.shift_duration_hours,
              lastCheckInAt: lastCheckIn?.timestamp || null,
              lastCheckOutAt: openShift.latestLog.timestamp,
              now: eventDate,
              timeZone: DEFAULT_TIMEZONE,
            });
            if (!availability.canCheckIn) {
              throw new BadRequestException(availability.lockReasonArabic);
            }
          }
        }
      }
    }

    let schedWindow = resolveScheduledShiftWindow(emp, eventDate, DEFAULT_TIMEZONE);
    if (isSpecialNewShiftCheckIn) {
      const durMins = Math.max(60, Number(schedWindow.scheduledDurationMinutes || 480));
      const endDate = new Date(eventDate.getTime() + durMins * 60000);
      schedWindow = {
        ...schedWindow,
        shiftDateKey: dateKey,
        shiftMode: resolvedCheckInMode,
        scheduledStartIso: isoTime,
        scheduledEndIso: endDate.toISOString(),
        scheduledStartUtc: eventDate,
        scheduledEndUtc: endDate,
      };
    }
    const shiftDateKey =
      action_type === 'check_in'
        ? isSpecialNewShiftCheckIn
          ? dateKey
          : schedWindow.shiftDateKey
        : openShift.isOpen
        ? openShift.shiftDateKey
        : schedWindow.shiftDateKey;

    const checkInMetrics = isSpecialNewShiftCheckIn
      ? {
          lateMinutes: 0,
          earlyArrivalMinutes: 0,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 0,
          netWorkedMinutes: 0,
          scheduledDurationMinutes: schedWindow.scheduledDurationMinutes,
          punctualityStatus: 'on_time' as const,
          autoCloseDeadlineUtc: schedWindow.scheduledEndUtc,
          autoCloseDeadlineIso: schedWindow.scheduledEndIso,
        }
      : computeShiftMetrics({
          scheduledStartUtc: schedWindow.scheduledStartUtc,
          scheduledEndUtc: schedWindow.scheduledEndUtc,
          actualCheckInUtc: eventDate,
          policy,
        });

    let lateMinutes = 0;
    if (action_type === 'check_in' && !isSpecialNewShiftCheckIn) {
      const existingCheckIn = await this.queryOne(
        "SELECT id FROM attendance_logs WHERE employee_id = ? AND (date_key = ? OR shift_date_key = ?) AND action_type = 'check_in'",
        [emp.id, dateKey, shiftDateKey]
      );
      if (!existingCheckIn) {
        lateMinutes = checkInMetrics.lateMinutes;
      }
    }

    const settings = await this.getSettingsMap();
    const defaultMaxBreak = Number(policy.max_break_minutes || settings.max_break_minutes || 30);
    let finalAllowedBreak = 0;
    let finalBreakDuration = 0;
    let finalBreakReason = String(break_reason || '').trim().slice(0, 120);

    if (action_type === 'break_start') {
      const parsedAllowed = Number(normalizeDigits(String(allowed_break_minutes || '')));
      finalAllowedBreak =
        Number.isFinite(parsedAllowed) && parsedAllowed > 0 ? parsedAllowed : defaultMaxBreak;
    } else if (
      action_type === 'break_end' ||
      (action_type === 'check_out' && openShift.latestLog?.action_type === 'break_start')
    ) {
      let lastBreakStart: any = null;
      if (openShift.shiftId && this.schemaCaps.attendanceLogsV5) {
        lastBreakStart = await this.queryOne<any>(
          `SELECT * FROM attendance_logs
           WHERE employee_id = ? AND shift_id = ? AND action_type = 'break_start'
           ORDER BY timestamp DESC LIMIT 1`,
          [emp.id, openShift.shiftId]
        );
      }
      if (!lastBreakStart) {
        lastBreakStart = await this.queryOne<any>(
          `SELECT * FROM attendance_logs
           WHERE employee_id = ? AND (shift_date_key = ? OR date_key = ?) AND action_type = 'break_start'
           ORDER BY timestamp DESC LIMIT 1`,
          [emp.id, shiftDateKey, dateKey]
        );
      }

      if (lastBreakStart) {
        finalBreakDuration = Math.max(
          1,
          Math.round(
            (eventDate.getTime() - new Date(lastBreakStart.timestamp).getTime()) / 60000
          )
        );
        finalAllowedBreak = Number(lastBreakStart.allowed_break_minutes) || defaultMaxBreak;
        if (!finalBreakReason) {
          finalBreakReason = lastBreakStart.break_reason || '';
        }
        await this.execute('UPDATE attendance_logs SET break_duration_minutes = ? WHERE id = ?', [
          finalBreakDuration,
          lastBreakStart.id,
        ]);
      }
    }

    const finalNote =
      note ||
      (action_type === 'break_start' && finalBreakReason
        ? `بريك (${finalAllowedBreak} د) - ${finalBreakReason}`
        : action_type === 'break_end' && finalBreakDuration > 0
        ? `عودة من بريك بعد ${finalBreakDuration} دقيقة (المسموح ${finalAllowedBreak} د)`
        : '');

    const isAutoConfirmed = Boolean(autoVerified) && cctv_status !== 'pending';
    const finalCctvStatus: 'pending' | 'confirmed' | 'mismatch' = isAutoConfirmed
      ? cctv_status || 'confirmed'
      : 'pending';
    const finalVerifiedFlag = isAutoConfirmed && finalCctvStatus === 'confirmed' ? 1 : 0;
    const finalVerifiedAt = isAutoConfirmed ? isoTime : '';
    const finalVerifiedBy = isAutoConfirmed ? String(verified_by || recorded_by || '').trim() : '';
    const localHHMM = getLocalTimeHMS(eventDate, DEFAULT_TIMEZONE).slice(0, 5);
    const finalObservedTime = isAutoConfirmed
      ? String(cctv_observed_time || '').trim().slice(0, 20) || localHHMM
      : '';
    const finalCctvNote = isAutoConfirmed ? String(cctv_note || '').trim().slice(0, 300) : '';

    // Resolve or allocate shiftId before inserting attendance_logs
    // Every check_in always creates a brand-new shift row; closed previous shifts stay immutable.
    let shiftId = '';
    let existingShiftRow: any = null;
    try {
      if (action_type === 'check_in') {
        existingShiftRow = null;
        shiftId = crypto.randomUUID();
      } else {
        if (openShift.shiftId) {
          existingShiftRow = await this.queryOne<any>(
            'SELECT * FROM attendance_shifts WHERE id = ? LIMIT 1',
            [openShift.shiftId]
          );
        }
        if (!existingShiftRow) {
          existingShiftRow = await this.queryOne<any>(
            `SELECT * FROM attendance_shifts
             WHERE employee_id = ? AND status IN ('open', 'on_break')
             ORDER BY check_in_at DESC LIMIT 1`,
            [emp.id]
          );
        }
        if (!existingShiftRow) {
          existingShiftRow = await this.queryOne<any>(
            `SELECT * FROM attendance_shifts
             WHERE employee_id = ? AND shift_date_key = ?
             ORDER BY created_at DESC LIMIT 1`,
            [emp.id, shiftDateKey]
          );
        }
        shiftId = existingShiftRow?.id || crypto.randomUUID();
      }
    } catch {
      shiftId = crypto.randomUUID();
    }

    const attLogId = requestedId ? String(requestedId) : crypto.randomUUID();
    const cleanSource = String(source || 'direct').trim() || 'direct';
    const cleanReqId = String(request_id || '').trim();
    const cleanAutoClosed = auto_closed ? 1 : 0;

    if (this.schemaCaps.attendanceLogsV5 && this.schemaCaps.attendanceCctvMeta) {
      await this.execute(
        `INSERT INTO attendance_logs (
          id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
          late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
          note, proof_url, recorded_by, verified_by_cctv, verified_at,
          verified_by, cctv_status, cctv_observed_time, cctv_note,
          branch_id, shift_id, source, request_id, auto_closed, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          attLogId,
          emp.id,
          emp.name,
          emp.department,
          action_type,
          isoTime,
          dateKey,
          shiftDateKey,
          lateMinutes,
          finalAllowedBreak,
          finalBreakDuration,
          finalBreakReason,
          finalNote,
          proof_url,
          recorded_by,
          finalVerifiedFlag,
          finalVerifiedAt,
          finalVerifiedBy,
          finalCctvStatus,
          finalObservedTime,
          finalCctvNote,
          branchId,
          shiftId,
          cleanSource,
          cleanReqId,
          cleanAutoClosed,
        ]
      );
    } else if (this.schemaCaps.attendanceCctvMeta) {
      await this.execute(
        `INSERT INTO attendance_logs (
          id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
          late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
          note, proof_url, recorded_by, verified_by_cctv, verified_at,
          verified_by, cctv_status, cctv_observed_time, cctv_note, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          attLogId,
          emp.id,
          emp.name,
          emp.department,
          action_type,
          isoTime,
          dateKey,
          shiftDateKey,
          lateMinutes,
          finalAllowedBreak,
          finalBreakDuration,
          finalBreakReason,
          finalNote,
          proof_url,
          recorded_by,
          finalVerifiedFlag,
          finalVerifiedAt,
          finalVerifiedBy,
          finalCctvStatus,
          finalObservedTime,
          finalCctvNote,
        ]
      );
    } else {
      await this.execute(
        `INSERT INTO attendance_logs (
          id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
          late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
          note, proof_url, recorded_by, verified_by_cctv, verified_at, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          attLogId,
          emp.id,
          emp.name,
          emp.department,
          action_type,
          isoTime,
          dateKey,
          shiftDateKey,
          lateMinutes,
          finalAllowedBreak,
          finalBreakDuration,
          finalBreakReason,
          finalNote,
          proof_url,
          recorded_by,
          finalVerifiedFlag,
          finalVerifiedAt,
        ]
      );
    }

    // Maintain attendance_shifts rollup record
    try {
      const nowIso = new Date().toISOString();
      if (action_type === 'check_in') {
        if (existingShiftRow) {
          await this.execute(
            `UPDATE attendance_shifts
             SET check_out_at = '',
                 check_out_log_id = '',
                 status = 'open',
                 auto_closed = 0,
                 auto_close_reason = '',
                 needs_hr_review = 0,
                 updated_at = ?
             WHERE id = ?`,
            [nowIso, shiftId]
          );
        } else {
          await this.execute(
            `INSERT INTO attendance_shifts (
              id, branch_id, employee_id, employee_name, department, shift_date_key, shift_mode,
              scheduled_start, scheduled_end, scheduled_duration_minutes, check_in_at, check_out_at,
              status, punctuality_status, late_minutes, early_arrival_minutes, early_leave_minutes,
              overtime_minutes, total_break_minutes, net_worked_minutes, auto_closed, auto_close_reason,
              needs_hr_review, check_in_log_id, check_out_log_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'open', ?, ?, ?, 0, 0, 0, 0, 0, '', 0, ?, '', ?, ?)
            ON CONFLICT (id) DO NOTHING`,
            [
              shiftId,
              branchId,
              emp.id,
              emp.name,
              emp.department,
              shiftDateKey,
              schedWindow.shiftMode,
              schedWindow.scheduledStartIso,
              schedWindow.scheduledEndIso,
              schedWindow.scheduledDurationMinutes,
              isoTime,
              checkInMetrics.punctualityStatus,
              lateMinutes,
              checkInMetrics.earlyArrivalMinutes,
              attLogId,
              nowIso,
              nowIso,
            ]
          );
        }
      } else if (action_type === 'break_start') {
        if (existingShiftRow) {
          await this.execute('UPDATE attendance_shifts SET updated_at = ? WHERE id = ?', [
            nowIso,
            shiftId,
          ]);
        }
      } else if (action_type === 'break_end') {
        if (existingShiftRow) {
          await this.execute(
            `UPDATE attendance_shifts
             SET total_break_minutes = COALESCE(total_break_minutes, 0) + ?,
                 updated_at = ?
             WHERE id = ?`,
            [finalBreakDuration, nowIso, shiftId]
          );
        }
      } else if (action_type === 'check_out') {
        const updatedBreakMinutes =
          Number(existingShiftRow?.total_break_minutes || 0) + finalBreakDuration;
        const schedStartForOut =
          existingShiftRow?.scheduled_start || schedWindow.scheduledStartIso;
        const schedEndForOut = existingShiftRow?.scheduled_end || schedWindow.scheduledEndIso;
        const actualInForOut =
          existingShiftRow?.check_in_at || openShift.checkInLog?.timestamp || isoTime;

        const outMetrics = computeShiftMetrics({
          scheduledStartUtc: schedStartForOut,
          scheduledEndUtc: schedEndForOut,
          actualCheckInUtc: actualInForOut,
          actualCheckOutUtc: eventDate,
          totalBreakMinutes: updatedBreakMinutes,
          autoClosed: Boolean(cleanAutoClosed),
          policy,
        });

        const finalStatus = cleanAutoClosed ? 'auto_closed' : 'closed';
        const existingMode = String(existingShiftRow?.shift_mode || '').trim();
        let finalLate = existingShiftRow ? existingShiftRow.late_minutes ?? outMetrics.lateMinutes : outMetrics.lateMinutes;
        let finalEarlyArr = existingShiftRow
          ? existingShiftRow.early_arrival_minutes ?? outMetrics.earlyArrivalMinutes
          : outMetrics.earlyArrivalMinutes;
        let finalEarlyLeave = outMetrics.earlyLeaveMinutes;
        let finalOvertime = outMetrics.overtimeMinutes;
        let finalPunctuality = outMetrics.punctualityStatus;

        if (existingMode === 'extra_shift') {
          finalLate = 0;
          finalEarlyArr = 0;
          finalEarlyLeave = 0;
          finalOvertime = cleanAutoClosed ? 0 : outMetrics.netWorkedMinutes;
          finalPunctuality = cleanAutoClosed ? 'auto_closed' : 'on_time';
        } else if (existingMode === 'reopen_new_shift') {
          finalLate = 0;
          finalEarlyArr = 0;
          finalPunctuality = cleanAutoClosed ? 'auto_closed' : 'on_time';
        }

        if (existingShiftRow) {
          await this.execute(
            `UPDATE attendance_shifts
             SET check_out_at = ?,
                 check_out_log_id = ?,
                 status = ?,
                 punctuality_status = ?,
                 late_minutes = ?,
                 early_arrival_minutes = ?,
                 early_leave_minutes = ?,
                 overtime_minutes = ?,
                 total_break_minutes = ?,
                 net_worked_minutes = ?,
                 auto_closed = ?,
                 updated_at = ?
             WHERE id = ?`,
            [
              isoTime,
              attLogId,
              finalStatus,
              finalPunctuality,
              finalLate,
              finalEarlyArr,
              finalEarlyLeave,
              finalOvertime,
              updatedBreakMinutes,
              outMetrics.netWorkedMinutes,
              cleanAutoClosed,
              nowIso,
              shiftId,
            ]
          );
        } else {
          await this.execute(
            `INSERT INTO attendance_shifts (
              id, branch_id, employee_id, employee_name, department, shift_date_key, shift_mode,
              scheduled_start, scheduled_end, scheduled_duration_minutes, check_in_at, check_out_at,
              status, punctuality_status, late_minutes, early_arrival_minutes, early_leave_minutes,
              overtime_minutes, total_break_minutes, net_worked_minutes, auto_closed, auto_close_reason,
              needs_hr_review, check_in_log_id, check_out_log_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)
            ON CONFLICT (id) DO NOTHING`,
            [
              shiftId,
              branchId,
              emp.id,
              emp.name,
              emp.department,
              shiftDateKey,
              schedWindow.shiftMode,
              schedStartForOut,
              schedEndForOut,
              outMetrics.scheduledDurationMinutes,
              actualInForOut,
              isoTime,
              finalStatus,
              finalPunctuality,
              finalLate,
              finalEarlyArr,
              finalEarlyLeave,
              finalOvertime,
              updatedBreakMinutes,
              outMetrics.netWorkedMinutes,
              cleanAutoClosed,
              cleanAutoClosed ? 1 : 0,
              openShift.checkInLog?.id || '',
              attLogId,
              nowIso,
              nowIso,
            ]
          );
        }
      }
    } catch {
      // non-fatal if attendance_shifts not yet provisioned
    }

    if (action_type === 'check_in') {
      try {
        const cancelAt = new Date().toISOString();
        await this.execute(
          `UPDATE attendance_absences
           SET status = 'cancelled', cancelled_by_name = 'حضور فعلي', cancelled_at = ?, updated_at = ?
           WHERE employee_id = ? AND date_key = ? AND status = 'active'`,
          [cancelAt, cancelAt, emp.id, dateKey]
        );
      } catch {
        // non-fatal if attendance_absences table is empty or not yet provisioned
      }
    }

    const actionArabicMap: Record<string, string> = {
      check_in: 'حضور',
      break_start: `بدء استراحة (${finalAllowedBreak} دقيقة)`,
      break_end: `عودة من استراحة (قضى ${finalBreakDuration} دقيقة)`,
      check_out: 'انصراف',
    };

    await this.recordAuditLog({
      userId: actorUser?.id || emp.id,
      userName: actorUser?.display_name || recorded_by,
      role: actorUser?.role || '',
      action: `حركة موظف: ${actionArabicMap[action_type] || action_type}`,
      details: `الموظف "${emp.name}" (${emp.department}) — شفت ${shiftDateKey}${dateKey !== shiftDateKey ? ` [ممتد لليوم ${dateKey}]` : ''}${finalNote ? ` — ${finalNote}` : ''}`,
      ip,
      severity:
        action_type === 'break_end' &&
        finalAllowedBreak > 0 &&
        finalBreakDuration > finalAllowedBreak
          ? 'warning'
          : 'info',
    });

    const inserted = await this.queryOne<any>('SELECT * FROM attendance_logs WHERE id = ?', [
      attLogId,
    ]);
    if (inserted && !this.schemaCaps.attendanceCctvMeta) {
      return {
        ...inserted,
        shift_id: inserted.shift_id || shiftId,
        verified_by: finalVerifiedBy,
        cctv_status: finalCctvStatus,
        cctv_observed_time: finalObservedTime,
        cctv_note: finalCctvNote,
      };
    }
    return inserted ? { ...inserted, shift_id: inserted.shift_id || shiftId } : inserted;
  }

  async ensureCatalogProduct({
    name,
    category = 'بقالة جافة',
    unit = '',
    supplier_id = '',
  }: {
    name: string;
    category?: string;
    unit?: string;
    supplier_id?: string;
  }): Promise<string> {
    const cleanName = String(name || '').trim();
    if (!cleanName) return '';
    const existing = await this.queryOne<any>(
      'SELECT * FROM product_catalog WHERE LOWER(name) = LOWER(?) LIMIT 1',
      [cleanName]
    );
    const now = new Date().toISOString();
    if (existing) {
      await this.execute(
        `UPDATE product_catalog
         SET is_active = 1,
             usage_count = COALESCE(usage_count, 0) + 1,
             default_unit = CASE WHEN ? != '' THEN ? ELSE default_unit END,
             updated_at = ?
         WHERE id = ?`,
        [unit, unit, now, existing.id]
      );
      return existing.id;
    }
    const newId = crypto.randomUUID();
    await this.execute(
      `INSERT INTO product_catalog (id, name, category, default_unit, supplier_id, usage_count, is_active, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, ?)`,
      [newId, cleanName, category || 'بقالة جافة', unit || '', supplier_id || '', now]
    );
    return newId;
  }

  private parseScheduleSettingsFromMap(settings: Record<string, string>): ScheduleSettings {
    const rawReqMgr = String(settings.dayoff_swap_requires_manager_approval ?? '')
      .trim()
      .toLowerCase();
    const swapRequiresManagerApproval = rawReqMgr === 'true' || rawReqMgr === '1';

    const parseMin = (raw: string | undefined, fallback: number): number => {
      if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
      const n = Number(normalizeDigits(String(raw)).trim());
      if (!Number.isFinite(n) || n < 0) return fallback;
      return Math.floor(n);
    };

    return {
      swapRequiresManagerApproval,
      minOnDuty: {
        cashiers: parseMin(settings.dayoff_min_onduty_cashiers, 2),
        hall: parseMin(settings.dayoff_min_onduty_hall, 2),
        security_cctv: parseMin(settings.dayoff_min_onduty_security_cctv, 1),
      },
    };
  }

  async getScheduleSettings(settingsMap?: Record<string, string>): Promise<ScheduleSettings> {
    const map = settingsMap || (await this.getSettingsMap());
    return this.parseScheduleSettingsFromMap(map);
  }

  private resolveEmployeeFromList(auth: AuthContext | null, activeEmployees: any[]): any | null {
    if (!auth?.user || auth.user.role === 'kiosk') return null;
    const directEmpId = String(auth.user.employee_id || '').trim();
    if (directEmpId) {
      const byId = activeEmployees.find((e) => e.id === directEmpId);
      if (byId) return byId;
    }
    const cleanName = String(auth.user.display_name || '').trim();
    if (!cleanName) return null;
    const exact = activeEmployees.find((e) => String(e.name || '').trim() === cleanName);
    if (exact) return exact;
    const lowerTarget = cleanName.toLowerCase();
    return (
      activeEmployees.find((e) => String(e.name || '').trim().toLowerCase() === lowerTarget) ||
      null
    );
  }

  async resolveEmployeeForAuth(auth: AuthContext | null): Promise<any | null> {
    if (!auth?.user || auth.user.role === 'kiosk') return null;
    const directEmpId = String(auth.user.employee_id || '').trim();
    if (directEmpId) {
      const emp = await this.queryOne<any>(
        'SELECT * FROM employees WHERE id = ? AND is_active = 1 LIMIT 1',
        [directEmpId]
      );
      if (emp) return emp;
    }
    const cleanName = String(auth.user.display_name || '').trim();
    if (!cleanName) return null;
    const exactMatch = await this.queryOne<any>(
      'SELECT * FROM employees WHERE is_active = 1 AND name = ? LIMIT 1',
      [cleanName]
    );
    if (exactMatch) return exactMatch;
    const allActive = await this.queryAll<any>('SELECT * FROM employees WHERE is_active = 1');
    return this.resolveEmployeeFromList(auth, allActive);
  }

  async resolveTeamGroupForAuth(
    auth: AuthContext | null,
    defaultsMap?: Map<string, any>
  ): Promise<ScheduleTeamGroup> {
    if (!auth?.user) return 'hall';
    const emp = await this.resolveEmployeeForAuth(auth);
    if (emp) {
      let defaultRow: any = defaultsMap ? defaultsMap.get(emp.id) : undefined;
      if (defaultRow === undefined && !defaultsMap) {
        defaultRow = await this.queryOne<any>(
          'SELECT team_group FROM employee_dayoff_defaults WHERE employee_id = ? LIMIT 1',
          [emp.id]
        );
      }
      const explicitGroup =
        typeof defaultRow === 'string' ? defaultRow : defaultRow?.team_group;
      if (isScheduleTeamGroup(explicitGroup)) {
        return explicitGroup;
      }
      return inferScheduleTeam(emp);
    }
    return inferScheduleTeam({ role: auth.user.role });
  }

  private enrichEmployeeScheduleDayOff(
    emp: any,
    defaultRow: any,
    overrideRow: any
  ): {
    team_group: ScheduleTeamGroup;
    default_day_of_week: ScheduleWeekday | null;
    effective_day_of_week: ScheduleWeekday | null;
    is_override: boolean;
    override_source: string | null;
    swap_request_id: string | null;
  } {
    const teamGroup: ScheduleTeamGroup = isScheduleTeamGroup(overrideRow?.team_group)
      ? overrideRow.team_group
      : isScheduleTeamGroup(defaultRow?.team_group)
      ? defaultRow.team_group
      : inferScheduleTeam(emp);

    const defaultDay: ScheduleWeekday | null = isScheduleWeekday(defaultRow?.day_of_week)
      ? defaultRow.day_of_week
      : null;

    const hasValidOverride = Boolean(overrideRow && isScheduleWeekday(overrideRow.day_of_week));
    const effectiveDay: ScheduleWeekday | null = hasValidOverride
      ? (overrideRow.day_of_week as ScheduleWeekday)
      : defaultDay;

    const isOverride = Boolean(
      hasValidOverride &&
        (overrideRow.source !== 'revert' || overrideRow.day_of_week !== defaultDay)
    );

    return {
      team_group: teamGroup,
      default_day_of_week: defaultDay,
      effective_day_of_week: effectiveDay,
      is_override: isOverride,
      override_source: hasValidOverride ? String(overrideRow.source || 'manual') : null,
      swap_request_id:
        hasValidOverride && overrideRow.swap_request_id
          ? String(overrideRow.swap_request_id)
          : null,
    };
  }

  async getEffectiveWeekSchedule(
    weekStartSaturday: string,
    options?: { includeInactiveWithOverrides?: boolean }
  ): Promise<EffectiveScheduleEmployee[]> {
    const weekStart = getSaturdayWeekStart(weekStartSaturday);
    let activeEmployees: any[] = [];
    let defaultRows: any[] = [];
    let overrideRows: any[] = [];

    if (this.useSupabaseRpc) {
      try {
        const batchResults = await execSupabaseRpcBatch([
          {
            sql: 'SELECT * FROM employees WHERE is_active = 1 ORDER BY department, emp_code, name',
          },
          { sql: 'SELECT * FROM employee_dayoff_defaults' },
          {
            sql: 'SELECT * FROM weekly_dayoff_overrides WHERE week_start_date = ?',
            params: [weekStart],
          },
        ]);
        this.storageMode = 'supabase_postgres';
        activeEmployees = batchResults[0]?.rows || [];
        defaultRows = batchResults[1]?.rows || [];
        overrideRows = batchResults[2]?.rows || [];
      } catch (err) {
        if (this.isServerless || !this.sqliteDb) throw err;
        this.storageMode = 'sqlite_local';
      }
    }

    if (!this.useSupabaseRpc || this.storageMode === 'sqlite_local') {
      [activeEmployees, defaultRows, overrideRows] = await Promise.all([
        this.queryAll<any>(
          'SELECT * FROM employees WHERE is_active = 1 ORDER BY department, emp_code, name'
        ),
        this.queryAll<any>('SELECT * FROM employee_dayoff_defaults'),
        this.queryAll<any>(
          'SELECT * FROM weekly_dayoff_overrides WHERE week_start_date = ?',
          [weekStart]
        ),
      ]);
    }

    let combinedEmployees = activeEmployees;
    if (options?.includeInactiveWithOverrides && overrideRows.length > 0) {
      const activeIds = new Set(activeEmployees.map((e) => e.id));
      const missingIds = Array.from(
        new Set(
          overrideRows
            .map((o) => String(o.employee_id || ''))
            .filter((id) => id && !activeIds.has(id))
        )
      );
      if (missingIds.length > 0) {
        const placeholders = missingIds.map(() => '?').join(', ');
        const inactiveRows = await this.queryAll<any>(
          `SELECT * FROM employees WHERE id IN (${placeholders}) ORDER BY department, emp_code, name`,
          missingIds
        );
        combinedEmployees = [...activeEmployees, ...inactiveRows];
      }
    }

    const defaultsByEmp = new Map<string, any>(defaultRows.map((d) => [d.employee_id, d]));
    const overridesByEmp = new Map<string, any>(overrideRows.map((o) => [o.employee_id, o]));

    if (this.needsProfileAvatarFallback && !this.schemaCaps.employeesAvatars) {
      const avatarMap = await this.loadProfileAvatarsMap();
      this.applyProfileAvatarMap(avatarMap, { employees: combinedEmployees });
    }

    return combinedEmployees.map((emp) => ({
      ...emp,
      ...this.enrichEmployeeScheduleDayOff(
        emp,
        defaultsByEmp.get(emp.id),
        overridesByEmp.get(emp.id)
      ),
    }));
  }

  async buildBootstrapData(
    dateKey: string | undefined,
    auth: AuthContext | null,
    cloudRealtimeConfig?: Record<string, any>
  ) {
    await this.sweepOverdueOpenShifts().catch(() => {});

    const targetDate = dateKey || getLocalDateKey(new Date(), DEFAULT_TIMEZONE);
    const prevDate = getPreviousDateKey(targetDate, DEFAULT_TIMEZONE);
    const todayKey = getLocalDateKey(new Date(), DEFAULT_TIMEZONE);
    const weekStartDate = getSaturdayWeekStart(targetDate);
    const todayWeekday = getWeekdayCodeFromDateKey(targetDate);
    const isInternalSnap = !auth;

    const canAttendance =
      isInternalSnap ||
      auth!.has('attendance:self') ||
      auth!.has('attendance:self_request') ||
      auth!.has('attendance:read') ||
      auth!.has('attendance:write') ||
      auth!.has('attendance:verify') ||
      auth!.has('attendance:kiosk') ||
      auth!.has('attendance:requests_approve') ||
      auth!.has('attendance:hr_review') ||
      auth!.has('staff:manage') ||
      auth!.has('reports:view');

    const canReadAttendanceLogs =
      isInternalSnap ||
      auth!.has('attendance:read') ||
      auth!.has('attendance:verify') ||
      auth!.has('reports:view');

    const canTrucks =
      isInternalSnap ||
      auth!.has('trucks:read') ||
      auth!.has('trucks:write') ||
      auth!.has('suppliers:manage') ||
      auth!.has('reports:view');

    const canShortages =
      isInternalSnap ||
      auth!.has('shortages:read') ||
      auth!.has('shortages:write') ||
      auth!.has('shortages:manage');

    const canNotes =
      isInternalSnap ||
      auth!.has('notes:read') ||
      auth!.has('notes:write') ||
      auth!.has('reports:view');

    const canHandover =
      isInternalSnap || auth!.has('handover:manage') || auth!.has('reports:view');

    const canChat = isInternalSnap || auth!.has('chat:read') || auth!.has('chat:write');
    const canScheduleRead =
      isInternalSnap ||
      auth!.has('schedule:read') ||
      auth!.has('schedule:manage') ||
      auth!.has('schedule:swap_request');
    const canScheduleManage = isInternalSnap || auth!.has('schedule:manage');
    const canScheduleSwap =
      isInternalSnap || auth!.has('schedule:swap_request') || auth!.has('schedule:manage');
    const canSeeSupplierDirectory = Boolean(
      canTrucks || (auth && auth.has('shortages:manage'))
    );
    const canManageStaffOrUsers =
      isInternalSnap || Boolean(auth && (auth.has('staff:manage') || auth.has('users:manage')));

    let settings: Record<string, string> = {};
    let employees: any[] = [];
    let directLogs: any[] = [];
    let prevShiftLogs: any[] = [];
    let activeSysUsersAll: any[] = [];
    let suppliers: any[] = [];
    let truckLogs: any[] = [];
    let shortages: any[] = [];
    let productCatalog: any[] = [];
    let notes: any[] = [];
    let teamMessages: any[] = [];
    let rawHandovers: any[] = [];
    let dayoffDefaults: any[] = [];
    let dayoffOverrides: any[] = [];
    let rawPendingSwaps: any[] = [];
    let rolePoliciesRows: any[] = [];
    let profileAvatarsMap = new Map<
      string,
      { avatar_url: string; avatar_preset: string; avatar_color: string }
    >();

    if (this.useSupabaseRpc) {
      try {
        const includeProfileAvatarsInBatch =
          this.needsProfileAvatarFallback && (await this.ensureProfileAvatarsTable());
        const batchStatements: Array<{ sql: string; params?: any[] }> = [
          { sql: 'SELECT key, value FROM settings' },
          {
            sql: 'SELECT * FROM employees WHERE is_active = 1 ORDER BY department, emp_code, name',
          },
          {
            sql: 'SELECT * FROM attendance_logs WHERE date_key = ? OR shift_date_key = ? ORDER BY timestamp DESC',
            params: [targetDate, targetDate],
          },
          {
            sql: 'SELECT * FROM attendance_logs WHERE date_key = ? OR shift_date_key = ? ORDER BY timestamp ASC',
            params: [prevDate, prevDate],
          },
          {
            sql: 'SELECT * FROM system_users WHERE is_active = 1 ORDER BY display_name',
          },
          {
            sql: 'SELECT * FROM suppliers WHERE is_active = 1 ORDER BY has_pending_return DESC, name',
          },
          {
            sql: `SELECT * FROM truck_logs
                  WHERE status = 'unloading' OR date_key = ?
                  ORDER BY CASE WHEN status = 'unloading' THEN 0 ELSE 1 END, arrival_time DESC`,
            params: [targetDate],
          },
          {
            sql: `SELECT * FROM shortages
                  WHERE status IN ('open', 'ordered') OR date_key = ?
                  ORDER BY
                    CASE status WHEN 'open' THEN 0 WHEN 'ordered' THEN 1 ELSE 2 END,
                    CASE urgency WHEN 'out_of_stock' THEN 0 ELSE 1 END,
                    updated_at DESC`,
            params: [targetDate],
          },
          {
            sql: 'SELECT * FROM product_catalog WHERE is_active = 1 ORDER BY usage_count DESC, name ASC',
          },
          {
            sql: `SELECT * FROM notes
                  WHERE is_open_handover = 1 OR date_key = ?
                  ORDER BY is_open_handover DESC, timestamp DESC`,
            params: [targetDate],
          },
          {
            sql: 'SELECT * FROM team_messages ORDER BY is_pinned DESC, timestamp DESC LIMIT 120',
          },
          {
            sql: 'SELECT * FROM shift_handovers ORDER BY timestamp DESC LIMIT 40',
          },
          {
            sql: 'SELECT * FROM employee_dayoff_defaults',
          },
          {
            sql: 'SELECT * FROM weekly_dayoff_overrides WHERE week_start_date = ?',
            params: [weekStartDate],
          },
          {
            sql: "SELECT * FROM dayoff_swap_requests WHERE status IN ('pending_requester', 'pending_peer', 'pending_manager') ORDER BY created_at DESC",
          },
          {
            sql: 'SELECT * FROM role_policies',
          },
          ...(includeProfileAvatarsInBatch
            ? [
                {
                  sql: 'SELECT entity_type, entity_id, avatar_url, avatar_preset, avatar_color FROM profile_avatars',
                },
              ]
            : []),
        ];
        const batchResults = await execSupabaseRpcBatch(batchStatements);

        this.storageMode = 'supabase_postgres';
        const settingsRows = batchResults[0]?.rows || [];
        settings = Object.fromEntries(settingsRows.map((r: any) => [r.key, r.value]));
        if (settings.session_hmac_secret) {
          this.cachedSessionSecret = settings.session_hmac_secret;
        }
        employees = canAttendance || canScheduleRead ? batchResults[1]?.rows || [] : [];
        directLogs = canAttendance ? batchResults[2]?.rows || [] : [];
        prevShiftLogs = canAttendance ? batchResults[3]?.rows || [] : [];
        activeSysUsersAll = batchResults[4]?.rows || [];
        suppliers = canSeeSupplierDirectory ? batchResults[5]?.rows || [] : [];
        truckLogs = canTrucks ? batchResults[6]?.rows || [] : [];
        shortages = canShortages ? batchResults[7]?.rows || [] : [];
        productCatalog = canShortages ? batchResults[8]?.rows || [] : [];
        notes = canNotes ? batchResults[9]?.rows || [] : [];
        teamMessages = canChat ? batchResults[10]?.rows || [] : [];
        rawHandovers = canHandover ? batchResults[11]?.rows || [] : [];
        dayoffDefaults = canAttendance || canScheduleRead ? batchResults[12]?.rows || [] : [];
        dayoffOverrides = canAttendance || canScheduleRead ? batchResults[13]?.rows || [] : [];
        rawPendingSwaps = canScheduleRead ? batchResults[14]?.rows || [] : [];
        rolePoliciesRows = batchResults[15]?.rows || [];
        if (includeProfileAvatarsInBatch) {
          for (const r of batchResults[16]?.rows || []) {
            profileAvatarsMap.set(`${r.entity_type}:${r.entity_id}`, {
              avatar_url: String(r.avatar_url || '').trim(),
              avatar_preset: String(r.avatar_preset || '').trim(),
              avatar_color: String(r.avatar_color || '').trim(),
            });
          }
        }
      } catch (err) {
        if (this.isServerless) throw err;
        this.storageMode = 'sqlite_local';
      }
    }

    if (!this.useSupabaseRpc || this.storageMode === 'sqlite_local') {
      const [
        settingsRes,
        employeesRes,
        directLogsRes,
        prevShiftLogsRes,
        activeSysUsersRes,
        suppliersRes,
        truckLogsRes,
        shortagesRes,
        productCatalogRes,
        notesRes,
        teamMessagesRes,
        rawHandoversRes,
        dayoffDefaultsRes,
        dayoffOverridesRes,
        rawPendingSwapsRes,
        rolePoliciesRes,
      ] = await Promise.all([
        this.getSettingsMap(),
        canAttendance || canScheduleRead
          ? this.queryAll<any>(
              'SELECT * FROM employees WHERE is_active = 1 ORDER BY department, emp_code, name'
            )
          : Promise.resolve([]),
        canAttendance
          ? this.queryAll<any>(
              'SELECT * FROM attendance_logs WHERE date_key = ? OR shift_date_key = ? ORDER BY timestamp DESC',
              [targetDate, targetDate]
            )
          : Promise.resolve([]),
        canAttendance
          ? this.queryAll<any>(
              'SELECT * FROM attendance_logs WHERE date_key = ? OR shift_date_key = ? ORDER BY timestamp ASC',
              [prevDate, prevDate]
            )
          : Promise.resolve([]),
        this.queryAll<any>('SELECT * FROM system_users WHERE is_active = 1 ORDER BY display_name'),
        canSeeSupplierDirectory
          ? this.queryAll<any>(
              'SELECT * FROM suppliers WHERE is_active = 1 ORDER BY has_pending_return DESC, name'
            )
          : Promise.resolve([]),
        canTrucks
          ? this.queryAll<any>(
              `SELECT * FROM truck_logs
               WHERE status = 'unloading' OR date_key = ?
               ORDER BY CASE WHEN status = 'unloading' THEN 0 ELSE 1 END, arrival_time DESC`,
              [targetDate]
            )
          : Promise.resolve([]),
        canShortages
          ? this.queryAll<any>(
              `SELECT * FROM shortages
               WHERE status IN ('open', 'ordered') OR date_key = ?
               ORDER BY
                 CASE status WHEN 'open' THEN 0 WHEN 'ordered' THEN 1 ELSE 2 END,
                 CASE urgency WHEN 'out_of_stock' THEN 0 ELSE 1 END,
                 updated_at DESC`,
              [targetDate]
            )
          : Promise.resolve([]),
        canShortages
          ? this.queryAll<any>(
              'SELECT * FROM product_catalog WHERE is_active = 1 ORDER BY usage_count DESC, name ASC'
            )
          : Promise.resolve([]),
        canNotes
          ? this.queryAll<any>(
              `SELECT * FROM notes
               WHERE is_open_handover = 1 OR date_key = ?
               ORDER BY is_open_handover DESC, timestamp DESC`,
              [targetDate]
            )
          : Promise.resolve([]),
        canChat
          ? this.queryAll<any>(
              'SELECT * FROM team_messages ORDER BY is_pinned DESC, timestamp DESC LIMIT 120'
            )
          : Promise.resolve([]),
        canHandover
          ? this.queryAll<any>('SELECT * FROM shift_handovers ORDER BY timestamp DESC LIMIT 40')
          : Promise.resolve([]),
        canAttendance || canScheduleRead
          ? this.queryAll<any>('SELECT * FROM employee_dayoff_defaults')
          : Promise.resolve([]),
        canAttendance || canScheduleRead
          ? this.queryAll<any>(
              'SELECT * FROM weekly_dayoff_overrides WHERE week_start_date = ?',
              [weekStartDate]
            )
          : Promise.resolve([]),
        canScheduleRead
          ? this.queryAll<any>(
              "SELECT * FROM dayoff_swap_requests WHERE status IN ('pending_requester', 'pending_peer', 'pending_manager') ORDER BY created_at DESC"
            )
          : Promise.resolve([]),
        this.queryAll<any>('SELECT * FROM role_policies'),
      ]);

      settings = settingsRes;
      employees = employeesRes;
      directLogs = directLogsRes;
      prevShiftLogs = prevShiftLogsRes;
      activeSysUsersAll = activeSysUsersRes;
      suppliers = suppliersRes;
      truckLogs = truckLogsRes;
      shortages = shortagesRes;
      productCatalog = productCatalogRes;
      notes = notesRes;
      teamMessages = teamMessagesRes;
      rawHandovers = rawHandoversRes;
      dayoffDefaults = dayoffDefaultsRes;
      dayoffOverrides = dayoffOverridesRes;
      rawPendingSwaps = rawPendingSwapsRes;
      rolePoliciesRows = rolePoliciesRes;
      if (this.needsProfileAvatarFallback) {
        profileAvatarsMap = await this.loadProfileAvatarsMap();
      }
    }

    if (this.needsProfileAvatarFallback) {
      this.applyProfileAvatarMap(profileAvatarsMap, {
        users: activeSysUsersAll,
        employees,
        rolePolicies: rolePoliciesRows,
      });
    }

    const rolePoliciesByRole = this.buildRolePoliciesMapWithFallback(
      rolePoliciesRows,
      profileAvatarsMap
    );

    const [
      customRolesRows,
      activeBranchRow,
      attendancePolicy,
      pendingRequestsCountRow,
      pendingAutoClosedRow,
    ] = await Promise.all([
      this.queryAll<any>(
        'SELECT * FROM custom_roles WHERE is_active = 1 ORDER BY created_at ASC'
      ).catch(() => []),
      this.queryOne<any>("SELECT * FROM branches WHERE id = 'main' LIMIT 1").catch(() => null),
      this.getAttendancePolicy(V5_DEFAULT_BRANCH_ID),
      this.queryOne<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM attendance_requests WHERE status = 'pending'"
      ).catch(() => ({ cnt: 0 })),
      this.queryOne<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM attendance_shifts WHERE auto_closed = 1 AND needs_hr_review = 1'
      ).catch(() => ({ cnt: 0 })),
    ]);

    const activeBranch = activeBranchRow || {
      id: V5_DEFAULT_BRANCH_ID,
      code: 'MAIN',
      name: settings.branch_name || 'زايد مارت — الفرع الرئيسي',
      timezone: DEFAULT_TIMEZONE,
      brand_primary_color: '#22A05B',
      logo_url: '',
      address: '',
      is_active: 1,
    };
    const pendingAttendanceRequestsCount = Number(pendingRequestsCountRow?.cnt || 0);
    const pendingAutoClosedCount = Number(pendingAutoClosedRow?.cnt || 0);
    const empById = new Map<string, any>(employees.map((e) => [e.id, e]));

    let attendanceLogs: any[] = [];
    if (canAttendance) {
      const prevByEmp = new Map<string, any[]>();
      for (const l of prevShiftLogs) {
        if (!prevByEmp.has(l.employee_id)) prevByEmp.set(l.employee_id, []);
        prevByEmp.get(l.employee_id)!.push(l);
      }

      const mergedById = new Map<string, any>();
      for (const l of directLogs) {
        mergedById.set(l.id, l);
      }

      const nowDate = new Date();
      for (const [empId, empPrevLogs] of prevByEmp.entries()) {
        const lastPrev = empPrevLogs[empPrevLogs.length - 1];
        if (!lastPrev) continue;
        const touchedTargetDate = empPrevLogs.some((l) => l.date_key === targetDate);
        let isStillOpenFromYesterday = false;
        if (lastPrev.action_type !== 'check_out' && targetDate === todayKey) {
          const emp = empById.get(empId);
          const checkInPrev =
            empPrevLogs.find((l) => l.action_type === 'check_in') || lastPrev;
          const prevWin = resolveScheduledShiftWindow(
            emp,
            new Date(checkInPrev.timestamp),
            DEFAULT_TIMEZONE
          );
          isStillOpenFromYesterday = !isShiftOverdueForAutoCheckout(
            { status: 'open', scheduled_end: prevWin.scheduledEndIso },
            nowDate,
            attendancePolicy
          );
        }

        if (touchedTargetDate || isStillOpenFromYesterday) {
          const lastShiftKey = lastPrev.shift_date_key || lastPrev.date_key;
          for (const l of empPrevLogs) {
            if ((l.shift_date_key || l.date_key) === lastShiftKey) {
              mergedById.set(l.id, l);
            }
          }
        }
      }

      attendanceLogs = Array.from(mergedById.values()).sort((a, b) =>
        String(b.timestamp).localeCompare(String(a.timestamp))
      );
    }

    const logsByEmp = new Map<string, any[]>();
    for (let i = attendanceLogs.length - 1; i >= 0; i--) {
      const log = attendanceLogs[i];
      if (!logsByEmp.has(log.employee_id)) logsByEmp.set(log.employee_id, []);
      logsByEmp.get(log.employee_id)!.push(log);
    }

    let presentCount = 0;
    let onBreakCount = 0;
    let checkedOutCount = 0;
    let lateCount = 0;
    let unverifiedAttendanceCount = 0;
    let mismatchAttendanceCount = 0;
    const unverifiedEmployeeIds = new Set<string>();
    let scheduledOffCount = 0;
    let scheduledOffAbsentCount = 0;

    const resolveLogCctvStatus = (log: any): 'confirmed' | 'mismatch' | 'pending' => {
      if (log?.cctv_status === 'mismatch') return 'mismatch';
      if (log?.cctv_status === 'confirmed' || Number(log?.verified_by_cctv) === 1) {
        return 'confirmed';
      }
      return 'pending';
    };

    if (canAttendance) {
      for (const log of attendanceLogs) {
        if (!log?.employee_id || !empById.has(log.employee_id)) continue;
        if (Number(log.auto_closed) === 1) continue;
        const cctvSt = resolveLogCctvStatus(log);
        if (cctvSt === 'mismatch') {
          mismatchAttendanceCount += 1;
        } else if (cctvSt === 'pending') {
          unverifiedAttendanceCount += 1;
          unverifiedEmployeeIds.add(String(log.employee_id));
        }
      }
    }

    const linkedUsersByEmpId = new Map<
      string,
      { role: string; password: string; avatar_url: string; avatar_preset: string }
    >();
    if (employees.length > 0) {
      const secretHex = canManageStaffOrUsers
        ? settings.session_hmac_secret || (await this.getSessionSecret())
        : '';
      for (const u of activeSysUsersAll) {
        if (!u.employee_id) continue;
        linkedUsersByEmpId.set(u.employee_id, {
          role: u.role,
          password: canManageStaffOrUsers
            ? this.decryptPinCached(u.id, u.pin_cipher, secretHex)
            : '',
          avatar_url: u.avatar_url || '',
          avatar_preset: u.avatar_preset || '',
        });
      }
    }

    const defaultsByEmpId = new Map<string, any>(dayoffDefaults.map((d) => [d.employee_id, d]));
    const overridesByEmpId = new Map<string, any>(dayoffOverrides.map((o) => [o.employee_id, o]));
    const defaultMaxBreak = Number(settings.max_break_minutes || 30);

    const enrichedEmployees = employees.map((emp) => {
      const allEmpLogs = logsByEmp.get(emp.id) || [];
      const latestLog = allEmpLogs[allEmpLogs.length - 1] || null;
      const activeShiftKey = latestLog?.shift_date_key || latestLog?.date_key || targetDate;

      const dayShiftLogs = allEmpLogs.filter(
        (l) => (l.shift_date_key || l.date_key) === activeShiftKey
      );
      let empLogs = dayShiftLogs;
      if (latestLog?.shift_id) {
        const byShiftId = dayShiftLogs.filter((l) => l.shift_id === latestLog.shift_id);
        if (byShiftId.length > 0) empLogs = byShiftId;
      } else if (dayShiftLogs.length > 0) {
        let lastCheckInIdx = -1;
        for (let idx = dayShiftLogs.length - 1; idx >= 0; idx--) {
          if (dayShiftLogs[idx].action_type === 'check_in') {
            lastCheckInIdx = idx;
            break;
          }
        }
        if (lastCheckInIdx >= 0) empLogs = dayShiftLogs.slice(lastCheckInIdx);
      }

      const firstCheckIn =
        empLogs.find((l) => l.action_type === 'check_in') ||
        allEmpLogs.find((l) => l.action_type === 'check_in');

      let currentStatus = 'absent';
      if (latestLog) {
        if (latestLog.action_type === 'check_in' || latestLog.action_type === 'break_end') {
          currentStatus = 'present';
          presentCount += 1;
        } else if (latestLog.action_type === 'break_start') {
          currentStatus = 'on_break';
          onBreakCount += 1;
        } else if (latestLog.action_type === 'check_out') {
          currentStatus = 'checked_out';
          checkedOutCount += 1;
        }
      }

      const linkedInfo = linkedUsersByEmpId.get(emp.id);
      const scheduleInfo = this.enrichEmployeeScheduleDayOff(
        linkedInfo?.role ? { ...emp, system_role: linkedInfo.role } : emp,
        defaultsByEmpId.get(emp.id),
        overridesByEmpId.get(emp.id)
      );
      const isScheduledOff = Boolean(
        scheduleInfo.effective_day_of_week && scheduleInfo.effective_day_of_week === todayWeekday
      );
      const hasCheckInLogOnTargetDate = allEmpLogs.some(
        (l) =>
          l.action_type === 'check_in' &&
          (l.date_key === targetDate || l.shift_date_key === targetDate)
      );
      const workedOnDayOff = Boolean(isScheduledOff && hasCheckInLogOnTargetDate);
      if (isScheduledOff && !workedOnDayOff) {
        scheduledOffCount += 1;
      }
      if (currentStatus === 'absent' && isScheduledOff) {
        scheduledOffAbsentCount += 1;
      }

      const lateMinutes = firstCheckIn ? Number(firstCheckIn.late_minutes || 0) : 0;
      if (lateMinutes > 0) lateCount += 1;

      const resolvedEmpShift = resolveEmployeeShiftConfig(emp);
      const isCrossDayShift = Boolean(
        resolvedEmpShift.crossesMidnight ||
          (firstCheckIn && firstCheckIn.date_key !== targetDate) ||
          empLogs.some((l) => l.date_key !== (l.shift_date_key || l.date_key))
      );

      const breakStarts = empLogs.filter((l) => l.action_type === 'break_start');
      const breakEnds = empLogs.filter((l) => l.action_type === 'break_end');
      let totalBreakMinutes = breakEnds.reduce(
        (sum, l) => sum + (Number(l.break_duration_minutes) || 0),
        0
      );
      if (currentStatus === 'on_break' && latestLog) {
        const currentBreakElapsed = Math.max(
          0,
          Math.round((Date.now() - new Date(latestLog.timestamp).getTime()) / 60000)
        );
        totalBreakMinutes += currentBreakElapsed;
      }

      const checkOutLog = empLogs.filter((l) => l.action_type === 'check_out').pop() || null;
      const shiftDurationMinutes = firstCheckIn
        ? Math.max(
            0,
            Math.round(
              ((checkOutLog ? new Date(checkOutLog.timestamp).getTime() : Date.now()) -
                new Date(firstCheckIn.timestamp).getTime()) /
                60000
            )
          )
        : 0;

      const shiftDurationHours = resolvedEmpShift.durationHours;
      const shiftDurationLabel = formatShiftDurationArabic(shiftDurationHours);
      const scheduledShiftMinutes = Math.round(shiftDurationHours * 60);
      const netWorkedMinutes = Math.max(0, shiftDurationMinutes - totalBreakMinutes);
      const overtimeThreshold = Number(attendancePolicy?.overtime_min_minutes ?? 15);
      const earlyLeaveThreshold = Number(attendancePolicy?.early_leave_min_minutes ?? 10);
      const overtimeMinutes =
        currentStatus === 'checked_out' &&
        !Number(checkOutLog?.auto_closed) &&
        netWorkedMinutes >= scheduledShiftMinutes + overtimeThreshold
          ? netWorkedMinutes - scheduledShiftMinutes
          : 0;
      const earlyLeaveMinutes =
        currentStatus === 'checked_out' && netWorkedMinutes + earlyLeaveThreshold <= scheduledShiftMinutes
          ? scheduledShiftMinutes - netWorkedMinutes
          : 0;

      const nextCheckInAvailability =
        currentStatus === 'checked_out'
          ? evaluateNextCheckInAvailability({
              shiftStart: emp.shift_start,
              shiftEnd: emp.shift_end,
              shiftMode: emp.shift_mode,
              shiftDurationHours: emp.shift_duration_hours,
              lastCheckInAt: firstCheckIn ? firstCheckIn.timestamp : null,
              lastCheckOutAt: checkOutLog ? checkOutLog.timestamp : null,
              timeZone: DEFAULT_TIMEZONE,
            })
          : {
              canCheckIn: currentStatus === 'absent',
              nextShiftStartStr: emp.shift_start || '08:00',
              windowOpenTimeStr: emp.shift_start || '08:00',
              remainingMinutes: 0,
              lockReasonArabic: '',
            };

      const resolvedSystemRoleForAvatar =
        linkedInfo?.role ||
        emp.system_role ||
        inferDefaultRoleFromDepartment(emp.department, emp.role_title);
      const effectiveEmpAvatarUrl = this.resolveEffectiveAvatarUrl(
        linkedInfo,
        emp,
        rolePoliciesByRole.get(resolvedSystemRoleForAvatar)
      );
      const effectiveEmpAvatarPreset = String(
        emp.avatar_preset || linkedInfo?.avatar_preset || rolePoliciesByRole.get(resolvedSystemRoleForAvatar)?.avatar_preset || ''
      ).trim();

      if (auth && !canReadAttendanceLogs && !auth.has('staff:manage')) {
        return {
          id: emp.id,
          emp_code: emp.emp_code,
          name: emp.name,
          department: emp.department,
          avatar_color: emp.avatar_color,
          avatar_url: effectiveEmpAvatarUrl,
          avatar_preset: effectiveEmpAvatarPreset,
          shift_start: resolvedEmpShift.shiftStart,
          shift_end: resolvedEmpShift.shiftEnd,
          shift_mode: resolvedEmpShift.shiftMode,
          shift_duration_hours: resolvedEmpShift.durationHours,
          shiftDurationHours,
          shiftDurationLabel,
          currentStatus,
          isCrossDayShift,
          shiftDateKey: activeShiftKey,
          activeBreakStart: currentStatus === 'on_break' && latestLog ? latestLog.timestamp : null,
          allowedBreakMinutes:
            currentStatus === 'on_break' && latestLog
              ? Number(latestLog.allowed_break_minutes) || defaultMaxBreak
              : defaultMaxBreak,
          nextCheckInAvailability,
          scheduleTeamGroup: scheduleInfo.team_group,
          defaultDayOff: scheduleInfo.default_day_of_week,
          effectiveDayOff: scheduleInfo.effective_day_of_week,
          isScheduledOff,
          workedOnDayOff,
        };
      }

      const resolvedSystemRole = resolvedSystemRoleForAvatar;

      return {
        ...emp,
        shift_start: resolvedEmpShift.shiftStart,
        shift_end: resolvedEmpShift.shiftEnd,
        shift_mode: resolvedEmpShift.shiftMode,
        shift_duration_hours: resolvedEmpShift.durationHours,
        avatar_url: effectiveEmpAvatarUrl,
        avatar_preset: effectiveEmpAvatarPreset,
        system_role: resolvedSystemRole,
        login_password: canManageStaffOrUsers
          ? linkedInfo?.password || emp.emp_code || ''
          : undefined,
        shiftDurationHours,
        shiftDurationLabel,
        scheduledShiftMinutes,
        netWorkedMinutes,
        overtimeMinutes,
        earlyLeaveMinutes,
        nextCheckInAvailability,
        currentStatus,
        isCrossDayShift,
        shiftDateKey: activeShiftKey,
        checkInTime: firstCheckIn ? firstCheckIn.timestamp : null,
        checkOutTime: checkOutLog ? checkOutLog.timestamp : null,
        shiftDurationMinutes,
        latestActionTime: latestLog ? latestLog.timestamp : null,
        latestActionType: latestLog ? latestLog.action_type : null,
        latestRecordedBy: latestLog ? latestLog.recorded_by : null,
        latestLogId: latestLog ? latestLog.id : null,
        latestVerified: latestLog ? Boolean(Number(latestLog.verified_by_cctv)) : true,
        latestCctvStatus: latestLog ? resolveLogCctvStatus(latestLog) : 'none',
        latestVerifiedBy: latestLog ? latestLog.verified_by || '' : '',
        latestVerifiedAt: latestLog ? latestLog.verified_at || '' : '',
        latestCctvObservedTime: latestLog ? latestLog.cctv_observed_time || '' : '',
        latestCctvNote: latestLog ? latestLog.cctv_note || '' : '',
        activeBreakStart: currentStatus === 'on_break' && latestLog ? latestLog.timestamp : null,
        allowedBreakMinutes:
          currentStatus === 'on_break' && latestLog
            ? Number(latestLog.allowed_break_minutes) || defaultMaxBreak
            : defaultMaxBreak,
        breakReason:
          currentStatus === 'on_break' && latestLog
            ? latestLog.break_reason || latestLog.note || ''
            : '',
        totalBreakMinutes,
        breaksCount: breakStarts.length,
        lateMinutes,
        todayLogsCount: empLogs.length,
        scheduleTeamGroup: scheduleInfo.team_group,
        defaultDayOff: scheduleInfo.default_day_of_week,
        effectiveDayOff: scheduleInfo.effective_day_of_week,
        isScheduledOff,
        workedOnDayOff,
      };
    });

    const isKioskOnly =
      auth &&
      auth.has('attendance:kiosk') &&
      !canReadAttendanceLogs &&
      !canTrucks &&
      !canShortages &&
      !canNotes &&
      !canScheduleRead;

    if (isKioskOnly) {
      return {
        storageMode: this.storageMode,
        cloudRealtime: cloudRealtimeConfig || null,
        dateKey: targetDate,
        serverTime: new Date().toISOString(),
        auth: {
          user: auth.user,
          permissions: auth.permissions,
        },
        settings: {
          store_name: settings.store_name || 'زايد مارت',
          branch_name: settings.branch_name || 'الفرع الرئيسي',
          max_break_minutes: Number(settings.max_break_minutes || 30),
          max_unload_minutes: Number(settings.max_unload_minutes || 60),
        },
        customRoles: customRolesRows,
        activeBranch,
        attendancePolicy,
        employees: enrichedEmployees,
        attendanceLogs: [],
        suppliers: [],
        truckLogs: [],
        shortages: [],
        productCatalog: [],
        notes: [],
        handovers: [],
        teamMessages: [],
        myProfile: null,
        pendingHandover: null,
        dayOffSchedule: null,
        pendingDayOffSwaps: [],
        summary: {
          totalEmployees: employees.length,
          presentCount,
          onBreakCount,
          checkedOutCount,
          absentCount: 0,
          scheduledOffCount: 0,
          pendingDayOffSwapsCount: 0,
          totalPendingSwapsCount: 0,
          pendingAttendanceRequestsCount: 0,
          pendingAutoClosedCount: 0,
          lateCount: 0,
          unverifiedAttendanceCount: 0,
          mismatchAttendanceCount: 0,
          unloadingTrucksCount: 0,
          completedTrucksCount: 0,
          issuesTrucksCount: 0,
          openShortagesCount: 0,
          urgentShortagesCount: 0,
          orderedShortagesCount: 0,
          resolvedShortagesTodayCount: 0,
          urgentNotesCount: 0,
          openHandoverNotesCount: 0,
          pendingSupplierReturnsCount: 0,
        },
      };
    }

    const unloadingTrucksCount = truckLogs.filter((t) => t.status === 'unloading').length;
    const completedTrucksCount = truckLogs.filter(
      (t) => t.status === 'completed' && t.date_key === targetDate
    ).length;
    const issuesTrucksCount = truckLogs.filter(
      (t) =>
        t.date_key === targetDate &&
        (t.delivery_condition === 'shortage' || t.delivery_condition === 'return_damaged')
    ).length;

    const openShortagesCount = shortages.filter((s) => s.status === 'open').length;
    const orderedShortagesCount = shortages.filter((s) => s.status === 'ordered').length;
    const urgentShortagesCount = shortages.filter(
      (s) => s.status === 'open' && s.urgency === 'out_of_stock'
    ).length;
    const resolvedShortagesTodayCount = shortages.filter(
      (s) => s.status === 'resolved' && s.date_key === targetDate
    ).length;

    const urgentNotesCount = notes.filter(
      (n) => n.severity === 'urgent' && n.date_key === targetDate
    ).length;
    const openHandoverNotesCount = notes.filter((n) => Number(n.is_open_handover) === 1).length;

    const currentRole = auth?.user?.role || '';
    const currentUserName = (auth?.user?.display_name || '').trim();
    const isAdminOrManager = !auth || currentRole === 'owner' || currentRole === 'manager';

    const allHandovers = rawHandovers.map((h) => {
      let openItems = [];
      try {
        openItems = JSON.parse(h.open_items_json || '[]');
      } catch {
        openItems = [];
      }
      return { ...h, openItems };
    });

    const handovers = canHandover
      ? isAdminOrManager
        ? allHandovers.slice(0, 20)
        : allHandovers
            .filter((h) => {
              const tRole = h.target_role || h.from_role || 'cctv';
              return tRole === currentRole;
            })
            .slice(0, 20)
      : [];

    const pendingHandover = canHandover
      ? handovers.find((h) => Number(h.acknowledged) === 0) || null
      : null;

    const roleColleagues: any[] = [];
    if (canHandover && auth?.user) {
      const targetRolesSet =
        currentRole === 'owner' || currentRole === 'manager'
          ? new Set(['owner', 'manager', 'supervisor'])
          : new Set([currentRole]);

      const seenNames = new Set<string>();
      if (currentUserName) seenNames.add(currentUserName.toLowerCase());

      for (const emp of employees) {
        const effRole =
          emp.system_role || inferDefaultRoleFromDepartment(emp.department, emp.role_title);
        const cleanName = (emp.name || '').trim();
        if (!cleanName || seenNames.has(cleanName.toLowerCase())) continue;
        if (targetRolesSet.has(effRole)) {
          seenNames.add(cleanName.toLowerCase());
          roleColleagues.push({
            id: emp.id,
            name: cleanName,
            department: emp.department,
            role_title: emp.role_title || '',
            role: effRole,
          });
        }
      }

      for (const u of activeSysUsersAll) {
        const cleanName = (u.display_name || '').trim();
        if (!cleanName || seenNames.has(cleanName.toLowerCase())) continue;
        if (targetRolesSet.has(u.role)) {
          seenNames.add(cleanName.toLowerCase());
          roleColleagues.push({
            id: u.id,
            name: cleanName,
            department: '',
            role_title: ROLES_METADATA[u.role]?.shortLabel || u.role,
            role: u.role,
          });
        }
      }
    }

    let myProfile: any = null;
    if (auth?.user && auth.user.role !== 'kiosk') {
      const secretHex = settings.session_hmac_secret || (await this.getSessionSecret());
      const userRow =
        activeSysUsersAll.find((u) => u.id === auth.user.id) ||
        (await this.queryOne<any>('SELECT * FROM system_users WHERE id = ? LIMIT 1', [
          auth.user.id,
        ]));
      const empRow = userRow?.employee_id
        ? employees.find((e) => e.id === userRow.employee_id) ||
          (await this.queryOne<any>('SELECT * FROM employees WHERE id = ? LIMIT 1', [
            userRow.employee_id,
          ]))
        : null;
      const myPass = userRow
        ? this.decryptPinCached(userRow.id, userRow.pin_cipher, secretHex) || empRow?.emp_code || ''
        : '';

      const enrichedSelfEmp = empRow
        ? enrichedEmployees.find((e) => e.id === empRow.id) || null
        : null;
      const selfShiftHours = computeShiftDurationHours(
        empRow?.shift_start || '08:00',
        empRow?.shift_end || '20:00',
        empRow?.shift_mode,
        empRow?.shift_duration_hours
      );

      const rolePolicySelf = rolePoliciesByRole.get(auth.user.role) || null;
      const effectiveSelfAvatarUrl = this.resolveEffectiveAvatarUrl(
        userRow,
        empRow,
        rolePolicySelf
      );
      const selfAvatarPreset = String(
        userRow?.avatar_preset || empRow?.avatar_preset || rolePolicySelf?.avatar_preset || ''
      ).trim();

      myProfile = {
        user_id: auth.user.id,
        username: auth.user.username,
        display_name: auth.user.display_name,
        role: auth.user.role,
        role_label: auth.user.role_label,
        avatar_color: auth.user.avatar_color,
        avatar_url: effectiveSelfAvatarUrl,
        own_avatar_url: String(userRow?.avatar_url || '').trim(),
        effective_avatar_url: effectiveSelfAvatarUrl,
        role_default_avatar_url: String(rolePolicySelf?.avatar_url || '').trim(),
        avatar_preset: selfAvatarPreset,
        preferences: this.parsePreferencesJson(
          userRow?.preferences_json ?? settings[`user_prefs:${userRow?.id}`]
        ),
        password_changed_at: userRow?.password_changed_at || '',
        username_changed_at: userRow?.username_changed_at || '',
        my_password: myPass,
        employee_id: empRow?.id || '',
        emp_code: empRow?.emp_code || '',
        department: empRow?.department || ROLES_METADATA[auth.user.role]?.shortLabel || '',
        role_title: empRow?.role_title || ROLES_METADATA[auth.user.role]?.label || '',
        shift_start: empRow?.shift_start || '08:00',
        shift_end: empRow?.shift_end || '20:00',
        shiftDurationHours: selfShiftHours,
        shiftDurationLabel: formatShiftDurationArabic(selfShiftHours),
        currentStatus: enrichedSelfEmp?.currentStatus || 'absent',
        activeBreakStart: enrichedSelfEmp?.activeBreakStart || null,
        allowedBreakMinutes: enrichedSelfEmp?.allowedBreakMinutes || defaultMaxBreak,
        checkInTime: enrichedSelfEmp?.checkInTime || null,
        checkOutTime: enrichedSelfEmp?.checkOutTime || null,
        nextCheckInAvailability: enrichedSelfEmp?.nextCheckInAvailability || null,
        phone: empRow?.phone || '',
        qr_payload: empRow ? `ZMART:EMP:${empRow.id}` : '',
      };
    }

    const canManageSettings = auth?.has('settings:manage');
    const scheduleSettings = this.parseScheduleSettingsFromMap(settings);
    const myEmployee = auth?.user ? this.resolveEmployeeFromList(auth, employees) : null;
    const myEmployeeId = myEmployee?.id || '';
    const enrichedMyEmp = myEmployeeId
      ? enrichedEmployees.find((e) => e.id === myEmployeeId)
      : null;
    const userTeamGroup: ScheduleTeamGroup = enrichedMyEmp?.scheduleTeamGroup
      ? enrichedMyEmp.scheduleTeamGroup
      : myEmployee
      ? inferScheduleTeam(myEmployee)
      : inferScheduleTeam({ role: auth?.user?.role || '' });

    let pendingDayOffSwaps: any[] = [];
    if (canScheduleRead && rawPendingSwaps.length > 0) {
      const visibleSwaps = canScheduleManage
        ? rawPendingSwaps
        : myEmployeeId
        ? rawPendingSwaps.filter(
            (s) =>
              s.requester_employee_id === myEmployeeId ||
              s.target_employee_id === myEmployeeId
          )
        : [];

      if (visibleSwaps.length > 0) {
        const empNameById = new Map<string, string>(employees.map((e) => [e.id, e.name]));
        const missingSwapEmpIds = Array.from(
          new Set(
            visibleSwaps
              .flatMap((s) => [s.requester_employee_id, s.target_employee_id])
              .filter((id) => id && !empNameById.has(id))
          )
        );
        if (missingSwapEmpIds.length > 0) {
          const placeholders = missingSwapEmpIds.map(() => '?').join(', ');
          const extraEmps = await this.queryAll<{ id: string; name: string }>(
            `SELECT id, name FROM employees WHERE id IN (${placeholders})`,
            missingSwapEmpIds
          );
          for (const e of extraEmps) {
            empNameById.set(e.id, e.name);
          }
        }

        pendingDayOffSwaps = visibleSwaps.map((s) => {
          let awaitingMyAction = false;
          if (!isInternalSnap) {
            if (
              s.status === 'pending_requester' &&
              myEmployeeId &&
              s.requester_employee_id === myEmployeeId &&
              Number(s.requester_approved) === 0 &&
              canScheduleSwap
            ) {
              awaitingMyAction = true;
            } else if (
              s.status === 'pending_peer' &&
              myEmployeeId &&
              s.target_employee_id === myEmployeeId &&
              Number(s.target_approved) === 0 &&
              canScheduleSwap
            ) {
              awaitingMyAction = true;
            } else if (
              s.status === 'pending_manager' &&
              canScheduleManage &&
              Number(s.manager_approved) === 0
            ) {
              awaitingMyAction = true;
            }
          }
          return {
            ...s,
            requester_name: empNameById.get(s.requester_employee_id) || '',
            target_name: s.target_employee_id
              ? empNameById.get(s.target_employee_id) || ''
              : '',
            awaiting_my_action: awaitingMyAction,
          };
        });
      }
    }

    const pendingDayOffSwapsCount = pendingDayOffSwaps.filter((s) => s.awaiting_my_action).length;

    // Never trigger legacy client rehydration when connected to authoritative Supabase PostgreSQL!
    const serverColdEmpty = false;

    return {
      dbBootId: this.dbBootId,
      cacheEpoch: settings.cache_epoch || '2026-11-06-clean-v2',
      storageMode: this.storageMode,
      cloudRealtime: cloudRealtimeConfig || null,
      serverColdEmpty,
      dateKey: targetDate,
      serverTime: new Date().toISOString(),
      auth: auth
        ? {
            user: auth.user,
            permissions: auth.permissions,
          }
        : null,
      myProfile,
      settings: {
        store_name: settings.store_name || 'زايد مارت',
        branch_name: settings.branch_name || 'الفرع الرئيسي',
        max_break_minutes: Number(settings.max_break_minutes || 30),
        max_unload_minutes: Number(settings.max_unload_minutes || 60),
        login_show_role_cards: settings.login_show_role_cards !== 'false',
        password_min_length: Number(settings.password_min_length || 4),
        cloud_sync_enabled:
          this.storageMode === 'supabase_postgres' || settings.cloud_sync_enabled === 'true',
        supabase_url: canManageSettings
          ? settings.supabase_url || ZAYED_SUPABASE_URL
          : '',
        has_supabase_key: canManageSettings
          ? Boolean(settings.supabase_anon_key || ZAYED_SUPABASE_ANON_KEY)
          : false,
        last_cloud_sync:
          this.storageMode === 'supabase_postgres'
            ? new Date().toISOString()
            : settings.last_cloud_sync || '',
      },
      customRoles: customRolesRows,
      activeBranch,
      attendancePolicy,
      employees: canAttendance ? enrichedEmployees : [],
      attendanceLogs: canReadAttendanceLogs ? attendanceLogs : [],
      suppliers: canTrucks ? suppliers : canSeeSupplierDirectory ? suppliers : [],
      truckLogs,
      shortages,
      productCatalog,
      notes,
      handovers,
      teamMessages,
      pendingHandover,
      roleColleagues,
      dayOffSchedule: canScheduleRead
        ? {
            weekStartDate,
            todayWeekday,
            userTeamGroup,
            myEmployeeId,
            canManage: canScheduleManage,
            canSwap: canScheduleSwap,
            settings: scheduleSettings,
          }
        : null,
      pendingDayOffSwaps,
      summary: {
        totalEmployees: canAttendance ? employees.length : 0,
        presentCount: canAttendance ? presentCount : 0,
        onBreakCount: canAttendance ? onBreakCount : 0,
        checkedOutCount: canAttendance ? checkedOutCount : 0,
        absentCount: canAttendance
          ? Math.max(
              0,
              employees.length -
                presentCount -
                onBreakCount -
                checkedOutCount -
                scheduledOffAbsentCount
            )
          : 0,
        scheduledOffCount: canAttendance ? scheduledOffCount : 0,
        pendingDayOffSwapsCount,
        totalPendingSwapsCount: pendingDayOffSwaps.length,
        pendingAttendanceRequestsCount,
        pendingAutoClosedCount,
        lateCount: canReadAttendanceLogs ? lateCount : 0,
        unverifiedAttendanceCount: canReadAttendanceLogs ? unverifiedAttendanceCount : 0,
        unverifiedEmployeeCount: canReadAttendanceLogs ? unverifiedEmployeeIds.size : 0,
        mismatchAttendanceCount: canReadAttendanceLogs ? mismatchAttendanceCount : 0,
        unloadingTrucksCount: canTrucks ? unloadingTrucksCount : 0,
        completedTrucksCount: canTrucks ? completedTrucksCount : 0,
        issuesTrucksCount: canTrucks ? issuesTrucksCount : 0,
        openShortagesCount: canShortages ? openShortagesCount : 0,
        urgentShortagesCount: canShortages ? urgentShortagesCount : 0,
        orderedShortagesCount: canShortages ? orderedShortagesCount : 0,
        resolvedShortagesTodayCount: canShortages ? resolvedShortagesTodayCount : 0,
        urgentNotesCount: canNotes ? urgentNotesCount : 0,
        openHandoverNotesCount: canNotes ? openHandoverNotesCount : 0,
        pendingSupplierReturnsCount: canTrucks
          ? suppliers.filter((s) => Number(s.has_pending_return) === 1).length
          : 0,
      },
    };
  }

  async purgeLegacyFakeSeedData(): Promise<void> {
    for (const id of LEGACY_FAKE_USER_IDS) {
      await this.execute('DELETE FROM system_users WHERE id = ?', [id]);
    }
    for (const empId of LEGACY_FAKE_EMPLOYEE_IDS) {
      await this.execute('DELETE FROM system_users WHERE employee_id = ?', [empId]);
      await this.execute('DELETE FROM attendance_logs WHERE employee_id = ?', [empId]);
      await this.execute('DELETE FROM employees WHERE id = ?', [empId]);
    }
  }

  async exportFullBackup() {
    const tables = [
      'settings',
      'system_users',
      'role_policies',
      'employees',
      'employee_dayoff_defaults',
      'weekly_dayoff_overrides',
      'dayoff_swap_requests',
      'attendance_logs',
      'suppliers',
      'truck_logs',
      'notes',
      'shift_handovers',
      'product_catalog',
      'shortages',
      'team_messages',
      'walkie_calls',
    ];
    const data: Record<string, any[]> = {};
    for (const tbl of tables) {
      data[tbl] = await this.queryAll(`SELECT * FROM ${tbl}`);
    }
    // Redact session_hmac_secret from exported settings if needed? Keepsettings intact except supabase_anon_key safe
    return {
      app: 'zayed-mart-ops',
      version: '4.0.0',
      storageMode: this.storageMode,
      exportedAt: new Date().toISOString(),
      tables: data,
    };
  }

  async importFullBackup(backupJson: any): Promise<void> {
    const tables = backupJson?.tables || {};
    const upsertRows = async (
      tableName: string,
      pk: string,
      rows: any[],
      columns: string[],
      conflictColumns: string[] = [pk]
    ) => {
      if (!Array.isArray(rows) || rows.length === 0) return;
      const conflictSet = new Set(conflictColumns);
      const placeholders = columns.map(() => '?').join(', ');
      const updateSet = columns
        .filter((c) => c !== pk && !conflictSet.has(c))
        .map((c) => `${c} = EXCLUDED.${c}`)
        .join(', ');
      const sql = `INSERT INTO ${tableName} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${conflictColumns.join(', ')}) DO UPDATE SET ${updateSet}`;
      for (const row of rows) {
        if (!row || row[pk] === undefined || conflictColumns.some((c) => row[c] === undefined)) {
          continue;
        }
        const vals = columns.map((c) => (row[c] !== undefined ? row[c] : null));
        await this.execute(sql, vals);
      }
    };

    await this.withTransaction(async () => {
      const sanitizedEmployees = Array.isArray(tables.employees)
        ? tables.employees.map((e: any) => ({
            ...e,
            avatar_url: e?.avatar_url ?? '',
            avatar_preset: e?.avatar_preset ?? '',
          }))
        : [];
      const empCols = [
        'id',
        'emp_code',
        'name',
        'department',
        'role_title',
        'shift_start',
        'shift_end',
        'avatar_color',
        ...(this.schemaCaps.employeesAvatars ? ['avatar_url', 'avatar_preset'] : []),
        'phone',
        'is_active',
        'system_role',
        'login_enabled',
        'updated_at',
      ];
      await upsertRows('employees', 'id', sanitizedEmployees, empCols);
      if (Array.isArray(tables.role_policies) && tables.role_policies.length > 0) {
        const sanitizedPolicies = tables.role_policies.map((rp: any) => ({
          ...rp,
          avatar_url: rp?.avatar_url ?? '',
          avatar_preset: rp?.avatar_preset ?? '',
          avatar_color: rp?.avatar_color ?? '',
        }));
        const rolePolicyCols = [
          'role',
          'permissions_json',
          ...(this.schemaCaps.rolePoliciesAvatars
            ? ['avatar_url', 'avatar_preset', 'avatar_color']
            : []),
          'updated_at',
        ];
        await upsertRows('role_policies', 'role', sanitizedPolicies, rolePolicyCols);
      }
      if (Array.isArray(tables.system_users) && tables.system_users.length > 0) {
        const sanitizedUsers = tables.system_users
          .filter((u: any) => u && u.id && u.username && u.pin_salt && u.pin_hash)
          .map((u: any) => ({
            ...u,
            username: String(u.username).trim().toLowerCase(),
            avatar_url: u.avatar_url ?? '',
            avatar_preset: u.avatar_preset ?? '',
            preferences_json: u.preferences_json ?? '{}',
            session_version: Number(u.session_version || 1),
            password_changed_at: u.password_changed_at ?? '',
            username_changed_at: u.username_changed_at ?? '',
          }));
        const sysUserCols = [
          'id',
          'username',
          'display_name',
          'role',
          'pin_salt',
          'pin_hash',
          'pin_cipher',
          'avatar_color',
          ...(this.schemaCaps.systemUsersRoleProfiles
            ? [
                'avatar_url',
                'avatar_preset',
                'preferences_json',
                'session_version',
                'password_changed_at',
                'username_changed_at',
              ]
            : []),
          'is_active',
          'employee_id',
          'custom_permissions_json',
          'last_login_at',
          'created_at',
          'updated_at',
        ];
        await upsertRows('system_users', 'id', sanitizedUsers, sysUserCols);
      }
      await upsertRows('suppliers', 'id', tables.suppliers, [
        'id',
        'name',
        'category',
        'icon',
        'color',
        'has_pending_return',
        'pending_return_note',
        'phone',
        'is_active',
        'updated_at',
      ]);
      await upsertRows('product_catalog', 'id', tables.product_catalog, [
        'id',
        'name',
        'category',
        'default_unit',
        'supplier_id',
        'usage_count',
        'is_active',
        'updated_at',
      ]);
      await upsertRows('shortages', 'id', tables.shortages, [
        'id',
        'product_id',
        'item_name',
        'category',
        'requested_qty',
        'unit',
        'urgency',
        'status',
        'is_suggestion',
        'supplier_id',
        'supplier_name',
        'notes',
        'recorded_by',
        'recorded_by_role',
        'updated_by',
        'resolved_by',
        'resolved_at',
        'timestamp',
        'updated_at',
        'date_key',
        'synced',
      ]);
      const attCols = [
        'id',
        'employee_id',
        'employee_name',
        'department',
        'action_type',
        'timestamp',
        'date_key',
        'shift_date_key',
        'late_minutes',
        'allowed_break_minutes',
        'break_duration_minutes',
        'break_reason',
        'note',
        'proof_url',
        'recorded_by',
        'verified_by_cctv',
        'verified_at',
        ...(this.schemaCaps.attendanceCctvMeta
          ? ['verified_by', 'cctv_status', 'cctv_observed_time', 'cctv_note']
          : []),
        'synced',
      ];
      await upsertRows('attendance_logs', 'id', tables.attendance_logs, attCols);
      await upsertRows('truck_logs', 'id', tables.truck_logs, [
        'id',
        'supplier_id',
        'supplier_name',
        'category',
        'plate_or_driver',
        'status',
        'arrival_time',
        'departure_time',
        'duration_minutes',
        'date_key',
        'delivery_condition',
        'invoice_number',
        'notes',
        'arrival_proof_url',
        'completion_proof_url',
        'recorded_by',
        'verified_by_cctv',
        'synced',
      ]);
      await upsertRows('notes', 'id', tables.notes, [
        'id',
        'location_tag',
        'category_tag',
        'severity',
        'dvr_timestamp',
        'content',
        'proof_url',
        'recorded_by',
        'is_open_handover',
        'resolved_by',
        'resolved_at',
        'timestamp',
        'date_key',
        'synced',
      ]);
      await upsertRows('team_messages', 'id', tables.team_messages, [
        'id',
        'channel',
        'sender_id',
        'sender_name',
        'sender_role',
        'content',
        'is_urgent',
        'is_pinned',
        'timestamp',
        'date_key',
        'synced',
      ]);
      await upsertRows('employee_dayoff_defaults', 'employee_id', tables.employee_dayoff_defaults, [
        'employee_id',
        'team_group',
        'day_of_week',
        'updated_by',
        'updated_at',
      ]);
      await upsertRows(
        'weekly_dayoff_overrides',
        'id',
        tables.weekly_dayoff_overrides,
        [
          'id',
          'week_start_date',
          'employee_id',
          'team_group',
          'day_of_week',
          'source',
          'swap_request_id',
          'updated_by',
          'updated_at',
        ],
        ['week_start_date', 'employee_id']
      );
      await upsertRows('dayoff_swap_requests', 'id', tables.dayoff_swap_requests, [
        'id',
        'request_type',
        'scope',
        'week_start_date',
        'team_group',
        'requester_employee_id',
        'requester_from_day',
        'target_employee_id',
        'target_from_day',
        'reason',
        'requester_approved',
        'requester_approved_at',
        'target_approved',
        'target_approved_at',
        'manager_approved',
        'manager_approved_by',
        'manager_approved_at',
        'status',
        'rejection_reason',
        'created_by_user_id',
        'created_at',
        'updated_at',
      ]);
    });

    const activeEmps = await this.queryAll('SELECT * FROM employees WHERE is_active = 1');
    for (const emp of activeEmps) {
      await this.syncEmployeeLoginAccount(emp);
    }
  }
}
