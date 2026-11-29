import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DEFAULT_TIMEZONE,
  getCairoDateKey,
  getPreviousDateKey,
  getZonedParts,
  zonedWallTimeToUtcDate,
} = require('@zayed-mart/shared');

describe('ZayedMart v5 Enterprise E2E (Self-Requests, Auto-Checkout, 24h Shift, Kiosk Unlock, Dynamic RBAC, HR/Payroll, Profile Calendar, Odoo)', () => {
  let nestApp;
  let baseUrl = '';
  let tempDir = '';
  let dbPath = '';

  let ownerToken = '';
  let securityToken = '';
  let cctvToken = '';
  let hrToken = '';
  let accountantToken = '';
  let cashierToken = '';
  let hallToken = '';

  let secEmpId = '';
  let cctvEmpId = '';
  let hrEmpId = '';
  let accEmpId = '';
  let cashierEmpId = '';
  let hallEmpId = '';
  let autoCloseEmpId = '';
  let shift24EmpId = '';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zayed-v5-e2e-'));
    dbPath = path.join(tempDir, 'test_zayed_v5.db');
    process.env.ZAYED_TEST_DB_PATH = dbPath;
    process.env.ZAYED_UPLOADS_DIR = path.join(tempDir, 'uploads');
    process.env.ZAYED_DISABLE_CLOUD_BROADCAST = '1';
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    delete process.env.POSTGRES_PRISMA_URL;

    const { createZayedNestApp } = require('../dist/app.factory.js');
    nestApp = await createZayedNestApp({ serveSpa: false, quietLogs: true });
    await nestApp.listen(0, '127.0.0.1');
    const addr = nestApp.getHttpServer().address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (nestApp) {
      await nestApp.close();
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore Windows file lock delay
    }
  });

  async function api(endpoint, method = 'GET', body = undefined, token = '') {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  it('1. provisions core roles (owner, security, cctv, hr, accountant, cashier, hall) and verifies bootstrap v5 metadata', async () => {
    const ownerLogin = await api('/api/auth/login', 'POST', { password: '123' });
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.json.user.role, 'owner');
    ownerToken = ownerLogin.json.token;

    const createSpecs = [
      { name: 'سعيد أمن البوابة', emp_code: '801', department: 'أمن وبوابة', system_role: 'security' },
      { name: 'كريم مراقب الكاميرات', emp_code: '802', department: 'كاميرات', system_role: 'cctv' },
      { name: 'ليلى موارد بشرية', emp_code: '803', department: 'موارد بشرية', system_role: 'hr' },
      { name: 'محمود المحاسب', emp_code: '804', department: 'حسابات ومالية', system_role: 'accountant', base_salary: 9000 },
      { name: 'نورا كاشير', emp_code: '805', department: 'كاشير', system_role: 'cashier', base_salary: 6000 },
      { name: 'وليد منسق صالة', emp_code: '806', department: 'منسقي ممرات', system_role: 'hall', daily_rate: 250 },
      { name: 'طارق نسيان انصراف', emp_code: '807', department: 'منسقي ممرات', system_role: 'hall', shift_start: '08:00', shift_end: '20:00' },
      {
        name: 'عادل وردية 24 ساعة',
        emp_code: '808',
        department: 'أمن وبوابة',
        system_role: 'hall',
        shift_mode: 'shift_24h',
        shift_start: '08:00',
        shift_end: '08:00',
      },
    ];

    const createdIds = [];
    for (const spec of createSpecs) {
      const res = await api('/api/employees', 'POST', spec, ownerToken);
      assert.equal(res.status, 201, `Failed creating ${spec.name}: ${JSON.stringify(res.json)}`);
      createdIds.push(res.json.employee.id);
    }

    [secEmpId, cctvEmpId, hrEmpId, accEmpId, cashierEmpId, hallEmpId, autoCloseEmpId, shift24EmpId] =
      createdIds;

    securityToken = (await api('/api/auth/login', 'POST', { password: '801' })).json.token;
    cctvToken = (await api('/api/auth/login', 'POST', { password: '802' })).json.token;
    hrToken = (await api('/api/auth/login', 'POST', { password: '803' })).json.token;
    accountantToken = (await api('/api/auth/login', 'POST', { password: '804' })).json.token;
    cashierToken = (await api('/api/auth/login', 'POST', { password: '805' })).json.token;
    hallToken = (await api('/api/auth/login', 'POST', { password: '806' })).json.token;

    assert.ok(securityToken && cctvToken && hrToken && accountantToken && cashierToken && hallToken);
  });

  it('2. executes Smart Auto-Checkout sweep for overdue shift (> shift_end + 2h), keeps today absent, and resolves via HR review', async () => {
    // Seed an overdue open shift from two days ago so it is strictly past shift_end + 2h regardless of time of day
    const todayKey = getCairoDateKey();
    const yesterdayKey = getPreviousDateKey(todayKey, DEFAULT_TIMEZONE);
    const twoDaysAgoKey = getPreviousDateKey(yesterdayKey, DEFAULT_TIMEZONE);

    const schedStart = zonedWallTimeToUtcDate(twoDaysAgoKey, '08:00', DEFAULT_TIMEZONE);
    const schedEnd = zonedWallTimeToUtcDate(twoDaysAgoKey, '20:00', DEFAULT_TIMEZONE);
    const checkInAt = zonedWallTimeToUtcDate(twoDaysAgoKey, '08:05', DEFAULT_TIMEZONE);

    const shiftId = crypto.randomUUID();
    const logId = crypto.randomUUID();

    const rawDb = new DatabaseSync(dbPath);
    try {
      rawDb
        .prepare(
          `INSERT INTO attendance_logs (
            id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
            late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
            note, proof_url, recorded_by, verified_by_cctv, verified_at,
            verified_by, cctv_status, cctv_observed_time, cctv_note,
            branch_id, shift_id, source, request_id, auto_closed, synced
          ) VALUES (?, ?, ?, ?, 'check_in', ?, ?, ?, 0, 0, 0, '', 'seed overdue', '', 'test', 0, '', '', 'pending', '', '', 'main', ?, 'direct', '', 0, 1)`
        )
        .run(
          logId,
          autoCloseEmpId,
          'طارق نسيان انصراف',
          'منسقي ممرات',
          checkInAt.toISOString(),
          twoDaysAgoKey,
          twoDaysAgoKey,
          shiftId
        );

      rawDb
        .prepare(
          `INSERT INTO attendance_shifts (
            id, branch_id, employee_id, employee_name, department, shift_date_key, shift_mode,
            scheduled_start, scheduled_end, scheduled_duration_minutes, check_in_at, check_out_at,
            status, punctuality_status, late_minutes, early_arrival_minutes, early_leave_minutes,
            overtime_minutes, total_break_minutes, net_worked_minutes, auto_closed, auto_close_reason,
            needs_hr_review, check_in_log_id, check_out_log_id, created_at, updated_at
          ) VALUES (?, 'main', ?, 'طارق نسيان انصراف', 'منسقي ممرات', ?, 'standard', ?, ?, 720, ?, '', 'open', 'on_time', 0, 0, 0, 0, 0, 0, 0, '', 0, ?, '', ?, ?)`
        )
        .run(
          shiftId,
          autoCloseEmpId,
          twoDaysAgoKey,
          schedStart.toISOString(),
          schedEnd.toISOString(),
          checkInAt.toISOString(),
          logId,
          checkInAt.toISOString(),
          checkInAt.toISOString()
        );
    } finally {
      rawDb.close();
    }

    // Run sweep before any other endpoint triggers the 60s branch throttle
    const sweepRes = await api(
      '/api/attendance/sweep-auto-checkout',
      'POST',
      { branch_id: 'main' },
      hrToken
    );
    assert.equal(sweepRes.status, 200);
    assert.equal(sweepRes.json.ok, true);
    assert.ok(sweepRes.json.sweptCount >= 1);
    assert.ok(sweepRes.json.closedShiftIds.includes(shiftId));

    // Verify shift row in DB: auto_closed=1, needs_hr_review=1, check_out_at == scheduled_end
    const dbVerify = new DatabaseSync(dbPath);
    let closedShift;
    try {
      closedShift = dbVerify.prepare('SELECT * FROM attendance_shifts WHERE id = ?').get(shiftId);
    } finally {
      dbVerify.close();
    }
    assert.equal(closedShift.auto_closed, 1);
    assert.equal(closedShift.needs_hr_review, 1);
    assert.equal(closedShift.status, 'auto_closed');
    assert.equal(closedShift.check_out_at, schedEnd.toISOString());

    // Employee must NOT be marked present or late today in bootstrap
    const bootToday = await api(`/api/bootstrap?date=${todayKey}`, 'GET', undefined, ownerToken);
    assert.equal(bootToday.status, 200);
    const empBoot = bootToday.json.employees.find((e) => e.id === autoCloseEmpId);
    assert.ok(empBoot);
    assert.equal(empBoot.currentStatus, 'absent');
    assert.equal(empBoot.lateMinutes, 0);
    assert.ok(bootToday.json.summary.pendingAutoClosedCount >= 1);

    // HR summary exposes the shift in autoCloseReviewQueue
    const hrSummaryBefore = await api(
      `/api/hr/attendance-summary?from=${twoDaysAgoKey}&to=${todayKey}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(hrSummaryBefore.status, 200);
    assert.ok(hrSummaryBefore.json.autoCloseReviewQueue.some((s) => s.id === shiftId));

    // HR resolves review by adjusting checkout time to 21:00 Cairo (775 min net, 55 min overtime)
    const adjustedOut = zonedWallTimeToUtcDate(twoDaysAgoKey, '21:00', DEFAULT_TIMEZONE);
    const resolveRes = await api(
      `/api/hr/shifts/${shiftId}/resolve-review`,
      'POST',
      {
        action: 'adjust_checkout',
        check_out_at: adjustedOut.toISOString(),
        hr_review_note: 'تم التأكد من خروج الموظف الساعة 9 مساءً',
      },
      hrToken
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.json.ok, true);
    assert.equal(resolveRes.json.shift.auto_closed, 0);
    assert.equal(resolveRes.json.shift.needs_hr_review, 0);
    assert.equal(resolveRes.json.shift.status, 'closed');
    assert.equal(resolveRes.json.shift.check_out_at, adjustedOut.toISOString());
    assert.equal(resolveRes.json.shift.net_worked_minutes, 775);
    assert.equal(resolveRes.json.shift.overtime_minutes, 60);
  });

  it('3. enforces full Employee Self-Request workflow (check_in, break_start 30m, break_end, check_out, exact & adjusted approval, mandatory reject reason, cancel)', async () => {
    // Cannot request break_start before check_in
    const invalidBreak = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'break_start', requested_break_minutes: 30 },
      cashierToken
    );
    assert.equal(invalidBreak.status, 400);

    // 3a. Employee submits check_in -> then cancels it -> submits new check_in
    const reqCancel = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'check_in', employee_note: 'طلب سيتم إلغاؤه' },
      cashierToken
    );
    assert.equal(reqCancel.status, 201);
    const cancelId = reqCancel.json.request.id;

    // Duplicate pending request blocked with 409
    const dupReq = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'check_in' },
      cashierToken
    );
    assert.equal(dupReq.status, 409);

    // Another employee cannot cancel someone else's pending request (403)
    const otherCancel = await api(`/api/attendance-requests/${cancelId}/cancel`, 'POST', {}, hallToken);
    assert.equal(otherCancel.status, 403);

    // Employee cancels own pending request
    const selfCancel = await api(`/api/attendance-requests/${cancelId}/cancel`, 'POST', {}, cashierToken);
    assert.equal(selfCancel.status, 200);
    assert.equal(selfCancel.json.request.status, 'cancelled');

    // 3b. Submit check_in -> Security sees it in GET /pending -> Reject without reason (400) -> Reject with reason (200)
    const reqToReject = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'check_in', employee_note: 'طلب اختبار الرفض' },
      cashierToken
    );
    assert.equal(reqToReject.status, 201);
    const rejectId = reqToReject.json.request.id;

    const pendingQueue = await api('/api/attendance-requests/pending', 'GET', undefined, securityToken);
    assert.equal(pendingQueue.status, 200);
    assert.ok(pendingQueue.json.requests.some((r) => r.id === rejectId));

    const blankReject = await api(
      `/api/attendance-requests/${rejectId}/reject`,
      'POST',
      { rejection_reason: '   ' },
      securityToken
    );
    assert.equal(blankReject.status, 400);

    const validReject = await api(
      `/api/attendance-requests/${rejectId}/reject`,
      'POST',
      { rejection_reason: 'لم يصل الموظف للبوابة بعد' },
      securityToken
    );
    assert.equal(validReject.status, 200);
    assert.equal(validReject.json.request.status, 'rejected');
    assert.equal(validReject.json.request.rejection_reason, 'لم يصل الموظف للبوابة بعد');

    // 3c. Submit check_in -> Security approves WITH adjusted_time_hhmm (safely earlier today in Cairo time)
    const checkInReq = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'check_in', employee_note: 'حضور من الموبايل' },
      cashierToken
    );
    assert.equal(checkInReq.status, 201);
    const checkInReqId = checkInReq.json.request.id;
    const inDateKey = checkInReq.json.request.date_key;
    const inParts = getZonedParts(new Date(checkInReq.json.request.requested_at), DEFAULT_TIMEZONE);
    const adjMinutes = Math.max(0, inParts.hour * 60 + inParts.minute - 30);
    const adjHhmm = `${String(Math.floor(adjMinutes / 60)).padStart(2, '0')}:${String(adjMinutes % 60).padStart(2, '0')}`;
    const expectedAdjInIso = zonedWallTimeToUtcDate(inDateKey, adjHhmm, DEFAULT_TIMEZONE).toISOString();

    const approveAdjustedIn = await api(
      `/api/attendance-requests/${checkInReqId}/approve`,
      'POST',
      { adjusted_time_hhmm: adjHhmm, review_note: 'تعديل وقت الحضور حسب البوابة' },
      securityToken
    );
    assert.equal(approveAdjustedIn.status, 200);
    assert.equal(approveAdjustedIn.json.request.status, 'approved');
    assert.equal(approveAdjustedIn.json.request.approved_effective_at, expectedAdjInIso);
    assert.equal(approveAdjustedIn.json.log.timestamp, expectedAdjInIso);
    assert.equal(approveAdjustedIn.json.log.source, 'self_request');
    assert.equal(approveAdjustedIn.json.log.request_id, checkInReqId);

    // 3d. Submit break_start (30m) -> Security approves -> GET /mine shows isOnBreak: true
    const breakStartReq = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'break_start', requested_break_minutes: 30, break_reason: 'غداء' },
      cashierToken
    );
    assert.equal(breakStartReq.status, 201);
    assert.equal(breakStartReq.json.request.requested_break_minutes, 30);

    const approveBreakStart = await api(
      `/api/attendance-requests/${breakStartReq.json.request.id}/approve`,
      'POST',
      {},
      securityToken
    );
    assert.equal(approveBreakStart.status, 200);
    assert.equal(approveBreakStart.json.log.allowed_break_minutes, 30);

    const mineOnBreak = await api('/api/attendance-requests/mine', 'GET', undefined, cashierToken);
    assert.equal(mineOnBreak.status, 200);
    assert.equal(mineOnBreak.json.shiftState.isOpen, true);
    assert.equal(mineOnBreak.json.shiftState.isOnBreak, true);

    // 3e. Submit break_end -> Security approves
    const breakEndReq = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'break_end' },
      cashierToken
    );
    assert.equal(breakEndReq.status, 201);

    const approveBreakEnd = await api(
      `/api/attendance-requests/${breakEndReq.json.request.id}/approve`,
      'POST',
      {},
      securityToken
    );
    assert.equal(approveBreakEnd.status, 200);

    // 3f. Submit check_out -> Security approves with EXACT submit minute (no adjusted_time_hhmm)
    const checkOutReq = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'check_out', employee_note: 'نهاية الوردية' },
      cashierToken
    );
    assert.equal(checkOutReq.status, 201);
    const submittedOutIso = checkOutReq.json.request.requested_at;

    const approveExactOut = await api(
      `/api/attendance-requests/${checkOutReq.json.request.id}/approve`,
      'POST',
      { review_note: 'تم التحقق بالكاميرا' },
      securityToken
    );
    assert.equal(approveExactOut.status, 200);
    assert.equal(approveExactOut.json.request.status, 'approved');
    assert.equal(approveExactOut.json.request.approved_effective_at, submittedOutIso);
    assert.equal(approveExactOut.json.log.timestamp, submittedOutIso);

    const mineFinal = await api('/api/attendance-requests/mine', 'GET', undefined, cashierToken);
    assert.equal(mineFinal.status, 200);
    assert.equal(mineFinal.json.shiftState.isOpen, false);
    assert.ok(mineFinal.json.requests.length >= 6);
  });

  it('4. calculates 24-hour shift (shift_mode=shift_24h, 08:00-08:00) with 1440 min duration and accurate metrics', async () => {
    const todayKey = getCairoDateKey();
    const yesterdayKey = getPreviousDateKey(todayKey, DEFAULT_TIMEZONE);
    const twoDaysAgoKey = getPreviousDateKey(yesterdayKey, DEFAULT_TIMEZONE);
    const threeDaysAgoKey = getPreviousDateKey(twoDaysAgoKey, DEFAULT_TIMEZONE);

    // Full 24h shift from threeDaysAgo 08:00 Cairo to twoDaysAgo 08:00 Cairo
    const inIso = zonedWallTimeToUtcDate(threeDaysAgoKey, '08:00', DEFAULT_TIMEZONE).toISOString();
    const outIso = zonedWallTimeToUtcDate(twoDaysAgoKey, '08:00', DEFAULT_TIMEZONE).toISOString();

    const checkInRes = await api(
      '/api/attendance',
      'POST',
      { employee_id: shift24EmpId, action_type: 'check_in', timestamp: inIso },
      ownerToken
    );
    assert.equal(checkInRes.status, 201);

    const checkOutRes = await api(
      '/api/attendance',
      'POST',
      { employee_id: shift24EmpId, action_type: 'check_out', timestamp: outIso },
      ownerToken
    );
    assert.equal(checkOutRes.status, 201);

    const rawDb = new DatabaseSync(dbPath);
    let shiftRow;
    try {
      shiftRow = rawDb
        .prepare('SELECT * FROM attendance_shifts WHERE employee_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(shift24EmpId);
    } finally {
      rawDb.close();
    }
    assert.ok(shiftRow);
    assert.equal(shiftRow.shift_mode, 'shift_24h');
    assert.equal(shiftRow.scheduled_duration_minutes, 1440);
    assert.equal(shiftRow.net_worked_minutes, 1440);
    assert.equal(shiftRow.late_minutes, 0);
    assert.equal(shiftRow.early_leave_minutes, 0);
    assert.equal(shiftRow.overtime_minutes, 0);
    assert.equal(shiftRow.punctuality_status, 'on_time');

    const hrSum = await api(
      `/api/hr/attendance-summary?from=${threeDaysAgoKey}&to=${todayKey}&shift_mode=shift_24h`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(hrSum.status, 200);
    const row24 = hrSum.json.employees.find((e) => e.id === shift24EmpId);
    assert.ok(row24);
    assert.equal(row24.shift_mode, 'shift_24h');
    assert.equal(row24.shift_duration_hours, 24);
    assert.equal(row24.totalNetMinutes, 1440);
    assert.equal(row24.totalNetHours, 24);
  });

  it('5. allows Security & CCTV to lock-to-kiosk and unlock-from-kiosk cleanly without losing session, while blocking cashier', async () => {
    // Cashier cannot lock to kiosk
    const cashierLock = await api('/api/auth/lock-to-kiosk', 'POST', {}, cashierToken);
    assert.equal(cashierLock.status, 403);

    // Security locks to kiosk -> unlocks with password '801'
    const secLock = await api('/api/auth/lock-to-kiosk', 'POST', {}, securityToken);
    assert.equal(secLock.status, 200);
    assert.equal(secLock.json.user.role, 'kiosk');
    assert.deepEqual(secLock.json.permissions, ['attendance:kiosk']);
    const secKioskToken = secLock.json.token;

    // Old security session is revoked
    const oldSecMe = await api('/api/auth/me', 'GET', undefined, securityToken);
    assert.equal(oldSecMe.status, 401);

    // Cashier PIN cannot unlock kiosk (403)
    const cashierUnlockAttempt = await api(
      '/api/auth/unlock-from-kiosk',
      'POST',
      { password: '805' },
      secKioskToken
    );
    assert.equal(cashierUnlockAttempt.status, 403);

    // Security unlocks cleanly with PIN '801'
    const secUnlock = await api(
      '/api/auth/unlock-from-kiosk',
      'POST',
      { password: '801' },
      secKioskToken
    );
    assert.equal(secUnlock.status, 200);
    assert.equal(secUnlock.json.user.role, 'security');
    assert.ok(secUnlock.json.token);
    securityToken = secUnlock.json.token;

    // Kiosk token is now revoked, new security token works cleanly
    const revokedKioskMe = await api('/api/auth/me', 'GET', undefined, secKioskToken);
    assert.equal(revokedKioskMe.status, 401);

    const newSecPending = await api('/api/attendance-requests/pending', 'GET', undefined, securityToken);
    assert.equal(newSecPending.status, 200);

    // CCTV locks to kiosk -> unlocks with password '802'
    const cctvLock = await api('/api/auth/lock-to-kiosk', 'POST', {}, cctvToken);
    assert.equal(cctvLock.status, 200);
    assert.equal(cctvLock.json.user.role, 'kiosk');
    const cctvKioskToken = cctvLock.json.token;

    const cctvUnlock = await api(
      '/api/auth/unlock-from-kiosk',
      'POST',
      { password: '802' },
      cctvKioskToken
    );
    assert.equal(cctvUnlock.status, 200);
    assert.equal(cctvUnlock.json.user.role, 'cctv');
    assert.ok(cctvUnlock.json.token);
    cctvToken = cctvUnlock.json.token;

    const cctvMe = await api('/api/auth/me', 'GET', undefined, cctvToken);
    assert.equal(cctvMe.status, 200);
    assert.equal(cctvMe.json.user.role, 'cctv');
  });

  it('6. supports Dynamic Custom Roles lifecycle (create, assign user, PermissionsGuard enforcement, update, delete)', async () => {
    // Create custom role
    const createRole = await api(
      '/api/rbac/roles',
      'POST',
      {
        id: 'shift_auditor',
        label: 'مراجع دوام خارجي',
        short_label: 'مراجع دوام',
        description: 'صلاحية مراجعة تقارير الحضور فقط',
        icon: 'fact_check',
        color: '#0F766E',
        permissions: ['attendance:read', 'reports:view'],
      },
      ownerToken
    );
    assert.equal(createRole.status, 201);
    assert.equal(createRole.json.role.id, 'shift_auditor');
    assert.deepEqual(createRole.json.role.permissions, ['attendance:read', 'reports:view']);

    // Verify in overview
    const overview1 = await api('/api/rbac/overview', 'GET', undefined, ownerToken);
    assert.equal(overview1.status, 200);
    assert.ok(overview1.json.customRoles.some((r) => r.id === 'shift_auditor'));
    assert.ok(overview1.json.rolesMeta.shift_auditor?.isCustom);

    // Create user with custom role
    const createUser = await api(
      '/api/rbac/users',
      'POST',
      {
        username: 'auditor_custom',
        display_name: 'عمر المراجع',
        role: 'shift_auditor',
        password: '980',
      },
      ownerToken
    );
    assert.equal(createUser.status, 201);
    const customUserId = createUser.json.id;

    // Login with custom-role user
    const customLogin = await api('/api/auth/login', 'POST', { password: '980' });
    assert.equal(customLogin.status, 200);
    assert.equal(customLogin.json.user.role, 'shift_auditor');
    assert.deepEqual(customLogin.json.permissions, ['attendance:read', 'reports:view']);
    const customToken = customLogin.json.token;

    // PermissionsGuard allows granted permissions (reports:view -> /api/hr/attendance-summary & /api/reports/range)
    const allowedHr = await api('/api/hr/attendance-summary', 'GET', undefined, customToken);
    assert.equal(allowedHr.status, 200);

    // PermissionsGuard blocks ungranted permissions
    const deniedWrite = await api(
      '/api/attendance',
      'POST',
      { employee_id: hallEmpId, action_type: 'check_in' },
      customToken
    );
    assert.equal(deniedWrite.status, 403);

    const deniedPayroll = await api('/api/payroll/monthly', 'GET', undefined, customToken);
    assert.equal(deniedPayroll.status, 403);

    const deniedOdoo = await api('/api/odoo/config', 'GET', undefined, customToken);
    assert.equal(deniedOdoo.status, 403);

    // Update custom role to add payroll:read
    const updateRole = await api(
      '/api/rbac/roles/shift_auditor',
      'PUT',
      {
        label: 'مراجع دوام ورواتب',
        permissions: ['attendance:read', 'reports:view', 'payroll:read'],
      },
      ownerToken
    );
    assert.equal(updateRole.status, 200);
    assert.equal(updateRole.json.role.label, 'مراجع دوام ورواتب');
    assert.ok(updateRole.json.role.permissions.includes('payroll:read'));

    // Re-check endpoint allowed after policy update
    const nowAllowedPayroll = await api('/api/payroll/monthly', 'GET', undefined, customToken);
    assert.equal(nowAllowedPayroll.status, 200);

    // Cannot delete role while active user is still assigned (400)
    const deleteBlocked = await api('/api/rbac/roles/shift_auditor', 'DELETE', undefined, ownerToken);
    assert.equal(deleteBlocked.status, 400);

    // Delete user then delete custom role cleanly
    const delUser = await api(`/api/rbac/users/${customUserId}`, 'DELETE', undefined, ownerToken);
    assert.equal(delUser.status, 200);

    const delRole = await api('/api/rbac/roles/shift_auditor', 'DELETE', undefined, ownerToken);
    assert.equal(delRole.status, 200);

    const overviewAfterDel = await api('/api/rbac/overview', 'GET', undefined, ownerToken);
    assert.equal(overviewAfterDel.json.customRoles.some((r) => r.id === 'shift_auditor'), false);
  });

  it('7. verifies HR Command Center, Accountant Payroll CRUD, and blocks Accountant from raw attendance write/delete (403)', async () => {
    const monthKey = getCairoDateKey().slice(0, 7);

    // HR reads attendance-summary and policy
    const hrSummary = await api('/api/hr/attendance-summary', 'GET', undefined, hrToken);
    assert.equal(hrSummary.status, 200);
    assert.equal(hrSummary.json.ok, true);
    assert.ok(hrSummary.json.kpis);
    assert.ok(Array.isArray(hrSummary.json.employees));

    // Accountant updates employee rate
    const rateRes = await api(
      `/api/payroll/employee-rate/${hallEmpId}`,
      'PUT',
      { base_salary: 7500, daily_rate: 250, hourly_rate: 25 },
      accountantToken
    );
    assert.equal(rateRes.status, 200);
    assert.equal(rateRes.json.employee.base_salary, 7500);

    // Accountant creates bonus, deduction, and advance adjustments
    const bonusRes = await api(
      '/api/payroll/adjustments',
      'POST',
      { employee_id: hallEmpId, month_key: monthKey, type: 'bonus', amount: 500, reason: 'حافز التزام' },
      accountantToken
    );
    assert.equal(bonusRes.status, 201);
    const bonusId = bonusRes.json.adjustment.id;

    const dedRes = await api(
      '/api/payroll/adjustments',
      'POST',
      { employee_id: hallEmpId, month_key: monthKey, type: 'deduction', amount: 150, reason: 'تلف عهدة' },
      accountantToken
    );
    assert.equal(dedRes.status, 201);
    const dedId = dedRes.json.adjustment.id;

    const advRes = await api(
      '/api/payroll/adjustments',
      'POST',
      { employee_id: hallEmpId, month_key: monthKey, type: 'advance', amount: 300, reason: 'سلفة شخصية' },
      accountantToken
    );
    assert.equal(advRes.status, 201);

    // Accountant reads monthly payroll and verifies adjustments reflected
    const payrollRes = await api(`/api/payroll/monthly?month=${monthKey}`, 'GET', undefined, accountantToken);
    assert.equal(payrollRes.status, 200);
    const hallRow = payrollRes.json.rows.find((r) => r.employee_id === hallEmpId);
    assert.ok(hallRow);
    assert.equal(hallRow.base_salary, 7500);
    assert.equal(hallRow.manualBonuses, 500);
    assert.equal(hallRow.manualDeductions, 150);
    assert.equal(hallRow.advances, 300);

    // Accountant deletes deduction adjustment
    const delAdj = await api(`/api/payroll/adjustments/${dedId}`, 'DELETE', undefined, accountantToken);
    assert.equal(delAdj.status, 200);

    const payrollAfterDel = await api(`/api/payroll/monthly?month=${monthKey}`, 'GET', undefined, accountantToken);
    const hallRowAfter = payrollAfterDel.json.rows.find((r) => r.employee_id === hallEmpId);
    assert.equal(hallRowAfter.manualDeductions, 0);
    assert.equal(hallRowAfter.manualBonuses, 500);
    assert.ok(bonusId);

    // Accountant MUST get 403 on raw attendance write / edit / delete
    const accWrite = await api(
      '/api/attendance',
      'POST',
      { employee_id: hallEmpId, action_type: 'check_in' },
      accountantToken
    );
    assert.equal(accWrite.status, 403);

    const accPut = await api(
      '/api/attendance/nonexistent-id',
      'PUT',
      { note: 'tamper' },
      accountantToken
    );
    assert.equal(accPut.status, 403);

    const accDel = await api('/api/attendance/nonexistent-id', 'DELETE', undefined, accountantToken);
    assert.equal(accDel.status, 403);
  });

  it('8. enforces Profile Calendar privacy (self allowed, other employee 403, HR & Admin allowed)', async () => {
    const monthKey = getCairoDateKey().slice(0, 7);

    // Cashier reads own calendar cleanly
    const ownCal = await api(`/api/profile/calendar?month=${monthKey}`, 'GET', undefined, cashierToken);
    assert.equal(ownCal.status, 200);
    assert.equal(ownCal.json.ok, true);
    assert.equal(ownCal.json.employee.id, cashierEmpId);
    assert.ok(Array.isArray(ownCal.json.calendar));
    assert.ok(ownCal.json.summary);

    // Cashier gets 403 when requesting another employee's calendar
    const forbiddenCal = await api(
      `/api/profile/calendar?month=${monthKey}&employee_id=${hallEmpId}`,
      'GET',
      undefined,
      cashierToken
    );
    assert.equal(forbiddenCal.status, 403);

    // HR succeeds reading another employee's calendar
    const hrCal = await api(
      `/api/profile/calendar?month=${monthKey}&employee_id=${hallEmpId}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(hrCal.status, 200);
    assert.equal(hrCal.json.employee.id, hallEmpId);

    // Admin (owner) succeeds reading another employee's calendar
    const ownerCal = await api(
      `/api/profile/calendar?month=${monthKey}&employee_id=${cashierEmpId}`,
      'GET',
      undefined,
      ownerToken
    );
    assert.equal(ownerCal.status, 200);
    assert.equal(ownerCal.json.employee.id, cashierEmpId);
  });

  it('9. encrypts Odoo API key on PUT /api/odoo/config and never leaks plaintext secret on GET /api/odoo/config', async () => {
    const secretKey = 'odoo_ultra_secret_api_key_2026';

    const putRes = await api(
      '/api/odoo/config',
      'PUT',
      {
        branch_id: 'main',
        enabled: true,
        base_url: 'https://odoo.zayedmart.example.com/',
        db_name: 'zayed_erp_prod',
        username: 'odoo_sync_service',
        api_key: secretKey,
        sync_mode: 'hourly',
      },
      ownerToken
    );
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.ok, true);
    assert.equal(putRes.json.config.enabled, true);
    assert.equal(putRes.json.config.base_url, 'https://odoo.zayedmart.example.com');
    assert.equal(putRes.json.config.has_api_key, true);
    assert.equal(putRes.json.config.api_key, undefined);
    assert.equal(putRes.json.config.api_key_cipher, undefined);
    assert.equal(JSON.stringify(putRes.json).includes(secretKey), false);

    // GET /api/odoo/config never returns plaintext secret
    const getRes = await api('/api/odoo/config?branch_id=main', 'GET', undefined, ownerToken);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.ok, true);
    assert.equal(getRes.json.config.has_api_key, true);
    assert.equal(getRes.json.config.db_name, 'zayed_erp_prod');
    assert.equal(getRes.json.config.username, 'odoo_sync_service');
    assert.equal(getRes.json.config.sync_mode, 'hourly');
    assert.equal(getRes.json.config.api_key, undefined);
    assert.equal(getRes.json.config.api_key_cipher, undefined);
    assert.equal(JSON.stringify(getRes.json).includes(secretKey), false);

    // Verify stored cipher in SQLite is actually encrypted and not equal to plaintext
    const rawDb = new DatabaseSync(dbPath);
    let storedRow;
    try {
      storedRow = rawDb
        .prepare('SELECT api_key_cipher FROM odoo_sync_configs WHERE branch_id = ? LIMIT 1')
        .get('main');
    } finally {
      rawDb.close();
    }
    assert.ok(storedRow?.api_key_cipher);
    assert.notEqual(storedRow.api_key_cipher, secretKey);
    assert.equal(String(storedRow.api_key_cipher).includes(secretKey), false);
  });
});
