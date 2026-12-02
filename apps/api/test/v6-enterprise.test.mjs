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
  getZonedParts,
  zonedWallTimeToUtcDate,
} = require('@zayed-mart/shared');

function shiftDateKeyDays(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getPreviousMonthRange(dateKey) {
  const [y, m] = dateKey.split('-').map(Number);
  const prevYear = m === 1 ? y - 1 : y;
  const prevMonth = m === 1 ? 12 : m - 1;
  const daysInPrevMonth = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const mm = String(prevMonth).padStart(2, '0');
  return {
    from: `${prevYear}-${mm}-01`,
    to: `${prevYear}-${mm}-${String(daysInPrevMonth).padStart(2, '0')}`,
    mid: `${prevYear}-${mm}-15`,
  };
}

describe('ZayedMart v6.0 Enterprise E2E (14 Roles, Editable Break, Grant Permission, Absences, HR Multi-Period & Roll-Call, Chef, Customer Service, Avatar Color)', () => {
  let nestApp;
  let baseUrl = '';
  let tempDir = '';
  let dbPath = '';

  let ownerToken = '';
  let managerToken = '';
  let supervisorToken = '';
  let hrToken = '';
  let securityToken = '';
  let cctvToken = '';
  let cashierToken = '';
  let chefToken = '';
  let csToken = '';

  let managerEmpId = '';
  let supervisorEmpId = '';
  let hrEmpId = '';
  let secEmpId = '';
  let cctvEmpId = '';
  let cashierEmpId = '';
  let hallEmpId = '';
  let chefEmpId = '';
  let csEmpId = '';
  let absenceEmpAId = '';
  let absenceEmpBId = '';
  let absenceEmpCId = '';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zayed-v6-e2e-'));
    dbPath = path.join(tempDir, 'test_zayed_v6.db');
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

  it('1. verifies 14 built-in roles (including chef & customer_service), authority RBAC permissions, and early new-month empty hint', async () => {
    const ownerLogin = await api('/api/auth/login', 'POST', { password: '123' });
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.json.user.role, 'owner');
    ownerToken = ownerLogin.json.token;

    // Provision all 6 authority roles + chef + customer_service + regular staff
    const specs = [
      { name: 'أحمد المدير', emp_code: '901', department: 'المدير', system_role: 'manager' },
      { name: 'خالد المشرف', emp_code: '902', department: 'إدارة وإشراف', system_role: 'supervisor' },
      { name: 'منى الموارد البشرية', emp_code: '903', department: 'موارد بشرية', system_role: 'hr' },
      { name: 'سامي الأمن', emp_code: '904', department: 'أمن وبوابة', system_role: 'security' },
      { name: 'عمرو الكاميرات', emp_code: '905', department: 'كاميرات', system_role: 'cctv' },
      { name: 'سارة كاشير', emp_code: '906', department: 'كاشير', system_role: 'cashier' },
      { name: 'ماجد منسق صالة', emp_code: '907', department: 'منسقي ممرات', system_role: 'hall' },
      { name: 'الشيف حسن', emp_code: '908', department: 'المطبخ والشيفات', system_role: 'chef' },
      { name: 'ريم خدمة العملاء', emp_code: '909', department: 'خدمة العملاء', system_role: 'customer_service' },
      { name: 'ياسين غياب أول', emp_code: '910', department: 'منسقي ممرات', system_role: 'hall' },
      { name: 'زياد غياب ثاني', emp_code: '911', department: 'كاشير', system_role: 'cashier' },
      { name: 'طارق غياب ثالث', emp_code: '912', department: 'منسقي ممرات', system_role: 'hall' },
    ];

    const createdIds = [];
    for (const spec of specs) {
      const res = await api('/api/employees', 'POST', spec, ownerToken);
      assert.equal(res.status, 201, `Failed creating ${spec.name}: ${JSON.stringify(res.json)}`);
      createdIds.push(res.json.employee.id);
    }
    [
      managerEmpId,
      supervisorEmpId,
      hrEmpId,
      secEmpId,
      cctvEmpId,
      cashierEmpId,
      hallEmpId,
      chefEmpId,
      csEmpId,
      absenceEmpAId,
      absenceEmpBId,
      absenceEmpCId,
    ] = createdIds;

    managerToken = (await api('/api/auth/login', 'POST', { password: '901' })).json.token;
    supervisorToken = (await api('/api/auth/login', 'POST', { password: '902' })).json.token;
    hrToken = (await api('/api/auth/login', 'POST', { password: '903' })).json.token;
    securityToken = (await api('/api/auth/login', 'POST', { password: '904' })).json.token;
    cctvToken = (await api('/api/auth/login', 'POST', { password: '905' })).json.token;
    cashierToken = (await api('/api/auth/login', 'POST', { password: '906' })).json.token;
    const chefLogin = await api('/api/auth/login', 'POST', { password: '908' });
    assert.equal(chefLogin.status, 200);
    assert.equal(chefLogin.json.user.role, 'chef');
    chefToken = chefLogin.json.token;

    const csLogin = await api('/api/auth/login', 'POST', { password: '909' });
    assert.equal(csLogin.status, 200);
    assert.equal(csLogin.json.user.role, 'customer_service');
    csToken = csLogin.json.token;

    assert.ok(
      managerToken &&
        supervisorToken &&
        hrToken &&
        securityToken &&
        cctvToken &&
        cashierToken &&
        chefToken &&
        csToken
    );

    // Verify 14 built-in roles in /api/settings/role-accounts
    const roleAccountsRes = await api('/api/settings/role-accounts', 'GET', undefined, ownerToken);
    assert.equal(roleAccountsRes.status, 200);
    assert.equal(roleAccountsRes.json.roles.length, 14);
    assert.ok(roleAccountsRes.json.roles.some((r) => r.id === 'chef'));
    assert.ok(roleAccountsRes.json.roles.some((r) => r.id === 'customer_service'));

    // Verify 14 built-in roles in /api/rbac/overview & check authority permissions
    const rbacOverview = await api('/api/rbac/overview', 'GET', undefined, ownerToken);
    assert.equal(rbacOverview.status, 200);
    const { rolesMeta, policies } = rbacOverview.json;

    const expectedBuiltInRoles = [
      'owner',
      'manager',
      'supervisor',
      'hr',
      'accountant',
      'cashier',
      'cctv',
      'security',
      'hall',
      'warehouse',
      'delivery',
      'customer_service',
      'chef',
      'kiosk',
    ];
    assert.equal(expectedBuiltInRoles.length, 14);
    for (const roleId of expectedBuiltInRoles) {
      assert.ok(rolesMeta[roleId], `Missing roleMeta for ${roleId}`);
    }

    // ALL 6 authority roles must have attendance:write, attendance:mark_absent, attendance:requests_approve
    for (const authRole of ['owner', 'manager', 'supervisor', 'hr', 'security', 'cctv']) {
      assert.ok(
        policies[authRole].includes('attendance:write'),
        `${authRole} must have attendance:write`
      );
      assert.ok(
        policies[authRole].includes('attendance:mark_absent'),
        `${authRole} must have attendance:mark_absent`
      );
      assert.ok(
        policies[authRole].includes('attendance:requests_approve'),
        `${authRole} must have attendance:requests_approve`
      );
    }

    // Chef & Customer Service permissions check (and non-authority boundary)
    assert.ok(policies.chef.includes('chef:read'));
    assert.ok(policies.chef.includes('chef:write'));
    assert.equal(policies.chef.includes('attendance:mark_absent'), false);
    assert.equal(policies.chef.includes('attendance:requests_approve'), false);

    assert.ok(policies.customer_service.includes('cs:read'));
    assert.ok(policies.customer_service.includes('cs:write'));
    assert.ok(policies.customer_service.includes('chef:read'));
    assert.equal(policies.customer_service.includes('chef:write'), false);
    assert.equal(policies.customer_service.includes('attendance:mark_absent'), false);

    // Check isNewMonthEmptyHint before any current-month shifts exist
    const todayKey = getCairoDateKey();
    const monthStart = `${todayKey.slice(0, 7)}-01`;
    const dayOfMonth = Number(todayKey.slice(8, 10) || '1');
    const emptyMonthSummary = await api(
      `/api/hr/attendance-summary?from=${monthStart}&to=${todayKey}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(emptyMonthSummary.status, 200);
    assert.equal(typeof emptyMonthSummary.json.periodSummary.isNewMonthEmptyHint, 'boolean');
    if (dayOfMonth <= 5) {
      assert.equal(emptyMonthSummary.json.periodSummary.isNewMonthEmptyHint, true);
    }
  });

  it('2. allows Security/HR to edit break duration on approve (15m -> 45m) and updates both attendance_requests & attendance_logs', async () => {
    // Check in cashier first via direct attendance so she can request a break
    const checkInRes = await api(
      '/api/attendance',
      'POST',
      { employee_id: cashierEmpId, action_type: 'check_in', note: 'بداية الوردية' },
      securityToken
    );
    assert.equal(checkInRes.status, 201);

    // Employee requests 15m break
    const breakReqRes = await api(
      '/api/attendance-requests',
      'POST',
      {
        request_type: 'break_start',
        requested_break_minutes: 15,
        break_reason: 'استراحة غداء',
      },
      cashierToken
    );
    assert.equal(breakReqRes.status, 201);
    const requestId = breakReqRes.json.request.id;
    assert.equal(breakReqRes.json.request.requested_break_minutes, 15);

    // Out-of-range approved_break_minutes rejected with 400
    const badApprove = await api(
      `/api/attendance-requests/${requestId}/approve`,
      'POST',
      { approved_break_minutes: 300 },
      securityToken
    );
    assert.equal(badApprove.status, 400);

    // Security approves with edited duration: 45 minutes
    const approveRes = await api(
      `/api/attendance-requests/${requestId}/approve`,
      'POST',
      {
        approved_break_minutes: 45,
        review_note: 'تمت الموافقة بمدة 45 دقيقة',
      },
      securityToken
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.json.ok, true);
    assert.equal(approveRes.json.original_break_minutes, 15);
    assert.equal(approveRes.json.approved_break_minutes, 45);
    assert.equal(approveRes.json.request.status, 'approved');
    assert.equal(approveRes.json.request.requested_break_minutes, 45);
    assert.ok(
      String(approveRes.json.request.break_reason || '').includes('15') &&
        String(approveRes.json.request.break_reason || '').includes('45'),
      'break_reason must carry the duration modification note'
    );
    assert.equal(approveRes.json.log.allowed_break_minutes, 45);

    // Verify directly in SQLite database
    const rawDb = new DatabaseSync(dbPath);
    let dbReq;
    let dbLog;
    try {
      dbReq = rawDb.prepare('SELECT * FROM attendance_requests WHERE id = ?').get(requestId);
      dbLog = rawDb
        .prepare('SELECT * FROM attendance_logs WHERE id = ?')
        .get(approveRes.json.log.id);
    } finally {
      rawDb.close();
    }
    assert.equal(dbReq.requested_break_minutes, 45);
    assert.ok(String(dbReq.break_reason || '').includes('تم تعديل المدة'));
    assert.equal(dbLog.allowed_break_minutes, 45);
    assert.ok(String(dbLog.break_reason || '').includes('تم تعديل المدة'));
  });

  it('3. creates BOTH an approved attendance_requests record and an official attendance_logs record via POST /api/attendance/grant-permission', async () => {
    // Non-authority role blocked (403)
    const deniedGrant = await api(
      '/api/attendance/grant-permission',
      'POST',
      { employee_id: hallEmpId, action_type: 'check_in' },
      cashierToken
    );
    assert.equal(deniedGrant.status, 403);

    // HR grants direct check_in permission to Hall employee
    const todayKey = getCairoDateKey();
    const grantIn = await api(
      '/api/attendance/grant-permission',
      'POST',
      {
        employee_id: hallEmpId,
        action_type: 'check_in',
        date_key: todayKey,
        time_hhmm: '08:05',
        note: 'إذن حضور متأخر بعذر من HR',
      },
      hrToken
    );
    assert.equal(grantIn.status, 201);
    assert.equal(grantIn.json.ok, true);
    assert.equal(grantIn.json.request.status, 'approved');
    assert.equal(grantIn.json.request.request_type, 'check_in');
    assert.equal(grantIn.json.request.resulting_log_id, grantIn.json.log.id);
    assert.equal(grantIn.json.log.source, 'direct_permission');
    assert.equal(grantIn.json.log.request_id, grantIn.json.request.id);

    // Security grants direct break_start permission with 25m duration
    const grantBreak = await api(
      '/api/attendance/grant-permission',
      'POST',
      {
        employee_id: hallEmpId,
        action_type: 'break_start',
        allowed_break_minutes: 25,
        break_reason: 'إذن صيدلية',
        note: 'بريك مباشر من الأمن',
      },
      securityToken
    );
    assert.equal(grantBreak.status, 201);
    assert.equal(grantBreak.json.request.status, 'approved');
    assert.equal(grantBreak.json.request.requested_break_minutes, 25);
    assert.equal(grantBreak.json.log.allowed_break_minutes, 25);
    assert.equal(grantBreak.json.log.source, 'direct_permission');

    // Verify both rows exist and are linked in SQLite
    const rawDb = new DatabaseSync(dbPath);
    let reqRow;
    let logRow;
    try {
      reqRow = rawDb
        .prepare('SELECT * FROM attendance_requests WHERE id = ?')
        .get(grantBreak.json.request.id);
      logRow = rawDb
        .prepare('SELECT * FROM attendance_logs WHERE id = ?')
        .get(grantBreak.json.log.id);
    } finally {
      rawDb.close();
    }
    assert.ok(reqRow && logRow);
    assert.equal(reqRow.status, 'approved');
    assert.equal(reqRow.resulting_log_id, logRow.id);
    assert.equal(logRow.request_id, reqRow.id);
    assert.equal(logRow.source, 'direct_permission');
  });

  it('4. supports explicit absence workflow (Security/CCTV/HR mark-absent, absences list, roll-call, HR summary, 409 if checked in, manual DELETE, and auto-cancel on check_in)', async () => {
    const todayKey = getCairoDateKey();

    // Non-authority role blocked (403)
    const deniedAbsent = await api(
      '/api/attendance/mark-absent',
      'POST',
      { employee_id: absenceEmpAId, absence_type: 'unexcused' },
      cashierToken
    );
    assert.equal(deniedAbsent.status, 403);

    // 4a. Security marks absenceEmpAId as unexcused
    const secAbsent = await api(
      '/api/attendance/mark-absent',
      'POST',
      {
        employee_id: absenceEmpAId,
        date_key: todayKey,
        absence_type: 'unexcused',
        reason: 'لم يحضر بدون إبلاغ',
      },
      securityToken
    );
    assert.equal(secAbsent.status, 201);
    assert.equal(secAbsent.json.absence.status, 'active');
    assert.equal(secAbsent.json.absence.absence_type, 'unexcused');
    const absAId = secAbsent.json.absence.id;

    // 4b. CCTV marks absenceEmpBId as excused
    const cctvAbsent = await api(
      '/api/attendance/mark-absent',
      'POST',
      {
        employee_id: absenceEmpBId,
        date_key: todayKey,
        absence_type: 'excused',
        reason: 'إذن غياب مسبق',
      },
      cctvToken
    );
    assert.equal(cctvAbsent.status, 201);
    const absBId = cctvAbsent.json.absence.id;

    // 4c. HR marks absenceEmpCId as sick
    const hrAbsent = await api(
      '/api/attendance/mark-absent',
      'POST',
      {
        employee_id: absenceEmpCId,
        date_key: todayKey,
        absence_type: 'sick',
        reason: 'إجازة مرضية',
      },
      hrToken
    );
    assert.equal(hrAbsent.status, 201);
    const absCId = hrAbsent.json.absence.id;

    // Visible in GET /api/attendance/absences
    const absList = await api(`/api/attendance/absences?date=${todayKey}`, 'GET', undefined, hrToken);
    assert.equal(absList.status, 200);
    assert.ok(absList.json.absences.some((a) => a.id === absAId));
    assert.ok(absList.json.absences.some((a) => a.id === absBId));
    assert.ok(absList.json.absences.some((a) => a.id === absCId));

    // Visible in GET /api/hr/roll-call
    const rollCall = await api(`/api/hr/roll-call?date=${todayKey}`, 'GET', undefined, hrToken);
    assert.equal(rollCall.status, 200);
    const rowA = rollCall.json.rows.find((r) => r.id === absenceEmpAId);
    const rowB = rollCall.json.rows.find((r) => r.id === absenceEmpBId);
    const rowC = rollCall.json.rows.find((r) => r.id === absenceEmpCId);
    assert.equal(rowA?.status, 'absent_marked');
    assert.equal(rowB?.status, 'excused');
    assert.equal(rowC?.status, 'excused');

    // Visible in GET /api/hr/attendance-summary
    const hrSummary = await api(
      `/api/hr/attendance-summary?from=${todayKey}&to=${todayKey}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(hrSummary.status, 200);
    const sumA = hrSummary.json.employees.find((e) => e.id === absenceEmpAId);
    const sumB = hrSummary.json.employees.find((e) => e.id === absenceEmpBId);
    assert.equal(sumA?.daysAbsent, 1);
    assert.equal(sumA?.explicitAbsenceCount, 1);
    assert.equal(sumB?.daysExcusedAbsence, 1);
    assert.equal(sumB?.daysAbsent, 0);

    // 409 Conflict if trying to mark an already checked-in employee absent (cashierEmpId checked in during test 2)
    const conflictAbsent = await api(
      '/api/attendance/mark-absent',
      'POST',
      { employee_id: cashierEmpId, date_key: todayKey, absence_type: 'unexcused' },
      hrToken
    );
    assert.equal(conflictAbsent.status, 409);

    // Manual cancel via DELETE /api/attendance/mark-absent/:id
    const delAbs = await api(`/api/attendance/mark-absent/${absBId}`, 'DELETE', undefined, hrToken);
    assert.equal(delAbs.status, 200);
    assert.equal(delAbs.json.ok, true);

    const absAfterDel = await api(
      `/api/attendance/absences?date=${todayKey}`,
      'GET',
      undefined,
      securityToken
    );
    assert.equal(absAfterDel.json.absences.some((a) => a.id === absBId), false);

    // Auto-cancel when absent employee performs check_in
    const lateArrivalCheckIn = await api(
      '/api/attendance',
      'POST',
      { employee_id: absenceEmpAId, action_type: 'check_in', note: 'حضر متأخراً' },
      securityToken
    );
    assert.equal(lateArrivalCheckIn.status, 201);

    const absAfterCheckIn = await api(
      `/api/attendance/absences?date=${todayKey}`,
      'GET',
      undefined,
      securityToken
    );
    assert.equal(absAfterCheckIn.json.absences.some((a) => a.id === absAId), false);

    // Verify in SQLite that absAId was auto-cancelled with cancelled_by_name = 'حضور فعلي'
    const rawDb = new DatabaseSync(dbPath);
    let absARow;
    try {
      absARow = rawDb.prepare('SELECT * FROM attendance_absences WHERE id = ?').get(absAId);
    } finally {
      rawDb.close();
    }
    assert.equal(absARow.status, 'cancelled');
    assert.equal(absARow.cancelled_by_name, 'حضور فعلي');
  });

  it('5. returns HR multi-period summary (Last Month 2026-11-01..2026-11-30, 6-Month cumulative with monthlyBreakdown >= 6, isNewMonthEmptyHint) & roll-call breakdown', async () => {
    const todayKey = getCairoDateKey();
    const prevMonth = getPreviousMonthRange(todayKey);

    // Seed a shift in Last Month (e.g. 2026-11-15) and another ~120 days earlier so 6-month cumulative has data
    const prevCheckIn = zonedWallTimeToUtcDate(prevMonth.mid, '08:00', DEFAULT_TIMEZONE);
    const prevCheckOut = zonedWallTimeToUtcDate(prevMonth.mid, '20:00', DEFAULT_TIMEZONE);
    const olderKey = shiftDateKeyDays(todayKey, -120);
    const olderCheckIn = zonedWallTimeToUtcDate(olderKey, '08:05', DEFAULT_TIMEZONE);
    const olderCheckOut = zonedWallTimeToUtcDate(olderKey, '20:15', DEFAULT_TIMEZONE);

    const rawDb = new DatabaseSync(dbPath);
    try {
      const insertShift = rawDb.prepare(
        `INSERT INTO attendance_shifts (
          id, branch_id, employee_id, employee_name, department, shift_date_key, shift_mode,
          scheduled_start, scheduled_end, scheduled_duration_minutes, check_in_at, check_out_at,
          status, punctuality_status, late_minutes, early_arrival_minutes, early_leave_minutes,
          overtime_minutes, total_break_minutes, net_worked_minutes, auto_closed, auto_close_reason,
          needs_hr_review, check_in_log_id, check_out_log_id, created_at, updated_at
        ) VALUES (?, 'main', ?, 'ماجد منسق صالة', 'منسقي ممرات', ?, 'standard', ?, ?, 720, ?, ?, 'closed', 'on_time', 0, 0, 0, 0, 0, 720, 0, '', 0, '', '', ?, ?)`
      );
      insertShift.run(
        crypto.randomUUID(),
        hallEmpId,
        prevMonth.mid,
        prevCheckIn.toISOString(),
        prevCheckOut.toISOString(),
        prevCheckIn.toISOString(),
        prevCheckOut.toISOString(),
        prevCheckIn.toISOString(),
        prevCheckOut.toISOString()
      );
      insertShift.run(
        crypto.randomUUID(),
        hallEmpId,
        olderKey,
        olderCheckIn.toISOString(),
        olderCheckOut.toISOString(),
        olderCheckIn.toISOString(),
        olderCheckOut.toISOString(),
        olderCheckIn.toISOString(),
        olderCheckOut.toISOString()
      );
    } finally {
      rawDb.close();
    }

    // Last Month query (2026-11-01..2026-11-30 when today is 2026-12-01)
    const lastMonthRes = await api(
      `/api/hr/attendance-summary?from=${prevMonth.from}&to=${prevMonth.to}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(lastMonthRes.status, 200);
    assert.equal(lastMonthRes.json.from, prevMonth.from);
    assert.equal(lastMonthRes.json.to, prevMonth.to);
    assert.equal(lastMonthRes.json.periodSummary.monthsCount, 1);
    assert.equal(lastMonthRes.json.periodSummary.isNewMonthEmptyHint, false);
    const hallLastMonth = lastMonthRes.json.employees.find((e) => e.id === hallEmpId);
    assert.ok(hallLastMonth);
    assert.ok(hallLastMonth.daysPresent >= 1);
    assert.ok(hallLastMonth.totalNetMinutes >= 720);

    // 6-Month cumulative (~180 days)
    const sixMonthsFrom = shiftDateKeyDays(todayKey, -180);
    const sixMonthsRes = await api(
      `/api/hr/attendance-summary?from=${sixMonthsFrom}&to=${todayKey}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(sixMonthsRes.status, 200);
    assert.ok(sixMonthsRes.json.periodSummary.monthsCount >= 6);
    const hallSixMonths = sixMonthsRes.json.employees.find((e) => e.id === hallEmpId);
    assert.ok(hallSixMonths);
    assert.ok(Array.isArray(hallSixMonths.monthlyBreakdown));
    assert.ok(
      hallSixMonths.monthlyBreakdown.length >= 6,
      `Expected >= 6 months in monthlyBreakdown, got ${hallSixMonths.monthlyBreakdown.length}`
    );
    assert.ok(hallSixMonths.totalNetMinutes >= 1440);

    // Current month now has shifts -> isNewMonthEmptyHint must be false
    const currentMonthStart = `${todayKey.slice(0, 7)}-01`;
    const currentMonthRes = await api(
      `/api/hr/attendance-summary?from=${currentMonthStart}&to=${todayKey}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(currentMonthRes.status, 200);
    assert.equal(currentMonthRes.json.periodSummary.isNewMonthEmptyHint, false);

    // Roll-call status breakdown (ensure we have checked_out, on_break, present/late, excused, absent_unmarked)
    const managerCheckIn = await api(
      '/api/attendance',
      'POST',
      { employee_id: managerEmpId, action_type: 'check_in' },
      ownerToken
    );
    assert.equal(managerCheckIn.status, 201);
    const managerCheckOut = await api(
      '/api/attendance',
      'POST',
      { employee_id: managerEmpId, action_type: 'check_out' },
      ownerToken
    );
    assert.equal(managerCheckOut.status, 201);

    const rollCall = await api(`/api/hr/roll-call?date=${todayKey}`, 'GET', undefined, hrToken);
    assert.equal(rollCall.status, 200);
    assert.equal(rollCall.json.ok, true);
    const { counts, rows } = rollCall.json;
    assert.equal(counts.total, rows.length);
    assert.ok(counts.onBreakCount >= 1); // cashier & hall are on break
    assert.ok(counts.checkedOutCount >= 1); // manager checked out
    assert.ok(counts.excusedCount >= 1); // absenceEmpCId is sick
    assert.ok(counts.absentCount >= 1); // unmarked employees
    assert.ok(counts.presentCount + counts.lateCount >= 1); // absenceEmpAId checked in
    assert.equal(
      counts.presentCount +
        counts.lateCount +
        counts.checkedOutCount +
        counts.onBreakCount +
        counts.absentCount +
        counts.excusedCount +
        counts.dayOffCount,
      counts.total
    );
  });

  it('6. supports Chef API (overview, prep-tasks CRUD, kitchen-logs CRUD, and request-ingredient inserting into shortages with category خامات المطبخ)', async () => {
    // Cashier blocked from Chef API (403)
    const deniedChef = await api('/api/chef/overview', 'GET', undefined, cashierToken);
    assert.equal(deniedChef.status, 403);

    // CS can read chef overview (chef:read) but cannot write (403)
    const csReadChef = await api('/api/chef/overview', 'GET', undefined, csToken);
    assert.equal(csReadChef.status, 200);
    const csWriteChef = await api(
      '/api/chef/prep-tasks',
      'POST',
      { item_name: 'صنف مرفوض' },
      csToken
    );
    assert.equal(csWriteChef.status, 403);

    // Create prep task
    const createTask = await api(
      '/api/chef/prep-tasks',
      'POST',
      {
        station: 'جزارة',
        item_name: 'تتبيل شاورما لحم',
        target_qty: 20,
        done_qty: 0,
        unit: 'كجم',
        priority: 'high',
        due_time: '14:00',
        assigned_to_name: 'مساعد الشيف',
        notes: 'تجهيز للويك إند',
      },
      chefToken
    );
    assert.equal(createTask.status, 201);
    assert.equal(createTask.json.task.status, 'pending');
    const taskId = createTask.json.task.id;

    // Update partial progress -> auto in_progress
    const patchPartial = await api(
      `/api/chef/prep-tasks/${taskId}`,
      'PATCH',
      { done_qty: 10 },
      chefToken
    );
    assert.equal(patchPartial.status, 200);
    assert.equal(patchPartial.json.task.status, 'in_progress');

    // Complete -> done
    const patchDone = await api(
      `/api/chef/prep-tasks/${taskId}`,
      'PATCH',
      { done_qty: 20, status: 'done' },
      chefToken
    );
    assert.equal(patchDone.status, 200);
    assert.equal(patchDone.json.task.status, 'done');

    // Create kitchen logs (waste + expiry)
    const createWasteLog = await api(
      '/api/chef/kitchen-logs',
      'POST',
      {
        log_type: 'waste',
        title: 'هالك خضار سلطة',
        item_name: 'خس كابوتشا',
        quantity: 2.5,
        unit: 'كجم',
        status: 'warning',
        notes: 'ذبلان نهاية اليوم',
      },
      chefToken
    );
    assert.equal(createWasteLog.status, 201);
    const wasteLogId = createWasteLog.json.log.id;

    const createExpiryLog = await api(
      '/api/chef/kitchen-logs',
      'POST',
      {
        log_type: 'expiry',
        title: 'قرب انتهاء صلاحية جبنة موتزاريلا',
        item_name: 'موتزاريلا مبشورة',
        quantity: 4,
        unit: 'كجم',
        expiry_date: '2026-12-03',
        status: 'critical',
      },
      chefToken
    );
    assert.equal(createExpiryLog.status, 201);
    const expiryLogId = createExpiryLog.json.log.id;

    // Overview stats reflect tasks & logs
    const overview = await api('/api/chef/overview', 'GET', undefined, chefToken);
    assert.equal(overview.status, 200);
    assert.equal(overview.json.ok, true);
    assert.ok(overview.json.prepTasks.some((t) => t.id === taskId));
    assert.ok(overview.json.kitchenLogs.some((l) => l.id === wasteLogId));
    assert.ok(overview.json.stats.wasteLogsToday >= 1);
    assert.ok(overview.json.stats.expiryAlertsToday >= 1);

    // Request ingredient -> creates row in shortages with category 'خامات المطبخ'
    const ingRes = await api(
      '/api/chef/request-ingredient',
      'POST',
      {
        item_name: 'كريمة طبخ ثقيلة',
        qty_needed: 12,
        unit: 'لتر',
        urgent: true,
        notes: 'مطلوب قبل وردية المساء',
      },
      chefToken
    );
    assert.equal(ingRes.status, 201);
    assert.equal(ingRes.json.ok, true);
    assert.equal(ingRes.json.shortage.category, 'خامات المطبخ');
    assert.equal(ingRes.json.shortage.urgency, 'out_of_stock');

    const rawDb = new DatabaseSync(dbPath);
    let shortageRow;
    try {
      shortageRow = rawDb
        .prepare('SELECT * FROM shortages WHERE id = ?')
        .get(ingRes.json.shortage.id);
    } finally {
      rawDb.close();
    }
    assert.ok(shortageRow);
    assert.equal(shortageRow.category, 'خامات المطبخ');
    assert.equal(shortageRow.item_name, 'كريمة طبخ ثقيلة');
    assert.equal(shortageRow.requested_qty, 12);

    // Delete kitchen log & prep task
    const delLog = await api(`/api/chef/kitchen-logs/${wasteLogId}`, 'DELETE', undefined, chefToken);
    assert.equal(delLog.status, 200);
    const delTask = await api(`/api/chef/prep-tasks/${taskId}`, 'DELETE', undefined, chefToken);
    assert.equal(delTask.status, 200);
    assert.ok(expiryLogId);
  });

  it('7. supports Customer Service API (tickets CRUD, route_to chef linking source_ticket_id, and chef done appending [جاهز من المطبخ])', async () => {
    // Cashier & Chef blocked from CS API (403)
    const deniedCashierCs = await api('/api/customer-service/tickets', 'GET', undefined, cashierToken);
    assert.equal(deniedCashierCs.status, 403);
    const deniedChefCs = await api('/api/customer-service/tickets', 'GET', undefined, chefToken);
    assert.equal(deniedChefCs.status, 403);

    // 7a. Create ticket routed directly to 'chef'
    const routedChefTicket = await api(
      '/api/customer-service/tickets',
      'POST',
      {
        category: 'special_order',
        priority: 'urgent',
        customer_name: 'أستاذ محمود',
        customer_phone: '01012345678',
        invoice_ref: 'INV-8841',
        department_target: 'مخبز وحلواني',
        summary: 'تورتة شوكولاتة مخصوص مقاس 30',
        details: 'كتابة اسم يوسف على التورتة',
        route_to: 'chef',
      },
      csToken
    );
    assert.equal(routedChefTicket.status, 201);
    const ticketId = routedChefTicket.json.ticket.id;
    assert.equal(routedChefTicket.json.ticket.routed_to, 'chef');
    assert.ok(routedChefTicket.json.ticket.routed_ref_id);
    const linkedTaskId = routedChefTicket.json.ticket.routed_ref_id;

    // Verify linked chef_prep_tasks row has source_ticket_id === ticketId
    const chefOverview = await api('/api/chef/overview', 'GET', undefined, chefToken);
    assert.equal(chefOverview.status, 200);
    const linkedTask = chefOverview.json.prepTasks.find((t) => t.id === linkedTaskId);
    assert.ok(linkedTask, 'Linked chef_prep_task must exist');
    assert.equal(linkedTask.source_ticket_id, ticketId);
    assert.ok(chefOverview.json.customOrders.some((t) => t.id === linkedTaskId));

    // Chef marks linked prep task as 'done' -> CS ticket gets '[جاهز من المطبخ]' appended to resolution_note!
    const markChefDone = await api(
      `/api/chef/prep-tasks/${linkedTaskId}`,
      'PATCH',
      { status: 'done', done_qty: 1 },
      chefToken
    );
    assert.equal(markChefDone.status, 200);
    assert.equal(markChefDone.json.task.status, 'done');

    const ticketsAfterChefDone = await api('/api/customer-service/tickets', 'GET', undefined, csToken);
    assert.equal(ticketsAfterChefDone.status, 200);
    const updatedTicket = ticketsAfterChefDone.json.tickets.find((t) => t.id === ticketId);
    assert.ok(updatedTicket);
    assert.ok(
      String(updatedTicket.resolution_note || '').includes('[جاهز من المطبخ]'),
      `Expected [جاهز من المطبخ] in resolution_note, got: "${updatedTicket.resolution_note}"`
    );

    // CS updates ticket status to resolved
    const resolveTicket = await api(
      `/api/customer-service/tickets/${ticketId}`,
      'PATCH',
      { status: 'resolved', resolution_note: `${updatedTicket.resolution_note} - تم التسليم للعميل` },
      csToken
    );
    assert.equal(resolveTicket.status, 200);
    assert.equal(resolveTicket.json.ticket.status, 'resolved');
    assert.ok(resolveTicket.json.ticket.resolved_at);

    // 7b. Create ticket -> PATCH with route_to: 'shortages' -> DELETE temp ticket
    const tempTicket = await api(
      '/api/customer-service/tickets',
      'POST',
      {
        category: 'inquiry',
        priority: 'normal',
        customer_name: 'عميل استفسار',
        summary: 'لبن خالي اللاكتوز 1 لتر',
      },
      csToken
    );
    assert.equal(tempTicket.status, 201);
    const tempId = tempTicket.json.ticket.id;

    const escalateShortage = await api(
      `/api/customer-service/tickets/${tempId}`,
      'PATCH',
      { status: 'in_progress', route_to: 'shortages' },
      csToken
    );
    assert.equal(escalateShortage.status, 200);
    assert.equal(escalateShortage.json.ticket.routed_to, 'shortages');
    assert.ok(escalateShortage.json.ticket.routed_ref_id);

    const delTicket = await api(`/api/customer-service/tickets/${tempId}`, 'DELETE', undefined, csToken);
    assert.equal(delTicket.status, 200);
  });

  it('8. persists employee avatar_color updates via PUT /api/employees/:id across DB, bootstrap, and HR roll-call', async () => {
    const newColor = '#E11D48';
    const updateRes = await api(
      `/api/employees/${chefEmpId}`,
      'PUT',
      { avatar_color: newColor },
      ownerToken
    );
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.ok, true);
    assert.equal(updateRes.json.employee.avatar_color, newColor);

    // Verify in SQLite
    const rawDb = new DatabaseSync(dbPath);
    let empRow;
    try {
      empRow = rawDb.prepare('SELECT avatar_color FROM employees WHERE id = ?').get(chefEmpId);
    } finally {
      rawDb.close();
    }
    assert.equal(empRow.avatar_color, newColor);

    // Verify in bootstrap & HR roll-call
    const bootRes = await api('/api/bootstrap', 'GET', undefined, ownerToken);
    assert.equal(bootRes.status, 200);
    const bootEmp = bootRes.json.employees.find((e) => e.id === chefEmpId);
    assert.equal(bootEmp?.avatar_color, newColor);

    const rollCallRes = await api('/api/hr/roll-call', 'GET', undefined, hrToken);
    assert.equal(rollCallRes.status, 200);
    const rollEmp = rollCallRes.json.rows.find((r) => r.id === chefEmpId);
    assert.equal(rollEmp?.avatar_color, newColor);
  });

  it('9. allows ALL non-kiosk roles & users (including custom roles) to access /api/attendance-requests/mine while blocking kiosk (403)', async () => {
    const roleTokens = [
      ['owner', ownerToken],
      ['manager', managerToken],
      ['supervisor', supervisorToken],
      ['hr', hrToken],
      ['security', securityToken],
      ['cctv', cctvToken],
      ['cashier', cashierToken],
      ['chef', chefToken],
      ['customer_service', csToken],
    ];
    for (const [roleName, token] of roleTokens) {
      const mineRes = await api('/api/attendance-requests/mine', 'GET', undefined, token);
      assert.equal(mineRes.status, 200, `${roleName} must be allowed on /api/attendance-requests/mine`);
      assert.equal(mineRes.json.ok, true);
    }

    // Create custom role WITHOUT attendance:self_request permission and verify user can STILL access حضوري
    const customRoleRes = await api(
      '/api/rbac/roles',
      'POST',
      {
        id: 'qc_v6_role',
        label: 'مراقب جودة',
        short_label: 'جودة',
        description: 'دور مخصص للتحقق من فتح حضوري لجميع الأدوار',
        icon: 'badge',
        color: '#0F766E',
        permissions: ['shortages:read', 'notes:read'],
      },
      ownerToken
    );
    assert.equal(customRoleRes.status, 201);

    const customUserRes = await api(
      '/api/rbac/users',
      'POST',
      {
        username: 'qc_user_v6',
        password: '456',
        display_name: 'مراقب جودة 6',
        role: 'qc_v6_role',
      },
      ownerToken
    );
    assert.equal(customUserRes.status, 201);
    const customLogin = await api('/api/auth/login', 'POST', {
      username: 'qc_user_v6',
      password: '456',
    });
    assert.equal(customLogin.status, 200);
    const customMine = await api(
      '/api/attendance-requests/mine',
      'GET',
      undefined,
      customLogin.json.token
    );
    assert.equal(customMine.status, 200);
    assert.equal(customMine.json.ok, true);

    // Kiosk terminal stays blocked from personal self-request page
    const kioskLock = await api('/api/auth/lock-to-kiosk', 'POST', {}, securityToken);
    assert.equal(kioskLock.status, 200);
    const kioskMine = await api(
      '/api/attendance-requests/mine',
      'GET',
      undefined,
      kioskLock.json.token
    );
    assert.equal(kioskMine.status, 403);
  });

  it('10. counts only active non-auto-closed pending logs for CCTV and clears carry-over logs via verify-all log_ids', async () => {
    const todayKey = getCairoDateKey();
    const yestKey = shiftDateKeyDays(todayKey, -1);

    const carryEmpRes = await api(
      '/api/employees',
      'POST',
      {
        name: 'موظف شيفت ليلي كاميرا',
        emp_code: '998',
        department: 'منسقي ممرات',
        shift_mode: 'shift_24h',
        shift_start: '22:00',
        shift_end: '22:00',
        shift_duration_hours: 24,
      },
      ownerToken
    );
    assert.equal(carryEmpRes.status, 201);
    const carryEmpId = carryEmpRes.json.employee.id;

    // HR records a check_in on yesterday date_key (24h shift starting yesterday, pending CCTV)
    const carryIn = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: carryEmpId,
        action_type: 'check_in',
        timestamp: zonedWallTimeToUtcDate(yestKey, '22:00', DEFAULT_TIMEZONE).toISOString(),
        confirm_by_cctv: false,
      },
      hrToken
    );
    assert.equal(carryIn.status, 201);
    const carryLogId = carryIn.json.log.id;

    // Fetch bootstrap as CCTV -> carryLogId is included in unverified logs
    const bootBefore = await api('/api/bootstrap', 'GET', undefined, cctvToken);
    assert.equal(bootBefore.status, 200);
    const hasCarry = bootBefore.json.attendanceLogs.some((l) => l.id === carryLogId);
    assert.equal(hasCarry, true);
    assert.ok(bootBefore.json.summary.unverifiedAttendanceCount >= 1);

    // Clicking "اعتماد الكل" passes date_key + pending log_ids and clears ALL pending logs including carry-over!
    const pendingIds = bootBefore.json.attendanceLogs
      .filter((l) => l.cctv_status === 'pending' && Number(l.auto_closed) !== 1)
      .map((l) => l.id);
    const verifyAllRes = await api(
      '/api/attendance/verify-all',
      'POST',
      { date_key: todayKey, log_ids: pendingIds },
      cctvToken
    );
    assert.equal(verifyAllRes.status, 200);
    assert.ok(verifyAllRes.json.count >= 1);

    const bootAfter = await api('/api/bootstrap', 'GET', undefined, cctvToken);
    assert.equal(bootAfter.status, 200);
    assert.equal(bootAfter.json.summary.unverifiedAttendanceCount, 0);
    assert.equal(bootAfter.json.summary.unverifiedEmployeeCount, 0);
  });

  it('11. supports 2nd/Extra Shift same-day self-request after check-out, creates independent shift with late=0, and keeps Kiosk lock intact', async () => {
    const todayKey = getCairoDateKey();
    const nowMs = Date.now();
    const todayStartMs = zonedWallTimeToUtcDate(todayKey, '00:00', DEFAULT_TIMEZONE).getTime();
    const morningInIso = new Date(Math.max(todayStartMs + 60_000, nowMs - 3 * 3600_000)).toISOString();
    const morningOutIso = new Date(Math.max(todayStartMs + 120_000, nowMs - 5 * 60_000)).toISOString();

    // 1) Shift 1 (check-in then check-out strictly before now) for Customer Service employee
    const morningIn = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: csEmpId,
        action_type: 'check_in',
        timestamp: morningInIso,
      },
      managerToken
    );
    assert.equal(morningIn.status, 201);
    const shift1Id = morningIn.json.log.shift_id;

    const morningOut = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: csEmpId,
        action_type: 'check_out',
        timestamp: morningOutIso,
      },
      managerToken
    );
    assert.equal(morningOut.status, 201);

    // 2) Kiosk/direct check-in WITHOUT extra_shift stays locked (protecting accidental tap)
    const blockedNoFlag = await api(
      '/api/attendance',
      'POST',
      { employee_id: csEmpId, action_type: 'check_in' },
      managerToken
    );
    assert.equal(blockedNoFlag.status, 400);

    // 3) In حضوري (/api/attendance-requests/mine), canRequestExtraShift is true
    const mineAfterOut = await api('/api/attendance-requests/mine', 'GET', undefined, csToken);
    assert.equal(mineAfterOut.status, 200);
    assert.equal(mineAfterOut.json.shiftState.canRequestExtraShift, true);
    assert.ok(mineAfterOut.json.shiftState.completedShiftsTodayCount >= 1);

    // 4) Employee sends 2nd-shift check-in request with is_extra_shift: true
    const extraReq = await api(
      '/api/attendance-requests',
      'POST',
      {
        request_type: 'check_in',
        is_extra_shift: true,
        employee_note: 'شفت ثاني / مسائي',
      },
      csToken
    );
    assert.equal(extraReq.status, 201, `Extra shift request failed: ${JSON.stringify(extraReq.json)}`);
    assert.ok(
      String(extraReq.json.request.employee_note || '').includes('[شفت إضافي]') ||
        String(extraReq.json.request.employee_note || '').includes('[شفت ثاني]')
    );
    const extraReqId = extraReq.json.request.id;

    // 5) Authority approves the 2nd-shift request (using submitted timestamp)
    const approveExtra = await api(
      `/api/attendance-requests/${extraReqId}/approve`,
      'POST',
      {},
      cctvToken
    );
    assert.equal(approveExtra.status, 200, `Approve failed: ${JSON.stringify(approveExtra.json)}`);
    assert.equal(approveExtra.json.log.action_type, 'check_in');
    assert.equal(approveExtra.json.log.late_minutes, 0);
    const shift2Id = approveExtra.json.log.shift_id;
    assert.ok(shift2Id && shift2Id !== shift1Id, 'Shift 2 must have its own independent shift_id');

    // 6) Verify Shift 1 & Shift 2 both exist cleanly in SQLite (Shift 1 closed, Shift 2 open with 0 late)
    const rawDb = new DatabaseSync(dbPath);
    let shiftRows = [];
    try {
      shiftRows = rawDb
        .prepare('SELECT * FROM attendance_shifts WHERE employee_id = ? ORDER BY created_at ASC')
        .all(csEmpId);
    } finally {
      rawDb.close();
    }
    assert.equal(shiftRows.length, 2);
    const s1 = shiftRows.find((s) => s.id === shift1Id);
    const s2 = shiftRows.find((s) => s.id === shift2Id);
    assert.equal(s1.status, 'closed');
    assert.equal(s2.status, 'open');
    assert.equal(s2.late_minutes, 0);
    assert.equal(s2.punctuality_status, 'on_time');

    // 7) Bootstrap reflects Shift 2 as currently present (not stuck on Shift 1 checkOutTime)
    const bootShift2 = await api('/api/bootstrap', 'GET', undefined, ownerToken);
    assert.equal(bootShift2.status, 200);
    const csBoot = bootShift2.json.employees.find((e) => e.id === csEmpId);
    assert.equal(csBoot.currentStatus, 'present');
    assert.equal(csBoot.checkOutTime, null);
    assert.equal(csBoot.lateMinutes, 0);

    // 8) Employee can request & end break + check out cleanly in Shift 2
    const breakReq2 = await api(
      '/api/attendance-requests',
      'POST',
      { request_type: 'break_start', requested_break_minutes: 15, break_reason: 'استراحة مسائية' },
      csToken
    );
    assert.equal(breakReq2.status, 201);
    const approveBreak2 = await api(
      `/api/attendance-requests/${breakReq2.json.request.id}/approve`,
      'POST',
      {},
      hrToken
    );
    assert.equal(approveBreak2.status, 200);
  });

  it('12. supports reopen_new_shift (independent day-shift, old shift immutable, daily payroll x2) vs extra_shift (overtime) end-to-end', async () => {
    const todayKey = getCairoDateKey();
    const monthKey = todayKey.slice(0, 7);

    // Create a fresh cashier employee (code 915) and assign daily_rate = 250
    const createEmpRes = await api(
      '/api/employees',
      'POST',
      {
        name: 'سامي دوام يومي',
        emp_code: '915',
        department: 'كاشير',
        shift_start: '08:00',
        shift_end: '16:00',
        shift_mode: 'standard',
        shift_duration_hours: 8,
      },
      ownerToken
    );
    assert.equal(createEmpRes.status, 201, `Create employee failed: ${JSON.stringify(createEmpRes.json)}`);
    const samiEmpId = createEmpRes.json.employee.id;

    const rateRes = await api(
      `/api/payroll/employee-rate/${samiEmpId}`,
      'PUT',
      { daily_rate: 250 },
      ownerToken
    );
    assert.equal(rateRes.status, 200, `Rate update failed: ${JSON.stringify(rateRes.json)}`);

    // Login as the new employee using synced emp_code
    const samiLogin = await api('/api/auth/login', 'POST', {
      password: '915',
    });
    assert.equal(samiLogin.status, 200, `Login failed: ${JSON.stringify(samiLogin.json)}`);
    const samiToken = samiLogin.json.token;

    // 1) Shift 1 (00:05 -> 00:35 Cairo)
    const s1In = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: samiEmpId,
        action_type: 'check_in',
        timestamp: zonedWallTimeToUtcDate(todayKey, '00:05', DEFAULT_TIMEZONE).toISOString(),
      },
      managerToken
    );
    assert.equal(s1In.status, 201);
    const s1Id = s1In.json.log.shift_id;

    const s1Out = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: samiEmpId,
        action_type: 'check_out',
        timestamp: zonedWallTimeToUtcDate(todayKey, '00:35', DEFAULT_TIMEZONE).toISOString(),
      },
      managerToken
    );
    assert.equal(s1Out.status, 201);

    // 2) Employee requests REOPEN / NEW SHIFT ("إعادة فتح - شفت/يوم جديد")
    const reopenReq = await api(
      '/api/attendance-requests',
      'POST',
      {
        request_type: 'check_in',
        check_in_mode: 'reopen_new_shift',
        employee_note: 'شفت عادي جديد بعد شفت سابق',
      },
      samiToken
    );
    assert.equal(reopenReq.status, 201, `Reopen req failed: ${JSON.stringify(reopenReq.json)}`);
    assert.ok(String(reopenReq.json.request.employee_note || '').includes('[إعادة فتح - شفت جديد]'));

    const approveReopen = await api(
      `/api/attendance-requests/${reopenReq.json.request.id}/approve`,
      'POST',
      { adjusted_time_hhmm: '00:40' },
      cctvToken
    );
    assert.equal(approveReopen.status, 200, `Approve reopen failed: ${JSON.stringify(approveReopen.json)}`);
    assert.equal(approveReopen.json.log.late_minutes, 0);
    const s2Id = approveReopen.json.log.shift_id;
    assert.ok(s2Id && s2Id !== s1Id, 'Reopen new shift must create a brand new shift row');

    // Check out Shift 2 at 01:10 Cairo (30 min)
    const s2Out = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: samiEmpId,
        action_type: 'check_out',
        timestamp: zonedWallTimeToUtcDate(todayKey, '01:10', DEFAULT_TIMEZONE).toISOString(),
      },
      managerToken
    );
    assert.equal(s2Out.status, 201);

    // 3) Employee requests EXTRA SHIFT ("حضور إضافي / أوفر تايم")
    const otReq = await api(
      '/api/attendance-requests',
      'POST',
      {
        request_type: 'check_in',
        check_in_mode: 'extra_shift',
        employee_note: 'عمل إضافي جرد ليلي',
      },
      samiToken
    );
    assert.equal(otReq.status, 201);
    assert.ok(String(otReq.json.request.employee_note || '').includes('[شفت إضافي]'));

    const approveOt = await api(
      `/api/attendance-requests/${otReq.json.request.id}/approve`,
      'POST',
      { adjusted_time_hhmm: '01:15' },
      hrToken
    );
    assert.equal(approveOt.status, 200);
    assert.equal(approveOt.json.log.late_minutes, 0);
    const s3Id = approveOt.json.log.shift_id;
    assert.ok(s3Id && s3Id !== s1Id && s3Id !== s2Id);

    const s3Out = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: samiEmpId,
        action_type: 'check_out',
        timestamp: zonedWallTimeToUtcDate(todayKey, '03:15', DEFAULT_TIMEZONE).toISOString(),
      },
      managerToken
    );
    assert.equal(s3Out.status, 201);

    // 4) Direct Security/Manager POST /api/attendance with check_in_mode: 'reopen_new_shift' keeps old shifts closed
    const directReopen = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: samiEmpId,
        action_type: 'check_in',
        check_in_mode: 'reopen_new_shift',
        timestamp: zonedWallTimeToUtcDate(todayKey, '03:20', DEFAULT_TIMEZONE).toISOString(),
      },
      managerToken
    );
    assert.equal(directReopen.status, 201);
    const s4Id = directReopen.json.log.shift_id;
    assert.ok(s4Id && s4Id !== s1Id && s4Id !== s2Id && s4Id !== s3Id);

    // Verify all 4 shift rows in SQLite: s1..s3 stayed permanently closed, s4 is new open
    const rawDb = new DatabaseSync(dbPath);
    let rows = [];
    try {
      rows = rawDb
        .prepare('SELECT * FROM attendance_shifts WHERE employee_id = ? ORDER BY created_at ASC')
        .all(samiEmpId);
    } finally {
      rawDb.close();
    }
    assert.equal(rows.length, 4);
    const row1 = rows.find((r) => r.id === s1Id);
    const row2 = rows.find((r) => r.id === s2Id);
    const row3 = rows.find((r) => r.id === s3Id);
    const row4 = rows.find((r) => r.id === s4Id);
    assert.equal(row1.status, 'closed');
    assert.equal(row2.status, 'closed');
    assert.equal(row2.shift_mode, 'reopen_new_shift');
    assert.equal(row2.late_minutes, 0);
    assert.equal(row3.status, 'closed');
    assert.equal(row3.shift_mode, 'extra_shift');
    assert.equal(row3.late_minutes, 0);
    assert.equal(row3.overtime_minutes, 120);
    assert.equal(row4.status, 'open');
    assert.equal(row4.shift_mode, 'reopen_new_shift');
    assert.equal(row4.late_minutes, 0);

    // 5) Check HR attendance-summary & Accountant Payroll math:
    // s1 (standard) + s2 (reopen_new_shift) + s4 (reopen_new_shift) = 3 countedShiftDays
    // s3 (extra_shift) adds 120m (2h) overtime without incrementing countedShiftDays!
    const hrRes = await api(
      `/api/hr/attendance-summary?from=${todayKey}&to=${todayKey}`,
      'GET',
      undefined,
      hrToken
    );
    assert.equal(hrRes.status, 200);
    const samiHr = hrRes.json.employees.find((e) => e.id === samiEmpId);
    assert.equal(samiHr.daysPresent, 1);
    assert.equal(samiHr.totalShifts, 4);
    assert.equal(samiHr.countedShiftDays, 3);
    assert.equal(samiHr.reopenNewShiftsCount, 2);
    assert.equal(samiHr.extraShiftsCount, 1);
    assert.ok(samiHr.totalOvertimeMinutes >= 120);

    const payrollRes = await api(
      `/api/payroll/monthly?month=${monthKey}`,
      'GET',
      undefined,
      ownerToken
    );
    assert.equal(payrollRes.status, 200);
    const samiPay = payrollRes.json.rows.find((r) => r.employee_id === samiEmpId);
    assert.equal(samiPay.daysPresent, 1);
    assert.equal(samiPay.countedShiftDays, 3);
    // Daily rate 250 * 3 countedShiftDays = 750 basePay!
    assert.equal(samiPay.basePay, 750);
    assert.ok(samiPay.overtimeHours >= 2);
  });

  it('13. sweepOverdueOpenShifts never auto-closes a shift that already has a manual check_out and never inserts duplicate auto_checkout logs', async () => {
    const yestKey = shiftDateKeyDays(getCairoDateKey(), -1);
    const schedStartIso = zonedWallTimeToUtcDate(yestKey, '08:00', DEFAULT_TIMEZONE).toISOString();
    const schedEndIso = zonedWallTimeToUtcDate(yestKey, '16:00', DEFAULT_TIMEZONE).toISOString();
    const manualOutIso = zonedWallTimeToUtcDate(yestKey, '15:50', DEFAULT_TIMEZONE).toISOString();

    const staleShiftId = crypto.randomUUID();
    const staleCheckInId = crypto.randomUUID();
    const staleManualOutId = crypto.randomUUID();
    const forgottenShiftId = crypto.randomUUID();
    const forgottenCheckInId = crypto.randomUUID();

    const rawDb = new DatabaseSync(dbPath);
    try {
      const insShift = rawDb.prepare(
        `INSERT INTO attendance_shifts (
          id, branch_id, employee_id, employee_name, department, shift_date_key, shift_mode,
          scheduled_start, scheduled_end, scheduled_duration_minutes, check_in_at, check_out_at,
          status, punctuality_status, late_minutes, early_arrival_minutes, early_leave_minutes,
          overtime_minutes, total_break_minutes, net_worked_minutes, auto_closed, auto_close_reason,
          needs_hr_review, check_in_log_id, check_out_log_id, created_at, updated_at
        ) VALUES (?, 'main', ?, ?, 'منسقي ممرات', ?, 'standard', ?, ?, 480, ?, '', 'open', 'on_time', 0, 0, 0, 0, 0, 0, 0, '', 0, ?, '', ?, ?)`
      );
      const insLog = rawDb.prepare(
        `INSERT INTO attendance_logs (
          id, employee_id, employee_name, department, action_type, timestamp, date_key, shift_date_key,
          late_minutes, allowed_break_minutes, break_duration_minutes, break_reason,
          note, proof_url, recorded_by, verified_by_cctv, verified_at,
          verified_by, cctv_status, cctv_observed_time, cctv_note,
          branch_id, shift_id, source, request_id, auto_closed, synced
        ) VALUES (?, ?, ?, 'منسقي ممرات', ?, ?, ?, ?, 0, 0, 0, '', '', '', ?, 1, ?, ?, 'confirmed', '', '', 'main', ?, 'direct', '', 0, 1)`
      );

      // Case A: Stale 'open' overdue shift on absenceEmpBId that ALREADY has a manual check_out log
      insLog.run(staleCheckInId, absenceEmpBId, 'زياد غياب ثاني', 'check_in', schedStartIso, yestKey, yestKey, 'الأمن', schedStartIso, 'الأمن', staleShiftId);
      insLog.run(staleManualOutId, absenceEmpBId, 'زياد غياب ثاني', 'check_out', manualOutIso, yestKey, yestKey, 'زايد (الأدمن)', manualOutIso, 'زايد (الأدمن)', staleShiftId);
      insShift.run(staleShiftId, absenceEmpBId, 'زياد غياب ثاني', yestKey, schedStartIso, schedEndIso, schedStartIso, staleCheckInId, schedStartIso, schedStartIso);

      // Case B: Truly forgotten overdue 'open' shift on absenceEmpCId with NO check_out log
      insLog.run(forgottenCheckInId, absenceEmpCId, 'طارق غياب ثالث', 'check_in', schedStartIso, yestKey, yestKey, 'الأمن', schedStartIso, 'الأمن', forgottenShiftId);
      insShift.run(forgottenShiftId, absenceEmpCId, 'طارق غياب ثالث', yestKey, schedStartIso, schedEndIso, schedStartIso, forgottenCheckInId, schedStartIso, schedStartIso);
    } finally {
      rawDb.close();
    }

    // Call sweep twice (should auto-close Case B once and reconcile Case A to 'closed' with 0 auto_closed logs)
    const sweep1 = await api('/api/attendance/sweep-auto-checkout', 'POST', { branch_id: 'main' }, hrToken);
    assert.equal(sweep1.status, 200);
    const sweep2 = await api('/api/attendance/sweep-auto-checkout', 'POST', { branch_id: 'main' }, hrToken);
    assert.equal(sweep2.status, 200);
    assert.equal(sweep2.json.closedShiftIds.includes(forgottenShiftId), false);

    const verifyDb = new DatabaseSync(dbPath);
    let staleShift;
    let forgottenShift;
    let staleAutoLogs = [];
    let forgottenAutoLogs = [];
    try {
      staleShift = verifyDb.prepare('SELECT * FROM attendance_shifts WHERE id = ?').get(staleShiftId);
      forgottenShift = verifyDb.prepare('SELECT * FROM attendance_shifts WHERE id = ?').get(forgottenShiftId);
      staleAutoLogs = verifyDb
        .prepare("SELECT * FROM attendance_logs WHERE shift_id = ? AND action_type = 'check_out' AND auto_closed = 1")
        .all(staleShiftId);
      forgottenAutoLogs = verifyDb
        .prepare("SELECT * FROM attendance_logs WHERE shift_id = ? AND action_type = 'check_out' AND auto_closed = 1")
        .all(forgottenShiftId);
    } finally {
      verifyDb.close();
    }

    assert.equal(staleShift.status, 'closed');
    assert.equal(staleShift.auto_closed, 0);
    assert.equal(staleShift.needs_hr_review, 0);
    assert.equal(staleShift.check_out_log_id, staleManualOutId);
    assert.equal(staleAutoLogs.length, 0);

    assert.equal(forgottenShift.status, 'auto_closed');
    assert.equal(forgottenShift.auto_closed, 1);
    assert.equal(forgottenAutoLogs.length, 1);
  });

  it('14. persists 10h cross-day shift (18:00 -> 04:00), computes accurate metrics, and syncs PUT /api/attendance/:id log edits to attendance_shifts', async () => {
    const todayKey = getCairoDateKey();
    const tomorrowKey = shiftDateKeyDays(todayKey, 1);

    // Create a fresh employee and test updating via start + duration only (18:00 + 10h => 04:00)
    const createEmp = await api(
      '/api/employees',
      'POST',
      {
        name: 'وليد شفت ليلي',
        emp_code: '916',
        department: 'كاشير',
        shift_start: '08:00',
        shift_end: '20:00',
        shift_mode: 'standard',
        shift_duration_hours: 12,
      },
      ownerToken
    );
    assert.equal(createEmp.status, 201);
    const waleedId = createEmp.json.employee.id;

    // 1) Update start + duration_hours = 10 WITHOUT sending shift_end => auto-computes shift_end = 04:00, night_cross_day
    const updDurationOnly = await api(
      `/api/employees/${waleedId}`,
      'PUT',
      {
        name: 'وليد شفت ليلي',
        shift_start: '18:00',
        shift_duration_hours: 10,
      },
      ownerToken
    );
    assert.equal(updDurationOnly.status, 200);
    assert.equal(updDurationOnly.json.employee.shift_start, '18:00');
    assert.equal(updDurationOnly.json.employee.shift_end, '04:00');
    assert.equal(updDurationOnly.json.employee.shift_mode, 'night_cross_day');
    assert.equal(updDurationOnly.json.employee.shift_duration_hours, 10);

    // 2) Reset back to 08:00->20:00 (12h), then send explicit 18:00 -> 04:00 EVEN with stale mode='standard', dur=12 => normalizes to night_cross_day & 10h
    await api(
      `/api/employees/${waleedId}`,
      'PUT',
      {
        name: 'وليد شفت ليلي',
        shift_start: '08:00',
        shift_end: '20:00',
        shift_mode: 'standard',
        shift_duration_hours: 12,
      },
      ownerToken
    );
    const updStaleMode = await api(
      `/api/employees/${waleedId}`,
      'PUT',
      {
        name: 'وليد شفت ليلي',
        shift_start: '18:00',
        shift_end: '04:00',
        shift_mode: 'standard',
        shift_duration_hours: 12,
      },
      ownerToken
    );
    assert.equal(updStaleMode.status, 200);
    assert.equal(updStaleMode.json.employee.shift_mode, 'night_cross_day');
    assert.equal(updStaleMode.json.employee.shift_duration_hours, 10);

    // Check bootstrap reflects normalized values
    const bootRes = await api('/api/bootstrap', 'GET', undefined, ownerToken);
    assert.equal(bootRes.status, 200);
    const waleedBoot = bootRes.json.employees.find((e) => e.id === waleedId);
    assert.equal(waleedBoot.shift_start, '18:00');
    assert.equal(waleedBoot.shift_end, '04:00');
    assert.equal(waleedBoot.shift_mode, 'night_cross_day');
    assert.equal(waleedBoot.shiftDurationHours, 10);
    assert.equal(waleedBoot.scheduledShiftMinutes, 600);

    // 3) Check in at todayKey 18:05 Cairo (within 10m grace), out at tomorrowKey 04:05 Cairo => 0 late, 600 net min (10h), 0 OT
    const inRes = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: waleedId,
        action_type: 'check_in',
        timestamp: zonedWallTimeToUtcDate(todayKey, '18:05', DEFAULT_TIMEZONE).toISOString(),
      },
      managerToken
    );
    assert.equal(inRes.status, 201);
    const nightShiftId = inRes.json.log.shift_id;
    assert.equal(inRes.json.log.late_minutes, 0);

    const outRes = await api(
      '/api/attendance',
      'POST',
      {
        employee_id: waleedId,
        action_type: 'check_out',
        timestamp: zonedWallTimeToUtcDate(tomorrowKey, '04:05', DEFAULT_TIMEZONE).toISOString(),
      },
      managerToken
    );
    assert.equal(outRes.status, 201);
    const outLogId = outRes.json.log.id;

    // 4) Edit checkout log via PUT /api/attendance/:id to tomorrowKey 05:05 Cairo (+65m OT after 04:00) => attendance_shifts syncs to 660 net, 65 OT
    const editOutRes = await api(
      `/api/attendance/${outLogId}`,
      'PUT',
      {
        timestamp: zonedWallTimeToUtcDate(tomorrowKey, '05:05', DEFAULT_TIMEZONE).toISOString(),
      },
      ownerToken
    );
    assert.equal(editOutRes.status, 200);

    const verifyDb = new DatabaseSync(dbPath);
    let nightShiftRow;
    try {
      nightShiftRow = verifyDb
        .prepare('SELECT * FROM attendance_shifts WHERE id = ?')
        .get(nightShiftId);
    } finally {
      verifyDb.close();
    }
    assert.equal(nightShiftRow.shift_date_key, todayKey);
    assert.equal(nightShiftRow.scheduled_duration_minutes, 600);
    assert.equal(nightShiftRow.late_minutes, 0);
    assert.equal(nightShiftRow.net_worked_minutes, 660);
    assert.equal(nightShiftRow.overtime_minutes, 65);
  });
});
