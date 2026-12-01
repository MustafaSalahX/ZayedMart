export interface RoleMetadata {
  id: string;
  label: string;
  shortLabel: string;
  icon: string;
  color: string;
  description: string;
}

export interface PermissionItem {
  id: string;
  label: string;
  group: string;
}

export interface WalkieChannelMeta {
  id: 'security' | 'cashier' | 'floor' | 'warehouse' | 'delivery' | 'supervisor' | 'emergency';
  code: string;
  label: string;
  shortLabel: string;
  freq: string;
  color: string;
  roleHint?: string;
}

export const VALID_WALKIE_CHANNELS = [
  'security',
  'cashier',
  'floor',
  'warehouse',
  'delivery',
  'supervisor',
  'emergency',
] as const;
export type WalkieChannelId = (typeof VALID_WALKIE_CHANNELS)[number];

export const WALKIE_CHANNELS: Record<WalkieChannelId, WalkieChannelMeta> = {
  security: {
    id: 'security',
    code: 'CH-01',
    label: 'قناة الأمن والبوابة (CH-01)',
    shortLabel: 'الأمن CH-01',
    freq: '462.5625 MHz',
    color: '#146C2E',
    roleHint: 'تواصل مباشر مع الأمن من جميع الأقسام',
  },
  cashier: {
    id: 'cashier',
    code: 'CH-02',
    label: 'قناة الكاشيرية وخدمة العملاء (CH-02)',
    shortLabel: 'الكاشير CH-02',
    freq: '462.5875 MHz',
    color: '#D93025',
    roleHint: 'قناة مخصصة للكاشيرية ومراجعات الأسعار',
  },
  floor: {
    id: 'floor',
    code: 'CH-03',
    label: 'قناة الصالة والممرات (CH-03)',
    shortLabel: 'الصالة CH-03',
    freq: '462.6125 MHz',
    color: '#007B83',
    roleHint: 'قناة مخصصة لمنسقي الصالة والممرات',
  },
  warehouse: {
    id: 'warehouse',
    code: 'CH-04',
    label: 'قناة المخزن والرصيف (CH-04)',
    shortLabel: 'المخزن CH-04',
    freq: '462.6375 MHz',
    color: '#8430CE',
    roleHint: 'قناة مخصصة لأمناء المخزن واستلام البضاعة',
  },
  delivery: {
    id: 'delivery',
    code: 'CH-05',
    label: 'قناة الدليفري والتوصيل (CH-05)',
    shortLabel: 'الدليفري CH-05',
    freq: '462.6625 MHz',
    color: '#C26401',
    roleHint: 'قناة مخصصة لطيارين الدليفري والطلبات الخارجية',
  },
  supervisor: {
    id: 'supervisor',
    code: 'CH-06',
    label: 'قناة المشرفين والإدارة (CH-06)',
    shortLabel: 'المشرفين CH-06',
    freq: '462.6875 MHz',
    color: '#0B57D0',
    roleHint: 'قناة مخصصة لمشرفي الصالة والإدارة والكاميرات',
  },
  emergency: {
    id: 'emergency',
    code: 'CH-09',
    label: 'قناة الطوارئ العامة للكل (CH-09)',
    shortLabel: 'الطوارئ CH-09',
    freq: '462.9500 MHz',
    color: '#B3261E',
    roleHint: 'نداء طوارئ عام يصل لجميع الأدوار فوراً',
  },
};

