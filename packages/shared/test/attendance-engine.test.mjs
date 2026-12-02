import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const esmEntry = path.join(pkgRoot, 'dist', 'esm', 'index.js');

if (!fs.existsSync(esmEntry)) {
  execFileSync('npm', ['run', 'build'], { cwd: pkgRoot, stdio: 'inherit', shell: true });
}

const {
  DEFAULT_TIMEZONE,
  getZonedParts,
  zonedWallTimeToUtcDate,
  resolveEmployeeShiftConfig,
  resolveScheduledShiftWindow,
  computeShiftMetrics,
  isShiftOverdueForAutoCheckout,
  computeMonthlyEmployeeSummary,
  computeMultiMonthBreakdown,
  ROLES_METADATA,
  ROLE_DEFAULT_COLORS,
  ALL_PERMISSIONS,
  PERMISSION_CATALOG,
  DEFAULT_ROLE_PERMISSIONS,
  ATTENDANCE_AUTHORIZED_ROLES,
  inferDefaultRoleFromDepartment,
  getLocalDateKey,
  getLocalTimeHMS,
  getPreviousDateKey,
  getNextDateKey,
  computeShiftDurationHours,
  computeLateMinutes,
  formatShiftSummaryArabic,
  evaluateNextCheckInAvailability,
  addHoursToHHMM,
} = await import('../dist/esm/index.js');

test('DEFAULT_TIMEZONE and getZonedParts resolve Cairo calendar/time accurately across winter & summer', () => {
  assert.equal(DEFAULT_TIMEZONE, 'Africa/Cairo');

  // 22:30 UTC in Jan (Cairo UTC+2) => next day 00:30:00 Friday
  const winterMidnight = new Date('2026-01-15T22:30:00.000Z');
  const wParts = getZonedParts(winterMidnight);
  assert.equal(wParts.dateKey, '2026-01-16');
  assert.equal(wParts.hhmm, '00:30');
  assert.equal(wParts.hms, '00:30:00');
  assert.equal(wParts.hour, 0);
  assert.equal(wParts.weekday, 'fri');

  // 21:30 UTC in July (Cairo DST UTC+3) => next day 00:30:00 Thursday
  const summerMidnight = new Date('2026-07-15T21:30:00.000Z');
  const sParts = getZonedParts(summerMidnight);
  assert.equal(sParts.dateKey, '2026-07-16');
  assert.equal(sParts.hhmm, '00:30');
  assert.equal(sParts.hms, '00:30:00');
  assert.equal(sParts.weekday, 'thu');
});

test('zonedWallTimeToUtcDate handles Egypt DST transitions accurately', () => {
  // Winter UTC+2
  const janStart = zonedWallTimeToUtcDate('2026-01-15', '08:00');
  assert.equal(janStart.toISOString(), '2026-01-15T06:00:00.000Z');

  // Summer UTC+3
  const julStart = zonedWallTimeToUtcDate('2026-07-15', '08:00');
  assert.equal(julStart.toISOString(), '2026-07-15T05:00:00.000Z');

  // Night before spring-forward (2026-04-23 23:00 is still UTC+2)
  const preSpring = zonedWallTimeToUtcDate('2026-04-23', '23:00');
  assert.equal(preSpring.toISOString(), '2026-04-23T21:00:00.000Z');
  assert.equal(getZonedParts(preSpring).dateKey, '2026-04-23');
  assert.equal(getZonedParts(preSpring).hhmm, '23:00');

  // Morning after spring-forward (2026-04-24 08:00 is UTC+3)
  const postSpring = zonedWallTimeToUtcDate('2026-04-24', '08:00');
  assert.equal(postSpring.toISOString(), '2026-04-24T05:00:00.000Z');
  assert.equal(getZonedParts(postSpring).hhmm, '08:00');

  // Morning after fall-back (2026-10-30 08:00 is UTC+2)
  const postFall = zonedWallTimeToUtcDate('2026-10-30', '08:00');
  assert.equal(postFall.toISOString(), '2026-10-30T06:00:00.000Z');
  assert.equal(getZonedParts(postFall).hhmm, '08:00');
});

