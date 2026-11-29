import {
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Module,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  decryptPasswordForAdmin,
  encryptPasswordForAdmin,
  getClientIp,
} from '../common/crypto.util';
import { AuthContext, CurrentAuth, RequirePermission } from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { RealtimeService } from '../realtime/realtime.service';

export interface OdooConnectionParams {
  baseUrl: string;
  dbName: string;
  username: string;
  apiKey: string;
}

export interface SanitizedOdooConfig {
  id: string;
  branch_id: string;
  enabled: boolean;
  base_url: string;
  db_name: string;
  username: string;
  has_api_key: boolean;
  sync_mode: string;
  last_sync_at: string;
  last_sync_status: string;
  last_sync_message: string;
  updated_at: string;
}

const VALID_SYNC_MODES = new Set(['manual', 'auto', 'hourly', 'realtime']);
const MASKED_SECRET_REGEX = /^[•*]+$/;

function normalizeOdooBaseUrl(rawUrl: unknown): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('رابط خادم Odoo غير صالح — يجب أن يبدأ بـ http:// أو https://');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('رابط خادم Odoo يجب أن يستخدم بروتوكول http أو https');
  }
  return parsed.toString().replace(/\/+$/, '');
}

function toOdooUtcDatetime(isoOrDate: string | Date): string {
  const dt = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) {
    throw new Error(`تاريخ غير صالح للمزامنة مع Odoo: ${String(isoOrDate)}`);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())} ` +
    `${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:${pad(dt.getUTCSeconds())}`
  );
}

@Injectable()
export class OdooService {
  private rpcCounter = 0;

  constructor(private readonly db: DatabaseService) {}

  private sanitizeConfig(row: any, branchId: string): SanitizedOdooConfig {
    const cleanBranch = String(branchId || 'main').trim() || 'main';
    return {
      id: row?.id || (cleanBranch === 'main' ? 'default' : `odoo_${cleanBranch}`),
      branch_id: row?.branch_id || cleanBranch,
      enabled: Boolean(Number(row?.enabled ?? 0)),
      base_url: String(row?.base_url || ''),
      db_name: String(row?.db_name || ''),
      username: String(row?.username || ''),
      has_api_key: Boolean(row?.api_key_cipher && String(row.api_key_cipher).trim()),
      sync_mode: String(row?.sync_mode || 'manual'),
      last_sync_at: String(row?.last_sync_at || ''),
      last_sync_status: String(row?.last_sync_status || ''),
      last_sync_message: String(row?.last_sync_message || ''),
      updated_at: String(row?.updated_at || ''),
    };
  }

  public async getRawConfigRow(branchId = 'main'): Promise<any | null> {
    const cleanBranch = String(branchId || 'main').trim() || 'main';
    return this.db.queryOne<any>(
      'SELECT * FROM odoo_sync_configs WHERE branch_id = ? ORDER BY updated_at DESC LIMIT 1',
      [cleanBranch]
    );
  }

  public async getSanitizedConfig(branchId = 'main'): Promise<SanitizedOdooConfig> {
    const row = await this.getRawConfigRow(branchId);
    return this.sanitizeConfig(row, branchId);
  }

  public async getSyncLogs(branchId = 'main', limit = 25): Promise<any[]> {
    const cleanBranch = String(branchId || 'main').trim() || 'main';
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 25));
    return this.db.queryAll<any>(
      'SELECT * FROM odoo_sync_logs WHERE branch_id = ? ORDER BY created_at DESC LIMIT ?',
      [cleanBranch, safeLimit]
    );
  }

  public async saveConfig(body: any): Promise<SanitizedOdooConfig> {
    const branchId = String(body?.branch_id || 'main').trim() || 'main';
    const existing = await this.getRawConfigRow(branchId);
    const id = existing?.id || (branchId === 'main' ? 'default' : `odoo_${branchId}`);

    const baseUrl =
      body?.base_url !== undefined
        ? normalizeOdooBaseUrl(body.base_url)
        : String(existing?.base_url || '');
    const dbName =
      body?.db_name !== undefined
        ? String(body.db_name || '').trim()
        : String(existing?.db_name || '');
    const username =
      body?.username !== undefined
        ? String(body.username || '').trim()
        : String(existing?.username || '');
    const enabled =
      body?.enabled !== undefined
        ? body.enabled === true || Number(body.enabled) === 1
          ? 1
          : 0
        : Number(existing?.enabled ?? 0);
    const rawSyncMode = String(body?.sync_mode || existing?.sync_mode || 'manual').trim();
    const syncMode = VALID_SYNC_MODES.has(rawSyncMode) ? rawSyncMode : 'manual';

    let apiKeyCipher = String(existing?.api_key_cipher || '');
    if (body?.clear_api_key === true) {
      apiKeyCipher = '';
    } else if (typeof body?.api_key === 'string') {
      const candidateKey = body.api_key.trim();
      if (candidateKey && !MASKED_SECRET_REGEX.test(candidateKey)) {
        const secretHex = await this.db.getSessionSecret();
        apiKeyCipher = encryptPasswordForAdmin(candidateKey, secretHex);
      }
    }

    const nowIso = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO odoo_sync_configs (
        id, branch_id, enabled, base_url, db_name, username, api_key_cipher, sync_mode,
        last_sync_at, last_sync_status, last_sync_message, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET
        branch_id = EXCLUDED.branch_id,
        enabled = EXCLUDED.enabled,
        base_url = EXCLUDED.base_url,
        db_name = EXCLUDED.db_name,
        username = EXCLUDED.username,
        api_key_cipher = EXCLUDED.api_key_cipher,
        sync_mode = EXCLUDED.sync_mode,
        updated_at = EXCLUDED.updated_at`,
      [
        id,
        branchId,
        enabled,
        baseUrl,
        dbName,
        username,
        apiKeyCipher,
        syncMode,
        String(existing?.last_sync_at || ''),
        String(existing?.last_sync_status || ''),
        String(existing?.last_sync_message || ''),
        nowIso,
      ]
    );

    return this.getSanitizedConfig(branchId);
  }

  private async resolveConnectionParams(
    branchId: string,
    overrides?: Partial<Record<'base_url' | 'db_name' | 'username' | 'api_key', unknown>>
  ): Promise<OdooConnectionParams> {
    const existing = await this.getRawConfigRow(branchId);
    const baseUrl = normalizeOdooBaseUrl(overrides?.base_url ?? existing?.base_url ?? '');
    const dbName = String(overrides?.db_name ?? existing?.db_name ?? '').trim();
    const username = String(overrides?.username ?? existing?.username ?? '').trim();

    let apiKey = '';
    const rawOverrideKey =
      typeof overrides?.api_key === 'string' ? overrides.api_key.trim() : '';
    if (rawOverrideKey && !MASKED_SECRET_REGEX.test(rawOverrideKey)) {
      apiKey = rawOverrideKey;
    } else if (existing?.api_key_cipher) {
      const secretHex = await this.db.getSessionSecret();
      apiKey = decryptPasswordForAdmin(String(existing.api_key_cipher), secretHex);
    }

    if (!baseUrl || !dbName || !username || !apiKey) {
      throw new Error(
        'بيانات اتصال Odoo غير مكتملة (يرجى تحديد رابط الخادم، اسم قاعدة البيانات، اسم المستخدم، ومفتاح API)'
      );
    }

    return { baseUrl, dbName, username, apiKey };
  }

  public async callJsonRpc<T = any>(
    baseUrl: string,
    service: 'common' | 'object',
    method: string,
    args: unknown[]
  ): Promise<T> {
    this.rpcCounter += 1;
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/jsonrpc`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'call',
        params: { service, method, args },
        id: this.rpcCounter,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      throw new Error(`فشل الاتصال بخادم Odoo (HTTP ${response.status})`);
    }

    const payload: any = await response.json();
    if (payload?.error) {
      const msg =
        payload.error?.data?.message ||
        payload.error?.message ||
        'خطأ غير متوقع من خادم Odoo';
      throw new Error(String(msg));
    }

    return payload?.result as T;
  }

  public async authenticate(conn: OdooConnectionParams): Promise<number> {
    const uid = await this.callJsonRpc<number | false>(
      conn.baseUrl,
      'common',
      'authenticate',
      [conn.dbName, conn.username, conn.apiKey, {}]
    );
    if (typeof uid !== 'number' || uid <= 0) {
      throw new Error('فشلت مصادقة Odoo — تحقق من اسم القاعدة واسم المستخدم ومفتاح API');
    }
    return uid;
  }

  public async executeKw<T = any>(
    conn: OdooConnectionParams,
    uid: number,
    model: string,
    method: string,
    args: unknown[] = [],
    kwargs: Record<string, unknown> = {}
  ): Promise<T> {
    return this.callJsonRpc<T>(conn.baseUrl, 'object', 'execute_kw', [
      conn.dbName,
      uid,
      conn.apiKey,
      model,
      method,
      args,
      kwargs,
    ]);
  }

  private async recordSyncOutcome(params: {
    branchId: string;
    direction: 'pull_employees' | 'push_attendance' | 'test';
    recordsPushed?: number;
    recordsPulled?: number;
    status: 'success' | 'partial' | 'error';
    message: string;
    triggeredBy: string;
  }): Promise<void> {
    const nowIso = new Date().toISOString();
    try {
      await this.db.execute(
        `INSERT INTO odoo_sync_logs (
          id, branch_id, direction, records_pushed, records_pulled, status, message, triggered_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          crypto.randomUUID(),
          params.branchId,
          params.direction,
          params.recordsPushed ?? 0,
          params.recordsPulled ?? 0,
          params.status,
          String(params.message || '').slice(0, 500),
          params.triggeredBy,
          nowIso,
        ]
      );
    } catch {
      // non-fatal if log table unavailable
    }

    if (params.direction !== 'test') {
      try {
        await this.db.execute(
          `UPDATE odoo_sync_configs
           SET last_sync_at = ?, last_sync_status = ?, last_sync_message = ?, updated_at = ?
           WHERE branch_id = ?`,
          [
            nowIso,
            params.status,
            String(params.message || '').slice(0, 500),
            nowIso,
            params.branchId,
          ]
        );
      } catch {
        // non-fatal
      }
    }
  }

  public async testConnection(
    branchId: string,
    overrides?: Record<string, unknown>,
    triggeredBy = 'system'
  ) {
    const conn = await this.resolveConnectionParams(branchId, overrides);
    const versionInfo = await this.callJsonRpc<any>(conn.baseUrl, 'common', 'version', []).catch(
      () => null
    );
    const uid = await this.authenticate(conn);
    const employeeCount = await this.executeKw<number>(
      conn,
      uid,
      'hr.employee',
      'search_count',
      [[]]
    );

    const serverVersion = String(versionInfo?.server_version || '');
    const message = `تم الاتصال بنجاح بـ Odoo (${serverVersion || 'JSON-RPC'}) — عدد الموظفين في HR: ${employeeCount}`;
    await this.recordSyncOutcome({
      branchId,
      direction: 'test',
      status: 'success',
      message,
      triggeredBy,
    });

    return {
      ok: true,
      uid,
      server_version: serverVersion,
      employee_count: Number(employeeCount || 0),
      message,
    };
  }

  public async syncEmployees(branchId: string, triggeredBy: string) {
    const conn = await this.resolveConnectionParams(branchId);
    const uid = await this.authenticate(conn);

    const odooEmployees = await this.executeKw<any[]>(
      conn,
      uid,
      'hr.employee',
      'search_read',
      [[['active', '=', true]]],
      {
        fields: ['id', 'name', 'barcode', 'pin', 'work_phone', 'mobile_phone'],
        limit: 1000,
      }
    );

    const localEmployees = await this.db.queryAll<any>(
      'SELECT * FROM employees WHERE is_active = 1'
    );

    const byOdooId = new Map<number, any>();
    const byCode = new Map<string, any>();
    const byName = new Map<string, any>();
    for (const emp of localEmployees) {
      if (emp.odoo_employee_id) {
        byOdooId.set(Number(emp.odoo_employee_id), emp);
      }
      if (emp.emp_code) {
        byCode.set(String(emp.emp_code).trim().toLowerCase(), emp);
      }
      if (emp.name) {
        byName.set(String(emp.name).trim().toLowerCase(), emp);
      }
    }

    let linked = 0;
    let alreadyLinked = 0;
    const unmatched: Array<{ odoo_id: number; name: string; barcode: string }> = [];
    const nowIso = new Date().toISOString();

    for (const oEmp of Array.isArray(odooEmployees) ? odooEmployees : []) {
      const odooId = Number(oEmp?.id);
      if (!Number.isFinite(odooId) || odooId <= 0) continue;

      const barcode = String(oEmp?.barcode || '').trim().toLowerCase();
      const pin = String(oEmp?.pin || '').trim().toLowerCase();
      const name = String(oEmp?.name || '').trim().toLowerCase();

      const matched =
        byOdooId.get(odooId) ||
        (barcode ? byCode.get(barcode) : undefined) ||
        (pin ? byCode.get(pin) : undefined) ||
        (name ? byName.get(name) : undefined);

      if (!matched) {
        unmatched.push({
          odoo_id: odooId,
          name: String(oEmp?.name || ''),
          barcode: String(oEmp?.barcode || ''),
        });
        continue;
      }

      if (Number(matched.odoo_employee_id) === odooId) {
        alreadyLinked += 1;
        continue;
      }

      await this.db.execute(
        'UPDATE employees SET odoo_employee_id = ?, updated_at = ? WHERE id = ?',
        [odooId, nowIso, matched.id]
      );
      matched.odoo_employee_id = odooId;
      linked += 1;
    }

    const pulled = Array.isArray(odooEmployees) ? odooEmployees.length : 0;
    const message = `تم سحب ${pulled} موظف من Odoo (ربط ${linked} جديد، ${alreadyLinked} مربوط مسبقاً، ${unmatched.length} غير مطابق)`;
    await this.recordSyncOutcome({
      branchId,
      direction: 'pull_employees',
      recordsPulled: pulled,
      status: 'success',
      message,
      triggeredBy,
    });

    return {
      ok: true,
      pulled,
      linked,
      already_linked: alreadyLinked,
      unmatched,
      message,
    };
  }

  public async syncAttendance(branchId: string, triggeredBy: string) {
    const conn = await this.resolveConnectionParams(branchId);
    const uid = await this.authenticate(conn);

    const unsyncedShifts = await this.db.queryAll<any>(
      `SELECT s.*, e.odoo_employee_id
       FROM attendance_shifts s
       LEFT JOIN employees e ON e.id = s.employee_id
       WHERE s.branch_id = ?
         AND s.status = 'closed'
         AND s.check_in_at IS NOT NULL AND s.check_in_at != ''
         AND s.check_out_at IS NOT NULL AND s.check_out_at != ''
         AND (s.odoo_attendance_id IS NULL OR s.odoo_attendance_id = 0)
       ORDER BY s.check_in_at ASC
       LIMIT 250`,
      [branchId]
    );

    let pushed = 0;
    let deduplicated = 0;
    let skippedUnlinked = 0;
    const errors: Array<{ shift_id: string; error: string }> = [];
    const nowIso = new Date().toISOString();

    for (const shift of unsyncedShifts) {
      const odooEmpId = Number(shift.odoo_employee_id || 0);
      if (!Number.isFinite(odooEmpId) || odooEmpId <= 0) {
        skippedUnlinked += 1;
        continue;
      }

      try {
        const checkInOdoo = toOdooUtcDatetime(shift.check_in_at);
        const checkOutOdoo = toOdooUtcDatetime(shift.check_out_at);

        // Idempotency guard: check if this employee + check_in already exists in Odoo
        const existingIds = await this.executeKw<number[]>(
          conn,
          uid,
          'hr.attendance',
          'search',
          [[
            ['employee_id', '=', odooEmpId],
            ['check_in', '=', checkInOdoo],
          ]],
          { limit: 1 }
        );

        let odooAttendanceId: number;
        if (Array.isArray(existingIds) && existingIds.length > 0 && Number(existingIds[0]) > 0) {
          odooAttendanceId = Number(existingIds[0]);
          deduplicated += 1;
        } else {
          const createdId = await this.executeKw<number>(
            conn,
            uid,
            'hr.attendance',
            'create',
            [
              {
                employee_id: odooEmpId,
                check_in: checkInOdoo,
                check_out: checkOutOdoo,
              },
            ]
          );
          odooAttendanceId = Number(createdId);
          pushed += 1;
        }

        await this.db.execute(
          `UPDATE attendance_shifts
           SET odoo_attendance_id = ?, odoo_synced_at = ?, updated_at = ?
           WHERE id = ?`,
          [odooAttendanceId, nowIso, nowIso, shift.id]
        );
      } catch (err: any) {
        errors.push({
          shift_id: String(shift.id),
          error: err?.message || 'Odoo create failed',
        });
      }
    }

    const totalSynced = pushed + deduplicated;
    const status: 'success' | 'partial' | 'error' =
      errors.length === 0 ? 'success' : totalSynced > 0 ? 'partial' : 'error';
    const message = `تمت مزامنة ${totalSynced} وردية إلى Odoo (${pushed} جديد، ${deduplicated} مطابق مسبقاً، ${skippedUnlinked} موظف غير مربوط، ${errors.length} أخطاء)`;

    await this.recordSyncOutcome({
      branchId,
      direction: 'push_attendance',
      recordsPushed: totalSynced,
      status,
      message,
      triggeredBy,
    });

    return {
      ok: errors.length === 0 || totalSynced > 0,
      pushed,
      deduplicated,
      skipped_unlinked: skippedUnlinked,
      errors,
      message,
    };
  }
}

