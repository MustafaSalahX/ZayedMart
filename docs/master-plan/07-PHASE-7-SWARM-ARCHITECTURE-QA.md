# Phase 7 — 10-Agent Swarm Execution & QA Verification Plan

## 10-Agent Swarm Allocation (Disjoint File Ownership Per Wave)

| # | Worker Name | Wave | Workspace | Owned Files |
|---|---|---|---|---|
| 1 | `db-migrations` | 1 & 2 | `share` | `supabase/migrations/20261129000001_odoo_attendance_rbac_payroll.sql`, `apps/api/src/database/schema-v5.ts`, `apps/api/src/database/database.service.ts`, `apps/api/src/app.module.ts`, `apps/api/src/bootstrap/bootstrap.module.ts` |
| 2 | `odoo-attendance-engine` | 1 | `share` | `packages/shared/src/attendance-engine.ts`, `packages/shared/src/utils.ts`, `packages/shared/src/index.ts`, `apps/api/src/odoo/odoo.module.ts`, `packages/shared/test/attendance-engine.test.mjs` |
| 3 | `stitch-theme-perf` | 1 & 3 | `share` | Wave 1: `index.html`, `styles/*.css`, `themeRegistry.js`, `themeContext.jsx`, `themeArchitecture.js`, `AmbientBackdrop.jsx`, `DESIGN.md`; Wave 3: `navigation.js`, `api.js`, `App.jsx`, `AppShell.jsx`, `TopBar.jsx`, `BottomNav.jsx`, `ShadcnSidebar.jsx`, `SettingsView.jsx`, `AdminDashboard.jsx` |
| 4 | `rbac-roles-api` | 2 | `share` | `packages/shared/src/rbac.ts`, `apps/api/src/rbac/rbac.module.ts`, `apps/api/src/auth/auth.module.ts`, `apps/api/src/attendance/attendance-requests.controller.ts`, `apps/api/src/attendance/attendance.module.ts`, `apps/api/src/employees/employees.module.ts` |
| 5 | `hr-payroll-api` | 2 | `share` | `apps/api/src/hr/hr.module.ts`, `apps/api/src/payroll/payroll.module.ts`, `apps/api/src/profile/profile.module.ts` |
| 6 | `requests-kiosk-ui` | 3 | `share` | `MyAttendanceView.jsx`, `SecurityRequestsQueue.jsx`, `KioskLockView.jsx`, `AttendanceView.jsx` |
| 7 | `hr-accountant-ui` | 3 | `share` | `HrAttendanceView.jsx`, `AccountantPayrollView.jsx`, `OdooSyncSettingsCard.jsx`, `payrollExport.js` |
| 8 | `profile-rbac-ui` | 3 | `share` | `MyProfileView.jsx`, `RbacSecurityPanel.jsx`, `WhiteLabelSettingsCard.jsx` |
| 9 | `backend-verifier` | 2 & 4 | `inherit` | Runs `npm run typecheck`, `attendance-engine.test.mjs`, and `apps/api/test/v5-enterprise.test.mjs` |
| 10 | `frontend-ux-verifier` | 4 | `inherit` | Runs `npm run build`, `impeccable detect`, and mobile (375×812) + desktop (1440×900) live browser E2E verification |

*(Plus `monitor` using `swarm_monitor` to detect stalls).*

## Verification Gates
- **Gate 1 (Post-Wave 1)**: `npm run typecheck` + `node --test packages/shared/test/attendance-engine.test.mjs`
- **Gate 2 (Post-Wave 2)**: `npm run typecheck` + `npm run build --workspace=@zayed-mart/api` + `apps/api/test/v5-enterprise.test.mjs`
- **Gate 3 (Post-Wave 3)**: `npm run build` + `impeccable detect` + live browser E2E across all roles + `graphify update .`
