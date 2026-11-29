# Phase 4 — Full Dedicated Employee Profile Hub (`MyProfileView.jsx`)

- Promoted from a modal to a dedicated full-page tab (`حسابي`) in both mobile `BottomNav` and desktop `ShadcnSidebar`.
- **Header**: Large circular avatar with 1-tap photo upload/preset picker, name, role badge, department, shift pattern (`8س / 12س / 24س`), expandable QR badge.
- **Monthly KPI Strip**: Days present, days absent, scheduled off days, worked-on-off days, net hours, overtime hours, late minutes, early arrival minutes, punctuality score, bonus eligibility.
- **Interactive Monthly Calendar (`GET /api/profile/calendar`)**: Color-coded Sat–Fri day cells (`on_time`, `early`, `late`, `auto_closed`, `absent`, `day_off`, `worked_on_off`). Tapping any day opens a detailed day card showing exact check-in time, breaks, check-out time, approver (Security/CCTV), CCTV status, and notes.
- **Sub-Tabs**: `تقويم الحضور` | `سجل طلباتي` | `الأمان وكلمة المرور` (username, password, active sessions).
- **Security Guard**: Regular users can ONLY query their own `employee_id`; HR/Admin/Manager can inspect any employee's calendar via `inspectEmployeeId`.