export const ROLES_METADATA: Record<string, RoleMetadata> = {
  owner: {
    id: 'owner',
    label: 'الأدمن العام / المالك',
    shortLabel: 'الأدمن',
    icon: 'shield_locked',
    color: '#7627BB',
    description: 'صلاحية كاملة على النظام، المستخدمين، الصلاحيات، النسخ الاحتياطي، والإعدادات السحابية',
  },
  manager: {
    id: 'manager',
    label: 'مدير الفرع / المدير',
    shortLabel: 'المدير',
    icon: 'workspace_premium',
    color: '#9334E6',
    description: 'إدارة الفرع بالكامل، الموظفين، الموردين، النواقص، التقارير الشاملة، وتعديل السجلات',
  },
  supervisor: {
    id: 'supervisor',
    label: 'مشرف الصالة والفرع',
    shortLabel: 'مشرف الفرع',
    icon: 'manage_accounts',
    color: '#0B57D0',
    description: 'إدارة الموظفين والموردين، التقارير، إغلاق الملاحظات، ومراجعة التشغيل اليومي',
  },
  hr: {
    id: 'hr',
    label: 'الموارد البشرية',
    shortLabel: 'الموارد البشرية',
    icon: 'badge',
    color: '#0F766E',
    description: 'إدارة شؤون الموظفين، مراجعة الحضور والتأخيرات والإغلاق التلقائي، سياسات الدوام، وجداول الإجازات والتقارير',
  },
  accountant: {
    id: 'accountant',
    label: 'المحاسب',
    shortLabel: 'المحاسب',
    icon: 'account_balance_wallet',
    color: '#1D4ED8',
    description: 'إدارة الرواتب والبدلات والخصومات والسلف، متابعة الحضور، وتصدير كشوف المرتبات والتقارير',
  },
  cashier: {
    id: 'cashier',
    label: 'الكاشير / الكاشيرية',
    shortLabel: 'الكاشير',
    icon: 'point_of_sale',
    color: '#D93025',
    description: 'رؤية وإضافة النواقص ومقترحات الأصناف، تسجيل مشاكل وملاحظات الكاشير، التواصل مع الكاشيرية والتيم، وعرض البروفايل الشخصي',
  },
  cctv: {
    id: 'cctv',
    label: 'مراقب الكاميرات',
    shortLabel: 'مراقب الكاميرات',
    icon: 'desktop_windows',
    color: '#185ABC',
    description: 'مطابقة حضور الموظفين بالكاميرا، تسجيل الملاحظات والوقائع، تسليم الوردية، ومتابعة الرصيف',
  },
  security: {
    id: 'security',
    label: 'الأمن واستلام البضاعة',
    shortLabel: 'الأمن',
    icon: 'shield_person',
    color: '#146C2E',
    description: 'تسجيل حضور وانصراف الموظفين، إدارة البريك المخصص، عربيات الموردين والطلبيات، ملاحظات البوابة، واللاسلكي المباشر',
  },
  hall: {
    id: 'hall',
    label: 'عمال الصالة والممرات',
    shortLabel: 'عمال الصالة',
    icon: 'shopping_basket',
    color: '#007B83',
    description: 'تحديد الأصناف الناقصة في الصالة وتحديد أو تعديل الكميات المطلوبة والملاحظات والتواصل مع التيم',
  },
  warehouse: {
    id: 'warehouse',
    label: 'أمين المخزن والاستلام',
    shortLabel: 'المخزن',
    icon: 'inventory_2',
    color: '#8430CE',
    description: 'متابعة النواقص وتوفيرها من المخزن، استلام عربيات الموردين، وإدارة الكتالوج والملاحظات',
  },
  delivery: {
    id: 'delivery',
    label: 'الدليفري والتوصيل',
    shortLabel: 'الدليفري',
    icon: 'two_wheeler',
    color: '#C26401',
    description: 'متابعة النواقص، تسجيل ملاحظات التوصيل، والتواصل الفوري مع الكاشيرية والتيم',
  },
  customer_service: {
    id: 'customer_service',
    label: 'خدمة العملاء',
    shortLabel: 'خدمة العملاء',
    icon: 'support_agent',
    color: '#0284C7',
    description: 'إدارة شكاوى وطلبات العملاء والمرتجعات والاستبدال، تحويل الطلبات المخصوصة للمطبخ أو النواقص، ومتابعة رضا العملاء',
  },
  chef: {
    id: 'chef',
    label: 'الشيف / المطبخ والتحضير',
    shortLabel: 'الشيف',
    icon: 'skillet',
    color: '#EA580C',
    description: 'إدارة لوحة التحضير اليومي، طلب خامات المطبخ، تسجيل الصلاحية والهالك والنظافة، وتنفيذ الطلبات المخصوصة للعملاء',
  },
  kiosk: {
    id: 'kiosk',
    label: 'شاشة كشك العمال (مقيدة)',
    shortLabel: 'كشك العمال',
    icon: 'touch_app',
    color: '#E37400',
    description: 'وضع مقفول بأقل صلاحية لتسجيل حضور وانصراف العمال باللمس أو كرت الـ QR فقط دون عرض أي سجلات',
  },
};