test('resolveEmployeeShiftConfig supports standard, night_cross_day, shift_24h, flexible, and weekly_calendar_json', () => {
  const std = resolveEmployeeShiftConfig(
    { shift_start: '08:00', shift_end: '20:00', shift_mode: 'standard' },
    'sat'
  );
  assert.equal(std.shiftMode, 'standard');
  assert.equal(std.durationHours, 12);
  assert.equal(std.durationMinutes, 720);
  assert.equal(std.crossesMidnight, false);

  const night = resolveEmployeeShiftConfig(
    { shift_start: '20:00', shift_end: '08:00', shift_mode: 'night_cross_day' },
    'sun'
  );
  assert.equal(night.shiftMode, 'night_cross_day');
  assert.equal(night.durationHours, 12);
  assert.equal(night.crossesMidnight, true);

  // 24h shift even if DB defaulted shift_duration_hours to 12
  const shift24 = resolveEmployeeShiftConfig(
    { shift_start: '08:00', shift_end: '08:00', shift_mode: 'shift_24h', shift_duration_hours: 12 },
    'mon'
  );
  assert.equal(shift24.shiftMode, 'shift_24h');
  assert.equal(shift24.durationHours, 24);
  assert.equal(shift24.durationMinutes, 1440);
  assert.equal(shift24.crossesMidnight, true);

  // Flexible with clamping 4..24
  const flexLow = resolveEmployeeShiftConfig({
    shift_start: '10:00',
    shift_mode: 'flexible',
    shift_duration_hours: 2,
  });
  assert.equal(flexLow.durationHours, 4);
  assert.equal(flexLow.shiftEnd, '14:00');

  const flexCustom = resolveEmployeeShiftConfig({
    shift_start: '10:00',
    shift_mode: 'flexible',
    shift_duration_hours: 8,
  });
  assert.equal(flexCustom.durationHours, 8);
  assert.equal(flexCustom.shiftEnd, '18:00');

  // Per-weekday JSON overrides
  const withWeekly = resolveEmployeeShiftConfig(
    {
      shift_start: '08:00',
      shift_end: '20:00',
      shift_mode: 'standard',
      weekly_calendar_json: JSON.stringify({
        thu: { shift_start: '14:00', shift_duration_hours: 6 },
        fri: { is_off: true },
      }),
    },
    'thu'
  );
  assert.equal(withWeekly.shiftStart, '14:00');
  assert.equal(withWeekly.shiftEnd, '20:00');
  assert.equal(withWeekly.durationHours, 6);
  assert.equal(withWeekly.isDayOff, false);

  const fridayOff = resolveEmployeeShiftConfig(
    {
      shift_start: '08:00',
      shift_end: '20:00',
      weekly_calendar_json: { fri: { is_off: true } },
    },
    'fri'
  );
  assert.equal(fridayOff.isDayOff, true);
});

test('resolveScheduledShiftWindow anchors night shifts and 24h shifts accurately without false 12h penalties', () => {
  // Night shift 20:00 - 08:00 checking in after midnight at 00:30 Cairo (22:30 UTC)
  const nightEmp = { shift_start: '20:00', shift_end: '08:00', shift_mode: 'night_cross_day' };
  const afterMidnightCheckIn = new Date('2026-03-10T22:30:00.000Z'); // 2026-03-11 00:30 Cairo
  const nightWin = resolveScheduledShiftWindow(nightEmp, afterMidnightCheckIn);
  assert.equal(nightWin.shiftDateKey, '2026-03-10');
  assert.equal(nightWin.scheduledStartIso, '2026-03-10T18:00:00.000Z');
  assert.equal(nightWin.scheduledEndIso, '2026-03-11T06:00:00.000Z');
  assert.equal(nightWin.scheduledDurationMinutes, 720);

  // Midnight shift 00:00 - 08:00 checking in 15m early at 23:45 Cairo on 2026-03-10
  const midnightEmp = { shift_start: '00:00', shift_end: '08:00', shift_mode: 'standard' };
  const earlyBeforeMidnight = new Date('2026-03-10T21:45:00.000Z'); // 2026-03-10 23:45 Cairo
  const midWin = resolveScheduledShiftWindow(midnightEmp, earlyBeforeMidnight);
  assert.equal(midWin.shiftDateKey, '2026-03-11');
  assert.equal(midWin.scheduledStartIso, '2026-03-10T22:00:00.000Z');

  // 24h shift 08:00 - 08:00
  const guard24h = { shift_start: '08:00', shift_end: '08:00', shift_mode: 'shift_24h' };
  const checkIn24 = new Date('2026-03-10T06:05:00.000Z'); // 08:05 Cairo
  const win24 = resolveScheduledShiftWindow(guard24h, checkIn24);
  assert.equal(win24.shiftDateKey, '2026-03-10');
  assert.equal(win24.scheduledDurationMinutes, 1440);
  assert.equal(win24.scheduledEndIso, '2026-03-11T06:00:00.000Z');
  assert.equal(win24.shiftMode, 'shift_24h');
});

