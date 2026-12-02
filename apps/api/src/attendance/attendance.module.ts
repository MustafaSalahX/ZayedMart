import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  computeShiftMetrics,
  DEFAULT_TIMEZONE,
  getCairoDateKey,
  getLocalDateKey,
  getLocalTimeHMS,
  getZonedParts,
  normalizeDigits,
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
import { AttendanceRequestsController } from './attendance-requests.controller';

const VALID_ABSENCE_TYPES = ['unexcused', 'excused', 'sick', 'emergency'] as const;
const VALID_ATTENDANCE_ACTIONS = ['check_in', 'break_start', 'break_end', 'check_out'] as const;
const HHMM_OR_HMS_REGEX = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ACTION_ARABIC_LABEL: Record<string, string> = {
  check_in: 'حضور',
  break_start: 'بدء استراحة',
  break_end: 'عودة من الاستراحة',
  check_out: 'انصراف',
};

@Controller('api/attendance')
export class AttendanceController {
  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeService
  ) {}

  @Post()
  @RequireAnyPermission(['attendance:write', 'attendance:kiosk'])
  async recordAttendance(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const canRecord = auth.has('attendance:write') || auth.has('attendance:kiosk');
      if (!canRecord) {
        return res.status(403).json({
          error: 'تسجيل الحضور والانصراف متاح فقط للأدمن والمدير والمشرف والأمن ومراقب الكاميرات',
        });
      }

      const {
        id: clientId,
        employee_id,
        action_type,
        note = '',
        proof_url = '',
        timestamp,
        allowed_break_minutes = 0,
        break_reason = '',
        allow_reopen_shift = false,
        extra_shift = false,
        check_in_mode,
        confirm_by_cctv,
        cctv_observed_time = '',
        cctv_note = '',
      } = body || {};

      const validActions = ['check_in', 'break_start', 'break_end', 'check_out'];
      if (!employee_id || !validActions.includes(action_type)) {
        return res.status(400).json({ error: 'بيانات حركة الحضور غير مكتملة' });
      }

      const emp = await this.db.queryOne<any>(
        'SELECT * FROM employees WHERE id = ? AND is_active = 1',
        [employee_id]
      );
      if (!emp) {
        return res.status(404).json({ error: 'الموظف غير موجود' });
      }

      const isFullWrite = auth.has('attendance:write');
      const canVerify = auth.has('attendance:verify');
      const autoVerified =
        canVerify &&
        confirm_by_cctv !== false &&
        confirm_by_cctv !== 'false' &&
        confirm_by_cctv !== 0;
      const canReopen = Boolean(allow_reopen_shift) && (auth.has('records:manage') || isFullWrite);
      const canExtraShift = Boolean(extra_shift) && isFullWrite;
      const rawMode = String(check_in_mode || '').trim();
      const resolvedCheckInMode: 'normal' | 'reopen_new_shift' | 'extra_shift' =
        action_type !== 'check_in' || !isFullWrite
          ? 'normal'
          : rawMode === 'reopen_new_shift' || canReopen
          ? 'reopen_new_shift'
          : rawMode === 'extra_shift' || canExtraShift
          ? 'extra_shift'
          : 'normal';
      const defaultModeNote =
        resolvedCheckInMode === 'reopen_new_shift'
          ? '[إعادة فتح - شفت جديد] بدء شفت جديد مستقل'
          : resolvedCheckInMode === 'extra_shift'
          ? '[شفت إضافي] حضور إضافي (أوفر تايم)'
          : '';

      const created = await this.db.insertAttendanceLog({
        id: clientId,
        emp,
        action_type,
        note: isFullWrite ? String(note || defaultModeNote).slice(0, 300) : '',
        proof_url: isFullWrite ? proof_url : '',
        recorded_by: auth.actorLabel,
        autoVerified,
        verified_by: autoVerified ? auth.actorLabel : '',
        cctv_status: autoVerified ? 'confirmed' : 'pending',
        cctv_observed_time: autoVerified ? String(cctv_observed_time || '').trim() : '',
        cctv_note: autoVerified ? String(cctv_note || '').trim().slice(0, 300) : '',
        timestamp: isFullWrite ? timestamp : undefined,
        allowed_break_minutes: isFullWrite ? allowed_break_minutes : 0,
        break_reason: isFullWrite ? break_reason : '',
        allow_reopen_shift: resolvedCheckInMode === 'reopen_new_shift' || canReopen,
        extra_shift: resolvedCheckInMode === 'extra_shift' || canExtraShift,
        check_in_mode: resolvedCheckInMode,
        source: auth.user.role === 'kiosk' ? 'kiosk' : 'direct',
        actorUser: auth.user,
        ip: getClientIp(req),
      } as any);

      await this.realtime.broadcastStoreUpdate('attendance');
      return res.status(201).json({ ok: true, log: created });
    } catch (err: any) {
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status || 500;
      return res.status(status).json({ error: err.message });
    }
  }

  @Post('quick-scan')
  @RequireAnyPermission(['attendance:write', 'attendance:kiosk'])
  async quickScan(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const canRecord = auth.has('attendance:write') || auth.has('attendance:kiosk');
      if (!canRecord) {
        return res.status(403).json({
          error: 'تسجيل الحضور والانصراف متاح فقط للأدمن والمدير والمشرف والأمن ومراقب الكاميرات',
        });
      }

      const {
        code_or_qr = '',
        preferred_action = '',
        allowed_break_minutes = 0,
        break_reason = '',
        allow_reopen_shift = false,
        extra_shift = false,
        check_in_mode,
        confirm_by_cctv,
        cctv_observed_time = '',
        cctv_note = '',
      } = body || {};

      const raw = normalizeDigits(String(code_or_qr || '').trim());
      if (!raw) {
        return res
          .status(400)
          .json({ error: 'يرجى مسح كرت الـ QR أو إدخال الكود السريع' });
      }

      let emp: any = null;
      if (raw.startsWith('ZMART:EMP:')) {
        const empId = raw.slice('ZMART:EMP:'.length).trim();
        emp = await this.db.queryOne(
          'SELECT * FROM employees WHERE id = ? AND is_active = 1',
          [empId]
        );
      } else if (raw.startsWith('ZMART:CODE:')) {
        const code = raw.slice('ZMART:CODE:'.length).trim();
        emp = await this.db.queryOne(
          'SELECT * FROM employees WHERE emp_code = ? AND is_active = 1',
          [code]
        );
      } else {
        emp = await this.db.queryOne(
          'SELECT * FROM employees WHERE (emp_code = ? OR id = ?) AND is_active = 1',
          [raw, raw]
        );
      }

      if (!emp) {
        return res
          .status(404)
          .json({ error: `لم يتم العثور على موظف بالكود (${raw})` });
      }

      const todayKey = getLocalDateKey();
      const openShift = await this.db.findOpenShiftForEmployee(emp.id, new Date());
      const latestLog = openShift.isOpen
        ? openShift.latestLog
        : await this.db.queryOne<any>(
            'SELECT * FROM attendance_logs WHERE employee_id = ? AND date_key = ? ORDER BY timestamp DESC LIMIT 1',
            [emp.id, todayKey]
          );

      if (!preferred_action && latestLog) {
        const elapsedSec = (Date.now() - new Date(latestLog.timestamp).getTime()) / 1000;
        if (elapsedSec < 45) {
          return res.json({
            ok: true,
            duplicateGuard: true,
            employee: emp,
            action_type: latestLog.action_type,
            message: `تم تسجيل حركة "${emp.name}" منذ ثوانٍ بالفعل ✓`,
          });
        }
      }

      const validActions = ['check_in', 'break_start', 'break_end', 'check_out'];
      let actionType = validActions.includes(preferred_action) ? preferred_action : '';
      if (!actionType) {
        if (!latestLog || latestLog.action_type === 'check_out') {
          actionType = 'check_in';
        } else if (latestLog.action_type === 'break_start') {
          actionType = 'break_end';
        } else {
          actionType = 'check_out';
        }
      }

      const canReopen =
        Boolean(allow_reopen_shift) && (auth.has('records:manage') || auth.has('attendance:write'));
      const isFullWrite = auth.has('attendance:write');
      const rawQuickMode = String(check_in_mode || '').trim();
      const quickMode: 'normal' | 'reopen_new_shift' | 'extra_shift' =
        actionType !== 'check_in' || !isFullWrite
          ? 'normal'
          : rawQuickMode === 'reopen_new_shift' || canReopen
          ? 'reopen_new_shift'
          : rawQuickMode === 'extra_shift' || Boolean(extra_shift)
          ? 'extra_shift'
          : 'normal';
      const canVerify = auth.has('attendance:verify');
      const autoVerified =
        canVerify &&
        confirm_by_cctv !== false &&
        confirm_by_cctv !== 'false' &&
        confirm_by_cctv !== 0;

      const created = await this.db.insertAttendanceLog({
        emp,
        action_type: actionType,
        note: 'تسجيل سريع عبر الكود / QR',
        recorded_by: `${auth.actorLabel} [QR]`,
        autoVerified,
        verified_by: autoVerified ? auth.actorLabel : '',
        cctv_status: autoVerified ? 'confirmed' : 'pending',
        cctv_observed_time: autoVerified ? String(cctv_observed_time || '').trim() : '',
        cctv_note: autoVerified ? String(cctv_note || '').trim().slice(0, 300) : '',
        allowed_break_minutes,
        break_reason,
        allow_reopen_shift: quickMode === 'reopen_new_shift' || canReopen,
        extra_shift: quickMode === 'extra_shift' || (Boolean(extra_shift) && isFullWrite),
        check_in_mode: quickMode,
        source: auth.user.role === 'kiosk' ? 'kiosk' : 'qr',
        actorUser: auth.user,
        ip: getClientIp(req),
      } as any);

      await this.realtime.broadcastStoreUpdate('attendance_qr');
      return res.status(201).json({
        ok: true,
        employee: emp,
        action_type: actionType,
        nextAction: actionType,
        log: created,
      });
    } catch (err: any) {
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status || 500;
      return res.status(status).json({ error: err.message });
    }
  }

  @Post('verify-all')
  @HttpCode(200)
  @RequirePermission('attendance:verify')
  async verifyAll(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const dateKey = body?.date_key || getLocalDateKey();
      const rawLogIds = Array.isArray(body?.log_ids) ? body.log_ids : [];
      const cleanLogIds = Array.from(
        new Set(
          rawLogIds
            .map((id: unknown) => String(id || '').trim())
            .filter(Boolean)
        )
      ).slice(0, 500) as string[];
      const now = new Date().toISOString();

      const idPlaceholders = cleanLogIds.length > 0 ? cleanLogIds.map(() => '?').join(', ') : '';
      const dateOrIdsClause = idPlaceholders
        ? `(date_key = ? OR shift_date_key = ? OR id IN (${idPlaceholders}))`
        : `(date_key = ? OR shift_date_key = ?)`;

      const result = this.db.schemaCaps.attendanceCctvMeta
        ? await this.db.execute(
            `UPDATE attendance_logs
             SET verified_by_cctv = 1,
                 verified_at = ?,
                 verified_by = ?,
                 cctv_status = 'confirmed',
                 synced = 1
             WHERE ${dateOrIdsClause}
               AND verified_by_cctv = 0
               AND COALESCE(cctv_status, 'pending') != 'mismatch'
               AND COALESCE(auto_closed, 0) = 0`,
            [now, auth.actorLabel, dateKey, dateKey, ...cleanLogIds]
          )
        : await this.db.execute(
            `UPDATE attendance_logs
             SET verified_by_cctv = 1,
                 verified_at = ?,
                 synced = 1
             WHERE ${dateOrIdsClause}
               AND verified_by_cctv = 0`,
            [now, dateKey, dateKey, ...cleanLogIds]
          );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'مطابقة جماعية لحضور الموظفين',
        details: `تم اعتماد مطابقة ${result.changes} حركة لتاريخ ${dateKey}`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastStoreUpdate('attendance_verify_all');
      return res.status(200).json({ ok: true, count: result.changes });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post(':id/verify')
  @HttpCode(200)
  @RequirePermission('attendance:verify')
  async verifyOne(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM attendance_logs WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ error: 'السجل غير موجود' });
      }

      const status = body?.status === 'mismatch' ? 'mismatch' : 'confirmed';
      const verifiedFlag = status === 'confirmed' ? 1 : 0;
      const now = new Date().toISOString();
      let observedTime = String(body?.observed_time ?? body?.cctv_observed_time ?? '')
        .trim()
        .slice(0, 20);
      if (status === 'confirmed' && !observedTime) {
        const tsDate = new Date(existing.timestamp);
        if (!Number.isNaN(tsDate.getTime())) {
          observedTime = getLocalTimeHMS(tsDate).slice(0, 5);
        }
      }
      const cctvNote = String(body?.note ?? body?.cctv_note ?? '')
        .trim()
        .slice(0, 300);

      if (this.db.schemaCaps.attendanceCctvMeta) {
        await this.db.execute(
          `UPDATE attendance_logs
           SET verified_by_cctv = ?,
               verified_at = ?,
               verified_by = ?,
               cctv_status = ?,
               cctv_observed_time = ?,
               cctv_note = ?,
               synced = 1
           WHERE id = ?`,
          [verifiedFlag, now, auth.actorLabel, status, observedTime, cctvNote, existing.id]
        );
      } else {
        await this.db.execute(
          `UPDATE attendance_logs
           SET verified_by_cctv = ?,
               verified_at = ?,
               synced = 1
           WHERE id = ?`,
          [verifiedFlag, now, existing.id]
        );
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: status === 'mismatch' ? 'تنبيه تعارض حضور بالكاميرا' : 'تأكيد حضور بالكاميرا',
        details: `الموظف "${existing.employee_name}" (${existing.action_type})${observedTime ? ` — وقت الكاميرا ${observedTime}` : ''}${cctvNote ? ` — ${cctvNote}` : ''}`,
        ip: getClientIp(req),
        severity: status === 'mismatch' ? 'warning' : 'info',
      });

      const updatedRaw = await this.db.queryOne<any>(
        'SELECT * FROM attendance_logs WHERE id = ?',
        [existing.id]
      );
      const updated =
        updatedRaw && !this.db.schemaCaps.attendanceCctvMeta
          ? {
              ...updatedRaw,
              verified_by: auth.actorLabel,
              cctv_status: status,
              cctv_observed_time: observedTime,
              cctv_note: cctvNote,
            }
          : updatedRaw;
      await this.realtime.broadcastStoreUpdate('attendance_verify');
      return res.status(200).json({ ok: true, log: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Patch(':id/verify')
  @RequirePermission('attendance:verify')
  async verifyOnePatch(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    return this.verifyOne(id, body, auth, req, res);
  }

  @Get('absences')
  @RequirePermission('attendance:mark_absent')
  async listAbsences(
    @Query('date') rawDate: string | undefined,
    @Query('from') rawFrom: string | undefined,
    @Query('to') rawTo: string | undefined,
    @Query('branchId') rawBranchId: string | undefined,
    @Query('branch_id') rawBranchIdSnake: string | undefined,
    @Query('includeCancelled') rawIncludeCancelled: string | undefined,
    @Res() res: Response
  ) {
    try {
      const dateParam = normalizeDigits(String(rawDate || '').trim());
      const fromParam = normalizeDigits(String(rawFrom || '').trim());
      const toParam = normalizeDigits(String(rawTo || '').trim());
      const branchId = String(rawBranchId ?? rawBranchIdSnake ?? '').trim();
      const includeCancelled =
        rawIncludeCancelled === '1' || rawIncludeCancelled === 'true';

      const conditions: string[] = [];
      const params: any[] = [];

      if (DATE_KEY_REGEX.test(dateParam)) {
        conditions.push('date_key = ?');
        params.push(dateParam);
      } else {
        if (DATE_KEY_REGEX.test(fromParam)) {
          conditions.push('date_key >= ?');
          params.push(fromParam);
        }
        if (DATE_KEY_REGEX.test(toParam)) {
          conditions.push('date_key <= ?');
          params.push(toParam);
        }
      }

      if (branchId && branchId !== 'all') {
        conditions.push('branch_id = ?');
        params.push(branchId);
      }

      if (!includeCancelled) {
        conditions.push(`status = 'active'`);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const absences = await this.db.queryAll<any>(
        `SELECT * FROM attendance_absences ${whereSql} ORDER BY date_key DESC, created_at DESC LIMIT 500`,
        params
      );

      return res.json({ ok: true, absences });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post('mark-absent')
  @RequirePermission('attendance:mark_absent')
  async markAbsent(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const employeeId = String(body?.employee_id || '').trim();
      if (!employeeId) {
        return res.status(400).json({ error: 'يرجى تحديد الموظف' });
      }

      const emp = await this.db.queryOne<any>(
        'SELECT * FROM employees WHERE id = ? AND is_active = 1 LIMIT 1',
        [employeeId]
      );
      if (!emp) {
        return res.status(404).json({ error: 'الموظف غير موجود أو غير نشط' });
      }

      const rawDateKey = normalizeDigits(String(body?.date_key || '').trim());
      if (rawDateKey && !DATE_KEY_REGEX.test(rawDateKey)) {
        return res.status(400).json({ error: 'صيغة التاريخ غير صالحة (المطلوب YYYY-MM-DD)' });
      }
      const dateKey = rawDateKey || getLocalDateKey();

      const rawAbsenceType = String(body?.absence_type || 'unexcused').trim();
      if (!(VALID_ABSENCE_TYPES as readonly string[]).includes(rawAbsenceType)) {
        return res.status(400).json({ error: 'نوع الغياب غير صالح' });
      }
      const absenceType = rawAbsenceType;
      const reason = String(body?.reason || '').trim().slice(0, 300);
      const branchId = String(body?.branch_id || emp.branch_id || 'main').trim() || 'main';

      const existingCheckInLog = await this.db.queryOne<any>(
        `SELECT id FROM attendance_logs
         WHERE employee_id = ? AND (date_key = ? OR shift_date_key = ?) AND action_type = 'check_in'
         LIMIT 1`,
        [emp.id, dateKey, dateKey]
      );
      const existingShift = await this.db
        .queryOne<any>(
          `SELECT id FROM attendance_shifts
           WHERE employee_id = ? AND shift_date_key = ? AND COALESCE(check_in_at, '') != ''
           LIMIT 1`,
          [emp.id, dateKey]
        )
        .catch(() => null);

      if (existingCheckInLog || existingShift) {
        return res.status(409).json({ error: 'الموظف مسجل حضور بالفعل في هذا اليوم' });
      }

      const nowIso = new Date().toISOString();
      await this.db.execute(
        `UPDATE attendance_absences
         SET status = 'cancelled',
             cancelled_by_name = ?,
             cancelled_at = ?,
             updated_at = ?
         WHERE employee_id = ? AND date_key = ? AND status = 'active'`,
        [auth.user.display_name, nowIso, nowIso, emp.id, dateKey]
      );

      const absenceId = crypto.randomUUID();
      await this.db.execute(
        `INSERT INTO attendance_absences (
          id, branch_id, employee_id, employee_name, department, date_key,
          absence_type, reason, recorded_by_user_id, recorded_by_name, recorded_by_role,
          status, cancelled_by_name, cancelled_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', '', ?, ?)`,
        [
          absenceId,
          branchId,
          emp.id,
          emp.name,
          emp.department || '',
          dateKey,
          absenceType,
          reason,
          auth.user.id,
          auth.user.display_name,
          auth.user.role,
          nowIso,
          nowIso,
        ]
      );

      const absence = await this.db.queryOne<any>(
        'SELECT * FROM attendance_absences WHERE id = ?',
        [absenceId]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تغييب موظف',
        details: `تغييب الموظف "${emp.name}" (${emp.department || ''}) بتاريخ ${dateKey} — النوع: ${absenceType}${reason ? ` — ${reason}` : ''}`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('attendance');
      return res.status(201).json({ ok: true, absence });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Delete('mark-absent/:id')
  @RequirePermission('attendance:mark_absent')
  async cancelAbsence(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM attendance_absences WHERE id = ? LIMIT 1',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ error: 'سجل الغياب غير موجود' });
      }

      const nowIso = new Date().toISOString();
      await this.db.execute(
        `UPDATE attendance_absences
         SET status = 'cancelled',
             cancelled_by_name = ?,
             cancelled_at = ?,
             updated_at = ?
         WHERE id = ?`,
        [auth.user.display_name, nowIso, nowIso, existing.id]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'إلغاء تغييب موظف',
        details: `إلغاء غياب الموظف "${existing.employee_name}" بتاريخ ${existing.date_key}`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastStoreUpdate('attendance');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post('grant-permission')
  @RequireAnyPermission(['attendance:write', 'attendance:requests_approve'])
  async grantPermission(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const employeeId = String(body?.employee_id || '').trim();
      const actionType = String(body?.action_type || '').trim();
      if (!employeeId || !(VALID_ATTENDANCE_ACTIONS as readonly string[]).includes(actionType)) {
        return res.status(400).json({ error: 'بيانات منح الإذن غير مكتملة أو نوع الحركة غير صالح' });
      }

      const emp = await this.db.queryOne<any>(
        'SELECT * FROM employees WHERE id = ? AND is_active = 1 LIMIT 1',
        [employeeId]
      );
      if (!emp) {
        return res.status(404).json({ error: 'الموظف غير موجود أو غير نشط' });
      }

      const now = new Date();
      const rawDateKey = normalizeDigits(String(body?.date_key || '').trim());
      const rawTimeHhmm = normalizeDigits(String(body?.time_hhmm || '').trim());

      if (rawDateKey && !DATE_KEY_REGEX.test(rawDateKey)) {
        return res.status(400).json({ error: 'صيغة التاريخ غير صالحة (المطلوب YYYY-MM-DD)' });
      }
      if (rawTimeHhmm && !HHMM_OR_HMS_REGEX.test(rawTimeHhmm)) {
        return res.status(400).json({
          error: 'صيغة الوقت غير صالحة (المطلوب HH:MM بتوقيت القاهرة)',
        });
      }

      let effectiveDate: Date;
      if (rawDateKey || rawTimeHhmm) {
        const targetDateKey = rawDateKey || getCairoDateKey(now);
        const targetTime = rawTimeHhmm || getZonedParts(now, DEFAULT_TIMEZONE).hhmm;
        effectiveDate = zonedWallTimeToUtcDate(targetDateKey, targetTime, DEFAULT_TIMEZONE);
        if (Number.isNaN(effectiveDate.getTime())) {
          return res.status(400).json({ error: 'تعذر تحويل التاريخ والوقت بتوقيت القاهرة' });
        }
      } else {
        effectiveDate = now;
      }

      const branchId = String(emp.branch_id || 'main').trim() || 'main';
      let allowedBreakMinutes = 0;
      let breakReason = '';
      if (actionType === 'break_start') {
        const rawBreakMin = body?.allowed_break_minutes;
        const hasBreakMin =
          rawBreakMin !== undefined && rawBreakMin !== null && String(rawBreakMin).trim() !== '';
        if (hasBreakMin) {
          const parsedBreak = Number(normalizeDigits(String(rawBreakMin).trim()));
          if (!Number.isFinite(parsedBreak) || parsedBreak < 1 || parsedBreak > 240) {
            return res.status(400).json({
              error: 'مدة البريك المسموحة يجب أن تكون رقمًا بين 1 و 240 دقيقة',
            });
          }
          allowedBreakMinutes = Math.round(parsedBreak);
        } else {
          const policyFn = (this.db as any).getAttendancePolicy;
          const policy =
            typeof policyFn === 'function'
              ? await policyFn.call(this.db, branchId).catch(() => null)
              : null;
          allowedBreakMinutes = Number(policy?.max_break_minutes || 30);
        }
        breakReason = String(body?.break_reason || '').trim().slice(0, 200);
      }

      const note = String(body?.note || '').trim().slice(0, 300);
      const effectiveIso = effectiveDate.toISOString();
      const effectiveDateKey = getCairoDateKey(effectiveDate);
      const requestId = crypto.randomUUID();
      const autoVerified = auth.has('attendance:verify');

      const rawGrantMode = String(body?.check_in_mode || '').trim();
      let grantCheckInMode: 'normal' | 'reopen_new_shift' | 'extra_shift' = 'normal';
      if (actionType === 'check_in') {
        if (rawGrantMode === 'reopen_new_shift' || Boolean(body?.allow_reopen_shift)) {
          grantCheckInMode = 'reopen_new_shift';
        } else if (rawGrantMode === 'extra_shift' || Boolean(body?.extra_shift)) {
          grantCheckInMode = 'extra_shift';
        } else {
          const openCheck = await this.db.findOpenShiftForEmployee(emp.id, effectiveDate);
          if (!openCheck.isOpen && openCheck.latestLog?.action_type === 'check_out') {
            grantCheckInMode = 'reopen_new_shift';
          }
        }
      }
      const extraShiftFlag = grantCheckInMode === 'extra_shift';
      const reopenShiftFlag = grantCheckInMode === 'reopen_new_shift';

      const createdLog = await this.db.insertAttendanceLog({
        emp,
        action_type: actionType,
        timestamp: effectiveIso,
        note:
          note ||
          (reopenShiftFlag
            ? '[إعادة فتح - شفت جديد] إذن مباشر لشفت جديد'
            : extraShiftFlag
            ? '[شفت إضافي] حضور إضافي (إذن مباشر)'
            : 'إذن إداري مباشر'),
        recorded_by: `${auth.actorLabel} (إذن مباشر)`,
        autoVerified,
        verified_by: autoVerified ? auth.actorLabel : '',
        cctv_status: autoVerified ? 'confirmed' : 'pending',
        cctv_note: note,
        allowed_break_minutes: allowedBreakMinutes,
        break_reason: breakReason,
        allow_reopen_shift: reopenShiftFlag,
        extra_shift: extraShiftFlag,
        check_in_mode: grantCheckInMode,
        source: 'direct_permission',
        request_id: requestId,
        actorUser: auth.user,
        ip: getClientIp(req),
      } as any);

      const nowIso = new Date().toISOString();
      const resultingLogId = String(createdLog?.id || '');
      const resultingShiftId = String((createdLog as any)?.shift_id || '');

      await this.db.execute(
        `INSERT INTO attendance_requests (
          id, branch_id, employee_id, employee_name, department, requester_user_id,
          request_type, requested_at, date_key, requested_break_minutes, break_reason,
          employee_note, status, reviewed_by_user_id, reviewed_by_name, reviewed_by_role,
          reviewed_at, approved_effective_at, rejection_reason, resulting_log_id,
          resulting_shift_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
        [
          requestId,
          branchId,
          emp.id,
          emp.name,
          emp.department || '',
          auth.user.id,
          actionType,
          nowIso,
          effectiveDateKey,
          allowedBreakMinutes,
          breakReason,
          note || 'إذن إداري مباشر',
          auth.user.id,
          auth.user.display_name,
          auth.user.role,
          nowIso,
          effectiveIso,
          resultingLogId,
          resultingShiftId,
          nowIso,
          nowIso,
        ]
      );

      const createdRequest = await this.db.queryOne<any>(
        'SELECT * FROM attendance_requests WHERE id = ?',
        [requestId]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: `منح إذن حضور مباشر (${ACTION_ARABIC_LABEL[actionType] || actionType})`,
        details: `منح إذن مباشر للموظف "${emp.name}" بتاريخ ${effectiveDateKey} الساعة ${getZonedParts(effectiveDate, DEFAULT_TIMEZONE).hhmm}${allowedBreakMinutes ? ` (${allowedBreakMinutes} د)` : ''}${note ? ` — ${note}` : ''}`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastTargetedEvent(
        'attendance_request_resolved',
        {
          action: 'approved',
          requestId,
          status: 'approved',
          request: createdRequest,
          message: `تم منح إذن مباشر (${ACTION_ARABIC_LABEL[actionType] || actionType}) لـ ${emp.name}`,
        },
        {
          employeeIds: [emp.id],
          roles: ['owner', 'manager', 'supervisor', 'security', 'cctv', 'hr'],
          includeManagers: true,
        }
      );
      await this.realtime.broadcastStoreUpdate('attendance_grant_permission');

      return res.status(201).json({ ok: true, request: createdRequest, log: createdLog });
    } catch (err: any) {
      const status = typeof err?.getStatus === 'function' ? err.getStatus() : err?.status || 500;
      return res.status(status).json({ error: err.message });
    }
  }

  @Put(':id')
  @RequirePermission('records:manage')
  async updateAttendance(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM attendance_logs WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ error: 'سجل الحضور غير موجود' });
      }

      const validActions = ['check_in', 'break_start', 'break_end', 'check_out'];
      const nextAction = validActions.includes(body?.action_type)
        ? body.action_type
        : existing.action_type;

      let nextIso = existing.timestamp;
      let nextDateKey = existing.date_key;
      if (body?.timestamp) {
        const parsed = new Date(body.timestamp);
        if (!Number.isNaN(parsed.getTime())) {
          nextIso = parsed.toISOString();
          nextDateKey = getLocalDateKey(parsed);
        }
      }

      const nextShiftDateKey =
        body?.shift_date_key !== undefined && String(body.shift_date_key).trim()
          ? String(body.shift_date_key).trim()
          : existing.shift_date_key || nextDateKey;

      const nextLate =
        body?.late_minutes !== undefined
          ? Math.max(0, Number(normalizeDigits(body.late_minutes)) || 0)
          : Number(existing.late_minutes || 0);

      const nextAllowedBreak =
        body?.allowed_break_minutes !== undefined
          ? Math.max(0, Number(normalizeDigits(body.allowed_break_minutes)) || 0)
          : Number(existing.allowed_break_minutes || 0);

      const nextBreakDuration =
        body?.break_duration_minutes !== undefined
          ? Math.max(0, Number(normalizeDigits(body.break_duration_minutes)) || 0)
          : Number(existing.break_duration_minutes || 0);

      const nextBreakReason =
        body?.break_reason !== undefined
          ? String(body.break_reason || '').slice(0, 120)
          : existing.break_reason || '';

      const nextNote =
        body?.note !== undefined
          ? String(body.note || '').slice(0, 300)
          : existing.note;

      const existingCctvStatus =
        existing.cctv_status || (Number(existing.verified_by_cctv) === 1 ? 'confirmed' : 'pending');
      const requestedStatus =
        body?.cctv_status === 'confirmed' ||
        body?.cctv_status === 'mismatch' ||
        body?.cctv_status === 'pending'
          ? body.cctv_status
          : null;

      let nextVerified = Number(existing.verified_by_cctv || 0);
      let nextCctvStatus: 'pending' | 'confirmed' | 'mismatch' = existingCctvStatus;

      if (requestedStatus) {
        nextCctvStatus = requestedStatus;
        nextVerified = requestedStatus === 'confirmed' ? 1 : 0;
      } else if (body?.verified_by_cctv !== undefined) {
        nextVerified = body.verified_by_cctv ? 1 : 0;
        nextCctvStatus =
          nextVerified === 1
            ? 'confirmed'
            : existingCctvStatus === 'mismatch'
            ? 'mismatch'
            : 'pending';
      }

      const nowIso = new Date().toISOString();
      const statusChanged = nextCctvStatus !== existingCctvStatus;
      let nextVerifiedAt = existing.verified_at || '';
      let nextVerifiedBy =
        body?.verified_by !== undefined
          ? String(body.verified_by || '').trim()
          : existing.verified_by || '';

      if (nextCctvStatus === 'pending') {
        nextVerifiedAt = '';
        nextVerifiedBy = '';
      } else if (statusChanged || !nextVerifiedAt) {
        nextVerifiedAt = nowIso;
        if (!nextVerifiedBy) {
          nextVerifiedBy = auth.actorLabel;
        }
      }

      const rawObservedInput = body?.cctv_observed_time ?? body?.observed_time;
      let nextObservedTime =
        rawObservedInput !== undefined
          ? String(rawObservedInput || '').trim().slice(0, 20)
          : nextCctvStatus === 'pending'
          ? ''
          : existing.cctv_observed_time || '';
      if (nextCctvStatus === 'confirmed' && !nextObservedTime) {
        const parsedNext = new Date(nextIso);
        if (!Number.isNaN(parsedNext.getTime())) {
          nextObservedTime = getLocalTimeHMS(parsedNext).slice(0, 5);
        }
      }

      const nextCctvNote =
        body?.cctv_note !== undefined
          ? String(body.cctv_note || '').trim().slice(0, 300)
          : nextCctvStatus === 'pending'
          ? ''
          : existing.cctv_note || '';

      if (this.db.schemaCaps.attendanceCctvMeta) {
        await this.db.execute(
          `UPDATE attendance_logs
           SET action_type = ?, timestamp = ?, date_key = ?, shift_date_key = ?,
               late_minutes = ?, allowed_break_minutes = ?, break_duration_minutes = ?, break_reason = ?,
               note = ?, verified_by_cctv = ?, verified_at = ?, verified_by = ?,
               cctv_status = ?, cctv_observed_time = ?, cctv_note = ?, synced = 1
           WHERE id = ?`,
          [
            nextAction,
            nextIso,
            nextDateKey,
            nextShiftDateKey,
            nextLate,
            nextAllowedBreak,
            nextBreakDuration,
            nextBreakReason,
            nextNote,
            nextVerified,
            nextVerifiedAt,
            nextVerifiedBy,
            nextCctvStatus,
            nextObservedTime,
            nextCctvNote,
            existing.id,
          ]
        );
      } else {
        await this.db.execute(
          `UPDATE attendance_logs
           SET action_type = ?, timestamp = ?, date_key = ?, shift_date_key = ?,
               late_minutes = ?, allowed_break_minutes = ?, break_duration_minutes = ?, break_reason = ?,
               note = ?, verified_by_cctv = ?, verified_at = ?, synced = 1
           WHERE id = ?`,
          [
            nextAction,
            nextIso,
            nextDateKey,
            nextShiftDateKey,
            nextLate,
            nextAllowedBreak,
            nextBreakDuration,
            nextBreakReason,
            nextNote,
            nextVerified,
            nextVerifiedAt,
            existing.id,
          ]
        );
      }

      // Keep attendance_shifts in sync when a check_in or check_out timestamp/metrics are edited
      if (nextAction === 'check_in' || nextAction === 'check_out') {
        try {
          const shiftRow = existing.shift_id
            ? await this.db.queryOne<any>('SELECT * FROM attendance_shifts WHERE id = ? LIMIT 1', [
                existing.shift_id,
              ])
            : await this.db.queryOne<any>(
                `SELECT * FROM attendance_shifts
                 WHERE check_in_log_id = ? OR check_out_log_id = ?
                 ORDER BY created_at DESC LIMIT 1`,
                [existing.id, existing.id]
              );
          if (shiftRow) {
            const branchId = String(shiftRow.branch_id || existing.branch_id || 'main').trim() || 'main';
            const policy =
              typeof (this.db as any).getAttendancePolicy === 'function'
                ? await (this.db as any).getAttendancePolicy(branchId).catch(() => null)
                : null;
            const shMode = String(shiftRow.shift_mode || '').trim();
            const isExtraShift = shMode === 'extra_shift';
            const isReopenNew = shMode === 'reopen_new_shift';
            const nextCheckInAt =
              nextAction === 'check_in' ? nextIso : shiftRow.check_in_at || nextIso;
            const nextCheckOutAt =
              nextAction === 'check_out' ? nextIso : shiftRow.check_out_at || '';
            const hasClosedOut = Boolean(
              nextCheckOutAt && !Number.isNaN(new Date(nextCheckOutAt).getTime())
            );
            const isAutoClosed = Boolean(Number(shiftRow.auto_closed || 0)) && hasClosedOut;
            const schedStart = shiftRow.scheduled_start || nextCheckInAt;
            const schedEnd =
              shiftRow.scheduled_end ||
              new Date(
                new Date(schedStart).getTime() +
                  (Number(shiftRow.scheduled_duration_minutes || 720) || 720) * 60000
              ).toISOString();

            const syncedMetrics = computeShiftMetrics({
              scheduledStartUtc: schedStart,
              scheduledEndUtc: schedEnd,
              actualCheckInUtc: nextCheckInAt,
              actualCheckOutUtc: hasClosedOut ? nextCheckOutAt : null,
              totalBreakMinutes: Number(shiftRow.total_break_minutes || 0),
              autoClosed: isAutoClosed,
              policy,
            });

            const syncedLate =
              isExtraShift || isReopenNew
                ? 0
                : nextAction === 'check_in' && body?.late_minutes !== undefined
                ? nextLate
                : syncedMetrics.lateMinutes;
            const syncedEarlyArr =
              isExtraShift || isReopenNew ? 0 : syncedMetrics.earlyArrivalMinutes;
            const syncedEarlyLeave = isExtraShift ? 0 : syncedMetrics.earlyLeaveMinutes;
            const syncedOt = isExtraShift
              ? isAutoClosed
                ? 0
                : syncedMetrics.netWorkedMinutes
              : syncedMetrics.overtimeMinutes;
            const syncedPunctuality = isAutoClosed
              ? 'auto_closed'
              : syncedLate > 0
              ? 'late'
              : syncedEarlyArr > 0
              ? 'early'
              : 'on_time';

            await this.db.execute(
              `UPDATE attendance_shifts
               SET check_in_at = ?,
                   check_out_at = ?,
                   punctuality_status = ?,
                   late_minutes = ?,
                   early_arrival_minutes = ?,
                   early_leave_minutes = ?,
                   overtime_minutes = ?,
                   net_worked_minutes = ?,
                   updated_at = ?
               WHERE id = ?`,
              [
                nextCheckInAt,
                hasClosedOut ? nextCheckOutAt : '',
                syncedPunctuality,
                syncedLate,
                syncedEarlyArr,
                syncedEarlyLeave,
                syncedOt,
                syncedMetrics.netWorkedMinutes,
                nowIso,
                shiftRow.id,
              ]
            );
          }
        } catch {
          // non-fatal if attendance_shifts not yet provisioned
        }
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تعديل سجل حضور',
        details: `تعديل حركة الموظف "${existing.employee_name}" (${nextAction})`,
        ip: getClientIp(req),
      });

      const updated = await this.db.queryOne(
        'SELECT * FROM attendance_logs WHERE id = ?',
        [existing.id]
      );
      await this.realtime.broadcastStoreUpdate('attendance_edit');
      return res.json({ ok: true, log: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Delete(':id')
  @RequirePermission('records:manage')
  async deleteAttendance(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM attendance_logs WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ error: 'سجل الحضور غير موجود' });
      }
      await this.db.execute('DELETE FROM attendance_logs WHERE id = ?', [existing.id]);

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'حذف سجل حضور',
        details: `حذف حركة (${existing.action_type}) للموظف "${existing.employee_name}"`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('attendance_delete');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post('sweep-auto-checkout')
  @HttpCode(200)
  @RequireAnyPermission(['attendance:hr_review', 'attendance:write', 'settings:manage'])
  async sweepAutoCheckout(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const branchId = String(body?.branch_id || 'main').trim() || 'main';
      const result = (await (this.db as any).sweepOverdueOpenShifts?.(branchId, { force: true })) ?? {
        sweptCount: 0,
        closedShiftIds: [],
      };
      const sweptCount = Number(result?.sweptCount ?? result?.closedCount ?? 0);
      if (sweptCount > 0) {
        await this.db.recordAuditLog({
          userId: auth.user.id,
          userName: auth.user.display_name,
          role: auth.user.role,
          action: 'فحص وإغلاق الورديات المتجاوزة تلقائياً',
          details: `تم إغلاق ${sweptCount} وردية منتهية الصلاحية للفرع (${branchId})`,
          ip: getClientIp(req),
        });
        await this.realtime.broadcastStoreUpdate('attendance_auto_checkout_sweep');
      }
      return res.status(200).json({
        ok: true,
        sweptCount,
        closedCount: sweptCount,
        closedShiftIds: result?.closedShiftIds || [],
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }
}

@Module({
  controllers: [AttendanceController, AttendanceRequestsController],
})
export class AttendanceModule {}
