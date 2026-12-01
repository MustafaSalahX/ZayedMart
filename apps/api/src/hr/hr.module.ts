import {
  Body,
  Controller,
  Get,
  HttpCode,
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
  AttendancePolicyConfig,
  computeMonthlyEmployeeSummary,
  computeMultiMonthBreakdown,
  computeShiftMetrics,
  DEFAULT_TIMEZONE,
  getCairoDateKey,
  getSaturdayWeekStart,
  getWeekdayCodeFromDateKey,
  resolveEmployeeShiftConfig,
} from '@zayed-mart/shared';
import type { Request, Response } from 'express';
import { getClientIp } from '../common/crypto.util';
import {
  AuthContext,
  CurrentAuth,
  RequireAnyPermission,
  RequirePermission,
} from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { RealtimeService } from '../realtime/realtime.service';

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const VALID_REQUEST_TIMESTAMP_MODES = new Set(['employee_submit', 'approver_action']);

export interface AttendancePolicyRow extends AttendancePolicyConfig {
  id: string;
  branch_id: string;
  name: string;
  late_grace_minutes: number;
  early_arrival_min_minutes: number;
  overtime_min_minutes: number;
  early_leave_min_minutes: number;
  auto_checkout_grace_minutes: number;
  max_break_minutes: number;
  bonus_perfect_attendance_days: number;
  bonus_max_late_minutes_month: number;
  overtime_rate_multiplier: number;
  request_timestamp_mode: string;
  updated_at: string;
}

const DEFAULT_ATTENDANCE_POLICY: AttendancePolicyRow = {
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
  updated_at: '',
};

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Math.round(Number(val));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function clampFloat(val: unknown, fallback: number, min: number, max: number): number {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(Math.max(min, Math.min(max, num)) * 100) / 100;
}

function isValidTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

@Injectable()
export class HrService {
  constructor(private readonly db: DatabaseService) {}

  public async getPolicy(branchId = 'main'): Promise<AttendancePolicyRow> {
    const cleanBranch = String(branchId || 'main').trim() || 'main';
    try {
      if (typeof (this.db as any).getAttendancePolicy === 'function') {
        const fromDb = await (this.db as any).getAttendancePolicy(cleanBranch);
        if (fromDb) {
          return { ...DEFAULT_ATTENDANCE_POLICY, ...fromDb };
        }
      }
    } catch {
      // fall through to direct query
    }

    const row =
      (await this.db
        .queryOne<any>(
          'SELECT * FROM attendance_policies WHERE branch_id = ? ORDER BY updated_at DESC LIMIT 1',
          [cleanBranch]
        )
        .catch(() => null)) ||
      (await this.db
        .queryOne<any>("SELECT * FROM attendance_policies WHERE id = 'default' LIMIT 1")
        .catch(() => null));

    if (!row) {
      return { ...DEFAULT_ATTENDANCE_POLICY, branch_id: cleanBranch };
    }
    return {
      ...DEFAULT_ATTENDANCE_POLICY,
      ...row,
      late_grace_minutes: Number(row.late_grace_minutes ?? 10),
      early_arrival_min_minutes: Number(row.early_arrival_min_minutes ?? 5),
      overtime_min_minutes: Number(row.overtime_min_minutes ?? 15),
      early_leave_min_minutes: Number(row.early_leave_min_minutes ?? 10),
      auto_checkout_grace_minutes: Number(row.auto_checkout_grace_minutes ?? 120),
      max_break_minutes: Number(row.max_break_minutes ?? 30),
      bonus_perfect_attendance_days: Number(row.bonus_perfect_attendance_days ?? 26),
      bonus_max_late_minutes_month: Number(row.bonus_max_late_minutes_month ?? 30),
      overtime_rate_multiplier: Number(row.overtime_rate_multiplier ?? 1.5),
    };
  }

