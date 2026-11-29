import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  computeShiftDurationHours,
  inferDefaultRoleFromDepartment,
  normalizeDigits,
  ROLES_METADATA,
} from '@zayed-mart/shared';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getClientIp } from '../common/crypto.util';
import { AuthContext, CurrentAuth, RequirePermission } from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { RealtimeService } from '../realtime/realtime.service';

const VALID_SHIFT_MODES = new Set(['standard', 'night_cross_day', 'shift_24h', 'flexible']);

function parseNonNegativeRate(raw: unknown, fallback = 0): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const cleaned = normalizeDigits(String(raw)).trim();
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? Math.round(num * 100) / 100 : fallback;
}

function normalizeWeeklyCalendarJson(raw: unknown, fallback = '{}'): string {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return '{}';
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return JSON.stringify(parsed);
      }
    } catch {
      return fallback;
    }
    return fallback;
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return JSON.stringify(raw);
  }
  return fallback;
}

function resolveEmployeeV5Fields(body: any, existing?: any) {
  const shift_start = String(body?.shift_start ?? existing?.shift_start ?? '08:00').trim() || '08:00';
  const shift_end = String(body?.shift_end ?? existing?.shift_end ?? '20:00').trim() || '20:00';
  const branch_id = String(body?.branch_id ?? existing?.branch_id ?? 'main').trim() || 'main';

  const rawMode = String(body?.shift_mode ?? existing?.shift_mode ?? '').trim();
  const explicitHours = parseNonNegativeRate(
    body?.shift_duration_hours ?? existing?.shift_duration_hours,
    0
  );

  let shift_duration_hours: number;
  if (rawMode === 'shift_24h') {
    shift_duration_hours = 24;
  } else if (explicitHours >= 4 && explicitHours <= 24) {
    shift_duration_hours = Math.round(explicitHours * 10) / 10;
  } else {
    shift_duration_hours = computeShiftDurationHours(
      shift_start,
      shift_end,
      VALID_SHIFT_MODES.has(rawMode) ? rawMode : undefined,
      null
    );
  }

  let shift_mode = 'standard';
  if (VALID_SHIFT_MODES.has(rawMode)) {
    shift_mode = rawMode;
  } else if (shift_duration_hours === 24) {
    shift_mode = 'shift_24h';
  } else if (shift_end <= shift_start) {
    shift_mode = 'night_cross_day';
  }

  if (shift_mode === 'shift_24h') {
    shift_duration_hours = 24;
  }

  const weekly_calendar_json = normalizeWeeklyCalendarJson(
    body?.weekly_calendar_json,
    typeof existing?.weekly_calendar_json === 'string' && existing.weekly_calendar_json.trim()
      ? existing.weekly_calendar_json
      : '{}'
  );

  const base_salary = parseNonNegativeRate(body?.base_salary, Number(existing?.base_salary || 0));
  const daily_rate = parseNonNegativeRate(body?.daily_rate, Number(existing?.daily_rate || 0));
  const hourly_rate = parseNonNegativeRate(body?.hourly_rate, Number(existing?.hourly_rate || 0));

  return {
    branch_id,
    shift_start,
    shift_end,
    shift_mode,
    shift_duration_hours,
    weekly_calendar_json,
    base_salary,
    daily_rate,
    hourly_rate,
  };
}

