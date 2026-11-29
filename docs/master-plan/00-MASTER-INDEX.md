# ZayedMart Enterprise 5.0 — Master Plan Index

> **Commercial Quality Standard (500K+ EGP Product Tier)**
> This folder is the ordered, sequential engineering blueprint for ZayedMart 5.0. Every document builds directly upon the previous document and maps 1:1 to a dedicated Swarm worker or verifier.

## Sequential Plan Architecture

| # | Document | Domain | Depends On | Swarm Owner(s) |
|---|---|---|---|---|
| **00** | `00-MASTER-INDEX.md` | Master overview, dependency DAG, White-Label/Multi-Branch contract, Swarm map | — | Coordinator |
| **01** | `01-PHASE-1-ODOO-ATTENDANCE-ENGINE.md` | Odoo-grade Attendance Engine (`Africa/Cairo` SSOT, 24h shifts, Auto-Checkout, Bonus/Overtime math, Odoo JSON-RPC Sync Connector, DB migrations) | — | `db-migrations` + `odoo-attendance-engine` |
| **02** | `02-PHASE-2-DYNAMIC-RBAC-HR-ACCOUNTANT.md` | Dynamic Custom Roles + Visual RBAC Matrix, HR Command Center, Accountant Payroll/Advances/Bonuses Engine | 01 | `rbac-roles-api` + `hr-payroll-api` |
| **03** | `03-PHASE-3-SELF-REQUEST-APPROVAL-FLOW.md` | Employee Self-Request Page (`Check-In / Break / Check-Out`) + Security/CCTV 1-Tap Approve/Reject Queue with minute-exact timestamping | 01, 02 | `rbac-roles-api` + `requests-kiosk-ui` |
| **04** | `04-PHASE-4-FULL-EMPLOYEE-PROFILE-HUB.md` | Full Dedicated Employee Account & Attendance Calendar Page (`حسابي`), KPIs, QR Badge, Photo & Password Management | 01, 02, 03 | `hr-payroll-api` + `profile-rbac-ui` |
| **05** | `05-PHASE-5-STITCH-DESIGN-SYSTEM-UX.md` | Google Stitch White + Fresh Soft ZayedMart Green Design System (Default Light), Talabat/Uber/WhatsApp Mobile UX, White-Label Branding | 01–04 specs | `stitch-theme-perf` |
| **06** | `06-PHASE-6-ANDROID-PERFORMANCE-KIOSK.md` | Budget Android 60fps Optimization, Route Code-Splitting, 1-Tap Kiosk Launch & PIN Return for Security/CCTV | 02, 05 | `stitch-theme-perf` + `requests-kiosk-ui` |
| **07** | `07-PHASE-7-SWARM-ARCHITECTURE-QA.md` | 10-Agent Swarm Execution Topology, Non-Overlapping File Locks, Automated & Browser E2E Verification | All | `backend-verifier` + `frontend-ux-verifier` |

## Commercial Readiness Guarantees (White-Label & Multi-Branch Ready)
- Every new table carries `branch_id TEXT NOT NULL DEFAULT 'main'` + indexed `(branch_id, ...)` keys.
- `branches` table stores `id`, `name`, `code`, `timezone` (`Africa/Cairo` default), `brand_primary_color` (`#22A05B`), `logo_url`, `address`, `is_active`.
- All shift policies (grace period, auto-checkout buffer, early-arrival bonus threshold, overtime multiplier, break allowance) live in configurable `attendance_policies` rows.
- Every API contract maintains 100% dual-database parity (**SQLite local dev + PostgreSQL / Supabase Cloud RPC Bridge**).
- Note on Supabase Cloud RPC Bridge (`zayed_rpc_exec`): `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` work natively over RPC; `ALTER TABLE` on existing tables is gated by `schemaCaps` (`employeesV5`, `attendanceLogsV5`) so local SQLite, direct PG, and Supabase RPC never fail.