  public async getAttendanceSummary(params: {
    from?: string;
    to?: string;
    department?: string;
    shiftMode?: string;
    branchId?: string;
  }) {
    const todayCairoKey = getCairoDateKey();
    const cleanBranch = String(params.branchId || 'main').trim() || 'main';
    const rawFrom = String(params.from || '').trim();
    const rawTo = String(params.to || '').trim();

    const fromDateKey = DATE_KEY_REGEX.test(rawFrom)
      ? rawFrom
      : `${todayCairoKey.slice(0, 7)}-01`;
    const toDateKey = DATE_KEY_REGEX.test(rawTo) ? rawTo : todayCairoKey;

    if (fromDateKey > toDateKey) {
      throw new Error('تاريخ البداية يجب أن يكون قبل أو مساوياً لتاريخ النهاية');
    }

    const [fy, fm, fd] = fromDateKey.split('-').map(Number);
    const [ty, tm, td] = toDateKey.split('-').map(Number);
    const spanDays =
      Math.floor((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000) + 1;
    if (spanDays > 366) {
      throw new Error('الحد الأقصى للنطاق التاريخي في ملخص الحضور هو 366 يوماً');
    }

    const monthsCount = Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
    const isMultiMonth = fromDateKey.slice(0, 7) !== toDateKey.slice(0, 7) || spanDays > 35;

    await (this.db as any).sweepOverdueOpenShifts?.(cleanBranch);

    const weekStartFrom = getSaturdayWeekStart(fromDateKey);
    const weekStartTo = getSaturdayWeekStart(toDateKey);
    const isAllBranches = cleanBranch === 'all';

    const [
      policy,
      allEmployees,
      shifts,
      reviewQueueRows,
      dayOffDefaults,
      dayOffOverrides,
      absenceRows,
    ] = await Promise.all([
      this.getPolicy(isAllBranches ? 'main' : cleanBranch),
      this.db.queryAll<any>(
        'SELECT * FROM employees WHERE is_active = 1 ORDER BY department, emp_code, name'
      ),
      isAllBranches
        ? this.db.queryAll<any>(
            `SELECT * FROM attendance_shifts
             WHERE shift_date_key >= ? AND shift_date_key <= ?
             ORDER BY shift_date_key ASC, check_in_at ASC`,
            [fromDateKey, toDateKey]
          )
        : this.db.queryAll<any>(
            `SELECT * FROM attendance_shifts
             WHERE branch_id = ? AND shift_date_key >= ? AND shift_date_key <= ?
             ORDER BY shift_date_key ASC, check_in_at ASC`,
            [cleanBranch, fromDateKey, toDateKey]
          ),
      isAllBranches
        ? this.db.queryAll<any>(
            `SELECT * FROM attendance_shifts
             WHERE needs_hr_review = 1
             ORDER BY shift_date_key DESC, updated_at DESC`
          )
        : this.db.queryAll<any>(
            `SELECT * FROM attendance_shifts
             WHERE branch_id = ? AND needs_hr_review = 1
             ORDER BY shift_date_key DESC, updated_at DESC`,
            [cleanBranch]
          ),
      this.db.queryAll<any>('SELECT * FROM employee_dayoff_defaults'),
      this.db.queryAll<any>(
        `SELECT * FROM weekly_dayoff_overrides
         WHERE week_start_date >= ? AND week_start_date <= ?`,
        [weekStartFrom, weekStartTo]
      ),
      (isAllBranches
        ? this.db.queryAll<any>(
            `SELECT * FROM attendance_absences
             WHERE status = 'active' AND date_key >= ? AND date_key <= ?
             ORDER BY date_key ASC`,
            [fromDateKey, toDateKey]
          )
        : this.db.queryAll<any>(
            `SELECT * FROM attendance_absences
             WHERE branch_id = ? AND status = 'active' AND date_key >= ? AND date_key <= ?
             ORDER BY date_key ASC`,
            [cleanBranch, fromDateKey, toDateKey]
          )
      ).catch(() => []),
    ]);

    if (this.db.needsProfileAvatarFallback && !this.db.schemaCaps.employeesAvatars) {
      const avatarMap = await this.db.loadProfileAvatarsMap();
      this.db.applyProfileAvatarMap(avatarMap, { employees: allEmployees });
    }

    const filterDept = String(params.department || '').trim();
    const filterShiftMode = String(params.shiftMode || '').trim();

    const filteredEmployees = allEmployees.filter((emp) => {
      if (!isAllBranches && String(emp.branch_id || 'main').trim() !== cleanBranch) {
        return false;
      }
      if (filterDept && filterDept !== 'all' && String(emp.department || '').trim() !== filterDept) {
        return false;
      }
      if (filterShiftMode && filterShiftMode !== 'all') {
        const resolved = resolveEmployeeShiftConfig(emp);
        if (resolved.shiftMode !== filterShiftMode) return false;
      }
      return true;
    });

    const shiftsByEmp = new Map<string, any[]>();
    for (const sh of shifts) {
      const empId = String(sh.employee_id || '');
      if (!empId) continue;
      const list = shiftsByEmp.get(empId);
      if (list) list.push(sh);
      else shiftsByEmp.set(empId, [sh]);
    }

    const absencesByEmp = new Map<string, any[]>();
    for (const abs of absenceRows) {
      const empId = String(abs.employee_id || '');
      if (!empId) continue;
      const list = absencesByEmp.get(empId);
      if (list) list.push(abs);
      else absencesByEmp.set(empId, [abs]);
    }

    const pendingReviewCountByEmp = new Map<string, number>();
    for (const rq of reviewQueueRows) {
      const empId = String(rq.employee_id || '');
      if (!empId) continue;
      pendingReviewCountByEmp.set(empId, (pendingReviewCountByEmp.get(empId) || 0) + 1);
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

    let sumNetMinutes = 0;
    let sumOvertimeMinutes = 0;
    let sumLateMinutes = 0;
    let sumAbsentDays = 0;
    let sumExcusedDays = 0;
    let bonusEligibleCount = 0;
    let scoreSum = 0;
    let evaluatedCount = 0;

    const employeeRows = filteredEmployees.map((emp) => {
      const empId = String(emp.id);
      const empShifts = shiftsByEmp.get(empId) || [];
      const empAbsences = absencesByEmp.get(empId) || [];
      const resolvedShift = resolveEmployeeShiftConfig(emp);
      const summaryInput = {
        employee: emp,
        shifts: empShifts,
        dayOffDefault: defaultOffByEmp.get(empId) || null,
        dayOffOverrides: overridesByEmp.get(empId) || [],
        fromDateKey,
        toDateKey,
        todayDateKey: todayCairoKey,
        policy,
        explicitAbsences: empAbsences,
      };
      const summary = computeMonthlyEmployeeSummary(summaryInput);
      const monthlyBreakdown = isMultiMonth
        ? computeMultiMonthBreakdown(summaryInput).months
        : undefined;

      sumNetMinutes += summary.totalNetMinutes;
      sumOvertimeMinutes += summary.totalOvertimeMinutes;
      sumLateMinutes += summary.totalLateMinutes;
      sumAbsentDays += summary.daysAbsent;
      sumExcusedDays += summary.daysExcusedAbsence ?? 0;
      if (summary.bonusEligible) bonusEligibleCount += 1;
      if (summary.daysPresent + summary.daysAbsent > 0) {
        scoreSum += summary.punctualityScore;
        evaluatedCount += 1;
      }

      return {
        id: emp.id,
        emp_code: emp.emp_code || '',
        name: emp.name,
        department: emp.department,
        role_title: emp.role_title || '',
        branch_id: emp.branch_id || 'main',
        shift_mode: resolvedShift.shiftMode,
        shift_start: resolvedShift.shiftStart,
        shift_end: resolvedShift.shiftEnd,
        shift_duration_hours: resolvedShift.durationHours,
        avatar_color: emp.avatar_color || '#22A05B',
        avatar_url: emp.avatar_url || '',
        avatar_preset: emp.avatar_preset || '',
        daysPresent: summary.daysPresent,
        totalShifts: summary.totalShifts,
        countedShiftDays: summary.countedShiftDays,
        reopenNewShiftsCount: summary.reopenNewShiftsCount,
        extraShiftsCount: summary.extraShiftsCount,
        daysOnTime: summary.daysOnTime,
        daysEarly: summary.daysEarly,
        daysLate: summary.daysLate,
        daysAbsent: summary.daysAbsent,
        daysExcusedAbsence: summary.daysExcusedAbsence ?? 0,
        explicitAbsenceCount: summary.explicitAbsenceCount ?? 0,
        daysScheduledOff: summary.daysScheduledOff,
        daysWorkedOnOff: summary.daysWorkedOnOff,
        autoClosedCount: summary.autoClosedCount,
        totalNetMinutes: summary.totalNetMinutes,
        totalNetHours: round2(summary.totalNetMinutes / 60),
        totalScheduledMinutes: summary.totalScheduledMinutes,
        totalOvertimeMinutes: summary.totalOvertimeMinutes,
        totalOvertimeHours: round2(summary.totalOvertimeMinutes / 60),
        totalLateMinutes: summary.totalLateMinutes,
        totalEarlyArrivalMinutes: summary.totalEarlyArrivalMinutes,
        totalEarlyLeaveMinutes: summary.totalEarlyLeaveMinutes,
        totalBreakMinutes: summary.totalBreakMinutes,
        punctualityScore: summary.punctualityScore,
        bonusEligible: summary.bonusEligible,
        bonusReason: summary.bonusReason,
        pendingReviewCount: pendingReviewCountByEmp.get(empId) || 0,
        ...(monthlyBreakdown ? { monthlyBreakdown } : {}),
      };
    });

    const filteredEmpIdSet = new Set(filteredEmployees.map((e) => String(e.id)));
    const autoCloseReviewQueue =
      filterDept || filterShiftMode
        ? reviewQueueRows.filter((rq) => filteredEmpIdSet.has(String(rq.employee_id || '')))
        : reviewQueueRows;

    const kpis = {
      complianceRate: evaluatedCount > 0 ? Math.round(scoreSum / evaluatedCount) : 100,
      totalWorkedHours: round2(sumNetMinutes / 60),
      totalOvertimeHours: round2(sumOvertimeMinutes / 60),
      pendingAutoClosedCount: autoCloseReviewQueue.length,
      totalLateMinutes: sumLateMinutes,
      bonusEligibleCount,
      totalAbsentDays: sumAbsentDays,
      totalExcusedDays: sumExcusedDays,
    };

    const fromMonth = fromDateKey.slice(0, 7);
    const currentMonth = todayCairoKey.slice(0, 7);
    const dayOfMonth = Number(todayCairoKey.slice(8, 10) || '1');
    const isNewMonthEmptyHint =
      fromMonth === currentMonth && toDateKey >= fromDateKey && dayOfMonth <= 5 && shifts.length === 0;

    return {
      ok: true,
      from: fromDateKey,
      to: toDateKey,
      branchId: cleanBranch,
      todayCairoKey,
      periodSummary: {
        fromDateKey,
        toDateKey,
        monthsCount,
        isNewMonthEmptyHint,
      },
      policy,
      kpis,
      employees: employeeRows,
      autoCloseReviewQueue,
    };
  }

  public async getRollCall(params: {
    date?: string;
    department?: string;
    branchId?: string;
  }) {
    const rawDate = String(params.date || '').trim();
    if (rawDate && !DATE_KEY_REGEX.test(rawDate)) {
      throw new Error('صيغة التاريخ غير صالحة (المطلوب YYYY-MM-DD)');
    }
    const dateKey = rawDate || getCairoDateKey();
    const cleanBranch = String(params.branchId || 'main').trim() || 'main';
    const isAllBranches = cleanBranch === 'all';
    const filterDept = String(params.department || '').trim();
    const weekStartSat = getSaturdayWeekStart(dateKey);
    const weekdayCode = getWeekdayCodeFromDateKey(dateKey);

    await Promise.resolve((this.db as any).sweepOverdueOpenShifts?.(cleanBranch)).catch(() => {});

    const [allEmployees, shifts, logs, absenceRows, dayOffDefaults, dayOffOverrides] =
      await Promise.all([
        this.db.queryAll<any>(
          'SELECT * FROM employees WHERE is_active = 1 ORDER BY department, emp_code, name'
        ),
        isAllBranches
          ? this.db.queryAll<any>(
              `SELECT * FROM attendance_shifts
               WHERE shift_date_key = ?
               ORDER BY check_in_at ASC`,
              [dateKey]
            )
          : this.db.queryAll<any>(
              `SELECT * FROM attendance_shifts
               WHERE branch_id = ? AND shift_date_key = ?
               ORDER BY check_in_at ASC`,
              [cleanBranch, dateKey]
            ),
        this.db
          .queryAll<any>(
            `SELECT * FROM attendance_logs
             WHERE shift_date_key = ? OR date_key = ?
             ORDER BY timestamp ASC`,
            [dateKey, dateKey]
          )
          .catch(() => []),
        (isAllBranches
          ? this.db.queryAll<any>(
              `SELECT * FROM attendance_absences
               WHERE status = 'active' AND date_key = ?`,
              [dateKey]
            )
          : this.db.queryAll<any>(
              `SELECT * FROM attendance_absences
               WHERE branch_id = ? AND status = 'active' AND date_key = ?`,
              [cleanBranch, dateKey]
            )
        ).catch(() => []),
        this.db.queryAll<any>('SELECT * FROM employee_dayoff_defaults'),
        this.db.queryAll<any>(
          `SELECT * FROM weekly_dayoff_overrides
           WHERE week_start_date = ?`,
          [weekStartSat]
        ),
      ]);

    if (this.db.needsProfileAvatarFallback && !this.db.schemaCaps.employeesAvatars) {
      const avatarMap = await this.db.loadProfileAvatarsMap();
      this.db.applyProfileAvatarMap(avatarMap, { employees: allEmployees });
    }

    const filteredEmployees = allEmployees.filter((emp) => {
      if (!isAllBranches && String(emp.branch_id || 'main').trim() !== cleanBranch) {
        return false;
      }
      if (filterDept && filterDept !== 'all' && String(emp.department || '').trim() !== filterDept) {
        return false;
      }
      return true;
    });

    const shiftsByEmp = new Map<string, any[]>();
    for (const sh of shifts) {
      const empId = String(sh.employee_id || '');
      if (!empId) continue;
      const list = shiftsByEmp.get(empId);
      if (list) list.push(sh);
      else shiftsByEmp.set(empId, [sh]);
    }

    const latestLogByEmp = new Map<string, any>();
    for (const log of logs) {
      const empId = String(log.employee_id || '');
      if (!empId) continue;
      latestLogByEmp.set(empId, log);
    }

    const absenceByEmp = new Map<string, any>();
    for (const abs of absenceRows) {
      const empId = String(abs.employee_id || '');
      if (!empId) continue;
      absenceByEmp.set(empId, abs);
    }

    const defaultOffByEmp = new Map<string, string>();
    for (const d of dayOffDefaults) {
      if (d.employee_id && d.day_of_week) {
        defaultOffByEmp.set(String(d.employee_id), String(d.day_of_week));
      }
    }

    const overrideOffByEmp = new Map<string, string>();
    for (const ov of dayOffOverrides) {
      if (ov.employee_id && ov.day_of_week) {
        overrideOffByEmp.set(String(ov.employee_id), String(ov.day_of_week));
      }
    }

    let presentCount = 0;
    let lateCount = 0;
    let checkedOutCount = 0;
    let onBreakCount = 0;
    let absentCount = 0;
    let excusedCount = 0;
    let dayOffCount = 0;

    const rows = filteredEmployees.map((emp) => {
      const empId = String(emp.id);
      const resolvedShift = resolveEmployeeShiftConfig(emp, weekdayCode);
      const empShifts = shiftsByEmp.get(empId) || [];
      const latestLog = latestLogByEmp.get(empId) || null;
      const absenceRecord = absenceByEmp.get(empId) || null;
      const effectiveOffDay = overrideOffByEmp.get(empId) || defaultOffByEmp.get(empId) || null;
      const isScheduledOff =
        resolvedShift.isDayOff || (effectiveOffDay !== null && effectiveOffDay === weekdayCode);

      let status: string;
      let checkInAt: string | null = null;
      let checkOutAt: string | null = null;
      let lateMinutes = 0;

      if (empShifts.length > 0) {
        const firstShift = empShifts[0];
        const latestShift = empShifts[empShifts.length - 1];
        checkInAt = firstShift.check_in_at || null;
        checkOutAt = latestShift.check_out_at || null;
        lateMinutes = empShifts.reduce(
          (maxLate, s) => Math.max(maxLate, Number(s.late_minutes || 0)),
          0
        );

        const isOpen =
          latestShift.status === 'open' || latestShift.status === 'on_break';
        const isBreakActive =
          isOpen &&
          (latestShift.status === 'on_break' || latestLog?.action_type === 'break_start');

        if (isBreakActive) {
          status = 'on_break';
          onBreakCount += 1;
        } else if (isOpen) {
          const isLate =
            latestShift.punctuality_status === 'late' || lateMinutes > 0;
          if (isLate) {
            status = 'late';
            lateCount += 1;
          } else {
            status = 'present';
            presentCount += 1;
          }
        } else {
          status = 'checked_out';
          checkedOutCount += 1;
        }
      } else if (absenceRecord) {
        const absType = String(absenceRecord.absence_type || 'unexcused').trim().toLowerCase();
        if (absType === 'excused' || absType === 'sick') {
          status = 'excused';
          excusedCount += 1;
        } else {
          status = 'absent_marked';
          absentCount += 1;
        }
      } else if (isScheduledOff) {
        status = 'day_off';
        dayOffCount += 1;
      } else {
        status = 'absent_unmarked';
        absentCount += 1;
      }

      return {
        id: emp.id,
        emp_code: emp.emp_code || '',
        name: emp.name,
        department: emp.department || '',
        role_title: emp.role_title || '',
        avatar_color: emp.avatar_color || '#22A05B',
        avatar_url: emp.avatar_url || '',
        shift_start: resolvedShift.shiftStart,
        shift_end: resolvedShift.shiftEnd,
        status,
        checkInAt,
        checkOutAt,
        lateMinutes,
        absence: absenceRecord,
      };
    });

    return {
      ok: true,
      dateKey,
      counts: {
        total: rows.length,
        presentCount,
        lateCount,
        checkedOutCount,
        onBreakCount,
        absentCount,
        excusedCount,
        dayOffCount,
      },
      rows,
    };
  }

  public async resolveShiftReview(params: {
    shiftId: string;
    action: string;
    checkOutAt?: string;
    hrReviewNote?: string;
    auth: AuthContext;
    ip: string;
  }) {
    const shift = await this.db.queryOne<any>(
      'SELECT * FROM attendance_shifts WHERE id = ? LIMIT 1',
      [params.shiftId]
    );
    if (!shift) {
      return { status: 404 as const, error: 'سجل الوردية غير موجود' };
    }

    if (params.action !== 'confirm_auto' && params.action !== 'adjust_checkout') {
      return {
        status: 400 as const,
        error: 'نوع الإجراء غير صالح (المسموح confirm_auto أو adjust_checkout)',
      };
    }

    const branchId = String(shift.branch_id || 'main').trim() || 'main';
    const policy = await this.getPolicy(branchId);

    const checkInIso = String(shift.check_in_at || shift.scheduled_start || '').trim();
    const checkInDate = new Date(checkInIso);
    if (Number.isNaN(checkInDate.getTime())) {
      return { status: 400 as const, error: 'وقت الحضور المسجل في الوردية غير صالح' };
    }

    let effectiveCheckOutIso = String(shift.check_out_at || shift.scheduled_end || '').trim();
    let isAutoClosed = Boolean(Number(shift.auto_closed ?? 0));
    let nextStatus = String(shift.status || 'auto_closed');

    if (params.action === 'adjust_checkout') {
      const parsedOut = new Date(String(params.checkOutAt || '').trim());
      if (!params.checkOutAt || Number.isNaN(parsedOut.getTime())) {
        return { status: 400 as const, error: 'يرجى تحديد وقت انصراف صحيح (check_out_at)' };
      }
      if (parsedOut.getTime() < checkInDate.getTime()) {
        return {
          status: 400 as const,
          error: 'وقت الانصراف المعدّل يجب أن يكون بعد وقت الحضور',
        };
      }
      effectiveCheckOutIso = parsedOut.toISOString();
      isAutoClosed = false;
      nextStatus = 'closed';
    } else {
      if (!effectiveCheckOutIso || Number.isNaN(new Date(effectiveCheckOutIso).getTime())) {
        effectiveCheckOutIso = new Date(
          checkInDate.getTime() + Number(shift.scheduled_duration_minutes || 720) * 60000
        ).toISOString();
      }
      isAutoClosed = true;
      nextStatus = shift.status === 'open' ? 'auto_closed' : String(shift.status || 'auto_closed');
    }

    const metrics = computeShiftMetrics({
      scheduledStartUtc: shift.scheduled_start || checkInIso,
      scheduledEndUtc: shift.scheduled_end || effectiveCheckOutIso,
      actualCheckInUtc: checkInIso,
      actualCheckOutUtc: effectiveCheckOutIso,
      totalBreakMinutes: Number(shift.total_break_minutes || 0),
      autoClosed: isAutoClosed,
      policy,
    });

    const nowIso = new Date().toISOString();
    const note = String(params.hrReviewNote || '').trim().slice(0, 400);

    await this.db.execute(
      `UPDATE attendance_shifts
       SET check_out_at = ?,
           status = ?,
           punctuality_status = ?,
           late_minutes = ?,
           early_arrival_minutes = ?,
           early_leave_minutes = ?,
           overtime_minutes = ?,
           net_worked_minutes = ?,
           auto_closed = ?,
           needs_hr_review = 0,
           hr_reviewed_by = ?,
           hr_reviewed_at = ?,
           hr_review_note = ?,
           updated_at = ?
       WHERE id = ?`,
      [
        effectiveCheckOutIso,
        nextStatus,
        metrics.punctualityStatus,
        metrics.lateMinutes,
        metrics.earlyArrivalMinutes,
        metrics.earlyLeaveMinutes,
        metrics.overtimeMinutes,
        metrics.netWorkedMinutes,
        isAutoClosed ? 1 : 0,
        params.auth.actorLabel,
        nowIso,
        note,
        nowIso,
        shift.id,
      ]
    );

    if (params.action === 'adjust_checkout' && shift.check_out_log_id) {
      const hasLogsV5 = Boolean((this.db.schemaCaps as any)?.attendanceLogsV5);
      if (hasLogsV5) {
        await this.db.execute(
          `UPDATE attendance_logs
           SET timestamp = ?, auto_closed = 0, note = ?
           WHERE id = ?`,
          [
            effectiveCheckOutIso,
            note ? `تعديل HR: ${note}` : 'تعديل وقت الانصراف بواسطة الموارد البشرية',
            shift.check_out_log_id,
          ]
        );
      } else {
        await this.db.execute(
          `UPDATE attendance_logs SET timestamp = ? WHERE id = ?`,
          [effectiveCheckOutIso, shift.check_out_log_id]
        );
      }
    }

    await this.db.recordAuditLog({
      userId: params.auth.user.id,
      userName: params.auth.user.display_name,
      role: params.auth.user.role,
      action:
        params.action === 'adjust_checkout'
          ? 'تعديل انصراف وردية مغلقة تلقائياً (HR)'
          : 'اعتماد إغلاق تلقائي لوردية (HR)',
      details: `الموظف "${shift.employee_name}" (${shift.shift_date_key}) — صافي العمل: ${metrics.netWorkedMinutes} د${note ? ` — ${note}` : ''}`,
      ip: params.ip,
    });

    const updatedShift = await this.db.queryOne<any>(
      'SELECT * FROM attendance_shifts WHERE id = ? LIMIT 1',
      [shift.id]
    );

    return { status: 200 as const, shift: updatedShift, metrics };
  }

  public async updatePolicy(body: any, auth: AuthContext, ip: string) {
    const branchId = String(body?.branch_id || 'main').trim() || 'main';
    const existing = await this.db.queryOne<any>(
      'SELECT * FROM attendance_policies WHERE branch_id = ? ORDER BY updated_at DESC LIMIT 1',
      [branchId]
    );
    const id = existing?.id || (branchId === 'main' ? 'default' : `policy_${branchId}`);
    const current = existing ? { ...DEFAULT_ATTENDANCE_POLICY, ...existing } : { ...DEFAULT_ATTENDANCE_POLICY, branch_id: branchId };

    const rawMode = String(body?.request_timestamp_mode ?? current.request_timestamp_mode).trim();
    const requestTimestampMode = VALID_REQUEST_TIMESTAMP_MODES.has(rawMode)
      ? rawMode
      : current.request_timestamp_mode;

    const next: AttendancePolicyRow = {
      id,
      branch_id: branchId,
      name: String(body?.name ?? current.name).trim().slice(0, 120) || current.name,
      late_grace_minutes: clampInt(body?.late_grace_minutes, Number(current.late_grace_minutes), 0, 120),
      early_arrival_min_minutes: clampInt(body?.early_arrival_min_minutes, Number(current.early_arrival_min_minutes), 0, 120),
      overtime_min_minutes: clampInt(body?.overtime_min_minutes, Number(current.overtime_min_minutes), 0, 240),
      early_leave_min_minutes: clampInt(body?.early_leave_min_minutes, Number(current.early_leave_min_minutes), 0, 240),
      auto_checkout_grace_minutes: clampInt(body?.auto_checkout_grace_minutes, Number(current.auto_checkout_grace_minutes), 15, 720),
      max_break_minutes: clampInt(body?.max_break_minutes, Number(current.max_break_minutes), 5, 180),
      bonus_perfect_attendance_days: clampInt(body?.bonus_perfect_attendance_days, Number(current.bonus_perfect_attendance_days), 1, 31),
      bonus_max_late_minutes_month: clampInt(body?.bonus_max_late_minutes_month, Number(current.bonus_max_late_minutes_month), 0, 600),
      overtime_rate_multiplier: clampFloat(body?.overtime_rate_multiplier, Number(current.overtime_rate_multiplier), 1, 5),
      request_timestamp_mode: requestTimestampMode,
      updated_at: new Date().toISOString(),
    };

    await this.db.execute(
      `INSERT INTO attendance_policies (
        id, branch_id, name, late_grace_minutes, early_arrival_min_minutes, overtime_min_minutes,
        early_leave_min_minutes, auto_checkout_grace_minutes, max_break_minutes,
        bonus_perfect_attendance_days, bonus_max_late_minutes_month, overtime_rate_multiplier,
        request_timestamp_mode, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET
        branch_id = EXCLUDED.branch_id,
        name = EXCLUDED.name,
        late_grace_minutes = EXCLUDED.late_grace_minutes,
        early_arrival_min_minutes = EXCLUDED.early_arrival_min_minutes,
        overtime_min_minutes = EXCLUDED.overtime_min_minutes,
        early_leave_min_minutes = EXCLUDED.early_leave_min_minutes,
        auto_checkout_grace_minutes = EXCLUDED.auto_checkout_grace_minutes,
        max_break_minutes = EXCLUDED.max_break_minutes,
        bonus_perfect_attendance_days = EXCLUDED.bonus_perfect_attendance_days,
        bonus_max_late_minutes_month = EXCLUDED.bonus_max_late_minutes_month,
        overtime_rate_multiplier = EXCLUDED.overtime_rate_multiplier,
        request_timestamp_mode = EXCLUDED.request_timestamp_mode,
        updated_at = EXCLUDED.updated_at`,
      [
        next.id,
        next.branch_id,
        next.name,
        next.late_grace_minutes,
        next.early_arrival_min_minutes,
        next.overtime_min_minutes,
        next.early_leave_min_minutes,
        next.auto_checkout_grace_minutes,
        next.max_break_minutes,
        next.bonus_perfect_attendance_days,
        next.bonus_max_late_minutes_month,
        next.overtime_rate_multiplier,
        next.request_timestamp_mode,
        next.updated_at,
      ]
    );

    if (branchId === 'main') {
      await this.db
        .upsertSetting('max_break_minutes', String(next.max_break_minutes))
        .catch(() => {});
    }

    await this.db.recordAuditLog({
      userId: auth.user.id,
      userName: auth.user.display_name,
      role: auth.user.role,
      action: 'تحديث سياسة الحضور والحوافز',
      details: `فرع: ${branchId} | سماحية التأخير: ${next.late_grace_minutes} د | الإغلاق التلقائي: +${next.auto_checkout_grace_minutes} د | معامل الإضافي: ${next.overtime_rate_multiplier}x`,
      ip,
    });

    return next;
  }

  public async getBranches() {
    return this.db.queryAll<any>(
      `SELECT * FROM branches
       ORDER BY CASE WHEN id = 'main' THEN 0 ELSE 1 END, created_at ASC`
    );
  }

  public async updateBranch(branchId: string, body: any, auth: AuthContext, ip: string) {
    const existing = await this.db.queryOne<any>(
      'SELECT * FROM branches WHERE id = ? LIMIT 1',
      [branchId]
    );
    if (!existing) {
      return { status: 404 as const, error: 'الفرع غير موجود' };
    }

    const nextName =
      body?.name !== undefined ? String(body.name || '').trim().slice(0, 120) : String(existing.name || '');
    if (!nextName) {
      return { status: 400 as const, error: 'اسم الفرع / المتجر مطلوب' };
    }

    const nextColor =
      body?.brand_primary_color !== undefined
        ? String(body.brand_primary_color || '').trim()
        : String(existing.brand_primary_color || '#22A05B');
    if (!HEX_COLOR_REGEX.test(nextColor)) {
      return { status: 400 as const, error: 'صيغة اللون الأساسي للعلامة التجارية غير صالحة (#RRGGBB)' };
    }

    const nextTz =
      body?.timezone !== undefined
        ? String(body.timezone || '').trim()
        : String(existing.timezone || DEFAULT_TIMEZONE);
    if (!isValidTimeZone(nextTz)) {
      return { status: 400 as const, error: 'المنطقة الزمنية غير صالحة (مثال: Africa/Cairo)' };
    }

    const nextLogoUrl =
      body?.logo_url !== undefined
        ? String(body.logo_url || '').trim().slice(0, 1000)
        : String(existing.logo_url || '');
    const nextAddress =
      body?.address !== undefined
        ? String(body.address || '').trim().slice(0, 300)
        : String(existing.address || '');
    const nextActive =
      body?.is_active !== undefined
        ? body.is_active === true || Number(body.is_active) === 1
          ? 1
          : 0
        : Number(existing.is_active ?? 1);
    const nowIso = new Date().toISOString();

    await this.db.execute(
      `UPDATE branches
       SET name = ?, timezone = ?, brand_primary_color = ?, logo_url = ?, address = ?, is_active = ?, updated_at = ?
       WHERE id = ?`,
      [nextName, nextTz, nextColor, nextLogoUrl, nextAddress, nextActive, nowIso, branchId]
    );

    if (branchId === 'main') {
      await this.db.upsertSetting('store_name', nextName).catch(() => {});
    }

    await this.db.recordAuditLog({
      userId: auth.user.id,
      userName: auth.user.display_name,
      role: auth.user.role,
      action: 'تحديث بيانات الفرع والهوية (White-Label)',
      details: `الفرع "${nextName}" (${branchId}) | اللون: ${nextColor} | المنطقة الزمنية: ${nextTz}`,
      ip,
    });

    const branch = await this.db.queryOne<any>('SELECT * FROM branches WHERE id = ? LIMIT 1', [
      branchId,
    ]);
    return { status: 200 as const, branch };
  }
}

@Controller('api/hr')
export class HrController {
  constructor(
    private readonly hr: HrService,
    private readonly realtime: RealtimeService
  ) {}

  @Get('attendance-summary')
  @RequireAnyPermission(['attendance:hr_review', 'payroll:read', 'reports:view'])
  async getAttendanceSummary(
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Query('department') department: string | undefined,
    @Query('shift_mode') shiftMode: string | undefined,
    @Query('branch_id') branchId: string | undefined,
    @Query('branchId') branchIdAlt: string | undefined,
    @Res() res: Response
  ) {
    try {
      const payload = await this.hr.getAttendanceSummary({
        from,
        to,
        department,
        shiftMode,
        branchId: branchId || branchIdAlt,
      });
      return res.json(payload);
    } catch (err: any) {
      const msg = err?.message || 'تعذر تحميل ملخص الحضور';
      const status =
        typeof err?.getStatus === 'function'
          ? err.getStatus()
          : msg.includes('تاريخ') || msg.includes('366')
          ? 400
          : 500;
      return res.status(status).json({ ok: false, error: msg });
    }
  }

  @Get('roll-call')
  @RequireAnyPermission(['hr:read', 'attendance:read'])
  async getRollCall(
    @Query('date') date: string | undefined,
    @Query('department') department: string | undefined,
    @Query('branchId') branchId: string | undefined,
    @Query('branch_id') branchIdAlt: string | undefined,
    @Res() res: Response
  ) {
    try {
      const payload = await this.hr.getRollCall({
        date,
        department,
        branchId: branchId || branchIdAlt,
      });
      return res.json(payload);
    } catch (err: any) {
      const msg = err?.message || 'تعذر تحميل كشف الحضور اليومي';
      const status =
        typeof err?.getStatus === 'function'
          ? err.getStatus()
          : msg.includes('تاريخ')
          ? 400
          : 500;
      return res.status(status).json({ ok: false, error: msg });
    }
  }

  @Post('shifts/:shiftId/resolve-review')
  @HttpCode(200)
  @RequirePermission('attendance:hr_review')
  async resolveShiftReview(
    @Param('shiftId') shiftId: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const result = await this.hr.resolveShiftReview({
        shiftId,
        action: String(body?.action || '').trim(),
        checkOutAt: body?.check_out_at,
        hrReviewNote: body?.hr_review_note,
        auth,
        ip: getClientIp(req),
      });

      if (result.status !== 200) {
        return res.status(result.status).json({ ok: false, error: result.error });
      }

      await this.realtime.broadcastStoreUpdate('hr_shift_review');
      return res.json({ ok: true, shift: result.shift, metrics: result.metrics });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر مراجعة الوردية' });
    }
  }

  @Get('policy')
  @RequireAnyPermission(['attendance:policy_manage', 'attendance:hr_review', 'attendance:read'])
  async getPolicy(
    @Query('branch_id') branchId: string | undefined,
    @Res() res: Response
  ) {
    try {
      const cleanBranch = String(branchId || 'main').trim() || 'main';
      const policy = await this.hr.getPolicy(cleanBranch);
      return res.json({ ok: true, branchId: cleanBranch, policy });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر تحميل السياسة' });
    }
  }

  @Put('policy')
  @RequirePermission('attendance:policy_manage')
  async updatePolicy(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const policy = await this.hr.updatePolicy(body || {}, auth, getClientIp(req));
      await this.realtime.broadcastStoreUpdate('attendance_policy_update');
      return res.json({ ok: true, policy });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر تحديث السياسة' });
    }
  }

  @Get('branches')
  @RequireAnyPermission(['settings:manage', 'attendance:hr_review', 'payroll:read'])
  async getBranches(@Res() res: Response) {
    try {
      const branches = await this.hr.getBranches();
      return res.json({ ok: true, branches });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر تحميل الفروع' });
    }
  }

  @Put('branches/:id')
  @RequirePermission('settings:manage')
  async updateBranch(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const result = await this.hr.updateBranch(id, body || {}, auth, getClientIp(req));
      if (result.status !== 200) {
        return res.status(result.status).json({ ok: false, error: result.error });
      }
      await this.realtime.broadcastStoreUpdate('branch_update');
      return res.json({ ok: true, branch: result.branch });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر تحديث الفرع' });
    }
  }
}

@Module({
  controllers: [HrController],
  providers: [HrService],
  exports: [HrService],
})
export class HrModule {}