test('computeShiftMetrics calculates late, early arrival (capped 60), early leave, overtime, break deduction, and auto_closed rules', () => {
  const schedStart = new Date('2026-03-10T06:00:00.000Z'); // 08:00 Cairo
  const schedEnd = new Date('2026-03-10T18:00:00.000Z'); // 20:00 Cairo

  // On time within 10m grace + 45m overtime + 30m break
  const onTimeMetrics = computeShiftMetrics({
    scheduledStartUtc: schedStart,
    scheduledEndUtc: schedEnd,
    actualCheckInUtc: new Date('2026-03-10T06:10:00.000Z'), // +10m (within grace)
    actualCheckOutUtc: new Date('2026-03-10T18:45:00.000Z'), // +45m OT
    totalBreakMinutes: 30,
    autoClosed: false,
  });
  assert.equal(onTimeMetrics.lateMinutes, 0);
  assert.equal(onTimeMetrics.earlyArrivalMinutes, 0);
  assert.equal(onTimeMetrics.overtimeMinutes, 45);
  assert.equal(onTimeMetrics.netWorkedMinutes, 755 - 30); // 755 gross - 30 break = 725
  assert.equal(onTimeMetrics.punctualityStatus, 'on_time');
  assert.equal(onTimeMetrics.autoCloseDeadlineIso, '2026-03-10T20:00:00.000Z');

  // Early arrival capped at 60m & early leave
  const earlyMetrics = computeShiftMetrics({
    scheduledStartUtc: schedStart,
    scheduledEndUtc: schedEnd,
    actualCheckInUtc: new Date('2026-03-10T04:30:00.000Z'), // 90m early -> capped 60
    actualCheckOutUtc: new Date('2026-03-10T17:40:00.000Z'), // 20m early leave
    totalBreakMinutes: 0,
  });
  assert.equal(earlyMetrics.earlyArrivalMinutes, 60);
  assert.equal(earlyMetrics.earlyLeaveMinutes, 20);
  assert.equal(earlyMetrics.punctualityStatus, 'early');

  // Late + autoClosed => overtime forced to 0 and status auto_closed
  const autoClosedMetrics = computeShiftMetrics({
    scheduledStartUtc: schedStart,
    scheduledEndUtc: schedEnd,
    actualCheckInUtc: new Date('2026-03-10T06:25:00.000Z'), // 25m late
    actualCheckOutUtc: new Date('2026-03-10T20:00:00.000Z'), // +120m
    totalBreakMinutes: 0,
    autoClosed: true,
  });
  assert.equal(autoClosedMetrics.lateMinutes, 25);
  assert.equal(autoClosedMetrics.overtimeMinutes, 0);
  assert.equal(autoClosedMetrics.punctualityStatus, 'auto_closed');
});

test('isShiftOverdueForAutoCheckout respects auto_checkout_grace_minutes and open status', () => {
  const openShift = {
    status: 'open',
    scheduled_end: '2026-03-10T18:00:00.000Z',
    auto_closed: 0,
  };
  assert.equal(
    isShiftOverdueForAutoCheckout(openShift, new Date('2026-03-10T19:59:59.000Z')),
    false
  );
  assert.equal(
    isShiftOverdueForAutoCheckout(openShift, new Date('2026-03-10T20:00:00.000Z')),
    true
  );
  assert.equal(
    isShiftOverdueForAutoCheckout(
      openShift,
      new Date('2026-03-10T19:00:00.000Z'),
      { auto_checkout_grace_minutes: 60 }
    ),
    true
  );
  assert.equal(
    isShiftOverdueForAutoCheckout(
      { ...openShift, status: 'closed', check_out_at: '2026-03-10T18:00:00.000Z' },
      new Date('2026-03-10T22:00:00.000Z')
    ),
    false
  );
});

