import {
  Body,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  computeMonthlyEmployeeSummary,
  getCairoDateKey,
  getSaturdayWeekStart,
  resolveEmployeeShiftConfig,
} from '@zayed-mart/shared';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getClientIp } from '../common/crypto.util';
import { AuthContext, CurrentAuth, RequirePermission } from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { RealtimeService } from '../realtime/realtime.service';

const MONTH_KEY_REGEX = /^(\d{4})-(0[1-9]|1[0-2])$/;
const VALID_ADJUSTMENT_TYPES = new Set(['bonus', 'deduction', 'advance']);

const DEFAULT_PAYROLL_POLICY = {
  id: 'default',
  branch_id: 'main',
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

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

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
export class PayrollService {
  constructor(private readonly db: DatabaseService) {}

  private async loadPolicy(branchId: string) {
    try {
      if (typeof (this.db as any).getAttendancePolicy === 'function') {
        const p = await (this.db as any).getAttendancePolicy(branchId);
        if (p) return { ...DEFAULT_PAYROLL_POLICY, ...p };
      }
    } catch {
      // fall back to direct query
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

    return row ? { ...DEFAULT_PAYROLL_POLICY, ...row } : { ...DEFAULT_PAYROLL_POLICY, branch_id: branchId };
  }

  private async loadFallbackRatesMap(): Promise<
    Map<string, { base_salary: number; daily_rate: number; hourly_rate: number }>
  > {
    const map = new Map<string, { base_salary: number; daily_rate: number; hourly_rate: number }>();
    const rows = await this.db
      .queryAll<{ key: string; value: string }>(
        "SELECT key, value FROM settings WHERE key LIKE 'payroll_rate_%'"
      )
      .catch(() => []);
    for (const r of rows) {
      const empId = String(r.key || '').replace(/^payroll_rate_/, '');
      if (!empId) continue;
      try {
        const parsed = JSON.parse(r.value || '{}');
        map.set(empId, {
          base_salary: Number(parsed.base_salary || 0) || 0,
          daily_rate: Number(parsed.daily_rate || 0) || 0,
          hourly_rate: Number(parsed.hourly_rate || 0) || 0,
        });
      } catch {
        // ignore malformed setting
      }
    }
    return map;
  }

  public async getMonthlyPayroll(rawMonth?: string, rawBranchId?: string) {
    const { month, from, to } = resolveMonthRange(rawMonth);
    const branchId = String(rawBranchId || 'main').trim() || 'main';
    const todayCairoKey = getCairoDateKey();
    const isAllBranches = branchId === 'all';

    await (this.db as any).sweepOverdueOpenShifts?.(branchId);

    const weekStartFrom = getSaturdayWeekStart(from);
    const weekStartTo = getSaturdayWeekStart(to);

    const [
      policy,
      allEmployees,
      shifts,
      dayOffDefaults,
      dayOffOverrides,
      adjustments,
      settingsRows,
      fallbackRates,
    ] = await Promise.all([
      this.loadPolicy(isAllBranches ? 'main' : branchId),
      this.db.queryAll<any>(
        'SELECT * FROM employees WHERE is_active = 1 ORDER BY department, emp_code, name'
      ),
      isAllBranches
        ? this.db.queryAll<any>(
            `SELECT * FROM attendance_shifts
             WHERE shift_date_key >= ? AND shift_date_key <= ?
             ORDER BY shift_date_key ASC, check_in_at ASC`,
            [from, to]
          )
        : this.db.queryAll<any>(
            `SELECT * FROM attendance_shifts
             WHERE branch_id = ? AND shift_date_key >= ? AND shift_date_key <= ?
             ORDER BY shift_date_key ASC, check_in_at ASC`,
            [branchId, from, to]
          ),
      this.db.queryAll<any>('SELECT * FROM employee_dayoff_defaults'),
      this.db.queryAll<any>(
        `SELECT * FROM weekly_dayoff_overrides
         WHERE week_start_date >= ? AND week_start_date <= ?`,
        [weekStartFrom, weekStartTo]
      ),
      isAllBranches
        ? this.db.queryAll<any>(
            'SELECT * FROM payroll_adjustments WHERE month_key = ? ORDER BY created_at DESC',
            [month]
          )
        : this.db.queryAll<any>(
            'SELECT * FROM payroll_adjustments WHERE month_key = ? AND branch_id = ? ORDER BY created_at DESC',
            [month, branchId]
          ),
      this.db
        .queryAll<{ key: string; value: string }>(
          "SELECT key, value FROM settings WHERE key = 'punctuality_bonus_amount'"
        )
        .catch(() => []),
      (this.db.schemaCaps as any)?.employeesV5
        ? Promise.resolve(new Map())
        : this.loadFallbackRatesMap(),
    ]);

    if (this.db.needsProfileAvatarFallback && !this.db.schemaCaps.employeesAvatars) {
      const avatarMap = await this.db.loadProfileAvatarsMap();
      this.db.applyProfileAvatarMap(avatarMap, { employees: allEmployees });
    }

    const employees = isAllBranches
      ? allEmployees
      : allEmployees.filter((e) => String(e.branch_id || 'main').trim() === branchId);

    const shiftsByEmp = new Map<string, any[]>();
    for (const sh of shifts) {
      const empId = String(sh.employee_id || '');
      if (!empId) continue;
      const arr = shiftsByEmp.get(empId);
      if (arr) arr.push(sh);
      else shiftsByEmp.set(empId, [sh]);
    }

    const defaultOffByEmp = new Map<string, string>();
    for (const d of dayOffDefaults) {
      if (d.employee_id && d.day_of_week) {
        defaultOffByEmp.set(String(d.employee_id), String(d.day_of_week));
      }
    }

    const overridesByEmp = new Map<string, Array<{ week_start_date: string; day_of_week: string }>>();
    for (const ov of dayOffOverrides) {
      const empId = String(ov.employee_id || '');
      if (!empId) continue;
      const arr = overridesByEmp.get(empId) || [];
      arr.push({
        week_start_date: String(ov.week_start_date || ''),
        day_of_week: String(ov.day_of_week || ''),
      });
      overridesByEmp.set(empId, arr);
    }

    const adjustmentsByEmp = new Map<string, any[]>();
    for (const adj of adjustments) {
      const empId = String(adj.employee_id || '');
      if (!empId) continue;
      const arr = adjustmentsByEmp.get(empId) || [];
      arr.push(adj);
      adjustmentsByEmp.set(empId, arr);
    }

    const configuredFlatBonus = Number(settingsRows[0]?.value || 0) || 0;
    const overtimeMultiplier = Number(policy.overtime_rate_multiplier || 1.5) || 1.5;

    const totals = {
      employeeCount: employees.length,
      basePay: 0,
      overtimePay: 0,
      punctualityBonus: 0,
      manualBonuses: 0,
      lateDeduction: 0,
      absenceDeduction: 0,
      manualDeductions: 0,
      advances: 0,
      netSalary: 0,
      totalWorkedHours: 0,
      totalOvertimeHours: 0,
      bonusEligibleCount: 0,
    };

    const rows = employees.map((emp) => {
      const empId = String(emp.id);
      const empShifts = shiftsByEmp.get(empId) || [];
      const empAdjustments = adjustmentsByEmp.get(empId) || [];
      const shiftCfg = resolveEmployeeShiftConfig(emp);

      const summary = computeMonthlyEmployeeSummary({
        employee: emp,
        shifts: empShifts,
        dayOffDefault: defaultOffByEmp.get(empId) || null,
        dayOffOverrides: overridesByEmp.get(empId) || [],
        fromDateKey: from,
        toDateKey: to,
        todayDateKey: todayCairoKey,
        policy,
      });

      const fbRate = fallbackRates.get(empId);
      const baseSalaryCfg = Number(emp.base_salary ?? fbRate?.base_salary ?? 0) || 0;
      const dailyRateCfg = Number(emp.daily_rate ?? fbRate?.daily_rate ?? 0) || 0;
      const hourlyRateCfg = Number(emp.hourly_rate ?? fbRate?.hourly_rate ?? 0) || 0;

      const netHours = round2(summary.totalNetMinutes / 60);
      const overtimeHours = round2(summary.totalOvertimeMinutes / 60);
      const scheduledDailyHours = Math.max(1, shiftCfg.durationHours || 12);

      let basePay = 0;
      let dailyEquivalent = 0;
      let hourlyEquivalent = 0;

      const extraDayShifts = Math.max(0, summary.countedShiftDays - summary.daysPresent);
      let extraDayShiftsPay = 0;

      if (baseSalaryCfg > 0) {
        dailyEquivalent = round2(dailyRateCfg > 0 ? dailyRateCfg : baseSalaryCfg / 30);
        extraDayShiftsPay = round2(extraDayShifts * dailyEquivalent);
        basePay = round2(baseSalaryCfg + extraDayShiftsPay);
        hourlyEquivalent = round2(
          hourlyRateCfg > 0 ? hourlyRateCfg : dailyEquivalent / scheduledDailyHours
        );
      } else if (dailyRateCfg > 0) {
        basePay = round2(dailyRateCfg * summary.countedShiftDays);
        dailyEquivalent = round2(dailyRateCfg);
        hourlyEquivalent = round2(
          hourlyRateCfg > 0 ? hourlyRateCfg : dailyRateCfg / scheduledDailyHours
        );
      } else if (hourlyRateCfg > 0) {
        basePay = round2(hourlyRateCfg * netHours);
        hourlyEquivalent = round2(hourlyRateCfg);
        dailyEquivalent = round2(hourlyRateCfg * scheduledDailyHours);
      }

      const overtimePay = round2(hourlyEquivalent * overtimeHours * overtimeMultiplier);
      const punctualityBonus = summary.bonusEligible
        ? round2(configuredFlatBonus > 0 ? configuredFlatBonus : dailyEquivalent)
        : 0;

      let manualBonuses = 0;
      let manualDeductions = 0;
      let advances = 0;
      for (const adj of empAdjustments) {
        const amt = Number(adj.amount || 0) || 0;
        if (adj.type === 'bonus') manualBonuses += amt;
        else if (adj.type === 'deduction') manualDeductions += amt;
        else if (adj.type === 'advance') advances += amt;
      }
      manualBonuses = round2(manualBonuses);
      manualDeductions = round2(manualDeductions);
      advances = round2(advances);

      const lateDeduction = round2((summary.totalLateMinutes / 60) * hourlyEquivalent);
      const absenceDeduction =
        baseSalaryCfg > 0 ? round2(summary.daysAbsent * dailyEquivalent) : 0;

      const netSalary = round2(
        basePay +
          overtimePay +
          punctualityBonus +
          manualBonuses -
          lateDeduction -
          absenceDeduction -
          manualDeductions -
          advances
      );

      totals.basePay = round2(totals.basePay + basePay);
      totals.overtimePay = round2(totals.overtimePay + overtimePay);
      totals.punctualityBonus = round2(totals.punctualityBonus + punctualityBonus);
      totals.manualBonuses = round2(totals.manualBonuses + manualBonuses);
      totals.lateDeduction = round2(totals.lateDeduction + lateDeduction);
      totals.absenceDeduction = round2(totals.absenceDeduction + absenceDeduction);
      totals.manualDeductions = round2(totals.manualDeductions + manualDeductions);
      totals.advances = round2(totals.advances + advances);
      totals.netSalary = round2(totals.netSalary + netSalary);
      totals.totalWorkedHours = round2(totals.totalWorkedHours + netHours);
      totals.totalOvertimeHours = round2(totals.totalOvertimeHours + overtimeHours);
      if (summary.bonusEligible) totals.bonusEligibleCount += 1;

      return {
        employee_id: emp.id,
        emp_code: emp.emp_code || '',
        name: emp.name,
        department: emp.department,
        role_title: emp.role_title || '',
        branch_id: emp.branch_id || 'main',
        shift_mode: shiftCfg.shiftMode,
        avatar_color: emp.avatar_color || '#22A05B',
        avatar_url: emp.avatar_url || '',
        avatar_preset: emp.avatar_preset || '',
        base_salary: baseSalaryCfg,
        daily_rate: dailyRateCfg,
        hourly_rate: hourlyRateCfg,
        daysPresent: summary.daysPresent,
        countedShiftDays: summary.countedShiftDays,
        totalShifts: summary.totalShifts,
        reopenNewShiftsCount: summary.reopenNewShiftsCount,
        extraShiftsCount: summary.extraShiftsCount,
        extraDayShifts,
        extraDayShiftsPay,
        daysAbsent: summary.daysAbsent,
        daysScheduledOff: summary.daysScheduledOff,
        daysWorkedOnOff: summary.daysWorkedOnOff,
        autoClosedCount: summary.autoClosedCount,
        netHours,
        overtimeHours,
        totalLateMinutes: summary.totalLateMinutes,
        punctualityScore: summary.punctualityScore,
        bonusEligible: summary.bonusEligible,
        bonusReason: summary.bonusReason,
        hourlyEquivalent,
        dailyEquivalent,
        basePay,
        overtimePay,
        punctualityBonus,
        manualBonuses,
        lateDeduction,
        absenceDeduction,
        manualDeductions,
        advances,
        netSalary,
        adjustments: empAdjustments,
      };
    });

    return {
      ok: true,
      month,
      from,
      to,
      branchId,
      policy,
      totals,
      rows,
      adjustments,
    };
  }

  public async updateEmployeeRate(
    employeeId: string,
    body: any,
    auth: AuthContext,
    ip: string
  ) {
    const existing = await this.db.queryOne<any>(
      'SELECT * FROM employees WHERE id = ? LIMIT 1',
      [employeeId]
    );
    if (!existing) {
      return { status: 404 as const, error: 'الموظف غير موجود' };
    }

    const fallbackMap = (this.db.schemaCaps as any)?.employeesV5
      ? null
      : await this.loadFallbackRatesMap();
    const fallback = fallbackMap?.get(employeeId);

    const parseRate = (raw: unknown, currentVal: number, label: string): number => {
      if (raw === undefined) return currentVal;
      if (raw === null || raw === '') return 0;
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0) {
        throw new Error(`${label} يجب أن يكون رقماً موجباً أو صفراً`);
      }
      return round2(num);
    };

    const nextBase = parseRate(
      body?.base_salary,
      Number(existing.base_salary ?? fallback?.base_salary ?? 0) || 0,
      'الراتب الأساسي'
    );
    const nextDaily = parseRate(
      body?.daily_rate,
      Number(existing.daily_rate ?? fallback?.daily_rate ?? 0) || 0,
      'اليومية'
    );
    const nextHourly = parseRate(
      body?.hourly_rate,
      Number(existing.hourly_rate ?? fallback?.hourly_rate ?? 0) || 0,
      'أجر الساعة'
    );

    const nowIso = new Date().toISOString();
    if ((this.db.schemaCaps as any)?.employeesV5) {
      await this.db.execute(
        `UPDATE employees
         SET base_salary = ?, daily_rate = ?, hourly_rate = ?, updated_at = ?
         WHERE id = ?`,
        [nextBase, nextDaily, nextHourly, nowIso, employeeId]
      );
    } else {
      await this.db.upsertSetting(
        `payroll_rate_${employeeId}`,
        JSON.stringify({
          base_salary: nextBase,
          daily_rate: nextDaily,
          hourly_rate: nextHourly,
          updated_at: nowIso,
        })
      );
    }

    await this.db.recordAuditLog({
      userId: auth.user.id,
      userName: auth.user.display_name,
      role: auth.user.role,
      action: 'تحديث بيانات راتب موظف',
      details: `الموظف "${existing.name}" — أساسي: ${nextBase} | يومية: ${nextDaily} | ساعة: ${nextHourly}`,
      ip,
    });

    const updated = await this.db.queryOne<any>('SELECT * FROM employees WHERE id = ? LIMIT 1', [
      employeeId,
    ]);
    return {
      status: 200 as const,
      employee: {
        ...(updated || existing),
        base_salary: nextBase,
        daily_rate: nextDaily,
        hourly_rate: nextHourly,
      },
    };
  }

  public async createAdjustment(body: any, auth: AuthContext, ip: string) {
    const employeeId = String(body?.employee_id || '').trim();
    if (!employeeId) {
      return { status: 400 as const, error: 'يرجى تحديد الموظف' };
    }

    const emp = await this.db.queryOne<any>('SELECT * FROM employees WHERE id = ? LIMIT 1', [
      employeeId,
    ]);
    if (!emp) {
      return { status: 404 as const, error: 'الموظف غير موجود' };
    }

    const type = String(body?.type || '').trim();
    if (!VALID_ADJUSTMENT_TYPES.has(type)) {
      return {
        status: 400 as const,
        error: 'نوع التسوية غير صالح (المسموح: bonus أو deduction أو advance)',
      };
    }

    const amount = round2(Number(body?.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      return { status: 400 as const, error: 'المبلغ يجب أن يكون أكبر من صفر' };
    }

    const rawMonth = String(body?.month_key ?? body?.month ?? getCairoDateKey().slice(0, 7)).trim();
    if (!MONTH_KEY_REGEX.test(rawMonth)) {
      return { status: 400 as const, error: 'صيغة الشهر غير صالحة (المطلوب YYYY-MM)' };
    }

    const branchId = String(body?.branch_id || emp.branch_id || 'main').trim() || 'main';
    const reason = String(body?.reason || '').trim().slice(0, 300);
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    await this.db.execute(
      `INSERT INTO payroll_adjustments (
        id, branch_id, employee_id, month_key, type, amount, reason, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, branchId, employeeId, rawMonth, type, amount, reason, auth.actorLabel, nowIso]
    );

    const typeLabelMap: Record<string, string> = {
      bonus: 'مكافأة',
      deduction: 'خصم',
      advance: 'سلفة',
    };

    await this.db.recordAuditLog({
      userId: auth.user.id,
      userName: auth.user.display_name,
      role: auth.user.role,
      action: `تسجيل ${typeLabelMap[type] || type} في كشف الرواتب`,
      details: `الموظف "${emp.name}" | شهر ${rawMonth} | المبلغ: ${amount}${reason ? ` | السبب: ${reason}` : ''}`,
      ip,
    });

    const adjustment = await this.db.queryOne<any>(
      'SELECT * FROM payroll_adjustments WHERE id = ? LIMIT 1',
      [id]
    );
    return { status: 201 as const, adjustment };
  }

  public async deleteAdjustment(id: string, auth: AuthContext, ip: string) {
    const existing = await this.db.queryOne<any>(
      'SELECT * FROM payroll_adjustments WHERE id = ? LIMIT 1',
      [id]
    );
    if (!existing) {
      return { status: 404 as const, error: 'البند غير موجود' };
    }

    await this.db.execute('DELETE FROM payroll_adjustments WHERE id = ?', [id]);

    await this.db.recordAuditLog({
      userId: auth.user.id,
      userName: auth.user.display_name,
      role: auth.user.role,
      action: 'حذف تسوية من كشف الرواتب',
      details: `نوع: ${existing.type} | شهر: ${existing.month_key} | مبلغ: ${existing.amount} | الموظف: ${existing.employee_id}`,
      ip,
    });

    return { status: 200 as const, id };
  }
}

@Controller('api/payroll')
export class PayrollController {
  constructor(
    private readonly payroll: PayrollService,
    private readonly realtime: RealtimeService
  ) {}

  @Get('monthly')
  @RequirePermission('payroll:read')
  async getMonthly(
    @Query('month') month: string | undefined,
    @Query('branch_id') branchId: string | undefined,
    @Res() res: Response
  ) {
    try {
      const payload = await this.payroll.getMonthlyPayroll(month, branchId);
      return res.json(payload);
    } catch (err: any) {
      const msg = err?.message || 'تعذر تحميل كشف الرواتب الشهري';
      const status = msg.includes('صيغة الشهر') ? 400 : 500;
      return res.status(status).json({ ok: false, error: msg });
    }
  }

  @Put('employee-rate/:employeeId')
  @RequirePermission('payroll:manage')
  async updateEmployeeRate(
    @Param('employeeId') employeeId: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const result = await this.payroll.updateEmployeeRate(
        employeeId,
        body || {},
        auth,
        getClientIp(req)
      );
      if (result.status !== 200) {
        return res.status(result.status).json({ ok: false, error: result.error });
      }
      await this.realtime.broadcastStoreUpdate('payroll_rate_update');
      return res.json({ ok: true, employee: result.employee });
    } catch (err: any) {
      const msg = err?.message || 'تعذر تحديث بيانات الراتب';
      const status = msg.includes('يجب أن يكون') ? 400 : 500;
      return res.status(status).json({ ok: false, error: msg });
    }
  }

  @Post('adjustments')
  @RequirePermission('payroll:manage')
  async createAdjustment(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const result = await this.payroll.createAdjustment(body || {}, auth, getClientIp(req));
      if (result.status !== 201) {
        return res.status(result.status).json({ ok: false, error: result.error });
      }
      await this.realtime.broadcastStoreUpdate('payroll_adjustment_add');
      return res.status(201).json({ ok: true, adjustment: result.adjustment });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر إضافة التسوية' });
    }
  }

  @Delete('adjustments/:id')
  @RequirePermission('payroll:manage')
  async deleteAdjustment(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const result = await this.payroll.deleteAdjustment(id, auth, getClientIp(req));
      if (result.status !== 200) {
        return res.status(result.status).json({ ok: false, error: result.error });
      }
      await this.realtime.broadcastStoreUpdate('payroll_adjustment_delete');
      return res.json({ ok: true, id: result.id });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر حذف التسوية' });
    }
  }
}

@Module({
  controllers: [PayrollController],
  providers: [PayrollService],
  exports: [PayrollService],
})
export class PayrollModule {}
