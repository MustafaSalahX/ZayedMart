# Phase 2 — Dynamic RBAC Role Builder + HR & Accountant Modules

## Built-In Roles & Permission Fixes (`packages/shared/src/rbac.ts`)
1. **`hr` (الموارد البشرية)**: `attendance:read`, `attendance:write`, `attendance:self_request`, `attendance:hr_review`, `attendance:policy_manage`, `staff:manage`, `schedule:read`, `schedule:manage`, `schedule:swap_request`, `reports:view`, `reports:export`, `audit:view`, `records:manage`, `profile:view`, `profile:edit_self`, `chat:read`, `chat:write`.
2. **`accountant` (المحاسب)**: `attendance:read`, `attendance:self_request`, `payroll:read`, `payroll:manage`, `payroll:export`, `reports:view`, `reports:export`, `profile:view`, `profile:edit_self`, `chat:read`, `chat:write`. Strictly NO `attendance:write` or `records:manage`.
3. **Security & CCTV Fixes**: Grant `attendance:kiosk` + `attendance:requests_approve` to `security` and `cctv`.
4. **All Operational Roles**: Grant `attendance:self_request`, `profile:view`, `profile:edit_self`.
5. **New Permissions**: `attendance:self_request`, `attendance:requests_approve`, `attendance:hr_review`, `attendance:policy_manage`, `payroll:read`, `payroll:manage`, `payroll:export`, `roles:manage`.

## Dynamic Custom Roles (`custom_roles` + `apps/api/src/rbac/rbac.module.ts`)
- `POST /api/rbac/roles`, `PUT /api/rbac/roles/:roleId`, `DELETE /api/rbac/roles/:roleId` (`users:manage | roles:manage`).
- `GET /api/rbac/overview` merges `ROLES_METADATA` + `custom_roles`.
- `DatabaseService.getRolePermissions(role)` resolves both built-in and custom roles seamlessly.

## HR Command Center (`apps/api/src/hr/hr.module.ts` + `HrAttendanceView.jsx`)
- `GET /api/hr/attendance-summary?from=&to=&department=&shift_mode=&branch_id=`
- `POST /api/hr/shifts/:shiftId/resolve-review`
- `GET/PUT /api/hr/policy`
- `GET /api/hr/branches` & `PUT /api/hr/branches/:id` (White-Label branding & multi-branch config)

## Accountant Payroll Hub (`apps/api/src/payroll/payroll.module.ts` + `AccountantPayrollView.jsx`)
- `GET /api/payroll/monthly?month=YYYY-MM&branch_id=`
- `PUT /api/payroll/employee-rate/:employeeId` (`base_salary`, `daily_rate`, `hourly_rate`)
- `POST/DELETE /api/payroll/adjustments` (`bonus`, `deduction`, `advance`)
- Export Excel (`.xlsx`) & printable payslips/PDF via `apps/web/src/lib/payrollExport.js`.