test('computeMonthlyEmployeeSummary produces calendar and bonus eligibility aggregates', () => {
  const shifts = [];
  // Generate 26 on-time shifts in March 2026 (skipping Fridays: 6, 13, 20, 27, plus 31)
  const fridays = new Set(['2026-03-06', '2026-03-13', '2026-03-20', '2026-03-27']);
  for (let d = 1; d <= 31; d++) {
    const key = `2026-03-${String(d).padStart(2, '0')}`;
    if (fridays.has(key)) continue;
    if (d === 31) {
      // Worked on a non-friday day too? Wait: 31 - 4 fridays = 27 workdays; skip day 31 as upcoming/off override
      continue;
    }
    shifts.push({
      shift_date_key: key,
      status: 'closed',
      punctuality_status: d === 2 ? 'early' : 'on_time',
      late_minutes: 0,
      early_arrival_minutes: d === 2 ? 15 : 0,
      early_leave_minutes: 0,
      overtime_minutes: d === 3 ? 30 : 0,
      total_break_minutes: 20,
      net_worked_minutes: 700,
      scheduled_duration_minutes: 720,
      auto_closed: 0,
    });
  }

  const summary = computeMonthlyEmployeeSummary({
    employee: { shift_start: '08:00', shift_end: '20:00', shift_mode: 'standard' },
    shifts,
    dayOffDefault: 'fri',
    dayOffOverrides: [{ week_start_date: '2026-03-28', day_of_week: 'tue' }], // 2026-03-31 is Tuesday => scheduled off!
    fromDateKey: '2026-03-01',
    toDateKey: '2026-03-31',
    todayDateKey: '2026-04-01',
  });

  assert.equal(summary.days.length, 31);
  assert.equal(summary.daysPresent, 26);
  assert.equal(summary.daysEarly, 1);
  assert.equal(summary.daysOnTime, 25);
  assert.equal(summary.daysLate, 0);
  assert.equal(summary.daysAbsent, 0);
  assert.equal(summary.daysScheduledOff, 5); // 4 Fridays + overridden Tue Mar 31
  assert.equal(summary.totalOvertimeMinutes, 30);
  assert.equal(summary.totalBreakMinutes, 26 * 20);
  assert.equal(summary.punctualityScore, 100);
  assert.equal(summary.bonusEligible, true);

  // Worked-on-off day + exact 30m late boundary still bonus-eligible when daysPresent >= 26
  const withWorkedOnOff = computeMonthlyEmployeeSummary({
    employee: { shift_start: '08:00', shift_end: '20:00' },
    shifts: [
      ...shifts,
      {
        shift_date_key: '2026-03-06', // Friday (default day off)
        status: 'closed',
        punctuality_status: 'late',
        late_minutes: 30,
        net_worked_minutes: 690,
      },
    ],
    dayOffDefault: 'fri',
    dayOffOverrides: [{ week_start_date: '2026-03-28', day_of_week: 'tue' }],
    fromDateKey: '2026-03-01',
    toDateKey: '2026-03-31',
    todayDateKey: '2026-04-01',
  });
  assert.equal(withWorkedOnOff.daysPresent, 27);
  assert.equal(withWorkedOnOff.daysWorkedOnOff, 1);
  assert.equal(withWorkedOnOff.daysScheduledOff, 4); // Mar 6 was worked, 3 Fridays + Mar 31 remained off
  assert.equal(withWorkedOnOff.totalLateMinutes, 30);
  assert.equal(withWorkedOnOff.bonusEligible, true);
  assert.equal(
    withWorkedOnOff.days.find((d) => d.dateKey === '2026-03-06')?.status,
    'worked_on_off'
  );

  // Adding a late shift + absent day disqualifies bonus
  const failed = computeMonthlyEmployeeSummary({
    employee: { shift_start: '08:00', shift_end: '20:00' },
    shifts: [
      {
        shift_date_key: '2026-03-01',
        punctuality_status: 'late',
        late_minutes: 45,
        net_worked_minutes: 675,
      },
    ],
    dayOffDefault: 'fri',
    fromDateKey: '2026-03-01',
    toDateKey: '2026-03-03',
    todayDateKey: '2026-03-04',
  });
  assert.equal(failed.daysPresent, 1);
  assert.equal(failed.daysAbsent, 2);
  assert.equal(failed.totalLateMinutes, 45);
  assert.equal(failed.bonusEligible, false);
  assert.ok(failed.bonusReason.includes('غياب'));
});

test('updated utils.ts functions use Cairo timezone and support 24h shifts', () => {
  const utcEvening = new Date('2026-01-15T22:30:00.000Z'); // 2026-01-16 00:30:00 Cairo
  assert.equal(getLocalDateKey(utcEvening), '2026-01-16');
  assert.equal(getLocalTimeHMS(utcEvening), '00:30:00');
  assert.equal(getPreviousDateKey('2026-03-01'), '2026-02-28');
  assert.equal(getNextDateKey('2026-02-28'), '2026-03-01');

  // 24h shift duration fix
  assert.equal(computeShiftDurationHours('08:00', '08:00'), 24);
  assert.equal(computeShiftDurationHours('08:00', '20:00', 'shift_24h'), 24);
  assert.equal(computeShiftDurationHours('08:00', '20:00', 'flexible', 9), 9);
  assert.equal(computeShiftDurationHours('09:00', '17:00'), 8);
  assert.ok(formatShiftSummaryArabic('08:00', '08:00', 'shift_24h').includes('24 ساعة'));

  // Cairo-safe computeLateMinutes
  assert.equal(computeLateMinutes('08:00', new Date('2026-03-10T06:09:00.000Z')), 0);
  assert.equal(computeLateMinutes('08:00', new Date('2026-03-10T06:15:00.000Z')), 15);
  // Night shift 20:00 checking in at 00:30 Cairo (22:30Z) => 270m late, not 0!
  assert.equal(computeLateMinutes('20:00', new Date('2026-03-10T22:30:00.000Z')), 270);

  // Cooldown check in Cairo time
  const avail = evaluateNextCheckInAvailability({
    shiftStart: '08:00',
    shiftEnd: '20:00',
    lastCheckInAt: '2026-03-10T06:00:00.000Z',
    lastCheckOutAt: '2026-03-10T18:00:00.000Z',
    now: new Date('2026-03-10T19:00:00.000Z'),
  });
  assert.equal(avail.canCheckIn, false);
  assert.equal(avail.windowOpenTimeStr, '06:00');
});

