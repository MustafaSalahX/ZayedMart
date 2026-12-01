# ZayedMart 6.0 — عقود الـ API

## 1. الطلبات وتعديل مدة البريك والتغييب (`apps/api/src/attendance/`)
- `POST /api/attendance-requests/:id/approve`: يقبل `approved_break_minutes` (1..240) و`approved_break_reason` لتعديل مدة البريك قبل الموافقة، ويُحدّث الطلب ويسجل الحركة الرسمية بالمدة المعتمدة.
- `GET /api/attendance-requests/pending?status=pending|approved|rejected|all&limit=100`: يدعم جميع الحالات لشاشة التاب المستقل.
- `GET /api/attendance/absences`: جلب سجل الغياب اليومي أو لفترة.
- `POST /api/attendance/mark-absent`: تغييب موظف مع اختيار النوع والسبب ومنع التعارض إذا كان حاضراً بالفعل.
- `DELETE /api/attendance/mark-absent/:id`: إلغاء الغياب الرسمي.
- `POST /api/attendance/grant-permission`: منح إذن مباشر وفوري (حضور / انصراف / بريك بمدة مخصصة) مع توثيقه في الطلبات والسجل الرسمي معاً.

## 2. الموارد البشرية متعدد الفترات (`apps/api/src/hr/hr.module.ts`)
- `GET /api/hr/attendance-summary`: يدعم مدى حتى 366 يوماً + `monthlyBreakdown` + دمج `explicitAbsences` + مؤشر `isNewMonthEmptyHint`.
- `GET /api/hr/roll-call?date=YYYY-MM-DD`: حصر فوري لمن حضر ومن غاب ومن في إجازة.

## 3. المطبخ وخدمة العملاء
- `GET /api/chef/overview`, `POST|PATCH|DELETE /api/chef/prep-tasks`, `POST|DELETE /api/chef/kitchen-logs`, `POST /api/chef/request-ingredient`
- `GET|POST|PATCH|DELETE /api/customer-service/tickets` (مع تحويل تلقائي إلى `chef_prep_tasks` أو `shortages`)
