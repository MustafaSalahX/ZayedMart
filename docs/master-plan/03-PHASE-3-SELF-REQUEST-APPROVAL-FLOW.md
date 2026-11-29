# Phase 3 — Employee Self-Request Attendance & Security/CCTV Approval Flow

## Workflow Summary
1. Any employee opens **`MyAttendanceView.jsx`** (`حضوري`): sees today's scheduled shift (8h/12h/24h), live elapsed timer (`.num-ltr`), and 3 thumb-friendly actions: `طلب حضور`, `طلب بريك` (15/30/45/60m + reason, flipping to `طلب عودة من البريك` when on break), `طلب انصراف`.
2. `POST /api/attendance-requests` records exact Cairo submit timestamp `requested_at`, validates shift state, and broadcasts `attendance_request_created` via `RealtimeService` SSE.
3. Security & CCTV see the live **`SecurityRequestsQueue.jsx`** at the top of `AttendanceView.jsx` with audio chime:
   - **`تأكيد ✓`** (`POST /api/attendance-requests/:id/approve`): uses employee's exact `requested_at` minute (or optional Security-adjusted `adjusted_time_hhmm`), inserts official `attendance_logs` + updates `attendance_shifts`, and broadcasts `attendance_request_resolved`.
   - **`رفض ✗`** (`POST /api/attendance-requests/:id/reject`): requires mandatory `rejection_reason`, writes warning audit log visible to HR, and notifies the employee.
   - Employees can also cancel still-pending requests (`POST /api/attendance-requests/:id/cancel`).
