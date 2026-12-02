export const DEFAULT_TIMEZONE = 'Africa/Cairo';

export type WeekdayCode = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';

export type ShiftMode =
  | 'standard'
  | 'night_cross_day'
  | 'shift_24h'
  | 'flexible'
  | 'reopen_new_shift'
  | 'extra_shift';

export type PunctualityStatus = 'early' | 'on_time' | 'late' | 'auto_closed';

export type CalendarDayStatus =
  | 'on_time'
  | 'early'
  | 'late'
  | 'auto_closed'
  | 'absent'
  | 'excused_absence'
  | 'day_off'
  | 'worked_on_off'
  | 'upcoming';

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateKey: string;
  hhmm: string;
  hms: string;
  weekday: WeekdayCode;
  timeZone: string;
}

export interface WeekdayCalendarOverride {
  is_off?: boolean;
  off?: boolean;
  day_off?: boolean;
  shift_mode?: ShiftMode | string;
  mode?: ShiftMode | string;
  shift_start?: string;
  start?: string;
  shift_end?: string;
  end?: string;
  shift_duration_hours?: number | string | null;
  duration_hours?: number | string | null;
  durationHours?: number | string | null;
}

export interface EmployeeShiftInput {
  id?: string;
  name?: string;
  shift_mode?: ShiftMode | string | null;
  shift_start?: string | null;
  shift_end?: string | null;
  shift_duration_hours?: number | string | null;
  weekly_calendar_json?: string | Partial<Record<WeekdayCode, WeekdayCalendarOverride>> | null;
}

export interface ResolvedShiftConfig {
  shiftMode: ShiftMode;
  shiftStart: string;
  shiftEnd: string;
  durationHours: number;
  durationMinutes: number;
  isDayOff: boolean;
  crossesMidnight: boolean;
}

export interface ScheduledShiftWindow {
  shiftDateKey: string;
  scheduledStartUtc: Date;
  scheduledEndUtc: Date;
  scheduledStartIso: string;
  scheduledEndIso: string;
  scheduledDurationMinutes: number;
  shiftMode: ShiftMode;
}

export interface AttendancePolicyConfig {
  late_grace_minutes?: number | null;
  early_arrival_min_minutes?: number | null;
  early_leave_min_minutes?: number | null;
  overtime_min_minutes?: number | null;
  auto_checkout_grace_minutes?: number | null;
  max_break_minutes?: number | null;
  bonus_perfect_attendance_days?: number | null;
  bonus_max_late_minutes_month?: number | null;
}

export interface ShiftMetricsInput {
  scheduledStartUtc: Date | string;
  scheduledEndUtc: Date | string;
  actualCheckInUtc: Date | string;
  actualCheckOutUtc?: Date | string | null;
  totalBreakMinutes?: number | null;
  autoClosed?: boolean | number | null;
  policy?: AttendancePolicyConfig | null;
}

export interface ShiftMetricsResult {
  lateMinutes: number;
  earlyArrivalMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  netWorkedMinutes: number;
  scheduledDurationMinutes: number;
  punctualityStatus: PunctualityStatus;
  autoCloseDeadlineUtc: Date;
  autoCloseDeadlineIso: string;
}

export interface ShiftOverdueInput {
  status?: string | null;
  check_out_at?: string | Date | null;
  checkOutAt?: string | Date | null;
  auto_closed?: boolean | number | null;
  autoClosed?: boolean | number | null;
  scheduled_end?: string | Date | null;
  scheduledEnd?: string | Date | null;
  scheduled_end_utc?: string | Date | null;
  scheduledEndUtc?: string | Date | null;
  scheduled_start?: string | Date | null;
  scheduledStart?: string | Date | null;
  scheduled_duration_minutes?: number | null;
  scheduledDurationMinutes?: number | null;
}

export interface AttendanceShiftRecord {
  id?: string;
  shift_date_key?: string;
  shiftDateKey?: string;
  shift_mode?: ShiftMode | string | null;
  shiftMode?: ShiftMode | string | null;
  status?: string;
  punctuality_status?: PunctualityStatus | string;
  punctualityStatus?: PunctualityStatus | string;
  late_minutes?: number | null;
  lateMinutes?: number | null;
  early_arrival_minutes?: number | null;
  earlyArrivalMinutes?: number | null;
  early_leave_minutes?: number | null;
  earlyLeaveMinutes?: number | null;
  overtime_minutes?: number | null;
  overtimeMinutes?: number | null;
  total_break_minutes?: number | null;
  totalBreakMinutes?: number | null;
  net_worked_minutes?: number | null;
  netWorkedMinutes?: number | null;
  scheduled_duration_minutes?: number | null;
  scheduledDurationMinutes?: number | null;
  auto_closed?: boolean | number | null;
  autoClosed?: boolean | number | null;
  needs_hr_review?: boolean | number | null;
  needsHrReview?: boolean | number | null;
  check_in_at?: string | null;
  checkInAt?: string | null;
  check_out_at?: string | null;
  checkOutAt?: string | null;
}

export interface DayOffOverrideRecord {
  week_start_date: string;
  day_of_week: WeekdayCode | string;
}

export interface ExplicitAbsenceRecord {
  date_key: string;
  absence_type: string;
  reason?: string;
  status?: string;
}

export interface MonthlyCalendarEntry {
  dateKey: string;
  weekday: WeekdayCode;
  isScheduledOff: boolean;
  status: CalendarDayStatus;
  punctualityStatus: PunctualityStatus | null;
  shiftCount: number;
  countedShiftDays: number;
  reopenNewShiftCount: number;
  extraShiftCount: number;
  netWorkedMinutes: number;
  scheduledDurationMinutes: number;
  overtimeMinutes: number;
  lateMinutes: number;
  earlyArrivalMinutes: number;
  earlyLeaveMinutes: number;
  totalBreakMinutes: number;
  autoClosed: boolean;
  needsHrReview: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  shifts: AttendanceShiftRecord[];
}

