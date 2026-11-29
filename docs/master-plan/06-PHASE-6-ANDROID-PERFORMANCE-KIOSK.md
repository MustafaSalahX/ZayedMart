# Phase 6 — Budget Android 60fps Performance & 1-Tap Kiosk Flow

## Android 60fps Optimization
- Remove heavy `backdrop-filter: blur(...)`, nested drop shadows, and animated ambient orbs (`AmbientBackdrop` returns `null` in `zayed-fresh` and `lite-mode`).
- Lean, streamlined CSS tokens in `tokens-base.css`, `themes.css`, `glass.css`, `components.css`.
- Route-level `React.lazy` + `<Suspense>` skeleton fallbacks in `App.jsx` for `HrAttendanceView`, `AccountantPayrollView`, `MyProfileView`, `AdminDashboard`, `SettingsView`, `ScheduleView`, `TrucksView`, `ShortagesView`, `CctvNotesView`, `TeamChatView`.
- `React.memo` on high-frequency employee/attendance rows; strict `.num-ltr` (`direction: ltr; unicode-bidi: isolate; font-variant-numeric: tabular-nums;`) on all clocks and timers.

## 1-Tap Kiosk Launch & PIN Return
- Security, CCTV, Supervisor, Manager, and Owner have a prominent 1-tap **`فتح وضع الكشك`** button in `AttendanceView.jsx` (`POST /api/auth/lock-to-kiosk`).
- `KioskLockView.jsx` uses bright daylight white `#FFFFFF` + fresh green `#22A05B` with instant employee touch grid & QR scanner.
- Exiting Kiosk opens a **Quick PIN/Password Unlock Sheet** (`POST /api/auth/unlock-from-kiosk`) that authenticates the returning Security/CCTV/Manager user straight back into their live session without losing context (with fallback full logout).
