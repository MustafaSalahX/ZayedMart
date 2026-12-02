import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  DEFAULT_TIMEZONE,
  evaluateNextCheckInAvailability,
  getCairoDateKey,
  getZonedParts,
  normalizeDigits,
  resolveEmployeeShiftConfig,
  resolveScheduledShiftWindow,
  zonedWallTimeToUtcDate,
} from '@zayed-mart/shared';
import crypto from 'node:crypto';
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

const VALID_REQUEST_TYPES = ['check_in', 'break_start', 'break_end', 'check_out'] as const;
const VALID_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
const REQUEST_TYPE_ARABIC: Record<string, string> = {
  check_in: 'طلب حضور',
  break_start: 'طلب بريك',
  break_end: 'طلب عودة من البريك',
  check_out: 'طلب انصراف',
};
const HHMM_OR_HMS_REGEX = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const REOPEN_NEW_SHIFT_TAG = '[إعادة فتح - شفت جديد]';
const EXTRA_SHIFT_TAG = '[شفت إضافي]';
const LEGACY_EXTRA_SHIFT_TAG = '[شفت ثاني]';

function stripShiftTags(raw: unknown): string {
  return String(raw || '')
    .replaceAll(REOPEN_NEW_SHIFT_TAG, '')
    .replaceAll(EXTRA_SHIFT_TAG, '')
    .replaceAll(LEGACY_EXTRA_SHIFT_TAG, '')
    .trim();
}