export const ROLE_DEFAULT_COLORS: Record<string, string> = Object.fromEntries(
  Object.entries(ROLES_METADATA).map(([id, meta]) => [id, meta.color])
);

export const ALL_PERMISSIONS: PermissionItem[] = [
  { id: 'attendance:self', label: 'تسجيل الحضور والبريك والانصراف الشخصي', group: 'الحضور والانصراف' },
  { id: 'attendance:self_request', label: 'تقديم طلب حضور / بريك / انصراف للموافقة', group: 'الحضور والانصراف' },
  { id: 'attendance:kiosk', label: 'تسجيل حضور كشك العمال / QR', group: 'الحضور والانصراف' },
  { id: 'attendance:read', label: 'عرض سجل الحضور التفصيلي والبريك', group: 'الحضور والانصراف' },
  { id: 'attendance:write', label: 'تسجيل حضور وانصراف للجميع وتحديد مدة البريك', group: 'الحضور والانصراف' },
  { id: 'attendance:mark_absent', label: 'تغييب موظف رسمياً وإدارة الغياب', group: 'الحضور والانصراف' },
  { id: 'attendance:requests_approve', label: 'مراجعة واعتماد أو رفض طلبات حضور الموظفين', group: 'الحضور والانصراف' },
  { id: 'attendance:verify', label: 'تأكيد ومطابقة حضور الموظفين بالكاميرات في الميعاد ✓', group: 'الحضور والانصراف' },
  { id: 'attendance:hr_review', label: 'مراجعة HR للتأخيرات والإغلاق التلقائي للورديات', group: 'الحضور والانصراف' },
  { id: 'attendance:policy_manage', label: 'تعديل سياسات الحضور وسماحية التأخير والإغلاق التلقائي', group: 'الحضور والانصراف' },
  { id: 'trucks:read', label: 'عرض سجل عربيات البضاعة', group: 'الموردون والطلبيات' },
  { id: 'trucks:write', label: 'تسجيل وصول وإنهاء استلام العربيات', group: 'الموردون والطلبيات' },
  { id: 'suppliers:clear_return', label: 'تسوية ومسح تنبيهات مرتجعات الموردين', group: 'الموردون والطلبيات' },
  { id: 'shortages:read', label: 'عرض قائمة النواقص ومقترحات الأصناف', group: 'النواقص وأصناف الصالة' },
  { id: 'shortages:write', label: 'إضافة النواقص واقتراح أصناف جديدة وتعديل الكمية', group: 'النواقص وأصناف الصالة' },
  { id: 'shortages:manage', label: 'اعتماد توفير النواقص وتغيير الحالة وإدارة كتالوج الأصناف', group: 'النواقص وأصناف الصالة' },
  { id: 'notes:read', label: 'عرض سجل الملاحظات ومشاكل الكاشيرية والوقائع', group: 'الملاحظات والورديات' },
  { id: 'notes:write', label: 'إضافة ملاحظات أو مشاكل كاشير/صالة جديدة', group: 'الملاحظات والورديات' },
  { id: 'notes:resolve', label: 'إغلاق وحل الملاحظات المعلقة', group: 'الملاحظات والورديات' },
  { id: 'handover:manage', label: 'تسليم واستلام الورديات', group: 'الملاحظات والورديات' },
  { id: 'chat:read', label: 'عرض رسائل وتنبيهات الكاشيرية والتيم', group: 'التواصل والبروفايل' },
  { id: 'chat:write', label: 'إرسال رسائل ونداءات سريعة للكاشيرية والتيم', group: 'التواصل والبروفايل' },
  { id: 'walkie:use', label: 'استخدام جهاز اللاسلكي الفوري (Push-To-Talk)', group: 'التواصل والبروفايل' },
  { id: 'walkie:all_channels', label: 'الدخول والاستماع والتحدث في جميع قنوات اللاسلكي', group: 'التواصل والبروفايل' },
  { id: 'profile:view', label: 'عرض البروفايل الشخصي والباسورد والسجل الفردي', group: 'التواصل والبروفايل' },
  { id: 'profile:edit_self', label: 'تعديل الصورة الشخصية واسم المستخدم وكلمة المرور الخاصة بي', group: 'التواصل والبروفايل' },
  { id: 'payroll:read', label: 'عرض كشوف الرواتب والبدلات والخصومات', group: 'الرواتب والمالية' },
  { id: 'payroll:manage', label: 'إدارة الرواتب وأجور الموظفين والمكافآت والسلف والخصومات', group: 'الرواتب والمالية' },
  { id: 'payroll:export', label: 'تصدير كشوف الرواتب وقسائم الدفع (Excel / PDF)', group: 'الرواتب والمالية' },
  { id: 'reports:view', label: 'عرض لوحة التقارير الشاملة والسجل الزمني الموحد', group: 'الإدارة والأمان' },
  { id: 'reports:export', label: 'تصدير تقارير Excel و Word و WhatsApp', group: 'الإدارة والأمان' },
  { id: 'records:manage', label: 'تعديل وحذف أي سجل تشغيلي (حضور، عربيات، نواقص، ملاحظات)', group: 'الإدارة والأمان' },
  { id: 'staff:manage', label: 'إضافة وتعديل وحذف الموظفين وكروت QR', group: 'الإدارة والأمان' },
  { id: 'suppliers:manage', label: 'إضافة وحذف الموردين الدائمين', group: 'الإدارة والأمان' },
  { id: 'audit:view', label: 'عرض اللوج الشامل (Master Log) واللوج الفردي', group: 'الإدارة والأمان' },
  { id: 'settings:manage', label: 'تعديل إعدادات الفرع والمزامنة السحابية', group: 'الإدارة والأمان' },
  { id: 'backup:manage', label: 'تصدير واستعادة النسخ الاحتياطية الكاملة', group: 'الإدارة والأمان' },
  { id: 'users:manage', label: 'إدارة المستخدمين والأدوار والصلاحيات المخصصة', group: 'الإدارة والأمان' },
  { id: 'roles:manage', label: 'إنشاء وتعديل وحذف الأدوار المخصصة', group: 'الإدارة والأمان' },
  { id: 'schedule:read', label: 'عرض جدول الإجازات الأسبوعي', group: 'جدول الإجازات' },
  { id: 'schedule:manage', label: 'إدارة وتعديل جدول الإجازات واعتماد التبديلات', group: 'جدول الإجازات' },
  { id: 'schedule:swap_request', label: 'طلب تبديل/ترحيل الإجازة والموافقة على تبديل الزملاء', group: 'جدول الإجازات' },
  { id: 'chef:read', label: 'عرض شاشة المطبخ والتحضير', group: 'المطبخ والشيفات' },
  { id: 'chef:write', label: 'إدارة التحضير وخامات المطبخ وسجل الصلاحية والنظافة', group: 'المطبخ والشيفات' },
  { id: 'cs:read', label: 'عرض مكتب خدمة العملاء', group: 'خدمة العملاء' },
  { id: 'cs:write', label: 'إنشاء ومتابعة وحل تذاكر خدمة العملاء', group: 'خدمة العملاء' },
];