export interface MonthlySummaryInput {
  employee: EmployeeShiftInput;
  shifts: AttendanceShiftRecord[];
  dayOffDefault?: WeekdayCode | string | null;
  dayOffOverrides?:
    | DayOffOverrideRecord[]
    | Record<string, WeekdayCode | string | boolean>
    | null;
  fromDateKey: string;
  toDateKey: string;
  todayDateKey?: string;
  policy?: AttendancePolicyConfig | null;
  explicitAbsences?: ExplicitAbsenceRecord[];
}

export interface MonthlyEmployeeSummary {
  fromDateKey: string;
  toDateKey: string;
  todayDateKey: string;
  days: MonthlyCalendarEntry[];
  daysPresent: number;
  totalShifts: number;
  countedShiftDays: number;
  reopenNewShiftsCount: number;
  extraShiftsCount: number;
  daysOnTime: number;
  daysEarly: number;
  daysLate: number;
  daysAbsent: number;
  daysExcusedAbsence: number;
  explicitAbsenceCount: number;
  daysScheduledOff: number;
  daysWorkedOnOff: number;
  autoClosedCount: number;
  totalNetMinutes: number;
  totalScheduledMinutes: number;
  totalOvertimeMinutes: number;
  totalLateMinutes: number;
  totalEarlyArrivalMinutes: number;
  totalEarlyLeaveMinutes: number;
  totalBreakMinutes: number;
  punctualityScore: number;
  bonusEligible: boolean;
  bonusReason: string;
}

export interface MultiMonthBreakdownEntry {
  monthKey: string;
  labelAr: string;
  daysPresent: number;
  totalShifts: number;
  countedShiftDays: number;
  reopenNewShiftsCount: number;
  extraShiftsCount: number;
  daysAbsent: number;
  daysExcusedAbsence: number;
  daysLate: number;
  totalNetMinutes: number;
  totalOvertimeMinutes: number;
  totalLateMinutes: number;
  punctualityScore: number;
}

export interface MultiMonthBreakdownResult {
  months: MultiMonthBreakdownEntry[];
}

const ARABIC_MONTH_NAMES: ReadonlyArray<string> = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

const VALID_WEEKDAYS: ReadonlyArray<WeekdayCode> = [
  'sat',
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
];

const SHORT_WEEKDAY_TO_CODE: Record<string, WeekdayCode> = {
  sat: 'sat',
  sun: 'sun',
  mon: 'mon',
  tue: 'tue',
  wed: 'wed',
  thu: 'thu',
  fri: 'fri',
};

const UTC_DAY_TO_CODE: Record<number, WeekdayCode> = {
  6: 'sat',
  0: 'sun',
  1: 'mon',
  2: 'tue',
  3: 'wed',
  4: 'thu',
  5: 'fri',
};

const VALID_SHIFT_MODES = new Set<ShiftMode>([
  'standard',
  'night_cross_day',
  'shift_24h',
  'flexible',
]);

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const HMS_REGEX = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const DATE_KEY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });
  formatterCache.set(timeZone, fmt);
  return fmt;
}