test('CJS build exports all attendance-engine and utils symbols cleanly', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const cjs = require('../dist/cjs/index.js');
  assert.equal(cjs.DEFAULT_TIMEZONE, 'Africa/Cairo');
  assert.equal(typeof cjs.getZonedParts, 'function');
  assert.equal(typeof cjs.zonedWallTimeToUtcDate, 'function');
  assert.equal(typeof cjs.resolveEmployeeShiftConfig, 'function');
  assert.equal(typeof cjs.resolveScheduledShiftWindow, 'function');
  assert.equal(typeof cjs.computeShiftMetrics, 'function');
  assert.equal(typeof cjs.isShiftOverdueForAutoCheckout, 'function');
  assert.equal(typeof cjs.computeMonthlyEmployeeSummary, 'function');
  assert.equal(typeof cjs.computeMultiMonthBreakdown, 'function');
  assert.equal(typeof cjs.inferDefaultRoleFromDepartment, 'function');
  assert.equal(cjs.computeShiftDurationHours('08:00', '08:00'), 24);
});

test('RBAC metadata includes 14 roles with chef & customer_service and authority mark_absent permissions', () => {
  assert.equal(Object.keys(ROLES_METADATA).length, 14);
  assert.equal(ROLES_METADATA.customer_service?.id, 'customer_service');
  assert.equal(ROLES_METADATA.customer_service?.icon, 'support_agent');
  assert.equal(ROLES_METADATA.customer_service?.color, '#0284C7');
  assert.equal(ROLES_METADATA.chef?.id, 'chef');
  assert.equal(ROLES_METADATA.chef?.icon, 'skillet');
  assert.equal(ROLES_METADATA.chef?.color, '#EA580C');
  assert.equal(ROLE_DEFAULT_COLORS.customer_service, '#0284C7');
  assert.equal(ROLE_DEFAULT_COLORS.chef, '#EA580C');

  const permIds = new Set(ALL_PERMISSIONS.map((p) => p.id));
  assert.equal(PERMISSION_CATALOG.length, ALL_PERMISSIONS.length);
  for (const requiredPerm of [
    'attendance:mark_absent',
    'chef:read',
    'chef:write',
    'cs:read',
    'cs:write',
  ]) {
    assert.ok(permIds.has(requiredPerm), `Missing permission ${requiredPerm}`);
  }

  for (const authRole of ATTENDANCE_AUTHORIZED_ROLES) {
    const perms = DEFAULT_ROLE_PERMISSIONS[authRole] || [];
    assert.ok(perms.includes('attendance:read'), `${authRole} missing attendance:read`);
    assert.ok(perms.includes('attendance:write'), `${authRole} missing attendance:write`);
    assert.ok(perms.includes('attendance:mark_absent'), `${authRole} missing attendance:mark_absent`);
    assert.ok(
      perms.includes('attendance:requests_approve'),
      `${authRole} missing attendance:requests_approve`
    );
  }

  for (const adminRole of ['owner', 'manager', 'supervisor']) {
    const perms = DEFAULT_ROLE_PERMISSIONS[adminRole] || [];
    for (const p of ['chef:read', 'chef:write', 'cs:read', 'cs:write']) {
      assert.ok(perms.includes(p), `${adminRole} missing ${p}`);
    }
  }

  const csPerms = DEFAULT_ROLE_PERMISSIONS.customer_service || [];
  assert.ok(csPerms.includes('cs:read'));
  assert.ok(csPerms.includes('cs:write'));
  assert.ok(csPerms.includes('chef:read'));
  assert.ok(!csPerms.includes('chef:write'));

  const chefPerms = DEFAULT_ROLE_PERMISSIONS.chef || [];
  assert.ok(chefPerms.includes('chef:read'));
  assert.ok(chefPerms.includes('chef:write'));
  assert.ok(!chefPerms.includes('cs:write'));

  for (const dept of ['خدمة العملاء', 'خدمة عملاء', 'العملاء']) {
    assert.equal(inferDefaultRoleFromDepartment(dept), 'customer_service');
  }
  for (const dept of ['الشيف', 'شيف', 'المطبخ', 'مطبخ', 'المطبخ والشيفات', 'مخبز', 'جزارة', 'أجبان']) {
    assert.equal(inferDefaultRoleFromDepartment(dept), 'chef');
  }
});