export const PERMISSION_CATALOG = ALL_PERMISSIONS;

export const ATTENDANCE_AUTHORIZED_ROLES = [
  'owner',
  'manager',
  'supervisor',
  'hr',
  'security',
  'cctv',
] as const;

export const CCTV_VERIFY_ROLES = [
  'owner',
  'manager',
  'supervisor',
  'cctv',
] as const;

export const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  owner: ALL_PERMISSIONS.map((p) => p.id),
  manager: [
    'attendance:read',
    'attendance:write',
    'attendance:mark_absent',
    'attendance:self_request',
    'attendance:requests_approve',
    'attendance:verify',
    'attendance:hr_review',
    'attendance:policy_manage',
    'trucks:read',
    'trucks:write',
    'suppliers:clear_return',
    'shortages:read',
    'shortages:write',
    'shortages:manage',
    'chef:read',
    'chef:write',
    'cs:read',
    'cs:write',
    'notes:read',
    'notes:write',
    'notes:resolve',
    'handover:manage',
    'chat:read',
    'chat:write',
    'walkie:use',
    'walkie:all_channels',
    'profile:view',
    'profile:edit_self',
    'payroll:read',
    'payroll:export',
    'reports:view',
    'reports:export',
    'records:manage',
    'staff:manage',
    'suppliers:manage',
    'audit:view',
    'settings:manage',
    'roles:manage',
    'schedule:read',
    'schedule:manage',
    'schedule:swap_request',
  ],
  supervisor: [
    'attendance:read',
    'attendance:write',
    'attendance:mark_absent',
    'attendance:self_request',
    'attendance:requests_approve',
    'attendance:verify',
    'trucks:read',
    'trucks:write',
    'suppliers:clear_return',
    'shortages:read',
    'shortages:write',
    'shortages:manage',
    'chef:read',
    'chef:write',
    'cs:read',
    'cs:write',
    'notes:read',
    'notes:write',
    'notes:resolve',
    'handover:manage',
    'chat:read',
    'chat:write',
    'walkie:use',
    'walkie:all_channels',
    'profile:view',
    'profile:edit_self',
    'reports:view',
    'reports:export',
    'staff:manage',
    'suppliers:manage',
    'audit:view',
    'schedule:read',
    'schedule:manage',
    'schedule:swap_request',
  ],
  hr: [
    'attendance:read',
    'attendance:write',
    'attendance:mark_absent',
    'attendance:self_request',
    'attendance:requests_approve',
    'attendance:hr_review',
    'attendance:policy_manage',
    'staff:manage',
    'schedule:read',
    'schedule:manage',
    'schedule:swap_request',
    'reports:view',
    'reports:export',
    'audit:view',
    'records:manage',
    'profile:view',
    'profile:edit_self',
    'chat:read',
    'chat:write',
  ],
  accountant: [
    'attendance:read',
    'attendance:self_request',
    'payroll:read',
    'payroll:manage',
    'payroll:export',
    'reports:view',
    'reports:export',
    'profile:view',
    'profile:edit_self',
    'chat:read',
    'chat:write',
  ],
  cashier: [
    'attendance:read',
    'attendance:self_request',
    'shortages:read',
    'shortages:write',
    'notes:read',
    'notes:write',
    'handover:manage',
    'chat:read',
    'chat:write',
    'walkie:use',
    'profile:view',
    'profile:edit_self',
    'schedule:read',
    'schedule:swap_request',
  ],
  cctv: [
    'attendance:kiosk',
    'attendance:read',
    'attendance:write',
    'attendance:mark_absent',
    'attendance:self_request',
    'attendance:requests_approve',
    'attendance:verify',
    'trucks:read',
    'trucks:write',
    'suppliers:clear_return',
    'notes:read',
    'notes:write',
    'notes:resolve',
    'handover:manage',
    'chat:read',
    'chat:write',
    'walkie:use',
    'walkie:all_channels',
    'profile:view',
    'profile:edit_self',
    'reports:view',
    'reports:export',
    'schedule:read',
  ],
  security: [
    'attendance:kiosk',
    'attendance:read',
    'attendance:write',
    'attendance:mark_absent',
    'attendance:self_request',
    'attendance:requests_approve',
    'trucks:read',
    'trucks:write',
    'suppliers:clear_return',
    'shortages:read',
    'notes:read',
    'notes:write',
    'handover:manage',
    'chat:read',
    'chat:write',
    'walkie:use',
    'walkie:all_channels',
    'profile:view',
    'profile:edit_self',
    'schedule:read',
  ],
  hall: [
    'attendance:self_request',
    'shortages:read',
    'shortages:write',
    'notes:read',
    'notes:write',
    'handover:manage',
    'chat:read',
    'chat:write',
    'walkie:use',
    'profile:view',
    'profile:edit_self',
    'schedule:read',
  ],
  warehouse: [
    'attendance:self_request',
    'trucks:read',
    'trucks:write',
    'suppliers:clear_return',
    'shortages:read',
    'shortages:write',
    'shortages:manage',
    'notes:read',
    'notes:write',
    'handover:manage',
    'chat:read',
    'chat:write',
    'walkie:use',
    'profile:view',
    'profile:edit_self',
    'schedule:read',
  ],
  delivery: [
    'attendance:self_request',
    'shortages:read',
    'notes:read',
    'notes:write',
    'chat:read',
    'chat:write',
    'walkie:use',
    'profile:view',
    'profile:edit_self',
    'schedule:read',
  ],
  customer_service: [
    'cs:read',
    'cs:write',
    'shortages:read',
    'shortages:write',
    'chef:read',
    'notes:read',
    'notes:write',
    'chat:read',
    'chat:write',
    'walkie:use',
    'attendance:self_request',
    'profile:view',
    'profile:edit_self',
    'schedule:read',
  ],
  chef: [
    'chef:read',
    'chef:write',
    'shortages:read',
    'shortages:write',
    'notes:read',
    'notes:write',
    'chat:read',
    'chat:write',
    'walkie:use',
    'attendance:self_request',
    'profile:view',
    'profile:edit_self',
    'schedule:read',
  ],
  kiosk: ['attendance:kiosk'],
};