@Controller('api/attendance-requests')
export class AttendanceRequestsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeService
  ) {}

  private async resolveEmployeeForSelf(auth: AuthContext): Promise<any | null> {
    const directEmpId = String(auth.user.employee_id || '').trim();
    if (directEmpId) {
      const emp = await this.db.queryOne<any>(
        'SELECT * FROM employees WHERE id = ? AND is_active = 1 LIMIT 1',
        [directEmpId]
      );
      if (emp) return emp;
    }
    return this.db.resolveEmployeeForAuth(auth);
  }

  private async sweepOverdueSafe(branchId = 'main'): Promise<void> {
    const sweepFn = (this.db as any).sweepOverdueOpenShifts;
    if (typeof sweepFn === 'function') {
      await sweepFn.call(this.db, branchId).catch(() => {});
    }
  }

  private async getPolicySafe(branchId = 'main'): Promise<any> {
    const policyFn = (this.db as any).getAttendancePolicy;
    if (typeof policyFn === 'function') {
      return policyFn.call(this.db, branchId).catch(() => null);
    }
    return null;
  }

  @Post()
  async createRequest(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      if (auth.user.role === 'kiosk') {
        return res.status(403).json({ error: 'هذه الصفحة غير متاحة لوضع الكشك' });
      }
      const emp = await this.resolveEmployeeForSelf(auth);
      if (!emp) {
        return res.status(400).json({
          error: 'حسابك غير مرتبط بملف موظف نشط — تواصل مع الإدارة لربط الحساب بالموظف',
        });
      }

      const branchId = String(emp.branch_id || 'main').trim() || 'main';
      await this.sweepOverdueSafe(branchId);

      const requestType = String(body?.request_type || '').trim();
      if (!(VALID_REQUEST_TYPES as readonly string[]).includes(requestType)) {
        return res.status(400).json({ error: 'نوع طلب الحضور غير صالح' });
      }

      const existingPending = await this.db.queryOne<any>(
        `SELECT * FROM attendance_requests
         WHERE employee_id = ? AND status = 'pending'
         ORDER BY requested_at DESC LIMIT 1`,
        [emp.id]
      );
      if (existingPending) {
        return res.status(409).json({
          error: `لديك طلب معلق بالفعل (${REQUEST_TYPE_ARABIC[existingPending.request_type] || existingPending.request_type}) بانتظار موافقة الأمن — يمكنك إلغاؤه أولاً إذا أردت التعديل`,
        });
      }

      const rawRequestedMode = String(body?.check_in_mode || '').trim();
      const reqCheckInMode: 'normal' | 'reopen_new_shift' | 'extra_shift' =
        requestType !== 'check_in'
          ? 'normal'
          : rawRequestedMode === 'reopen_new_shift' || rawRequestedMode === 'extra_shift'
          ? rawRequestedMode
          : Boolean(body?.allow_reopen_shift)
          ? 'reopen_new_shift'
          : Boolean(body?.is_extra_shift)
          ? 'extra_shift'
          : 'normal';

      const now = new Date();
      const openShift = await this.db.findOpenShiftForEmployee(emp.id, now);
      let isPostCheckoutAutoReopen = false;
      if (openShift.isOpen) {
        const lastAction = openShift.latestLog?.action_type;
        if (lastAction === 'break_start') {
          if (requestType === 'check_in') {
            return res.status(400).json({
              error: 'أنت مسجل حضور بالفعل وحالياً في استراحة (بريك) — اختر "طلب عودة من البريك" أو "طلب انصراف"',
            });
          }
          if (requestType === 'break_start') {
            return res.status(400).json({
              error: 'أنت في استراحة (بريك) بالفعل حالياً — لا يمكن طلب بريك فوق البريك',
            });
          }
        } else {
          if (requestType === 'check_in') {
            return res.status(400).json({
              error: 'أنت مسجل حضور بالفعل في الوردية الحالية',
            });
          }
          if (requestType === 'break_end') {
            return res.status(400).json({
              error: 'لست في استراحة (بريك) حالياً',
            });
          }
        }
      } else {
        if (requestType === 'break_start') {
          return res.status(400).json({
            error: 'لا يمكن طلب بريك قبل تسجيل الحضور في الوردية',
          });
        }
        if (requestType === 'break_end') {
          return res.status(400).json({
            error: 'لست في استراحة (بريك) حالياً',
          });
        }
        if (requestType === 'check_out') {
          return res.status(400).json({
            error: 'لم تسجل حضور في هذه الوردية أو تم تسجيل انصرافك بالفعل',
          });
        }
        if (requestType === 'check_in' && openShift.latestLog?.action_type === 'check_out') {
          if (reqCheckInMode === 'reopen_new_shift' || reqCheckInMode === 'extra_shift') {
            isPostCheckoutAutoReopen = true;
            const secsSinceOut =
              (now.getTime() - new Date(openShift.latestLog.timestamp).getTime()) / 1000;
            if (secsSinceOut < 60 && !String(body?.employee_note || '').trim()) {
              return res.status(400).json({
                error:
                  reqCheckInMode === 'reopen_new_shift'
                    ? 'تم تسجيل انصرافك للتو منذ أقل من دقيقة — يرجى كتابة سبب إعادة الفتح أو الانتظار دقيقة'
                    : 'تم تسجيل انصرافك للتو منذ أقل من دقيقة — يرجى كتابة سبب الشفت الإضافي أو الانتظار دقيقة',
              });
            }
          } else {
            const lastShiftKey =
              openShift.latestLog.shift_date_key ||
              openShift.latestLog.date_key ||
              getCairoDateKey(now);
            const lastCheckIn = await this.db.queryOne<any>(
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
              now,
            });
            if (!availability.canCheckIn) {
              return res.status(400).json({ error: availability.lockReasonArabic });
            }
          }
        }
      }

      const policy = await this.getPolicySafe(branchId);
      const defaultMaxBreak = Number(policy?.max_break_minutes || 30);
      let requestedBreakMinutes = 0;
      let breakReason = '';
      if (requestType === 'break_start') {
        const parsedBreak = Number(normalizeDigits(String(body?.requested_break_minutes ?? '')));
        requestedBreakMinutes =
          Number.isFinite(parsedBreak) && parsedBreak > 0
            ? Math.min(240, Math.round(parsedBreak))
            : defaultMaxBreak;
        breakReason = String(body?.break_reason || '').trim().slice(0, 180);
      }
      let employeeNote = String(body?.employee_note || '').trim().slice(0, 300);
      if (requestType === 'check_in' && (isPostCheckoutAutoReopen || reqCheckInMode !== 'normal')) {
        const cleanBodyNote = stripShiftTags(employeeNote);
        if (reqCheckInMode === 'reopen_new_shift') {
          employeeNote = cleanBodyNote
            ? `${REOPEN_NEW_SHIFT_TAG} ${cleanBodyNote}`
            : `${REOPEN_NEW_SHIFT_TAG} طلب إعادة فتح — بدء شفت جديد`;
        } else if (reqCheckInMode === 'extra_shift') {
          employeeNote = cleanBodyNote
            ? `${EXTRA_SHIFT_TAG} ${cleanBodyNote}`
            : `${EXTRA_SHIFT_TAG} طلب حضور شفت إضافي`;
        }
        employeeNote = employeeNote.slice(0, 300);
      }

      const id = crypto.randomUUID();
      const requestedAt = now.toISOString();
      const dateKey = getCairoDateKey(now);

      await this.db.execute(
        `INSERT INTO attendance_requests (
          id, branch_id, employee_id, employee_name, department, requester_user_id,
          request_type, requested_at, date_key, requested_break_minutes, break_reason,
          employee_note, status, reviewed_by_user_id, reviewed_by_name, reviewed_by_role,
          reviewed_at, approved_effective_at, rejection_reason, resulting_log_id,
          resulting_shift_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', '', '', '', '', '', '', '', ?, ?)`,
        [
          id,
          branchId,
          emp.id,
          emp.name,
          emp.department || '',
          auth.user.id,
          requestType,
          requestedAt,
          dateKey,
          requestedBreakMinutes,
          breakReason,
          employeeNote,
          requestedAt,
          requestedAt,
        ]
      );

      const created = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ?',
        [id]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: `تقديم ${REQUEST_TYPE_ARABIC[requestType] || requestType}`,
        details: `الموظف "${emp.name}" (${emp.department || ''}) — وقت التقديم ${getZonedParts(now, DEFAULT_TIMEZONE).hhmm}${requestedBreakMinutes ? ` (${requestedBreakMinutes} دقيقة)` : ''}${employeeNote ? ` — ${employeeNote}` : ''}`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastTargetedEvent(
        'attendance_request_created',
        {
          action: 'created',
          requestId: id,
          request: created,
          message: `${REQUEST_TYPE_ARABIC[requestType] || requestType} جديد من ${emp.name}`,
        },
        {
          roles: ['owner', 'manager', 'supervisor', 'security', 'cctv', 'hr'],
          includeManagers: true,
        }
      );
      await this.realtime.broadcastStoreUpdate('attendance_request_created');

      return res.status(201).json({ ok: true, request: created });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Get('mine')
  async getMyRequests(@CurrentAuth() auth: AuthContext, @Res() res: Response) {
    try {
      if (auth.user.role === 'kiosk') {
        return res.status(403).json({ error: 'هذه الصفحة غير متاحة لوضع الكشك' });
      }
      const emp = await this.resolveEmployeeForSelf(auth);
      if (!emp) {
        return res.json({
          ok: true,
          employee: null,
          shiftState: {
            isOpen: false,
            isOnBreak: false,
            shiftDateKey: getCairoDateKey(),
            latestLog: null,
            checkInLog: null,
            activeShift: null,
            scheduled: null,
            nextCheckInAvailability: { canCheckIn: true },
            pendingRequest: null,
          },
          requests: [],
        });
      }

      const branchId = String(emp.branch_id || 'main').trim() || 'main';
      await this.sweepOverdueSafe(branchId);

      const now = new Date();
      const [openShift, requests, activeShift] = await Promise.all([
        this.db.findOpenShiftForEmployee(emp.id, now),
        this.db.queryAll<any>(
          'SELECT * FROM attendance_requests WHERE employee_id = ? ORDER BY requested_at DESC LIMIT 30',
          [emp.id]
        ),
        this.db
          .queryOne<any>(
            `SELECT * FROM attendance_shifts
             WHERE employee_id = ? AND status IN ('open', 'on_break')
             ORDER BY check_in_at DESC LIMIT 1`,
            [emp.id]
          )
          .catch(() => null),
      ]);

      const weekday = getZonedParts(now, DEFAULT_TIMEZONE).weekday;
      const scheduledConfig = resolveEmployeeShiftConfig(emp, weekday);
      const scheduledWindow = resolveScheduledShiftWindow(emp, now, DEFAULT_TIMEZONE);

      let nextCheckInAvailability: any = {
        canCheckIn: !openShift.isOpen,
        nextShiftStartStr: scheduledConfig.shiftStart,
        windowOpenTimeStr: scheduledConfig.shiftStart,
        remainingMinutes: 0,
        lockReasonArabic: '',
      };

      if (!openShift.isOpen && openShift.latestLog?.action_type === 'check_out') {
        const lastShiftKey =
          openShift.latestLog.shift_date_key ||
          openShift.latestLog.date_key ||
          getCairoDateKey(now);
        const lastCheckIn = await this.db.queryOne<any>(
          `SELECT timestamp FROM attendance_logs
           WHERE employee_id = ? AND (shift_date_key = ? OR date_key = ?) AND action_type = 'check_in'
           ORDER BY timestamp DESC LIMIT 1`,
          [emp.id, lastShiftKey, lastShiftKey]
        );
        nextCheckInAvailability = evaluateNextCheckInAvailability({
          shiftStart: emp.shift_start,
          shiftEnd: emp.shift_end,
          shiftMode: emp.shift_mode,
          shiftDurationHours: emp.shift_duration_hours,
          lastCheckInAt: lastCheckIn?.timestamp || null,
          lastCheckOutAt: openShift.latestLog.timestamp,
          now,
        });
      }

      const pendingRequest = requests.find((r) => r.status === 'pending') || null;
      const canRequestExtraShift = Boolean(
        !openShift.isOpen && openShift.latestLog?.action_type === 'check_out'
      );
      const todayDateKey = getCairoDateKey(now);
      const completedShiftsRow = await this.db
        .queryOne<{ cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM attendance_shifts
           WHERE employee_id = ? AND shift_date_key = ? AND status IN ('closed', 'auto_closed')`,
          [emp.id, todayDateKey]
        )
        .catch(() => ({ cnt: 0 }));

      return res.json({
        ok: true,
        employee: emp,
        shiftState: {
          isOpen: openShift.isOpen,
          isOnBreak: Boolean(
            openShift.isOpen && openShift.latestLog?.action_type === 'break_start'
          ),
          canRequestExtraShift,
          canRequestNewShift: canRequestExtraShift,
          completedShiftsTodayCount: Number(completedShiftsRow?.cnt || 0),
          shiftDateKey: openShift.shiftDateKey,
          latestLog: openShift.latestLog,
          checkInLog: openShift.checkInLog,
          activeShift: activeShift || null,
          scheduled: {
            shiftMode: scheduledConfig.shiftMode,
            shiftStart: scheduledConfig.shiftStart,
            shiftEnd: scheduledConfig.shiftEnd,
            durationHours: scheduledConfig.durationHours,
            isDayOff: scheduledConfig.isDayOff,
            scheduledStartIso: scheduledWindow.scheduledStartIso,
            scheduledEndIso: scheduledWindow.scheduledEndIso,
          },
          nextCheckInAvailability,
          pendingRequest,
        },
        requests,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  private async listAttendanceRequests(
    rawStatus: string | undefined,
    rawDate: string | undefined,
    rawBranchId: string | undefined,
    rawBranchIdCamel: string | undefined,
    rawLimit: string | undefined,
    res: Response
  ) {
    try {
      const branchId = String(rawBranchId ?? rawBranchIdCamel ?? '').trim();
      await this.sweepOverdueSafe(branchId && branchId !== 'all' ? branchId : 'main');

      const statusParam = String(rawStatus || 'pending').trim();
      const dateParam = String(rawDate || '').trim();
      const parsedLimit = Number(normalizeDigits(String(rawLimit ?? '').trim()));
      const limit =
        Number.isFinite(parsedLimit) && parsedLimit > 0
          ? Math.min(500, Math.round(parsedLimit))
          : 200;

      const conditions: string[] = [];
      const params: any[] = [];

      if (statusParam !== 'all') {
        const targetStatus = (VALID_REQUEST_STATUSES as readonly string[]).includes(statusParam)
          ? statusParam
          : 'pending';
        conditions.push('status = ?');
        params.push(targetStatus);
      }

      if (/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        conditions.push('date_key = ?');
        params.push(dateParam);
      }

      if (branchId && branchId !== 'all') {
        conditions.push('branch_id = ?');
        params.push(branchId);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await this.db.queryAll<any>(
        `SELECT * FROM attendance_requests ${whereSql} ORDER BY requested_at DESC LIMIT ${limit}`,
        params
      );

      const empIds = Array.from(
        new Set(rows.map((r) => String(r.employee_id || '').trim()).filter(Boolean))
      );
      const empMap = new Map<string, any>();
      if (empIds.length > 0) {
        const placeholders = empIds.map(() => '?').join(', ');
        const empRows = await this.db.queryAll<any>(
          `SELECT * FROM employees WHERE id IN (${placeholders})`,
          empIds
        );
        if (this.db.needsProfileAvatarFallback && !this.db.schemaCaps.employeesAvatars) {
          const avatarMap = await this.db.loadProfileAvatarsMap();
          this.db.applyProfileAvatarMap(avatarMap, { employees: empRows });
        }
        for (const e of empRows) {
          empMap.set(e.id, e);
        }
      }

      const requests = rows.map((r) => {
        const emp = empMap.get(r.employee_id);
        return {
          ...r,
          emp_code: emp?.emp_code || '',
          shift_start: emp?.shift_start || '08:00',
          shift_end: emp?.shift_end || '20:00',
          shift_mode:
            emp?.shift_mode || (emp ? resolveEmployeeShiftConfig(emp).shiftMode : 'standard'),
          avatar_color: emp?.avatar_color || '#22A05B',
          avatar_url: emp?.avatar_url || '',
          avatar_preset: emp?.avatar_preset || '',
        };
      });

      return res.json({ ok: true, requests });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Get('pending')
  @RequireAnyPermission(['attendance:requests_approve', 'attendance:hr_review'])
  async getPendingQueue(
    @Query('status') rawStatus: string | undefined,
    @Query('date') rawDate: string | undefined,
    @Query('branch_id') rawBranchId: string | undefined,
    @Query('branchId') rawBranchIdCamel: string | undefined,
    @Query('limit') rawLimit: string | undefined,
    @Res() res: Response
  ) {
    return this.listAttendanceRequests(
      rawStatus,
      rawDate,
      rawBranchId,
      rawBranchIdCamel,
      rawLimit,
      res
    );
  }

  @Get('list')
  @RequireAnyPermission(['attendance:requests_approve', 'attendance:hr_review'])
  async getRequestsList(
    @Query('status') rawStatus: string | undefined,
    @Query('date') rawDate: string | undefined,
    @Query('branch_id') rawBranchId: string | undefined,
    @Query('branchId') rawBranchIdCamel: string | undefined,
    @Query('limit') rawLimit: string | undefined,
    @Res() res: Response
  ) {
    return this.listAttendanceRequests(
      rawStatus,
      rawDate,
      rawBranchId,
      rawBranchIdCamel,
      rawLimit,
      res
    );
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('attendance:requests_approve')
  async approveRequest(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const reqRow = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ? LIMIT 1',
        [id]
      );
      if (!reqRow) {
        return res.status(404).json({ error: 'طلب الحضور غير موجود' });
      }
      if (reqRow.status !== 'pending') {
        return res.status(400).json({ error: 'تم البت في هذا الطلب بالفعل أو تم إلغاؤه' });
      }

      const emp = await this.db.queryOne<any>(
        'SELECT * FROM employees WHERE id = ? AND is_active = 1 LIMIT 1',
        [reqRow.employee_id]
      );
      if (!emp) {
        return res.status(404).json({ error: 'الموظف غير موجود أو غير نشط' });
      }

      const rawAdjusted = normalizeDigits(String(body?.adjusted_time_hhmm ?? '').trim());
      let effectiveDate: Date;
      if (rawAdjusted) {
        if (!HHMM_OR_HMS_REGEX.test(rawAdjusted)) {
          return res.status(400).json({
            error: 'صيغة الوقت المعدل غير صالحة (المطلوب HH:MM بتوقيت القاهرة)',
          });
        }
        effectiveDate = zonedWallTimeToUtcDate(reqRow.date_key, rawAdjusted, DEFAULT_TIMEZONE);
        if (Number.isNaN(effectiveDate.getTime())) {
          return res.status(400).json({ error: 'تعذر تحويل الوقت المعدل لتاريخ الطلب' });
        }
      } else {
        effectiveDate = new Date(reqRow.requested_at);
        if (Number.isNaN(effectiveDate.getTime())) {
          effectiveDate = new Date();
        }
      }

      const originalBreakMinutes = Number(reqRow.requested_break_minutes || 0);
      const rawApprovedBreak = body?.approved_break_minutes;
      const hasApprovedBreak =
        rawApprovedBreak !== undefined &&
        rawApprovedBreak !== null &&
        String(rawApprovedBreak).trim() !== '';

      let parsedApprovedBreak = 0;
      if (hasApprovedBreak && reqRow.request_type === 'break_start') {
        parsedApprovedBreak = Number(normalizeDigits(String(rawApprovedBreak).trim()));
        if (
          !Number.isFinite(parsedApprovedBreak) ||
          parsedApprovedBreak < 1 ||
          parsedApprovedBreak > 240
        ) {
          return res.status(400).json({
            error: 'مدة البريك المعتمدة يجب أن تكون رقمًا بين 1 و 240 دقيقة',
          });
        }
      }

      const effectiveBreakMinutes =
        reqRow.request_type === 'break_start'
          ? hasApprovedBreak
            ? Math.round(parsedApprovedBreak)
            : originalBreakMinutes || 15
          : originalBreakMinutes;

      const rawApprovedBreakReason =
        body?.approved_break_reason !== undefined && body?.approved_break_reason !== null
          ? String(body.approved_break_reason).trim().slice(0, 200)
          : '';
      let effectiveBreakReason =
        rawApprovedBreakReason || String(reqRow.break_reason || '').trim() || '';

      const breakModified =
        reqRow.request_type === 'break_start' &&
        hasApprovedBreak &&
        effectiveBreakMinutes !== originalBreakMinutes;
      if (breakModified) {
        const tag = ` (تم تعديل المدة من ${originalBreakMinutes} إلى ${effectiveBreakMinutes} د)`;
        effectiveBreakReason = `${effectiveBreakReason}${tag}`.trim();
      }

      const reviewNote = String(body?.review_note || '').trim().slice(0, 300);
      const autoVerified = auth.has('attendance:verify');
      const effectiveIso = effectiveDate.toISOString();

      let resolvedCheckInMode: 'normal' | 'reopen_new_shift' | 'extra_shift' = 'normal';
      let approvedNote = String(reqRow.employee_note || '').trim();
      if (reqRow.request_type === 'check_in') {
        const requestedOverrideMode = String(body?.check_in_mode || '').trim();
        const empNoteStr = String(reqRow.employee_note || '');
        if (
          requestedOverrideMode === 'reopen_new_shift' ||
          requestedOverrideMode === 'extra_shift'
        ) {
          resolvedCheckInMode = requestedOverrideMode;
          const baseClean = stripShiftTags(empNoteStr);
          approvedNote =
            resolvedCheckInMode === 'reopen_new_shift'
              ? `${REOPEN_NEW_SHIFT_TAG}${baseClean ? ` ${baseClean}` : ' طلب إعادة فتح — بدء شفت جديد'}`
              : `${EXTRA_SHIFT_TAG}${baseClean ? ` ${baseClean}` : ' طلب حضور شفت إضافي'}`;
        } else if (empNoteStr.includes(REOPEN_NEW_SHIFT_TAG)) {
          resolvedCheckInMode = 'reopen_new_shift';
        } else if (
          empNoteStr.includes(EXTRA_SHIFT_TAG) ||
          empNoteStr.includes(LEGACY_EXTRA_SHIFT_TAG)
        ) {
          resolvedCheckInMode = 'extra_shift';
        } else {
          const openCheck = await this.db.findOpenShiftForEmployee(emp.id, effectiveDate);
          if (!openCheck.isOpen && openCheck.latestLog?.action_type === 'check_out') {
            const avail = evaluateNextCheckInAvailability({
              shiftStart: emp.shift_start,
              shiftEnd: emp.shift_end,
              shiftMode: emp.shift_mode,
              shiftDurationHours: emp.shift_duration_hours,
              lastCheckInAt: null,
              lastCheckOutAt: openCheck.latestLog.timestamp,
              now: effectiveDate,
            });
            if (!avail.canCheckIn) {
              resolvedCheckInMode = 'reopen_new_shift';
            }
          }
        }
      }

      const createdLog = await this.db.insertAttendanceLog({
        emp,
        action_type: reqRow.request_type,
        timestamp: effectiveIso,
        note: approvedNote || reviewNote,
        recorded_by: `${auth.actorLabel} (موافقة طلب)`,
        autoVerified,
        verified_by: autoVerified ? auth.actorLabel : '',
        cctv_status: autoVerified ? 'confirmed' : 'pending',
        cctv_note: reviewNote,
        allowed_break_minutes:
          reqRow.request_type === 'break_start'
            ? effectiveBreakMinutes
            : reqRow.requested_break_minutes,
        break_reason: effectiveBreakReason,
        allow_reopen_shift: resolvedCheckInMode === 'reopen_new_shift',
        extra_shift: resolvedCheckInMode === 'extra_shift',
        check_in_mode: resolvedCheckInMode,
        source: 'self_request',
        request_id: reqRow.id,
        actorUser: auth.user,
        ip: getClientIp(req),
      } as any);

      const nowIso = new Date().toISOString();
      const resultingLogId = String(createdLog?.id || '');
      const resultingShiftId = String((createdLog as any)?.shift_id || '');
      const updatedBreakMinutes =
        reqRow.request_type === 'break_start'
          ? effectiveBreakMinutes
          : reqRow.requested_break_minutes;

      const updateRes = await this.db.execute(
        `UPDATE attendance_requests
         SET status = 'approved',
             reviewed_by_user_id = ?,
             reviewed_by_name = ?,
             reviewed_by_role = ?,
             reviewed_at = ?,
             approved_effective_at = ?,
             resulting_log_id = ?,
             resulting_shift_id = ?,
             requested_break_minutes = ?,
             break_reason = ?,
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
        [
          auth.user.id,
          auth.user.display_name,
          auth.user.role,
          nowIso,
          effectiveIso,
          resultingLogId,
          resultingShiftId,
          updatedBreakMinutes,
          effectiveBreakReason,
          nowIso,
          reqRow.id,
        ]
      );

      if (updateRes.changes === 0) {
        return res.status(409).json({ error: 'تم اعتماد أو تعديل هذا الطلب بالفعل' });
      }

      const updated = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ?',
        [reqRow.id]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: `اعتماد ${REQUEST_TYPE_ARABIC[reqRow.request_type] || reqRow.request_type}`,
        details: `اعتماد طلب الموظف "${reqRow.employee_name}" بتاريخ ${reqRow.date_key} — الوقت الفعلي ${getZonedParts(effectiveDate, DEFAULT_TIMEZONE).hhmm}${rawAdjusted ? ` (تم تعديله من ${getZonedParts(new Date(reqRow.requested_at), DEFAULT_TIMEZONE).hhmm})` : ''}${breakModified ? ` — مدة البريك ${effectiveBreakMinutes} د (من ${originalBreakMinutes} د)` : ''}${reviewNote ? ` — ${reviewNote}` : ''}`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastTargetedEvent(
        'attendance_request_resolved',
        {
          action: 'approved',
          requestId: reqRow.id,
          status: 'approved',
          request: updated,
          message: `تم اعتماد ${REQUEST_TYPE_ARABIC[reqRow.request_type] || reqRow.request_type} لـ ${reqRow.employee_name}`,
        },
        {
          employeeIds: [reqRow.employee_id],
          userIds: reqRow.requester_user_id ? [reqRow.requester_user_id] : [],
          roles: ['owner', 'manager', 'supervisor', 'security', 'cctv', 'hr'],
          includeManagers: true,
        }
      );
      await this.realtime.broadcastStoreUpdate('attendance_request_resolved');

      return res.json({
        ok: true,
        request: updated,
        log: createdLog,
        original_break_minutes: originalBreakMinutes,
        approved_break_minutes: effectiveBreakMinutes,
      });
    } catch (err: any) {
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status || 500;
      return res.status(status).json({ error: err.message });
    }
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermission('attendance:requests_approve')
  async rejectRequest(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const reqRow = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ? LIMIT 1',
        [id]
      );
      if (!reqRow) {
        return res.status(404).json({ error: 'طلب الحضور غير موجود' });
      }
      if (reqRow.status !== 'pending') {
        return res.status(400).json({ error: 'تم البت في هذا الطلب بالفعل أو تم إلغاؤه' });
      }

      const rejectionReason = String(body?.rejection_reason ?? body?.reason ?? '')
        .trim()
        .slice(0, 300);
      if (!rejectionReason) {
        return res.status(400).json({ error: 'يرجى كتابة سبب الرفض (إلزامي)' });
      }

      const nowIso = new Date().toISOString();
      const updateRes = await this.db.execute(
        `UPDATE attendance_requests
         SET status = 'rejected',
             reviewed_by_user_id = ?,
             reviewed_by_name = ?,
             reviewed_by_role = ?,
             reviewed_at = ?,
             rejection_reason = ?,
             updated_at = ?
         WHERE id = ? AND status = 'pending'`,
        [
          auth.user.id,
          auth.user.display_name,
          auth.user.role,
          nowIso,
          rejectionReason,
          nowIso,
          reqRow.id,
        ]
      );

      if (updateRes.changes === 0) {
        return res.status(409).json({ error: 'تم البت في هذا الطلب بالفعل' });
      }

      const updated = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ?',
        [reqRow.id]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: `رفض ${REQUEST_TYPE_ARABIC[reqRow.request_type] || reqRow.request_type}`,
        details: `رفض طلب الموظف "${reqRow.employee_name}" (${reqRow.date_key}) — السبب: ${rejectionReason}`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastTargetedEvent(
        'attendance_request_resolved',
        {
          action: 'rejected',
          requestId: reqRow.id,
          status: 'rejected',
          request: updated,
          message: `تم رفض ${REQUEST_TYPE_ARABIC[reqRow.request_type] || reqRow.request_type} لـ ${reqRow.employee_name}: ${rejectionReason}`,
        },
        {
          employeeIds: [reqRow.employee_id],
          userIds: reqRow.requester_user_id ? [reqRow.requester_user_id] : [],
          roles: ['owner', 'manager', 'supervisor', 'security', 'cctv', 'hr'],
          includeManagers: true,
        }
      );
      await this.realtime.broadcastStoreUpdate('attendance_request_resolved');

      return res.json({ ok: true, request: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancelRequest(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      if (auth.user.role === 'kiosk') {
        return res.status(403).json({ error: 'هذه الصفحة غير متاحة لوضع الكشك' });
      }
      const reqRow = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ? LIMIT 1',
        [id]
      );
      if (!reqRow) {
        return res.status(404).json({ error: 'طلب الحضور غير موجود' });
      }

      const emp = await this.resolveEmployeeForSelf(auth);
      const isOwnRequest =
        (emp && reqRow.employee_id === emp.id) ||
        (reqRow.requester_user_id && reqRow.requester_user_id === auth.user.id);
      if (!isOwnRequest) {
        return res.status(403).json({ error: 'لا يمكنك إلغاء طلب موظف آخر' });
      }

      if (reqRow.status !== 'pending') {
        return res.status(400).json({ error: 'يمكن إلغاء الطلبات المعلقة فقط' });
      }

      const nowIso = new Date().toISOString();
      await this.db.execute(
        `UPDATE attendance_requests SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending'`,
        [nowIso, reqRow.id]
      );

      const updated = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ?',
        [reqRow.id]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: `إلغاء ${REQUEST_TYPE_ARABIC[reqRow.request_type] || reqRow.request_type}`,
        details: `ألغى الموظف "${reqRow.employee_name}" طلبه المعلق (${reqRow.date_key})`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastTargetedEvent(
        'attendance_request_resolved',
        {
          action: 'cancelled',
          requestId: reqRow.id,
          status: 'cancelled',
          request: updated,
          message: `ألغى ${reqRow.employee_name} طلب الحضور المعلق`,
        },
        {
          employeeIds: [reqRow.employee_id],
          roles: ['owner', 'manager', 'supervisor', 'security', 'cctv', 'hr'],
          includeManagers: true,
        }
      );
      await this.realtime.broadcastStoreUpdate('attendance_request_cancelled');

      return res.json({ ok: true, request: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }
}