test('computeMonthlyEmployeeSummary handles explicitAbsences (excused vs unexcused, today, cancelled)', () => {
  const summary = computeMonthlyEmployeeSummary({
    employee: { shift_start: '08:00', shift_end: '20:00', shift_mode: 'standard' },
    shifts: [
      {
        shift_date_key: '2026-05-01',
        punctuality_status: 'on_time',
        net_worked_minutes: 720,
      },
      {
        // Shift exists on 2026-05-02 -> explicit absence on same day must not override shift
        shift_date_key: '2026-05-02',
        punctuality_status: 'on_time',
        net_worked_minutes: 720,
      },
    ],
    dayOffDefault: 'fri',
    fromDateKey: '2026-05-01',
    toDateKey: '2026-05-06',
    todayDateKey: '2026-05-05', // May 5 is today, May 6 is upcoming
    explicitAbsences: [
      { date_key: '2026-05-02', absence_type: 'unexcused', status: 'active' },
      { date_key: '2026-05-03', absence_type: 'excused', reason: 'إذن رسمي', status: 'active' },
      { date_key: '2026-05-04', absence_type: 'sick', reason: 'إجازة مرضية', status: 'active' },
      { date_key: '2026-05-05', absence_type: 'unexcused', reason: 'تغييب اليوم', status: 'active' },
      { date_key: '2026-05-06', absence_type: 'unexcused', reason: 'ملغى', status: 'cancelled' },
    ],
  });

  assert.equal(summary.daysPresent, 2);
  assert.equal(summary.daysExcusedAbsence, 2); // May 3 (excused) + May 4 (sick)
  assert.equal(summary.daysAbsent, 1); // May 5 (today!) unexcused counted immediately
  assert.equal(summary.explicitAbsenceCount, 3); // May 3, 4, 5 (May 2 had shift, May 6 cancelled)
  assert.equal(summary.days.find((d) => d.dateKey === '2026-05-03')?.status, 'excused_absence');
  assert.equal(summary.days.find((d) => d.dateKey === '2026-05-04')?.status, 'excused_absence');
  assert.equal(summary.days.find((d) => d.dateKey === '2026-05-05')?.status, 'absent');
  assert.equal(summary.days.find((d) => d.dateKey === '2026-05-06')?.status, 'upcoming');
  assert.equal(summary.punctualityScore, 67); // 2 present / (2 present + 1 unexcused absent) = 66.67 -> 67
});

test('computeMultiMonthBreakdown iterates all overlapping months across 6 months', () => {
  const result = computeMultiMonthBreakdown({
    employee: { shift_start: '08:00', shift_end: '20:00', shift_mode: 'standard' },
    shifts: [
      {
        shift_date_key: '2026-01-20',
        punctuality_status: 'on_time',
        net_worked_minutes: 700,
        overtime_minutes: 15,
      },
      {
        shift_date_key: '2026-03-10',
        punctuality_status: 'late',
        late_minutes: 25,
        net_worked_minutes: 680,
      },
      {
        shift_date_key: '2026-06-05',
        punctuality_status: 'early',
        early_arrival_minutes: 10,
        net_worked_minutes: 720,
        overtime_minutes: 30,
      },
    ],
    explicitAbsences: [
      { date_key: '2026-02-10', absence_type: 'excused', status: 'active' },
      { date_key: '2026-04-02', absence_type: 'emergency', status: 'active' },
    ],
    dayOffDefault: 'fri',
    fromDateKey: '2026-01-15',
    toDateKey: '2026-06-20',
    todayDateKey: '2026-06-20',
  });

  assert.equal(result.months.length, 6);
  assert.deepEqual(
    result.months.map((m) => m.monthKey),
    ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']
  );
  assert.equal(result.months[0].labelAr, 'يناير 2026');
  assert.equal(result.months[0].daysPresent, 1);
  assert.equal(result.months[0].totalNetMinutes, 700);
  assert.equal(result.months[0].totalOvertimeMinutes, 15);

  assert.equal(result.months[1].monthKey, '2026-02');
  assert.equal(result.months[1].daysExcusedAbsence, 1);

  assert.equal(result.months[2].monthKey, '2026-03');
  assert.equal(result.months[2].daysLate, 1);
  assert.equal(result.months[2].totalLateMinutes, 25);

  assert.equal(result.months[5].monthKey, '2026-06');
  assert.equal(result.months[5].labelAr, 'يونيو 2026');
  assert.equal(result.months[5].daysPresent, 1);
  assert.equal(result.months[5].totalOvertimeMinutes, 30);
});