export function getPrimaryWalkieChannelForRole(role: string): WalkieChannelId {
  switch (role) {
    case 'security':
      return 'security';
    case 'cashier':
    case 'customer_service':
      return 'cashier';
    case 'warehouse':
      return 'warehouse';
    case 'delivery':
      return 'delivery';
    case 'owner':
    case 'manager':
    case 'supervisor':
    case 'hr':
    case 'accountant':
    case 'cctv':
      return 'supervisor';
    case 'hall':
    default:
      return 'floor';
  }
}

export function resolveAllowedWalkieChannels(
  role: string,
  permissions: string[] = []
): WalkieChannelId[] {
  const hasPerm = (p: string) => role === 'owner' || permissions.includes(p);
  if (!hasPerm('walkie:use') || role === 'kiosk') {
    return [];
  }
  if (hasPerm('walkie:all_channels') || role === 'owner') {
    return [...VALID_WALKIE_CHANNELS];
  }
  const primary = getPrimaryWalkieChannelForRole(role);
  const channels: WalkieChannelId[] = [primary];
  if (!channels.includes('security')) {
    channels.push('security');
  }
  if (!channels.includes('emergency')) {
    channels.push('emergency');
  }
  return channels;
}

export function inferDefaultRoleFromDepartment(department = '', roleTitle = ''): string {
  const dept = String(department || '').trim();
  const title = String(roleTitle || '').trim();
  const deptLower = dept.toLowerCase();
  const titleLower = title.toLowerCase();
  if (title.includes('كاميرات') || dept.includes('كاميرات')) return 'cctv';
  if (dept === 'نظافة' || title.includes('نظافة')) return 'none';
  if (dept.includes('أمن') || title.includes('أمن') || title.includes('حارس')) return 'security';
  if (
    dept.includes('موارد بشرية') ||
    dept.includes('شؤون') ||
    /\bhr\b/.test(deptLower) ||
    title.includes('موارد بشرية') ||
    title.includes('شؤون') ||
    /\bhr\b/.test(titleLower)
  ) {
    return 'hr';
  }
  if (
    dept.includes('محاسب') ||
    dept.includes('حسابات') ||
    deptLower.includes('accountant') ||
    title.includes('محاسب') ||
    title.includes('حسابات') ||
    titleLower.includes('accountant')
  ) {
    return 'accountant';
  }
  if (dept === 'المدير' || title.includes('مدير')) return 'manager';
  if (dept.includes('إدارة') || dept.includes('مشرف') || title.includes('مشرف')) return 'supervisor';
  if (dept.includes('كاشير') || title.includes('كاشير')) return 'cashier';
  if (
    dept.includes('خدمة العملاء') ||
    dept.includes('خدمة عملاء') ||
    dept.includes('العملاء') ||
    deptLower.includes('customer_service') ||
    deptLower.includes('customer service') ||
    title.includes('خدمة العملاء') ||
    title.includes('خدمة عملاء')
  ) {
    return 'customer_service';
  }
  if (
    dept.includes('الشيف') ||
    dept.includes('شيف') ||
    dept.includes('المطبخ') ||
    dept.includes('مطبخ') ||
    dept.includes('مخبز') ||
    dept.includes('جزارة') ||
    dept.includes('أجبان') ||
    deptLower.includes('chef') ||
    deptLower.includes('kitchen') ||
    title.includes('شيف') ||
    title.includes('مطبخ') ||
    title.includes('خباز') ||
    title.includes('جزار')
  ) {
    return 'chef';
  }
  if (dept.includes('مخزن') || title.includes('مخزن')) return 'warehouse';
  if (dept.includes('دليفري') || title.includes('دليفري') || title.includes('توصيل') || title.includes('طيار')) return 'delivery';
  return 'hall';
}

