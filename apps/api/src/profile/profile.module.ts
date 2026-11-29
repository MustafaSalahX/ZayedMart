import {
  Controller,
  Get,
  Injectable,
  Module,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  computeMonthlyEmployeeSummary,
  formatShiftSummaryArabic,
  getCairoDateKey,
  getSaturdayWeekStart,
  resolveEmployeeShiftConfig,
} from '@zayed-mart/shared';
import type { Request, Response } from 'express';
import { getClientIp } from '../common/crypto.util';
import { AuthContext, CurrentAuth, RequirePermission } from '../common/decorators';
import { DatabaseService } from '../database/database.service';

const MONTH_KEY_REGEX = /^(\d{4})-(0[1-9]|1[0-2])$/;

const DEFAULT_PROFILE_POLICY = {
  id: 'default',
  branch_id: 'main',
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

function pad2(n: number): string {
  return String(Math.trunc(n)).padStart(2, '0');
}

function resolveMonthRange(rawMonth?: string): { month: string; from: string; to: string } {
  const clean = String(rawMonth || getCairoDateKey().slice(0, 7)).trim();
  const match = MONTH_KEY_REGEX.exec(clean);
  if (!match) {
    throw new Error('صيغة الشهر غير صالحة — يجب أن تكون YYYY-MM');
  }
  const year = Number(match[1]);
  const monthNum = Number(match[2]);
  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  return {
    month: clean,
    from: `${clean}-01`,
    to: `${clean}-${pad2(lastDay)}`,
  };
}

@Injectable()
export class ProfileService {
  constructor(private readonly db: DatabaseService) {}

  private async loadPolicy(branchId: string) {
    try {
      if (typeof (this.db as any).getAttendancePolicy === 'function') {
        const p = await (this.db as any).getAttendancePolicy(branchId);
        if (p) return { ...DEFAULT_PROFILE_POLICY, ...p };
      }
    } catch {
      // fall through
    }

    const row =
      (await this.db
        .queryOne<any>(
          'SELECT * FROM attendance_policies WHERE branch_id = ? ORDER BY updated_at DESC LIMIT 1',
          [branchId]
        )
        .catch(() => null)) ||
      (await this.db
        .queryOne<any>("SELECT * FROM attendance_policies WHERE id = 'default' LIMIT 1")
        .catch(() => null));

    return row ? { ...DEFAULT_PROFILE_POLICY, ...row } : { ...DEFAULT_PROFILE_POLICY, branch_id: branchId };
  }

  public async getCalendar(params: {
    auth: AuthContext;
    month?: string;
    employeeId?: string;
    ip: string;
  }) {
    const requestedEmpId = String(params.employeeId || '').trim();
    const ownEmpId = String(params.auth.user?.employee_id || '').trim();

    if (requestedEmpId && requestedEmpId !== ownEmpId) {
      const canInspectOthers =
        params.auth.has('attendance:hr_review') ||
        params.auth.has('reports:view') ||
        params.auth.has('staff:manage');
      if (!canInspectOthers) {
        await this.db.recordAuditLog({
          userId: params.auth.user.id,
          userName: params.auth.user.display_name,
          role: params.auth.user.role,
          action: 'رفض استعراض تقويم موظف آخر',
          details: `محاولة استعراض سجل الموظف (${requestedEmpId}) بدون صلاحية`,
          ip: params.ip,
          severity: 'warning',
        });
        return {
          status: 403 as const,
          error: 'غير مصرح لك باستعراض سجل حضور موظف آخر',
        };
      }
    }

    const { month, from, to } = resolveMonthRange(params.month);
    const todayCairoKey = getCairoDateKey();

    let emp: any = null;
    if (requestedEmpId) {
      emp = await this.db.queryOne<any>('SELECT * FROM employees WHERE id = ? LIMIT 1', [
        requestedEmpId,
      ]);
      if (!emp) {
        return { status: 404 as const, error: 'الموظف غير موجود' };
      }
    } else if (ownEmpId) {
      emp = await this.db.queryOne<any>('SELECT * FROM employees WHERE id = ? LIMIT 1', [
        ownEmpId,
      ]);
    } else {
      emp = await this.db.resolveEmployeeForAuth(params.auth);
    }

    if (!emp) {
      return {
        status: 200 as const,
        payload: {
          ok: true,
          employee: null,
          month,
          from,
          to,
          todayCairoKey,
          policy: DEFAULT_PROFILE_POLICY,
          summary: null,
          calendar: [],
          shifts: [],
          logs: [],
          requests: [],
        },
      };
    }

    if (this.db.needsProfileAvatarFallback && !this.db.schemaCaps.employeesAvatars) {
      const avatarMap = await this.db.loadProfileAvatarsMap();
      this.db.applyProfileAvatarMap(avatarMap, { employees: [emp] });
    }

    const branchId = String(emp.branch_id || 'main').trim() || 'main';
    await (this.db as any).sweepOverdueOpenShifts?.(branchId);

    const weekStartFrom = getSaturdayWeekStart(from);
    const weekStartTo = getSaturdayWeekStart(to);

    const [policy, shifts, dayOffDefaultRow, dayOffOverrides, logs, requests] = await Promise.all([
      this.loadPolicy(branchId),
      this.db.queryAll<any>(
        `SELECT * FROM attendance_shifts
         WHERE employee_id = ? AND shift_date_key >= ? AND shift_date_key <= ?
         ORDER BY shift_date_key ASC, check_in_at ASC`,
        [emp.id, from, to]
      ),
      this.db
        .queryOne<any>('SELECT * FROM employee_dayoff_defaults WHERE employee_id = ? LIMIT 1', [
          emp.id,
        ])
        .catch(() => null),
      this.db
        .queryAll<any>(
          `SELECT * FROM weekly_dayoff_overrides
           WHERE employee_id = ? AND week_start_date >= ? AND week_start_date <= ?`,
          [emp.id, weekStartFrom, weekStartTo]
        )
        .catch(() => []),
      this.db.queryAll<any>(
        `SELECT * FROM attendance_logs
         WHERE employee_id = ?
           AND ((shift_date_key >= ? AND shift_date_key <= ?) OR (date_key >= ? AND date_key <= ?))
         ORDER BY timestamp ASC`,
        [emp.id, from, to, from, to]
      ),
      this.db
        .queryAll<any>(
          `SELECT * FROM attendance_requests
           WHERE employee_id = ? AND date_key >= ? AND date_key <= ?
           ORDER BY requested_at DESC`,
          [emp.id, from, to]
        )
        .catch(() => []),
    ]);

    const summary = computeMonthlyEmployeeSummary({
      employee: emp,
      shifts,
      dayOffDefault: dayOffDefaultRow?.day_of_week || null,
      dayOffOverrides,
      fromDateKey: from,
      toDateKey: to,
      todayDateKey: todayCairoKey,
      policy,
    });

    const logsByDate = new Map<string, any[]>();
    for (const log of logs) {
      const dk = String(log.shift_date_key || log.date_key || '').trim();
      if (!dk) continue;
      const arr = logsByDate.get(dk);
      if (arr) arr.push(log);
      else logsByDate.set(dk, [log]);
    }

    const requestsByDate = new Map<string, any[]>();
    for (const rq of requests) {
      const dk = String(rq.date_key || '').trim();
      if (!dk) continue;
      const arr = requestsByDate.get(dk);
      if (arr) arr.push(rq);
      else requestsByDate.set(dk, [rq]);
    }

    const calendar = summary.days.map((day) => ({
      ...day,
      logs: logsByDate.get(day.dateKey) || [],
      requests: requestsByDate.get(day.dateKey) || [],
    }));

    const shiftCfg = resolveEmployeeShiftConfig(emp);
    const shiftSummary = formatShiftSummaryArabic(
      emp.shift_start,
      emp.shift_end,
      shiftCfg.shiftMode,
      shiftCfg.durationHours
    );

    return {
      status: 200 as const,
      payload: {
        ok: true,
        employee: {
          ...emp,
          shift_mode: shiftCfg.shiftMode,
          shift_duration_hours: shiftCfg.durationHours,
          shift_summary: shiftSummary,
        },
        month,
        from,
        to,
        todayCairoKey,
        policy,
        summary,
        calendar,
        shifts,
        logs,
        requests,
      },
    };
  }
}

@Controller('api/profile')
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get('calendar')
  @RequirePermission('profile:view')
  async getCalendar(
    @Query('month') month: string | undefined,
    @Query('employee_id') employeeId: string | undefined,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const result = await this.profile.getCalendar({
        auth,
        month,
        employeeId,
        ip: getClientIp(req),
      });

      if (result.status !== 200) {
        return res.status(result.status).json({
          ok: false,
          code: result.status === 403 ? 'FORBIDDEN' : 'NOT_FOUND',
          error: result.error,
        });
      }

      return res.json(result.payload);
    } catch (err: any) {
      const msg = err?.message || 'تعذر تحميل تقويم الحضور الشخصي';
      const status = msg.includes('صيغة الشهر') ? 400 : 500;
      return res.status(status).json({ ok: false, error: msg });
    }
  }
}

@Module({
  controllers: [ProfileController],
  providers: [ProfileService],
  exports: [ProfileService],
})
export class ProfileModule {}