test('computeMonthlyEmployeeSummary distinguishes reopen_new_shift (independent day-shift) vs extra_shift (overtime)', () => {
  // 1. Same-day normal shift + reopen_new_shift => 1 calendar day present, 2 countedShiftDays, 2 totalShifts
  const reopenSameDay = computeMonthlyEmployeeSummary({
    employee: { shift_start: '08:00', shift_end: '20:00', shift_mode: 'standard' },
    shifts: [
      {
        id: 's1',
        shift_date_key: '2026-07-01',
        shift_mode: 'standard',
        punctuality_status: 'on_time',
        net_worked_minutes: 720,
        overtime_minutes: 0,
      },
      {
        id: 's2',
        shift_date_key: '2026-07-01',
        shift_mode: 'reopen_new_shift',
        punctuality_status: 'on_time',
        net_worked_minutes: 700,
        overtime_minutes: 15,
      },
    ],
    dayOffDefault: 'fri',
    fromDateKey: '2026-07-01',
    toDateKey: '2026-07-01',
    todayDateKey: '2026-07-02',
  });
  assert.equal(reopenSameDay.daysPresent, 1);
  assert.equal(reopenSameDay.countedShiftDays, 2);
  assert.equal(reopenSameDay.totalShifts, 2);
  assert.equal(reopenSameDay.reopenNewShiftsCount, 1);
  assert.equal(reopenSameDay.extraShiftsCount, 0);
  assert.equal(reopenSameDay.totalOvertimeMinutes, 15);

  // 2. Same-day normal shift + extra_shift (240 net min) => 1 calendar day, 1 countedShiftDay, 2 totalShifts, OT >= 240
  const extraSameDay = computeMonthlyEmployeeSummary({
    employee: { shift_start: '08:00', shift_end: '20:00', shift_mode: 'standard' },
    shifts: [
      {
        id: 's1',
        shift_date_key: '2026-07-02',
        shift_mode: 'standard',
        punctuality_status: 'on_time',
        net_worked_minutes: 720,
        overtime_minutes: 0,
      },
      {
        id: 's2',
        shift_date_key: '2026-07-02',
        shift_mode: 'extra_shift',
        punctuality_status: 'on_time',
        net_worked_minutes: 240,
        overtime_minutes: 0,
      },
    ],
    dayOffDefault: 'fri',
    fromDateKey: '2026-07-02',
    toDateKey: '2026-07-02',
    todayDateKey: '2026-07-03',
  });
  assert.equal(extraSameDay.daysPresent, 1);
  assert.equal(extraSameDay.countedShiftDays, 1);
  assert.equal(extraSameDay.totalShifts, 2);
  assert.equal(extraSameDay.extraShiftsCount, 1);
  assert.ok(extraSameDay.totalOvertimeMinutes >= 240);

  // 3. Night shift on Day 1 + reopen_new_shift on Day 2 => 2 daysPresent, 2 countedShiftDays, 2 totalShifts
  const nightPlusReopen = computeMonthlyEmployeeSummary({
    employee: { shift_start: '20:00', shift_end: '08:00', shift_mode: 'night_cross_day' },
    shifts: [
      {
        id: 'n1',
        shift_date_key: '2026-07-04',
        shift_mode: 'night_cross_day',
        punctuality_status: 'on_time',
        net_worked_minutes: 660,
      },
      {
        id: 'r2',
        shift_date_key: '2026-07-05',
        shift_mode: 'reopen_new_shift',
        punctuality_status: 'on_time',
        net_worked_minutes: 720,
      },
    ],
    dayOffDefault: 'fri',
    fromDateKey: '2026-07-04',
    toDateKey: '2026-07-05',
    todayDateKey: '2026-07-06',
  });
  assert.equal(nightPlusReopen.daysPresent, 2);
  assert.equal(nightPlusReopen.countedShiftDays, 2);
  assert.equal(nightPlusReopen.totalShifts, 2);

  // 4. Night shift on Day 1 + standalone extra_shift on Day 2 (180 net min) => 2 daysPresent, 0 absent, 1 countedShiftDay, OT >= 180
  const nightPlusExtra = computeMonthlyEmployeeSummary({
    employee: { shift_start: '20:00', shift_end: '08:00', shift_mode: 'night_cross_day' },
    shifts: [
      {
        id: 'n1',
        shift_date_key: '2026-07-04',
        shift_mode: 'night_cross_day',
        punctuality_status: 'on_time',
        net_worked_minutes: 660,
      },
      {
        id: 'e2',
        shift_date_key: '2026-07-05',
        shift_mode: 'extra_shift',
        punctuality_status: 'on_time',
        net_worked_minutes: 180,
      },
    ],
    dayOffDefault: 'fri',
    fromDateKey: '2026-07-04',
    toDateKey: '2026-07-05',
    todayDateKey: '2026-07-06',
  });
  assert.equal(nightPlusExtra.daysPresent, 2);
  assert.equal(nightPlusExtra.daysAbsent, 0);
  assert.equal(nightPlusExtra.countedShiftDays, 1);
  assert.ok(nightPlusExtra.totalOvertimeMinutes >= 180);
});

