# Phase 1 — Odoo-Grade Attendance Engine & Optional Odoo Sync Connector

## Root Causes Eliminated

| Current Bug | Root Cause in Codebase | Phase 1 Fix |
|---|---|---|
| Employees constantly marked "Late" (`late_minutes > 0`) | `getLocalDateKey`, `getLocalTimeHMS`, `computeLateMinutes` in `packages/shared/src/utils.ts` used server-local (UTC on Vercel = 2–3h drift from Cairo) and compared against static `shift_start` | Replace ALL attendance date/time math with canonical **`Africa/Cairo` (configurable per branch) helpers** using `Intl.DateTimeFormat` + per-employee/per-weekday schedule resolution |
| 24-hour shift broken | `computeShiftDurationHours` returned `12` whenever `diffHours <= 0 \|\| diffHours >= 24` | Explicit `shift_mode` (`standard`, `night_cross_day`, `shift_24h`, `flexible`) + explicit `shift_duration_hours` (supports 4h–24h cleanly) |
| Forgotten check-out stays "present" next day | `findOpenShiftForEmployee` left shifts open `<= 22h` and `getBootstrapData` dragged yesterday's evening shift into today | **Odoo-style Smart Auto-Checkout**: auto-closes unclosed shifts at `scheduled_end + auto_checkout_grace_minutes` (default 120m), marks `auto_closed=1`, `needs_hr_review=1`, keeps yesterday strictly on yesterday's `shift_date_key` |
| No bonus/discipline metrics | Raw punch logs only, no daily shift rollups | **`attendance_shifts` table (Odoo `hr.attendance`)** tracking `late_minutes`, `early_arrival_minutes`, `early_leave_minutes`, `overtime_minutes`, `total_break_minutes`, `net_worked_minutes`, `punctuality_status` |

## Canonical Engine (`packages/shared/src/attendance-engine.ts`)
- `DEFAULT_TIMEZONE = 'Africa/Cairo'`
- `getZonedParts(date, timeZone)` & `zonedWallTimeToUtcDate(dateKey, hhmm, timeZone)` (DST-safe)
- `resolveEmployeeShiftConfig(emp, weekdayCode)` — resolves `shift_mode`, `shift_start`, `shift_end`, `shift_duration_hours`, `weekly_calendar_json`
- `resolveScheduledShiftWindow(emp, eventDate, timeZone)` — picks exact UTC start/end & canonical Cairo `shiftDateKey`
- `computeShiftMetrics(...)` — computes `lateMinutes`, `earlyArrivalMinutes`, `earlyLeaveMinutes`, `overtimeMinutes`, `netWorkedMinutes`, `punctualityStatus`, `autoCloseDeadlineUtc`
- `isShiftOverdueForAutoCheckout(shift, now, policy)`
- `computeMonthlyEmployeeSummary(...)` — day-by-day calendar + monthly totals + `punctualityScore` + `bonusEligible`

## Optional Odoo JSON-RPC Connector (`apps/api/src/odoo/odoo.module.ts`)
- Standard Odoo `/jsonrpc` (`common.authenticate`, `object.execute_kw` for `hr.employee` & `hr.attendance`) using built-in Node 22 `fetch`.
- AES-256-GCM encrypted `api_key_cipher` via `common/crypto.util.ts`.
- Endpoints (`@RequirePermission('settings:manage')`): `GET /api/odoo/config`, `PUT /api/odoo/config`, `POST /api/odoo/test-connection`, `POST /api/odoo/sync-employees`, `POST /api/odoo/sync-attendance`.