export type ScheduleTeamGroup = 'cashiers' | 'hall' | 'security_cctv';

export const SCHEDULE_TEAM_GROUP_IDS: readonly ScheduleTeamGroup[] = [
  'cashiers',
  'hall',
  'security_cctv',
] as const;

export interface ScheduleTeamGroupMeta {
  id: ScheduleTeamGroup;
  label: string;
  shortLabel: string;
  icon: string;
  tone: 'primary' | 'secondary' | 'purple';
  defaultMinOnDuty: number;
}

export const SCHEDULE_TEAM_GROUPS: ReadonlyArray<ScheduleTeamGroupMeta> = [
  {
    id: 'cashiers',
    label: 'الكاشير',
    shortLabel: 'الكاشير',
    icon: 'point_of_sale',
    tone: 'primary',
    defaultMinOnDuty: 2,
  },
  {
    id: 'hall',
    label: 'عمال الصالة',
    shortLabel: 'الصالة',
    icon: 'storefront',
    tone: 'secondary',
    defaultMinOnDuty: 2,
  },
  {
    id: 'security_cctv',
    label: 'الأمن والكاميرات',
    shortLabel: 'الأمن والكاميرات',
    icon: 'videocam',
    tone: 'purple',
    defaultMinOnDuty: 1,
  },
];

export function isScheduleTeamGroup(val: unknown): val is ScheduleTeamGroup {
  return typeof val === 'string' && (SCHEDULE_TEAM_GROUP_IDS as readonly string[]).includes(val);
}

/**
 * Infers the weekly day-off schedule team group from an employee's role, department, or title.
 */
export function inferScheduleTeam(
  emp?: { department?: string; role_title?: string; system_role?: string; role?: string } | null
): ScheduleTeamGroup {
  if (!emp) return 'hall';
  const role = String(emp.system_role || emp.role || '').trim().toLowerCase();
  const dept = String(emp.department || '').trim();
  const title = String(emp.role_title || '').trim();

  if (role === 'cashier' || dept.includes('كاشير') || title.includes('كاشير')) {
    return 'cashiers';
  }
  if (
    role === 'security' ||
    role === 'cctv' ||
    dept.includes('أمن') ||
    dept.includes('امن') ||
    dept.includes('حارس') ||
    dept.includes('كاميرات') ||
    title.includes('أمن') ||
    title.includes('امن') ||
    title.includes('حارس') ||
    title.includes('كاميرات')
  ) {
    return 'security_cctv';
  }
  return 'hall';
}