@Controller('api/employees')
export class EmployeesController {
  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeService
  ) {}

  private async resolveEmployeeRole(
    rawSystemRole: unknown,
    department: string,
    roleTitle: string
  ): Promise<{ roleId: string; roleLabel: string }> {
    const clean = String(rawSystemRole || '').trim();
    if (clean === 'none') {
      return { roleId: 'none', roleLabel: 'بدون صلاحية دخول' };
    }
    if (clean && ROLES_METADATA[clean]) {
      return {
        roleId: clean,
        roleLabel: ROLES_METADATA[clean].shortLabel || ROLES_METADATA[clean].label,
      };
    }
    if (clean) {
      const custom = await this.db
        .queryOne<any>(
          'SELECT id, label, short_label FROM custom_roles WHERE id = ? AND is_active = 1 LIMIT 1',
          [clean]
        )
        .catch(() => null);
      if (custom) {
        return {
          roleId: custom.id,
          roleLabel: String(custom.short_label || custom.label || custom.id).trim(),
        };
      }
    }
    const inferred = inferDefaultRoleFromDepartment(department, roleTitle);
    return {
      roleId: inferred,
      roleLabel: ROLES_METADATA[inferred]?.shortLabel || inferred,
    };
  }

  private hasEmployeesV5Cols(): boolean {
    return Boolean((this.db as any).schemaCaps?.employeesV5);
  }

  @Post()
  @RequirePermission('staff:manage')
  async createEmployee(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const {
        emp_code,
        name,
        department = 'منسقي ممرات',
        role_title = '',
        system_role = '',
        login_password = '',
        login_enabled = 1,
        shift_start = '08:00',
        shift_end = '20:00',
        avatar_color = '#1A73E8',
        phone = '',
      } = body || {};

      if (!name || !String(name).trim()) {
        return res.status(400).json({ error: 'اسم الموظف مطلوب' });
      }

      const id = body?.id ? String(body.id) : crypto.randomUUID();
      const existingById = await this.db.queryOne<any>(
        'SELECT * FROM employees WHERE id = ?',
        [id]
      );
      if (existingById && Number(existingById.is_active) === 1) {
        return res.status(200).json({ ok: true, employee: existingById });
      }

      const rawCustomPass = normalizeDigits(String(login_password || '').trim());
      const cleanCode = normalizeDigits(String(emp_code || '').trim());
      const code = cleanCode || rawCustomPass || (await this.db.generateNextEmpCode());
      const effectivePass = rawCustomPass || code;

      const { roleId: resolvedRole, roleLabel } = await this.resolveEmployeeRole(
        system_role,
        department,
        role_title
      );

      if (login_enabled && resolvedRole !== 'none' && effectivePass) {
        const conflict = await this.db.findPasswordConflict(effectivePass);
        if (conflict) {
          return res.status(400).json({
            error: `الكود / كلمة المرور (${effectivePass}) مستخدم بالفعل لحساب "${conflict.display_name}" — يرجى اختيار كود/باسورد مختلف للموظف`,
          });
        }
      }

      const v5 = resolveEmployeeV5Fields(body);
      const now = new Date().toISOString();
      if (this.hasEmployeesV5Cols()) {
        await this.db.execute(
          `INSERT INTO employees (
            id, emp_code, name, department, role_title, system_role, login_enabled,
            shift_start, shift_end, avatar_color, phone, is_active, updated_at,
            branch_id, shift_mode, shift_duration_hours, weekly_calendar_json,
            base_salary, daily_rate, hourly_rate
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET
            emp_code = EXCLUDED.emp_code,
            name = EXCLUDED.name,
            department = EXCLUDED.department,
            role_title = EXCLUDED.role_title,
            system_role = EXCLUDED.system_role,
            login_enabled = EXCLUDED.login_enabled,
            shift_start = EXCLUDED.shift_start,
            shift_end = EXCLUDED.shift_end,
            avatar_color = EXCLUDED.avatar_color,
            phone = EXCLUDED.phone,
            is_active = 1,
            updated_at = EXCLUDED.updated_at,
            branch_id = EXCLUDED.branch_id,
            shift_mode = EXCLUDED.shift_mode,
            shift_duration_hours = EXCLUDED.shift_duration_hours,
            weekly_calendar_json = EXCLUDED.weekly_calendar_json,
            base_salary = EXCLUDED.base_salary,
            daily_rate = EXCLUDED.daily_rate,
            hourly_rate = EXCLUDED.hourly_rate`,
          [
            id,
            code,
            String(name).trim(),
            department,
            role_title,
            resolvedRole,
            login_enabled ? 1 : 0,
            v5.shift_start,
            v5.shift_end,
            avatar_color,
            phone,
            now,
            v5.branch_id,
            v5.shift_mode,
            v5.shift_duration_hours,
            v5.weekly_calendar_json,
            v5.base_salary,
            v5.daily_rate,
            v5.hourly_rate,
          ]
        );
      } else {
        await this.db.execute(
          `INSERT INTO employees (
            id, emp_code, name, department, role_title, system_role, login_enabled, shift_start, shift_end, avatar_color, phone, is_active, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
          ON CONFLICT (id) DO UPDATE SET
            emp_code = EXCLUDED.emp_code,
            name = EXCLUDED.name,
            department = EXCLUDED.department,
            role_title = EXCLUDED.role_title,
            system_role = EXCLUDED.system_role,
            login_enabled = EXCLUDED.login_enabled,
            shift_start = EXCLUDED.shift_start,
            shift_end = EXCLUDED.shift_end,
            avatar_color = EXCLUDED.avatar_color,
            phone = EXCLUDED.phone,
            is_active = 1,
            updated_at = EXCLUDED.updated_at`,
          [
            id,
            code,
            String(name).trim(),
            department,
            role_title,
            resolvedRole,
            login_enabled ? 1 : 0,
            v5.shift_start,
            v5.shift_end,
            avatar_color,
            phone,
            now,
          ]
        );
      }

      const created = await this.db.queryOne<any>('SELECT * FROM employees WHERE id = ?', [id]);
      await this.db.syncEmployeeLoginAccount(created, {
        system_role: resolvedRole,
        login_enabled: login_enabled ? 1 : 0,
        password: effectivePass,
        updatePassword: true,
      });

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'إضافة موظف جديد',
        details: `إضافة الموظف "${String(name).trim()}" (${department}) بكود/باسورد #${effectivePass} وصلاحية (${roleLabel})`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastStoreUpdate('employee_add');
      return res.status(201).json({ ok: true, employee: created });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post('bulk')
  @RequirePermission('staff:manage')
  async bulkCreateEmployees(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const {
        lines = [],
        department = 'منسقي ممرات',
        system_role = '',
        shift_start = '08:00',
        shift_end = '20:00',
        avatar_color = '#0B57D0',
      } = body || {};

      const cleanLines = (Array.isArray(lines) ? lines : String(lines || '').split('\n'))
        .map((l) => String(l || '').trim())
        .filter(Boolean);

      if (cleanLines.length === 0) {
        return res.status(400).json({ error: 'يرجى كتابة اسم موظف واحد على الأقل' });
      }

      const now = new Date().toISOString();
      let nextCodeNum = parseInt(await this.db.generateNextEmpCode(), 10) || 101;
      let addedCount = 0;
      const createdIds: string[] = [];
      const v5 = resolveEmployeeV5Fields(body);
      const useV5 = this.hasEmployeesV5Cols();

      // Resolve custom role once before entering the transaction
      const explicitBulkRole = system_role
        ? await this.resolveEmployeeRole(system_role, department, '')
        : null;

      await this.db.withTransaction(async (client) => {
        for (const rawLine of cleanLines) {
          const parts = rawLine.split(/[-–|،,]/).map((p: string) => p.trim());
          const name = parts[0];
          if (!name) continue;
          const roleTitle = parts[1] || '';
          const phone = parts[2] || '';
          const resolvedRole = explicitBulkRole
            ? explicitBulkRole.roleId
            : inferDefaultRoleFromDepartment(department, roleTitle);

          let candidateCode = String(nextCodeNum++);
          while (await this.db.findPasswordConflict(candidateCode)) {
            candidateCode = String(nextCodeNum++);
          }
          const empId = crypto.randomUUID();
          if (useV5) {
            await this.db.execute(
              `INSERT INTO employees (
                id, emp_code, name, department, role_title, system_role, login_enabled,
                shift_start, shift_end, avatar_color, phone, is_active, updated_at,
                branch_id, shift_mode, shift_duration_hours, weekly_calendar_json,
                base_salary, daily_rate, hourly_rate
              ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                empId,
                candidateCode,
                name,
                department,
                roleTitle,
                resolvedRole,
                v5.shift_start,
                v5.shift_end,
                avatar_color,
                phone,
                now,
                v5.branch_id,
                v5.shift_mode,
                v5.shift_duration_hours,
                v5.weekly_calendar_json,
                v5.base_salary,
                v5.daily_rate,
                v5.hourly_rate,
              ],
              client
            );
          } else {
            await this.db.execute(
              `INSERT INTO employees (
                id, emp_code, name, department, role_title, system_role, login_enabled, shift_start, shift_end, avatar_color, phone, is_active, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1, ?)`,
              [
                empId,
                candidateCode,
                name,
                department,
                roleTitle,
                resolvedRole,
                shift_start,
                shift_end,
                avatar_color,
                phone,
                now,
              ],
              client
            );
          }
          createdIds.push(empId);
          addedCount += 1;
        }
      });

      for (const empId of createdIds) {
        const empRow = await this.db.queryOne('SELECT * FROM employees WHERE id = ?', [empId]);
        if (empRow) await this.db.syncEmployeeLoginAccount(empRow);
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'إضافة جماعية للموظفين',
        details: `إضافة (${addedCount}) موظف في قسم (${department})`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastStoreUpdate('employee_bulk_add');
      return res.status(201).json({ ok: true, addedCount });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Put(':id')
  @RequirePermission('staff:manage')
  async updateEmployee(
    @Param('id') id: string,
    @Body() body: any,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>('SELECT * FROM employees WHERE id = ?', [
        id,
      ]);
      if (!existing) return res.status(404).json({ error: 'الموظف غير موجود' });

      const {
        emp_code = existing.emp_code,
        name = existing.name,
        department = existing.department,
        role_title = existing.role_title,
        system_role = existing.system_role,
        login_password = '',
        login_enabled = existing.login_enabled ?? 1,
        shift_start = existing.shift_start,
        shift_end = existing.shift_end,
        avatar_color = existing.avatar_color,
        phone = existing.phone,
      } = body || {};

      const cleanCode = normalizeDigits(String(emp_code || existing.emp_code).trim());
      const rawCustomPass = normalizeDigits(String(login_password || '').trim());
      const effectivePass = rawCustomPass || cleanCode;

      const { roleId: resolvedRole } = await this.resolveEmployeeRole(
        system_role,
        department,
        role_title
      );

      const linkedUser = await this.db.queryOne<{ id: string }>(
        'SELECT id FROM system_users WHERE employee_id = ? LIMIT 1',
        [existing.id]
      );

      const passwordChanged =
        Boolean(rawCustomPass) || cleanCode !== String(existing.emp_code || '').trim();

      if (login_enabled && resolvedRole !== 'none' && passwordChanged && effectivePass) {
        const conflict = await this.db.findPasswordConflict(
          effectivePass,
          linkedUser?.id || ''
        );
        if (conflict) {
          return res.status(400).json({
            error: `الكود / كلمة المرور (${effectivePass}) مستخدم بالفعل لحساب "${conflict.display_name}" — اختر رقماً مختلفاً`,
          });
        }
      }

      const v5 = resolveEmployeeV5Fields(body, existing);
      const nowIso = new Date().toISOString();
      if (this.hasEmployeesV5Cols()) {
        await this.db.execute(
          `UPDATE employees
           SET emp_code = ?, name = ?, department = ?, role_title = ?, system_role = ?, login_enabled = ?,
               shift_start = ?, shift_end = ?, avatar_color = ?, phone = ?, updated_at = ?,
               branch_id = ?, shift_mode = ?, shift_duration_hours = ?, weekly_calendar_json = ?,
               base_salary = ?, daily_rate = ?, hourly_rate = ?
           WHERE id = ?`,
          [
            cleanCode,
            String(name).trim(),
            department,
            role_title,
            resolvedRole,
            login_enabled ? 1 : 0,
            v5.shift_start,
            v5.shift_end,
            avatar_color,
            phone,
            nowIso,
            v5.branch_id,
            v5.shift_mode,
            v5.shift_duration_hours,
            v5.weekly_calendar_json,
            v5.base_salary,
            v5.daily_rate,
            v5.hourly_rate,
            existing.id,
          ]
        );
      } else {
        await this.db.execute(
          `UPDATE employees
           SET emp_code = ?, name = ?, department = ?, role_title = ?, system_role = ?, login_enabled = ?, shift_start = ?, shift_end = ?, avatar_color = ?, phone = ?, updated_at = ?
           WHERE id = ?`,
          [
            cleanCode,
            String(name).trim(),
            department,
            role_title,
            resolvedRole,
            login_enabled ? 1 : 0,
            v5.shift_start,
            v5.shift_end,
            avatar_color,
            phone,
            nowIso,
            existing.id,
          ]
        );
      }

      const updatedEmp = await this.db.queryOne('SELECT * FROM employees WHERE id = ?', [
        existing.id,
      ]);
      await this.db.syncEmployeeLoginAccount(updatedEmp, {
        system_role: resolvedRole,
        login_enabled: login_enabled ? 1 : 0,
        password: effectivePass,
        updatePassword: passwordChanged,
      });

      await this.realtime.broadcastStoreUpdate('employee_edit');
      return res.json({ ok: true, employee: updatedEmp });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Delete(':id')
  @RequirePermission('staff:manage')
  async deleteEmployee(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>('SELECT * FROM employees WHERE id = ?', [
        id,
      ]);
      const nowIso = new Date().toISOString();
      await this.db.executeBatch([
        {
          sql: 'UPDATE employees SET is_active = 0, updated_at = ? WHERE id = ?',
          params: [nowIso, id],
        },
        {
          sql: `UPDATE dayoff_swap_requests
                SET status = 'cancelled',
                    rejection_reason = 'تم تعطيل حساب الموظف',
                    updated_at = ?
                WHERE status IN ('pending_requester', 'pending_peer', 'pending_manager')
                  AND (requester_employee_id = ? OR target_employee_id = ?)`,
          params: [nowIso, id, id],
        },
      ]);
      if (existing) {
        await this.db.syncEmployeeLoginAccount({ ...existing, is_active: 0 });
      }
      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'أرشفة/حذف موظف',
        details: `حذف الموظف "${existing?.name || id}" من القائمة النشطة`,
        ip: getClientIp(req),
        severity: 'warning',
      });
      await this.realtime.broadcastStoreUpdate('employee_delete');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }
}

@Module({
  controllers: [EmployeesController],
})
export class EmployeesModule {}
