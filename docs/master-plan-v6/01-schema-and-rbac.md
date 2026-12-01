# ZayedMart 6.0 — قاعدة البيانات ومصفوفة الصلاحيات

## الجداول الجديدة (متوافقة مع SQLite وSupabase RPC via CREATE TABLE IF NOT EXISTS)
1. `attendance_absences`: تسجيل الغياب الرسمي (`unexcused`, `excused`, `sick`, `emergency`) مع دعم الإلغاء التلقائي عند الحضور الفعلي أو الإلغاء اليدوي.
2. `chef_prep_tasks`: مهام التحضير اليومي حسب المحطة (`hot`, `cold`, `bakery`, `butcher`, `deli`, `general`) والربط مع تذاكر خدمة العملاء (`source_ticket_id`).
3. `chef_kitchen_logs`: سجل الصلاحية، الهالك اليومي، درجات الحرارة، ونظافة المطبخ (HACCP).
4. `customer_service_tickets`: تذاكر خدمة العملاء مع أرقام تسلسلية (`CS-1001`) والتحويل المباشر للمطبخ أو النواقص (`routed_to`, `routed_ref_id`).

## الأدوار المدمجة (14 دوراً)
- الأدوار السابقة (12): `owner`, `manager`, `supervisor`, `hr`, `accountant`, `cashier`, `cctv`, `security`, `hall`, `warehouse`, `delivery`, `kiosk`.
- الأدوار المضافة (2): `customer_service` (`خدمة العملاء`)، `chef` (`الشيف / المطبخ والتحضير`).

## الصلاحيات الجديدة
- `attendance:mark_absent`: تغييب موظف رسمياً وإدارة الغياب (ممنوحة لـ `owner`, `manager`, `supervisor`, `hr`, `security`, `cctv`).
- `chef:read`, `chef:write`: شاشة وإدارة المطبخ والتحضير.
- `cs:read`, `cs:write`: شاشة وإدارة مكتب خدمة العملاء.
- ضمان حصول الـ 6 أدوار القيادية/الرقابية (`owner`, `manager`, `supervisor`, `hr`, `security`, `cctv`) على:
  - `attendance:read`
  - `attendance:write`
  - `attendance:mark_absent`
  - `attendance:requests_approve`