@Controller('api/odoo')
export class OdooController {
  constructor(
    private readonly odoo: OdooService,
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeService
  ) {}

  @Get('config')
  @RequirePermission('settings:manage')
  async getConfig(
    @Query('branch_id') branchId: string | undefined,
    @Res() res: Response
  ) {
    try {
      const cleanBranch = String(branchId || 'main').trim() || 'main';
      const [config, logs] = await Promise.all([
        this.odoo.getSanitizedConfig(cleanBranch),
        this.odoo.getSyncLogs(cleanBranch, 20),
      ]);
      return res.json({ ok: true, config, logs });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر قراءة إعدادات Odoo' });
    }
  }

  @Get('logs')
  @RequirePermission('settings:manage')
  async getLogs(
    @Query('branch_id') branchId: string | undefined,
    @Query('limit') limit: string | undefined,
    @Res() res: Response
  ) {
    try {
      const cleanBranch = String(branchId || 'main').trim() || 'main';
      const logs = await this.odoo.getSyncLogs(cleanBranch, Number(limit || 30));
      return res.json({ ok: true, logs });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر قراءة سجل مزامنة Odoo' });
    }
  }

  @Put('config')
  @RequirePermission('settings:manage')
  async updateConfig(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const config = await this.odoo.saveConfig(body || {});
      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تحديث إعدادات تكامل Odoo',
        details: `فرع: ${config.branch_id} | التفعيل: ${config.enabled ? 'مفعّل' : 'معطّل'} | النمط: ${config.sync_mode}`,
        ip: getClientIp(req),
      });
      await this.realtime.broadcastStoreUpdate('odoo_config_update');
      return res.json({ ok: true, config });
    } catch (err: any) {
      const msg = err?.message || 'تعذر حفظ إعدادات Odoo';
      const status = msg.includes('رابط') ? 400 : 500;
      return res.status(status).json({ ok: false, error: msg });
    }
  }

  @Post('test-connection')
  @HttpCode(200)
  @RequirePermission('settings:manage')
  async testConnection(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Res() res: Response
  ) {
    try {
      const branchId = String(body?.branch_id || 'main').trim() || 'main';
      const result = await this.odoo.testConnection(branchId, body || {}, auth.actorLabel);
      return res.json(result);
    } catch (err: any) {
      return res.status(400).json({
        ok: false,
        error: err?.message || 'فشل اختبار الاتصال بخادم Odoo',
      });
    }
  }

  @Post('sync-employees')
  @HttpCode(200)
  @RequirePermission('settings:manage')
  async syncEmployees(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const branchId = String(body?.branch_id || 'main').trim() || 'main';
      const result = await this.odoo.syncEmployees(branchId, auth.actorLabel);
      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'مزامنة موظفي Odoo',
        details: result.message,
        ip: getClientIp(req),
      });
      await this.realtime.broadcastStoreUpdate('odoo_sync_employees');
      return res.json(result);
    } catch (err: any) {
      return res.status(400).json({
        ok: false,
        error: err?.message || 'فشلت مزامنة الموظفين مع Odoo',
      });
    }
  }

  @Post('sync-attendance')
  @HttpCode(200)
  @RequirePermission('settings:manage')
  async syncAttendance(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const branchId = String(body?.branch_id || 'main').trim() || 'main';
      const result = await this.odoo.syncAttendance(branchId, auth.actorLabel);
      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'مزامنة الحضور إلى Odoo',
        details: result.message,
        ip: getClientIp(req),
      });
      await this.realtime.broadcastStoreUpdate('odoo_sync_attendance');
      return res.json(result);
    } catch (err: any) {
      return res.status(400).json({
        ok: false,
        error: err?.message || 'فشلت مزامنة الحضور إلى Odoo',
      });
    }
  }
}

@Module({
  controllers: [OdooController],
  providers: [OdooService],
  exports: [OdooService],
})
export class OdooModule {}