function resolveTimeZone(timeZone?: string): string {
  const candidate = typeof timeZone === 'string' && timeZone.trim() ? timeZone.trim() : DEFAULT_TIMEZONE;
  try {
    getFormatter(candidate);
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function pad2(n: number): string {
  return String(Math.trunc(n)).padStart(2, '0');
}

function toValidDate(input: Date | string | null | undefined): Date | null {
  if (input === null || input === undefined || input === '') return null;
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseHHMM(raw: unknown, fallback = '08:00'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return HHMM_REGEX.test(trimmed) ? trimmed : fallback;
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function minutesToHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`;
}

/**
 * Adds `hours` to an `HH:MM` wall-clock time modulo 24 hours, returning `HH:MM`.
 */
export function addHoursToHHMM(startHHMM: string, hours: number): string {
  const safeStart = parseHHMM(startHHMM, '08:00');
  const h = Number(hours);
  if (!Number.isFinite(h) || h <= 0) return safeStart;
  return minutesToHHMM(hhmmToMinutes(safeStart) + Math.round(h * 60));
}

function clampDurationHours(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  const clamped = Math.min(24, Math.max(4, num));
  return Math.round(clamped * 10) / 10;
}

function normalizeShiftMode(raw: unknown): ShiftMode | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim() as ShiftMode;
  return VALID_SHIFT_MODES.has(trimmed) ? trimmed : null;
}

function parseDateKey(dateKey: string): { year: number; month: number; day: number } | null {
  const match = DATE_KEY_REGEX.exec(String(dateKey || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function shiftDateKeyByDays(dateKey: string, deltaDays: number): string {
  const parsed = parseDateKey(dateKey);
  if (!parsed) {
    return getZonedParts(new Date(), DEFAULT_TIMEZONE).dateKey;
  }
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + Math.trunc(deltaDays)));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function weekdayFromDateKey(dateKey: string): WeekdayCode {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return 'sat';
  const utcDay = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
  return UTC_DAY_TO_CODE[utcDay] || 'sat';
}

function saturdayWeekStartFromDateKey(dateKey: string): string {
  const parsed = parseDateKey(dateKey);
  if (!parsed) return shiftDateKeyByDays(getZonedParts(new Date(), DEFAULT_TIMEZONE).dateKey, 0);
  const utcDay = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
  const daysSinceSaturday = (utcDay + 1) % 7;
  return shiftDateKeyByDays(dateKey, -daysSinceSaturday);
}

function parseWeeklyCalendarJson(
  raw: EmployeeShiftInput['weekly_calendar_json']
): Partial<Record<WeekdayCode, WeekdayCalendarOverride>> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === '{}') return {};
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Partial<Record<WeekdayCode, WeekdayCalendarOverride>>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function nonNegativeNumber(val: unknown, fallback: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

/**
 * Extracts canonical calendar and clock components for a Date in the given IANA timezone.
 */
export function getZonedParts(
  date: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE
): ZonedParts {
  const tz = resolveTimeZone(timeZone);
  const safeDate = toValidDate(date) ?? new Date();
  const parts = getFormatter(tz).formatToParts(safeDate);

  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let weekday: WeekdayCode = 'sat';

  for (const part of parts) {
    if (part.type === 'year') year = Number(part.value);
    else if (part.type === 'month') month = Number(part.value);
    else if (part.type === 'day') day = Number(part.value);
    else if (part.type === 'hour') {
      const h = Number(part.value);
      hour = h === 24 ? 0 : h;
    } else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
    else if (part.type === 'weekday') {
      const key = part.value.slice(0, 3).toLowerCase();
      if (SHORT_WEEKDAY_TO_CODE[key]) weekday = SHORT_WEEKDAY_TO_CODE[key];
    }
  }

  const dateKey = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  const hhmm = `${pad2(hour)}:${pad2(minute)}`;
  const hms = `${hhmm}:${pad2(second)}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateKey,
    hhmm,
    hms,
    weekday,
    timeZone: tz,
  };
}

/**
 * Converts a wall-clock dateKey (YYYY-MM-DD) and time (HH:MM or HH:MM:SS) in `timeZone`
 * into an exact UTC Date, remaining accurate across Egypt DST spring-forward and fall-back transitions.
 */
export function zonedWallTimeToUtcDate(
  dateKey: string,
  hhmm: string,
  timeZone: string = DEFAULT_TIMEZONE
): Date {
  const tz = resolveTimeZone(timeZone);
  const parsedDate = parseDateKey(dateKey);
  if (!parsedDate) {
    return new Date(NaN);
  }
  const timeMatch = HMS_REGEX.exec(String(hhmm || '').trim());
  const hour = timeMatch ? Number(timeMatch[1]) : 0;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  const second = timeMatch && timeMatch[3] ? Number(timeMatch[3]) : 0;

  const targetUtcMs = Date.UTC(
    parsedDate.year,
    parsedDate.month - 1,
    parsedDate.day,
    hour,
    minute,
    second
  );

  let guessMs = targetUtcMs;
  for (let i = 0; i < 4; i++) {
    const zoned = getZonedParts(new Date(guessMs), tz);
    const zonedAsUtcMs = Date.UTC(
      zoned.year,
      zoned.month - 1,
      zoned.day,
      zoned.hour,
      zoned.minute,
      zoned.second
    );
    const offsetMs = zonedAsUtcMs - guessMs;
    const nextGuessMs = targetUtcMs - offsetMs;
    if (zonedAsUtcMs === targetUtcMs) {
      return new Date(guessMs);
    }
    guessMs = nextGuessMs;
  }

  return new Date(guessMs);
}

/**
 * Resolves an employee's effective shift configuration for a given weekday,
 * accounting for shift_mode, explicit shift_duration_hours (4..24), and weekly_calendar_json overrides.
 */
export function resolveEmployeeShiftConfig(
  emp: EmployeeShiftInput | null | undefined,
  weekdayCode?: WeekdayCode | string
): ResolvedShiftConfig {
  const safeEmp = emp || {};
  const calendar = parseWeeklyCalendarJson(safeEmp.weekly_calendar_json);
  const normalizedWeekday =
    typeof weekdayCode === 'string' && VALID_WEEKDAYS.includes(weekdayCode as WeekdayCode)
      ? (weekdayCode as WeekdayCode)
      : undefined;
  const dayOverride: WeekdayCalendarOverride | undefined = normalizedWeekday
    ? calendar[normalizedWeekday]
    : undefined;

  const isDayOff = Boolean(dayOverride?.is_off ?? dayOverride?.off ?? dayOverride?.day_off);

  const rawStart = dayOverride?.shift_start ?? dayOverride?.start ?? safeEmp.shift_start;
  const shiftStart = parseHHMM(rawStart, '08:00');

  const explicitOverrideEnd =
    dayOverride?.shift_end !== undefined
      ? dayOverride.shift_end
      : dayOverride?.end !== undefined
      ? dayOverride.end
      : undefined;
  const hasExplicitEmpEnd =
    typeof safeEmp.shift_end === 'string' && HHMM_REGEX.test(safeEmp.shift_end.trim());

  const overrideDuration = clampDurationHours(
    dayOverride?.shift_duration_hours ?? dayOverride?.duration_hours ?? dayOverride?.durationHours
  );
  const empDuration = clampDurationHours(safeEmp.shift_duration_hours);

  const explicitMode =
    normalizeShiftMode(dayOverride?.shift_mode ?? dayOverride?.mode) ??
    normalizeShiftMode(safeEmp.shift_mode);

  const rawEndStr =
    explicitOverrideEnd !== undefined
      ? explicitOverrideEnd
      : hasExplicitEmpEnd
      ? safeEmp.shift_end
      : undefined;
  const hasRawEnd = typeof rawEndStr === 'string' && HHMM_REGEX.test(rawEndStr.trim());
  const parsedEnd = hasRawEnd ? rawEndStr!.trim() : null;

  let durationHours: number;
  const usedOverrideDurationOnly =
    overrideDuration !== null && explicitOverrideEnd === undefined && explicitMode !== 'shift_24h';

  if (explicitMode === 'shift_24h') {
    durationHours = 24;
  } else if (explicitMode === 'flexible') {
    if (overrideDuration !== null) {
      durationHours = overrideDuration;
    } else if (empDuration !== null) {
      durationHours = empDuration;
    } else if (parsedEnd && parsedEnd !== shiftStart) {
      const startM = hhmmToMinutes(shiftStart);
      let endM = hhmmToMinutes(parsedEnd);
      if (endM <= startM) endM += 1440;
      durationHours = clampDurationHours((endM - startM) / 60) ?? 12;
    } else {
      durationHours = 12;
    }
  } else if (usedOverrideDurationOnly) {
    durationHours = overrideDuration!;
  } else if (parsedEnd) {
    if (parsedEnd === shiftStart) {
      durationHours = 24;
    } else {
      const startM = hhmmToMinutes(shiftStart);
      let endM = hhmmToMinutes(parsedEnd);
      if (endM <= startM) endM += 1440;
      const wallHours = Math.round(((endM - startM) / 60) * 10) / 10;
      durationHours =
        wallHours >= 1 && wallHours <= 24 ? wallHours : clampDurationHours(wallHours) ?? 12;
    }
  } else {
    durationHours = overrideDuration ?? empDuration ?? 12;
  }

  const startMinutes = hhmmToMinutes(shiftStart);
  const preliminaryDurationMinutes = Math.round(durationHours * 60);
  const effectiveEndForMode =
    explicitMode === 'flexible' || explicitMode === 'shift_24h' || usedOverrideDurationOnly || !parsedEnd
      ? minutesToHHMM(startMinutes + preliminaryDurationMinutes)
      : parsedEnd;

  let shiftMode: ShiftMode;
  if (explicitMode === 'flexible' || explicitMode === 'shift_24h') {
    shiftMode = explicitMode;
  } else if (durationHours === 24) {
    shiftMode = 'shift_24h';
  } else if (
    usedOverrideDurationOnly
      ? startMinutes + preliminaryDurationMinutes > 1440
      : effectiveEndForMode < shiftStart
  ) {
    shiftMode = 'night_cross_day';
  } else {
    shiftMode = 'standard';
  }

  if (shiftMode === 'shift_24h') {
    durationHours = 24;
  }

  const durationMinutes = Math.round(durationHours * 60);
  const shiftEnd =
    parsedEnd &&
    explicitMode !== 'flexible' &&
    !usedOverrideDurationOnly &&
    durationHours !== 24
      ? parsedEnd
      : minutesToHHMM(startMinutes + durationMinutes);

  const endMinutes = hhmmToMinutes(shiftEnd);
  const crossesMidnight = durationMinutes === 1440 || endMinutes <= startMinutes;

  return {
    shiftMode,
    shiftStart,
    shiftEnd,
    durationHours,
    durationMinutes,
    isDayOff,
    crossesMidnight,
  };
}

/**
 * Resolves the canonical scheduled shift window for an employee around `eventDate` in `timeZone`.
 * Picks the nearest candidate shift start within [-6h, +12h] across (yesterday, today, tomorrow)
 * so post-midnight night-shift check-ins and 24-hour shifts never suffer false 12h late penalties.
 */
export function resolveScheduledShiftWindow(
  emp: EmployeeShiftInput | null | undefined,
  eventDate: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE
): ScheduledShiftWindow {
  const tz = resolveTimeZone(timeZone);
  const safeDate = toValidDate(eventDate) ?? new Date();
  const zoned = getZonedParts(safeDate, tz);
  const todayKey = zoned.dateKey;
  const candidateKeys = [
    shiftDateKeyByDays(todayKey, -1),
    todayKey,
    shiftDateKeyByDays(todayKey, 1),
  ];

  const candidates = candidateKeys.map((shiftDateKey) => {
    const weekday = weekdayFromDateKey(shiftDateKey);
    const cfg = resolveEmployeeShiftConfig(emp, weekday);
    const scheduledStartUtc = zonedWallTimeToUtcDate(shiftDateKey, cfg.shiftStart, tz);

    let scheduledEndUtc: Date;
    if (cfg.shiftMode === 'flexible') {
      scheduledEndUtc = new Date(scheduledStartUtc.getTime() + cfg.durationMinutes * 60000);
    } else if (cfg.shiftMode === 'shift_24h' || cfg.durationMinutes === 1440) {
      const endKey = shiftDateKeyByDays(shiftDateKey, 1);
      scheduledEndUtc = zonedWallTimeToUtcDate(endKey, cfg.shiftStart, tz);
    } else {
      const endKey = cfg.crossesMidnight ? shiftDateKeyByDays(shiftDateKey, 1) : shiftDateKey;
      scheduledEndUtc = zonedWallTimeToUtcDate(endKey, cfg.shiftEnd, tz);
    }

    const scheduledDurationMinutes = Math.max(
      1,
      Math.round((scheduledEndUtc.getTime() - scheduledStartUtc.getTime()) / 60000)
    );
    const deltaMs = safeDate.getTime() - scheduledStartUtc.getTime();
    return {
      shiftDateKey,
      scheduledStartUtc,
      scheduledEndUtc,
      scheduledDurationMinutes,
      shiftMode: cfg.shiftMode,
      deltaMs,
      deltaHours: deltaMs / 3600000,
    };
  });

  // 1. Prefer candidates whose start falls in [-6h, +12h] relative to eventDate, nearest start wins
  const inPrimaryWindow = candidates.filter((c) => c.deltaHours >= -6 && c.deltaHours <= 12);
  let chosen =
    inPrimaryWindow.length > 0
      ? inPrimaryWindow.reduce((best, cur) =>
          Math.abs(cur.deltaMs) < Math.abs(best.deltaMs) ? cur : best
        )
      : undefined;

  // 2. Fallback: active shift window [start - 6h, end] (covers 24h or 16h shifts checked late)
  if (!chosen) {
    const inActiveSpan = candidates.filter(
      (c) =>
        safeDate.getTime() >= c.scheduledStartUtc.getTime() - 6 * 3600000 &&
        safeDate.getTime() <= c.scheduledEndUtc.getTime()
    );
    if (inActiveSpan.length > 0) {
      chosen = inActiveSpan.reduce((best, cur) =>
        Math.abs(cur.deltaMs) < Math.abs(best.deltaMs) ? cur : best
      );
    }
  }

  // 3. Final fallback: today's anchor shift
  if (!chosen) {
    chosen = candidates[1];
  }

  return {
    shiftDateKey: chosen.shiftDateKey,
    scheduledStartUtc: chosen.scheduledStartUtc,
    scheduledEndUtc: chosen.scheduledEndUtc,
    scheduledStartIso: chosen.scheduledStartUtc.toISOString(),
    scheduledEndIso: chosen.scheduledEndUtc.toISOString(),
    scheduledDurationMinutes: chosen.scheduledDurationMinutes,
    shiftMode: chosen.shiftMode,
  };
}

/**
 * Computes punctuality, late/early/overtime, net worked minutes, and auto-checkout deadline for a shift.
 */
export function computeShiftMetrics(input: ShiftMetricsInput): ShiftMetricsResult {
  const scheduledStart = toValidDate(input.scheduledStartUtc) ?? new Date();
  const scheduledEnd =
    toValidDate(input.scheduledEndUtc) ?? new Date(scheduledStart.getTime() + 12 * 3600000);
  const actualIn = toValidDate(input.actualCheckInUtc) ?? scheduledStart;
  const actualOut = toValidDate(input.actualCheckOutUtc);

  const policy = input.policy || {};
  const lateGrace = nonNegativeNumber(policy.late_grace_minutes, 10);
  const earlyArrivalThreshold = nonNegativeNumber(policy.early_arrival_min_minutes, 5);
  const earlyLeaveThreshold = nonNegativeNumber(policy.early_leave_min_minutes, 10);
  const overtimeThreshold = nonNegativeNumber(policy.overtime_min_minutes, 15);
  const autoCheckoutGrace = nonNegativeNumber(policy.auto_checkout_grace_minutes, 120);

  const autoClosed = Boolean(input.autoClosed);
  const totalBreakMinutes = Math.max(0, Math.round(Number(input.totalBreakMinutes || 0) || 0));

  const rawLateMin = Math.floor((actualIn.getTime() - scheduledStart.getTime()) / 60000);
  const lateMinutes = rawLateMin > lateGrace ? rawLateMin : 0;

  const rawEarlyArrivalMin = Math.floor((scheduledStart.getTime() - actualIn.getTime()) / 60000);
  const earlyArrivalMinutes =
    rawEarlyArrivalMin >= earlyArrivalThreshold ? Math.min(60, rawEarlyArrivalMin) : 0;

  let earlyLeaveMinutes = 0;
  let overtimeMinutes = 0;
  let netWorkedMinutes = 0;

  if (actualOut) {
    const grossWorkedMinutes = Math.max(
      0,
      Math.round((actualOut.getTime() - actualIn.getTime()) / 60000)
    );
    netWorkedMinutes = Math.max(0, grossWorkedMinutes - totalBreakMinutes);

    if (!autoClosed) {
      const rawEarlyLeaveMin = Math.floor((scheduledEnd.getTime() - actualOut.getTime()) / 60000);
      earlyLeaveMinutes = rawEarlyLeaveMin >= earlyLeaveThreshold ? rawEarlyLeaveMin : 0;

      const rawOvertimeMin = Math.floor((actualOut.getTime() - scheduledEnd.getTime()) / 60000);
      overtimeMinutes = rawOvertimeMin >= overtimeThreshold ? rawOvertimeMin : 0;
    }
  }

  let punctualityStatus: PunctualityStatus;
  if (autoClosed) {
    punctualityStatus = 'auto_closed';
  } else if (lateMinutes > 0) {
    punctualityStatus = 'late';
  } else if (earlyArrivalMinutes > 0) {
    punctualityStatus = 'early';
  } else {
    punctualityStatus = 'on_time';
  }

  const autoCloseDeadlineUtc = new Date(scheduledEnd.getTime() + autoCheckoutGrace * 60000);
  const scheduledDurationMinutes = Math.max(
    1,
    Math.round((scheduledEnd.getTime() - scheduledStart.getTime()) / 60000)
  );

  return {
    lateMinutes,
    earlyArrivalMinutes,
    earlyLeaveMinutes,
    overtimeMinutes,
    netWorkedMinutes,
    scheduledDurationMinutes,
    punctualityStatus,
    autoCloseDeadlineUtc,
    autoCloseDeadlineIso: autoCloseDeadlineUtc.toISOString(),
  };
}

/**
 * Returns true if an open shift has passed scheduled_end + auto_checkout_grace_minutes.
 */
export function isShiftOverdueForAutoCheckout(
  shift: ShiftOverdueInput | null | undefined,
  now: Date = new Date(),
  policy?: AttendancePolicyConfig | null
): boolean {
  if (!shift) return false;
  if (shift.status && shift.status !== 'open') return false;
  if (shift.check_out_at || shift.checkOutAt) return false;
  if (shift.auto_closed || shift.autoClosed) return false;

  const nowDate = toValidDate(now) ?? new Date();
  let scheduledEnd = toValidDate(
    shift.scheduled_end ?? shift.scheduledEnd ?? shift.scheduled_end_utc ?? shift.scheduledEndUtc
  );

  if (!scheduledEnd) {
    const scheduledStart = toValidDate(shift.scheduled_start ?? shift.scheduledStart);
    const durMin = Number(shift.scheduled_duration_minutes ?? shift.scheduledDurationMinutes ?? 0);
    if (scheduledStart && Number.isFinite(durMin) && durMin > 0) {
      scheduledEnd = new Date(scheduledStart.getTime() + durMin * 60000);
    }
  }

  if (!scheduledEnd) return false;

  const graceMin = nonNegativeNumber(policy?.auto_checkout_grace_minutes, 120);
  const deadlineMs = scheduledEnd.getTime() + graceMin * 60000;
  return nowDate.getTime() >= deadlineMs;
}

/**
 * Produces day-by-day calendar entries and monthly attendance/bonus aggregates for an employee.
 */
export function computeMonthlyEmployeeSummary(
  input: MonthlySummaryInput
): MonthlyEmployeeSummary {
  const {
    employee,
    shifts = [],
    dayOffDefault,
    dayOffOverrides,
    fromDateKey,
    toDateKey,
    policy,
    explicitAbsences = [],
  } = input;

  const todayDateKey =
    input.todayDateKey && parseDateKey(input.todayDateKey)
      ? input.todayDateKey
      : getZonedParts(new Date(), DEFAULT_TIMEZONE).dateKey;

  const bonusPerfectDays = nonNegativeNumber(policy?.bonus_perfect_attendance_days, 26);
  const bonusMaxLate = nonNegativeNumber(policy?.bonus_max_late_minutes_month, 30);

  const normalizedDefaultOff =
    typeof dayOffDefault === 'string' && VALID_WEEKDAYS.includes(dayOffDefault as WeekdayCode)
      ? (dayOffDefault as WeekdayCode)
      : null;

  const weekOffOverrides = new Map<string, WeekdayCode>();
  const dateOffOverrides = new Map<string, boolean>();

  if (Array.isArray(dayOffOverrides)) {
    for (const ov of dayOffOverrides) {
      if (!ov || !ov.week_start_date) continue;
      const code = String(ov.day_of_week || '').trim() as WeekdayCode;
      if (VALID_WEEKDAYS.includes(code)) {
        weekOffOverrides.set(ov.week_start_date, code);
      }
    }
  } else if (dayOffOverrides && typeof dayOffOverrides === 'object') {
    for (const [k, v] of Object.entries(dayOffOverrides)) {
      if (typeof v === 'boolean') {
        dateOffOverrides.set(k, v);
      } else if (typeof v === 'string' && VALID_WEEKDAYS.includes(v as WeekdayCode)) {
        weekOffOverrides.set(k, v as WeekdayCode);
      }
    }
  }

  const shiftsByDate = new Map<string, AttendanceShiftRecord[]>();
  for (const s of shifts) {
    const key = s.shift_date_key || s.shiftDateKey || '';
    if (!key) continue;
    const arr = shiftsByDate.get(key);
    if (arr) arr.push(s);
    else shiftsByDate.set(key, [s]);
  }

  const explicitAbsenceByDate = new Map<string, ExplicitAbsenceRecord>();
  for (const abs of explicitAbsences) {
    if (!abs) continue;
    const absStatus = String(abs.status ?? 'active').trim().toLowerCase();
    if (absStatus === 'cancelled') continue;
    const key = String(abs.date_key || '').trim();
    if (!key) continue;
    explicitAbsenceByDate.set(key, abs);
  }

  const days: MonthlyCalendarEntry[] = [];
  let daysPresent = 0;
  let totalShifts = 0;
  let countedShiftDays = 0;
  let reopenNewShiftsCount = 0;
  let extraShiftsCount = 0;
  let daysOnTime = 0;
  let daysEarly = 0;
  let daysLate = 0;
  let daysAbsent = 0;
  let daysExcusedAbsence = 0;
  let explicitAbsenceCount = 0;
  let daysScheduledOff = 0;
  let daysWorkedOnOff = 0;
  let autoClosedCount = 0;
  let totalNetMinutes = 0;
  let totalScheduledMinutes = 0;
  let totalOvertimeMinutes = 0;
  let totalLateMinutes = 0;
  let totalEarlyArrivalMinutes = 0;
  let totalEarlyLeaveMinutes = 0;
  let totalBreakMinutes = 0;

  let cursor = parseDateKey(fromDateKey) ? fromDateKey : todayDateKey;
  const endKey = parseDateKey(toDateKey) ? toDateKey : cursor;

  // Guard against inverted or runaway ranges (max 400 days)
  for (let i = 0; i < 400 && cursor <= endKey; i++) {
    const weekday = weekdayFromDateKey(cursor);
    const weekStartSat = saturdayWeekStartFromDateKey(cursor);
    const cfg = resolveEmployeeShiftConfig(employee, weekday);

    let isScheduledOff = false;
    if (dateOffOverrides.has(cursor)) {
      isScheduledOff = Boolean(dateOffOverrides.get(cursor));
    } else if (weekOffOverrides.has(weekStartSat)) {
      isScheduledOff = weekOffOverrides.get(weekStartSat) === weekday;
    } else if (normalizedDefaultOff) {
      isScheduledOff = normalizedDefaultOff === weekday;
    }
    if (cfg.isDayOff) {
      isScheduledOff = true;
    }

    const dayShifts = shiftsByDate.get(cursor) || [];
    if (dayShifts.length > 0) {
      daysPresent += 1;
      totalShifts += dayShifts.length;
      if (isScheduledOff) {
        daysWorkedOnOff += 1;
      }

      let dayNet = 0;
      let dayScheduled = 0;
      let dayOvertime = 0;
      let dayLate = 0;
      let dayEarlyArr = 0;
      let dayEarlyLeave = 0;
      let dayBreak = 0;
      let dayCountedShifts = 0;
      let dayReopenNewShifts = 0;
      let dayExtraShifts = 0;
      let dayAutoClosed = false;
      let dayNeedsReview = false;
      let firstCheckIn: string | null = null;
      let lastCheckOut: string | null = null;
      let hasExplicitLate = false;
      let hasExplicitEarly = false;

      for (const sh of dayShifts) {
        const shMode = String(sh.shift_mode ?? sh.shiftMode ?? '').trim();
        const isExtraShift = shMode === 'extra_shift';
        const isReopenNewShift = shMode === 'reopen_new_shift';
        const shNet = Number(sh.net_worked_minutes ?? sh.netWorkedMinutes ?? 0) || 0;
        const shSched = isExtraShift
          ? 0
          : Number(sh.scheduled_duration_minutes ?? sh.scheduledDurationMinutes ?? 0) ||
            cfg.durationMinutes;
        const rawOt = Number(sh.overtime_minutes ?? sh.overtimeMinutes ?? 0) || 0;
        const shOt = isExtraShift ? Math.max(rawOt, shNet) : rawOt;
        const shLate = Number(sh.late_minutes ?? sh.lateMinutes ?? 0) || 0;
        const shEarlyArr = Number(sh.early_arrival_minutes ?? sh.earlyArrivalMinutes ?? 0) || 0;
        const shEarlyLeave = Number(sh.early_leave_minutes ?? sh.earlyLeaveMinutes ?? 0) || 0;
        const shBreak = Number(sh.total_break_minutes ?? sh.totalBreakMinutes ?? 0) || 0;
        const pStatus = String(sh.punctuality_status ?? sh.punctualityStatus ?? '');
        const shAuto = Boolean(sh.auto_closed ?? sh.autoClosed) || pStatus === 'auto_closed';
        const shReview = Boolean(sh.needs_hr_review ?? sh.needsHrReview);

        if (isExtraShift) {
          dayExtraShifts += 1;
        } else {
          dayCountedShifts += 1;
          if (isReopenNewShift) dayReopenNewShifts += 1;
        }

        dayNet += shNet;
        dayScheduled += shSched;
        dayOvertime += shOt;
        dayLate += shLate;
        dayEarlyArr += shEarlyArr;
        dayEarlyLeave += shEarlyLeave;
        dayBreak += shBreak;
        if (shAuto) dayAutoClosed = true;
        if (shReview) dayNeedsReview = true;
        if (pStatus === 'late' || shLate > 0) hasExplicitLate = true;
        if (pStatus === 'early' || shEarlyArr > 0) hasExplicitEarly = true;

        const cIn = sh.check_in_at ?? sh.checkInAt ?? null;
        const cOut = sh.check_out_at ?? sh.checkOutAt ?? null;
        if (cIn && (!firstCheckIn || cIn < firstCheckIn)) firstCheckIn = cIn;
        if (cOut && (!lastCheckOut || cOut > lastCheckOut)) lastCheckOut = cOut;
      }

      countedShiftDays += dayCountedShifts;
      reopenNewShiftsCount += dayReopenNewShifts;
      extraShiftsCount += dayExtraShifts;
      totalNetMinutes += dayNet;
      totalScheduledMinutes += dayScheduled;
      totalOvertimeMinutes += dayOvertime;
      totalLateMinutes += dayLate;
      totalEarlyArrivalMinutes += dayEarlyArr;
      totalEarlyLeaveMinutes += dayEarlyLeave;
      totalBreakMinutes += dayBreak;

      let punctualityStatus: PunctualityStatus;
      if (dayAutoClosed) {
        punctualityStatus = 'auto_closed';
        autoClosedCount += 1;
      } else if (hasExplicitLate) {
        punctualityStatus = 'late';
        daysLate += 1;
      } else if (hasExplicitEarly) {
        punctualityStatus = 'early';
        daysEarly += 1;
      } else {
        punctualityStatus = 'on_time';
        daysOnTime += 1;
      }

      const status: CalendarDayStatus = isScheduledOff ? 'worked_on_off' : punctualityStatus;

      days.push({
        dateKey: cursor,
        weekday,
        isScheduledOff,
        status,
        punctualityStatus,
        shiftCount: dayShifts.length,
        countedShiftDays: dayCountedShifts,
        reopenNewShiftCount: dayReopenNewShifts,
        extraShiftCount: dayExtraShifts,
        netWorkedMinutes: dayNet,
        scheduledDurationMinutes: dayScheduled,
        overtimeMinutes: dayOvertime,
        lateMinutes: dayLate,
        earlyArrivalMinutes: dayEarlyArr,
        earlyLeaveMinutes: dayEarlyLeave,
        totalBreakMinutes: dayBreak,
        autoClosed: dayAutoClosed,
        needsHrReview: dayNeedsReview,
        checkInAt: firstCheckIn,
        checkOutAt: lastCheckOut,
        shifts: dayShifts,
      });
    } else {
      let status: CalendarDayStatus;
      const explicitAbs = explicitAbsenceByDate.get(cursor);
      if (explicitAbs) {
        explicitAbsenceCount += 1;
        const absType = String(explicitAbs.absence_type || 'unexcused').trim().toLowerCase();
        if (absType === 'excused' || absType === 'sick') {
          status = 'excused_absence';
          daysExcusedAbsence += 1;
        } else {
          status = 'absent';
          daysAbsent += 1;
        }
      } else if (isScheduledOff) {
        status = 'day_off';
        if (cursor <= todayDateKey) {
          daysScheduledOff += 1;
        }
      } else if (cursor < todayDateKey) {
        status = 'absent';
        daysAbsent += 1;
      } else {
        status = 'upcoming';
      }

      days.push({
        dateKey: cursor,
        weekday,
        isScheduledOff,
        status,
        punctualityStatus: null,
        shiftCount: 0,
        countedShiftDays: 0,
        reopenNewShiftCount: 0,
        extraShiftCount: 0,
        netWorkedMinutes: 0,
        scheduledDurationMinutes: isScheduledOff ? 0 : cfg.durationMinutes,
        overtimeMinutes: 0,
        lateMinutes: 0,
        earlyArrivalMinutes: 0,
        earlyLeaveMinutes: 0,
        totalBreakMinutes: 0,
        autoClosed: false,
        needsHrReview: false,
        checkInAt: null,
        checkOutAt: null,
        shifts: [],
      });
    }

    cursor = shiftDateKeyByDays(cursor, 1);
  }

  const evaluatedDays = daysPresent + daysAbsent;
  let punctualityScore = 100;
  if (evaluatedDays > 0) {
    const weightedPoints =
      (daysOnTime + daysEarly) * 100 + daysLate * 65 + autoClosedCount * 50;
    punctualityScore = Math.max(0, Math.min(100, Math.round(weightedPoints / evaluatedDays)));
  }

  const reasons: string[] = [];
  const effectivePresentForBonus = Math.max(daysPresent, countedShiftDays);
  if (effectivePresentForBonus < bonusPerfectDays) {
    reasons.push(`أيام الحضور (${effectivePresentForBonus}) أقل من المطلوب (${bonusPerfectDays} يوم)`);
  }
  if (totalLateMinutes > bonusMaxLate) {
    reasons.push(`إجمالي التأخير (${totalLateMinutes} د) تجاوز الحد (${bonusMaxLate} د)`);
  }
  if (daysAbsent > 0) {
    reasons.push(`يوجد ${daysAbsent} يوم غياب`);
  }
  if (autoClosedCount > 0) {
    reasons.push(`يوجد ${autoClosedCount} وردية مغلقة تلقائياً`);
  }

  const bonusEligible = reasons.length === 0;
  const bonusReason = bonusEligible
    ? 'مستحق للحافز — التزام كامل بالحضور والمواعيد'
    : reasons.join(' • ');

  return {
    fromDateKey,
    toDateKey: endKey,
    todayDateKey,
    days,
    daysPresent,
    totalShifts,
    countedShiftDays,
    reopenNewShiftsCount,
    extraShiftsCount,
    daysOnTime,
    daysEarly,
    daysLate,
    daysAbsent,
    daysExcusedAbsence,
    explicitAbsenceCount,
    daysScheduledOff,
    daysWorkedOnOff,
    autoClosedCount,
    totalNetMinutes,
    totalScheduledMinutes,
    totalOvertimeMinutes,
    totalLateMinutes,
    totalEarlyArrivalMinutes,
    totalEarlyLeaveMinutes,
    totalBreakMinutes,
    punctualityScore,
    bonusEligible,
    bonusReason,
  };
}

/**
 * Breaks down an employee's attendance summary across each calendar month overlapping [fromDateKey, toDateKey].
 */
export function computeMultiMonthBreakdown(
  params: MonthlySummaryInput
): MultiMonthBreakdownResult {
  const fallbackKey =
    params.todayDateKey && parseDateKey(params.todayDateKey)
      ? params.todayDateKey
      : getZonedParts(new Date(), DEFAULT_TIMEZONE).dateKey;

  const fromParsed = parseDateKey(params.fromDateKey) ?? parseDateKey(fallbackKey)!;
  const toParsed = parseDateKey(params.toDateKey) ?? fromParsed;

  const fromKey = `${String(fromParsed.year).padStart(4, '0')}-${pad2(fromParsed.month)}-${pad2(fromParsed.day)}`;
  const toKey = `${String(toParsed.year).padStart(4, '0')}-${pad2(toParsed.month)}-${pad2(toParsed.day)}`;

  if (fromKey > toKey) {
    return { months: [] };
  }

  const months: MultiMonthBreakdownEntry[] = [];
  let year = fromParsed.year;
  let month = fromParsed.month;

  for (let i = 0; i < 120 && (year < toParsed.year || (year === toParsed.year && month <= toParsed.month)); i++) {
    const monthKey = `${String(year).padStart(4, '0')}-${pad2(month)}`;
    const monthStart = `${monthKey}-01`;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthEnd = `${monthKey}-${pad2(daysInMonth)}`;

    const sliceFrom = monthStart > fromKey ? monthStart : fromKey;
    const sliceTo = monthEnd < toKey ? monthEnd : toKey;

    const summary = computeMonthlyEmployeeSummary({
      ...params,
      fromDateKey: sliceFrom,
      toDateKey: sliceTo,
    });

    months.push({
      monthKey,
      labelAr: `${ARABIC_MONTH_NAMES[month - 1] || monthKey} ${year}`,
      daysPresent: summary.daysPresent,
      totalShifts: summary.totalShifts,
      countedShiftDays: summary.countedShiftDays,
      reopenNewShiftsCount: summary.reopenNewShiftsCount,
      extraShiftsCount: summary.extraShiftsCount,
      daysAbsent: summary.daysAbsent,
      daysExcusedAbsence: summary.daysExcusedAbsence,
      daysLate: summary.daysLate,
      totalNetMinutes: summary.totalNetMinutes,
      totalOvertimeMinutes: summary.totalOvertimeMinutes,
      totalLateMinutes: summary.totalLateMinutes,
      punctualityScore: summary.punctualityScore,
    });

    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  return { months };
}