test('cross-day 10h shift (18:00->04:00), stale duration override, and addHoursToHHMM calculate accurately', () => {
  assert.equal(addHoursToHHMM('18:00', 10), '04:00');
  assert.equal(addHoursToHHMM('08:00', 10), '18:00');
  assert.equal(addHoursToHHMM('08:00', 24), '08:00');

  // Even with stale shift_mode='standard' & shift_duration_hours=12 in DB, 18:00->04:00 resolves cleanly to 10h cross-day
  const cross10 = resolveEmployeeShiftConfig({
    shift_start: '18:00',
    shift_end: '04:00',
    shift_mode: 'standard',
    shift_duration_hours: 12,
  });
  assert.equal(cross10.shiftMode, 'night_cross_day');
  assert.equal(cross10.durationHours, 10);
  assert.equal(cross10.durationMinutes, 600);
  assert.equal(cross10.crossesMidnight, true);
  assert.equal(computeShiftDurationHours('18:00', '04:00', 'standard', 12), 10);

  // Scheduled window for 18:05 check-in on 2026-12-01 => ends 04:00 Cairo on 2026-12-02
  const win = resolveScheduledShiftWindow(
    { shift_start: '18:00', shift_end: '04:00', shift_mode: 'standard', shift_duration_hours: 12 },
    zonedWallTimeToUtcDate('2026-12-01', '18:05')
  );
  assert.equal(win.shiftDateKey, '2026-12-01');
  assert.equal(win.scheduledDurationMinutes, 600);
  assert.equal(getZonedParts(win.scheduledEndUtc).dateKey, '2026-12-02');
  assert.equal(getZonedParts(win.scheduledEndUtc).hhmm, '04:00');

  const exactMetrics = computeShiftMetrics({
    scheduledStartUtc: win.scheduledStartUtc,
    scheduledEndUtc: win.scheduledEndUtc,
    actualCheckInUtc: zonedWallTimeToUtcDate('2026-12-01', '18:00'),
    actualCheckOutUtc: zonedWallTimeToUtcDate('2026-12-02', '04:00'),
  });
  assert.equal(exactMetrics.lateMinutes, 0);
  assert.equal(exactMetrics.earlyLeaveMinutes, 0);
  assert.equal(exactMetrics.overtimeMinutes, 0);
  assert.equal(exactMetrics.netWorkedMinutes, 600);

  const otMetrics = computeShiftMetrics({
    scheduledStartUtc: win.scheduledStartUtc,
    scheduledEndUtc: win.scheduledEndUtc,
    actualCheckInUtc: zonedWallTimeToUtcDate('2026-12-01', '18:00'),
    actualCheckOutUtc: zonedWallTimeToUtcDate('2026-12-02', '05:00'),
  });
  assert.equal(otMetrics.overtimeMinutes, 60);
  assert.equal(otMetrics.netWorkedMinutes, 660);

  // Day 10h shift 08:00->18:00 with stale shift_duration_hours=12 => 10h standard
  const day10 = resolveEmployeeShiftConfig({
    shift_start: '08:00',
    shift_end: '18:00',
    shift_mode: 'night_cross_day',
    shift_duration_hours: 12,
  });
  assert.equal(day10.shiftMode, 'standard');
  assert.equal(day10.durationHours, 10);
  assert.equal(day10.crossesMidnight, false);

  // Evening 8h ending at midnight 16:00->00:00
  const eve8 = resolveEmployeeShiftConfig({ shift_start: '16:00', shift_end: '00:00' });
  assert.equal(eve8.shiftMode, 'night_cross_day');
  assert.equal(eve8.durationHours, 8);
  assert.equal(eve8.crossesMidnight, true);
});
