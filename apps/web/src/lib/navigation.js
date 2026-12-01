import { hasAnyPermission, hasPermission } from './api.js';

/**
 * Shared Navigation & Role Metadata — Single Source of Truth across
 * App.jsx, TopBar.jsx, BottomNav.jsx, ShadcnSidebar.jsx, AdminDashboard.jsx, SettingsView.jsx, and TeamChatView.jsx.
 * V5: Includes HR, Accountant, Custom Roles, Self-Request My Attendance, Profile Hub, and 1-tap Kiosk capabilities.
 */

export const TAB_DEFAULT_ORDER = [
  'dashboard',
  'my_attendance',
  'attendance',
  'requests',
  'hr',
  'payroll',
  'chef',
  'customer_service',
  'shortages',
  'schedule',
  'trucks',
  'notes',
  'chat',
  'profile',
  'settings',
];

export const ROLE_ARABIC_SHORT = Object.freeze({
  owner: 'الأدمن',
  manager: 'المدير',
  supervisor: 'المشرف',
  hr: 'الـ HR',
  accountant: 'المحاسب',
  cashier: 'الكاشير',
  cctv: 'الكاميرات',
  security: 'الأمن',
  hall: 'الصالة',
  warehouse: 'المخزن',
  delivery: 'الدليفري',
  customer_service: 'خدمة العملاء',
  chef: 'الشيف',
  kiosk: 'الكشك',
});

export const ROLE_ARABIC_FULL = Object.freeze({
  owner: 'المالك',
  manager: 'مدير الفرع',
  supervisor: 'مشرف الصالة',
  hr: 'الموارد البشرية',
  accountant: 'المحاسب',
  cashier: 'الكاشير',
  cctv: 'مراقب الكاميرات',
  security: 'الأمن والاستلام',
  hall: 'عمال الصالة',
  warehouse: 'أمين المخزن',
  delivery: 'الدليفري',
  customer_service: 'خدمة العملاء',
  chef: 'الشيف / المطبخ',
  kiosk: 'كشك العمال',
});

export const ROLE_ICONS = Object.freeze({
  owner: 'shield_person',
  manager: 'workspace_premium',
  supervisor: 'manage_accounts',
  hr: 'badge',
  accountant: 'account_balance_wallet',
  cashier: 'point_of_sale',
  cctv: 'videocam',
  security: 'local_police',
  hall: 'shopping_basket',
  warehouse: 'warehouse',
  delivery: 'two_wheeler',
  customer_service: 'support_agent',
  chef: 'skillet',
  kiosk: 'touch_app',
});

export const ROLE_DEFAULT_COLORS = Object.freeze({
  owner: '#7627BB',
  manager: '#9334E6',
  supervisor: '#0B57D0',
  hr: '#0F766E',
  accountant: '#1D4ED8',
  cashier: '#D93025',
  cctv: '#185ABC',
  security: '#146C2E',
  hall: '#007B83',
  warehouse: '#8430CE',
  delivery: '#C26401',
  customer_service: '#0284C7',
  chef: '#EA580C',
  kiosk: '#4E5661',
});

function findCustomRole(role, customRoles) {
  if (!role || !customRoles) return null;
  if (Array.isArray(customRoles)) {
    return customRoles.find((r) => r && r.id === role) || null;
  }
  if (typeof customRoles === 'object' && customRoles[role]) {
    return customRoles[role];
  }
  return null;
}

export function getRoleIcon(role, customRoles = null) {
  if (ROLE_ICONS[role]) return ROLE_ICONS[role];
  const custom = findCustomRole(role, customRoles);
  return custom?.icon || 'person';
}

export function getRoleShortLabel(role, customRoles = null) {
  if (ROLE_ARABIC_SHORT[role]) return ROLE_ARABIC_SHORT[role];
  const custom = findCustomRole(role, customRoles);
  return custom?.short_label || custom?.shortLabel || custom?.label || 'مستخدم';
}

export function getRoleFullLabel(role, customRoles = null) {
  if (ROLE_ARABIC_FULL[role]) return ROLE_ARABIC_FULL[role];
  const custom = findCustomRole(role, customRoles);
  return custom?.label || custom?.short_label || custom?.shortLabel || getRoleShortLabel(role);
}

export function getRoleColor(role, customRoles = null) {
  if (ROLE_DEFAULT_COLORS[role]) return ROLE_DEFAULT_COLORS[role];
  const custom = findCustomRole(role, customRoles);
  return custom?.color || '#22A05B';
}

export function getRoleCapabilities(permissions = [], role = '') {
  const canSelfRequest =
    Boolean(role && role !== 'kiosk') &&
    (hasPermission(permissions, role, 'attendance:self_request') || true);
  const canApproveRequests = hasPermission(permissions, role, 'attendance:requests_approve');
  const canHrReview = hasPermission(permissions, role, 'attendance:hr_review');
  const canPayrollRead = hasPermission(permissions, role, 'payroll:read');
  const canPayrollManage = hasPermission(permissions, role, 'payroll:manage');
  const canPayrollExport = hasPermission(permissions, role, 'payroll:export');
  const canKiosk = hasAnyPermission(permissions, role, [
    'attendance:kiosk',
    'users:manage',
    'settings:manage',
    'staff:manage',
  ]);
  const canManagePolicy = hasPermission(permissions, role, 'attendance:policy_manage');
  const canProfileView =
    Boolean(role && role !== 'kiosk') &&
    (hasPermission(permissions, role, 'profile:view') || true);

  const canAttendance = hasAnyPermission(permissions, role, [
    'attendance:self',
    'attendance:read',
    'attendance:write',
    'attendance:kiosk',
    'attendance:requests_approve',
  ]);
  const canVerify = hasPermission(permissions, role, 'attendance:verify');
  const canWriteAttendance = hasPermission(permissions, role, 'attendance:write');
  const canSelfAttendance = hasPermission(permissions, role, 'attendance:self');
  const canReadAttendance = hasPermission(permissions, role, 'attendance:read');
  const canMarkAbsent = hasPermission(permissions, role, 'attendance:mark_absent');
  const canChef = hasAnyPermission(permissions, role, ['chef:read', 'chef:write']);
  const canWriteChef = hasPermission(permissions, role, 'chef:write');
  const canCustomerService = hasAnyPermission(permissions, role, ['cs:read', 'cs:write']);
  const canWriteCustomerService = hasPermission(permissions, role, 'cs:write');
  const canShortages = hasAnyPermission(permissions, role, [
    'shortages:read',
    'shortages:write',
    'shortages:manage',
  ]);
  const canWriteShortages = hasPermission(permissions, role, 'shortages:write');
  const canManageShortages = hasPermission(permissions, role, 'shortages:manage');
  const canSchedule = hasAnyPermission(permissions, role, [
    'schedule:read',
    'schedule:manage',
    'schedule:swap_request',
  ]);
  const canManageSchedule = hasPermission(permissions, role, 'schedule:manage');
  const canSwapSchedule = hasAnyPermission(permissions, role, [
    'schedule:swap_request',
    'schedule:manage',
  ]);
  const canTrucks = hasAnyPermission(permissions, role, ['trucks:read', 'trucks:write']);
  const canWriteTrucks = hasPermission(permissions, role, 'trucks:write');
  const canClearReturn = hasPermission(permissions, role, 'suppliers:clear_return');
  const canNotes = hasAnyPermission(permissions, role, ['notes:read', 'notes:write']);
  const canWriteNotes = hasPermission(permissions, role, 'notes:write');
  const canResolveNotes = hasPermission(permissions, role, 'notes:resolve');
  const canChat = hasAnyPermission(permissions, role, ['chat:read', 'chat:write']);
  const canHandover = hasPermission(permissions, role, 'handover:manage');
  const canDashboard = hasAnyPermission(permissions, role, [
    'reports:view',
    'staff:manage',
    'suppliers:manage',
    'users:manage',
    'roles:manage',
    'audit:view',
    'settings:manage',
    'backup:manage',
  ]);
  const isAdminLevel = hasAnyPermission(permissions, role, [
    'users:manage',
    'roles:manage',
    'settings:manage',
    'staff:manage',
    'records:manage',
  ]);
  const canManageStaff = hasPermission(permissions, role, 'staff:manage');
  const canManageSuppliers = hasPermission(permissions, role, 'suppliers:manage');
  const canManageUsers = hasPermission(permissions, role, 'users:manage');
  const canManageRoles = hasAnyPermission(permissions, role, ['users:manage', 'roles:manage']);
  const canManageSettings = hasPermission(permissions, role, 'settings:manage');
  const canManageBackup = hasPermission(permissions, role, 'backup:manage');
  const canExportReports = hasPermission(permissions, role, 'reports:export');
  const canManageRecords = hasPermission(permissions, role, 'records:manage');
  const canPrintCards = hasAnyPermission(permissions, role, ['staff:manage', 'attendance:read']);
  const canSettings = Boolean(role && role !== 'kiosk');

  return {
    canSelfRequest,
    canApproveRequests,
    canHrReview,
    canPayrollRead,
    canPayrollManage,
    canPayrollExport,
    canKiosk,
    canManagePolicy,
    canProfileView,
    canAttendance,
    canVerify,
    canWriteAttendance,
    canSelfAttendance,
    canReadAttendance,
    canMarkAbsent,
    canChef,
    canWriteChef,
    canCustomerService,
    canWriteCustomerService,
    canQr: canWriteAttendance,
    canShortages,
    canWriteShortages,
    canManageShortages,
    canSchedule,
    canManageSchedule,
    canSwapSchedule,
    canTrucks,
    canWriteTrucks,
    canClearReturn,
    canNotes,
    canWriteNotes,
    canResolveNotes,
    canChat,
    canHandover,
    canDashboard,
    isAdminLevel,
    canManageStaff,
    canManageSuppliers,
    canManageUsers,
    canManageRoles,
    canManageSettings,
    canManageBackup,
    canExportReports,
    canManageRecords,
    canPrintCards,
    canSettings,
  };
}

/**
 * Builds the canonical permission-filtered tab list for TopBar, BottomNav, ShadcnSidebar, and App routing.
 */
export function buildNavTabs({
  role = '',
  permissions = [],
  summary = {},
  includeSettings = false,
} = {}) {
  const caps = getRoleCapabilities(permissions, role);
  const tabs = [];

  if (caps.canDashboard) {
    tabs.push({
      id: 'dashboard',
      label: caps.isAdminLevel ? 'الإدارة' : 'التقارير',
      shortLabel: caps.isAdminLevel ? 'الإدارة' : 'التقارير',
      fullLabel: caps.isAdminLevel ? 'الإدارة' : 'التقارير',
      icon: caps.isAdminLevel ? 'space_dashboard' : 'bar_chart',
      count: 0,
      alertCount: 0,
      badge: 0,
      badgeTone: 'bg-primary-solid text-on-primary',
    });
  }

  if (caps.canSelfRequest) {
    tabs.push({
      id: 'my_attendance',
      label: 'حضوري',
      shortLabel: 'حضوري',
      fullLabel: 'حضوري وطلباتي',
      icon: 'fingerprint',
      count: 0,
      alertCount: 0,
      badge: 0,
      badgeTone: 'bg-primary-solid text-on-primary',
    });
  }

  if (caps.canAttendance) {
    const pendingReqCount =
      !caps.canApproveRequests && caps.canHrReview
        ? Number(summary?.pendingAttendanceRequestsCount || 0)
        : 0;
    const cctvAlertCount = caps.canVerify
      ? Number(summary?.unverifiedAttendanceCount || 0) +
        Number(summary?.mismatchAttendanceCount || 0)
      : 0;
    const alertCount = pendingReqCount + cctvAlertCount;
    const isGateRole = role === 'security' || role === 'cctv';
    tabs.push({
      id: 'attendance',
      label: isGateRole ? 'البوابة' : 'الحضور',
      shortLabel: isGateRole ? 'البوابة' : 'الحضور',
      fullLabel: isGateRole ? 'البوابة والحضور' : 'الحضور والانصراف',
      icon: isGateRole ? 'shield_person' : 'badge',
      count: (summary?.presentCount || 0) + (summary?.onBreakCount || 0),
      alertCount,
      badge: alertCount,
      badgeTone: 'bg-danger-solid text-on-danger',
    });
  }

  if (caps.canApproveRequests) {
    const pendingReqCount = Number(summary?.pendingAttendanceRequestsCount || 0);
    tabs.push({
      id: 'requests',
      label: 'الطلبات',
      shortLabel: 'الطلبات',
      fullLabel: 'طلبات الحضور والإذن',
      icon: 'how_to_reg',
      count: 0,
      alertCount: pendingReqCount,
      badge: pendingReqCount,
      badgeTone: 'bg-danger-solid text-on-danger',
    });
  }

  if (caps.canHrReview) {
    const pendingAutoClosed = Number(summary?.pendingAutoClosedCount || 0);
    tabs.push({
      id: 'hr',
      label: 'الـ HR',
      shortLabel: 'الـ HR',
      fullLabel: 'شؤون الموظفين HR',
      icon: 'fact_check',
      count: 0,
      alertCount: pendingAutoClosed,
      badge: pendingAutoClosed,
      badgeTone: 'bg-danger-solid text-on-danger',
    });
  }

  if (caps.canPayrollRead) {
    tabs.push({
      id: 'payroll',
      label: 'المحاسب',
      shortLabel: 'المحاسب',
      fullLabel: 'الرواتب والمالية',
      icon: 'account_balance_wallet',
      count: 0,
      alertCount: 0,
      badge: 0,
      badgeTone: 'bg-primary-solid text-on-primary',
    });
  }

  if (caps.canChef) {
    const openChefTasksCount = Number(summary?.openChefTasksCount || 0);
    tabs.push({
      id: 'chef',
      label: 'المطبخ',
      shortLabel: 'المطبخ',
      fullLabel: 'المطبخ والتحضير',
      icon: 'skillet',
      count: openChefTasksCount,
      alertCount: 0,
      badge: openChefTasksCount,
      badgeTone: 'bg-primary-solid text-on-primary',
    });
  }

  if (caps.canCustomerService) {
    const openCsTicketsCount = Number(summary?.openCsTicketsCount || 0);
    tabs.push({
      id: 'customer_service',
      label: 'العملاء',
      shortLabel: 'العملاء',
      fullLabel: 'خدمة العملاء',
      icon: 'support_agent',
      count: openCsTicketsCount,
      alertCount: openCsTicketsCount,
      badge: openCsTicketsCount,
      badgeTone: 'bg-warning-solid text-on-warning',
    });
  }

  if (caps.canShortages) {
    const openCount = summary?.openShortagesCount || 0;
    tabs.push({
      id: 'shortages',
      label: 'النواقص',
      shortLabel: 'النواقص',
      fullLabel: 'نواقص الصالة',
      icon: 'shopping_basket',
      count: 0,
      alertCount: openCount,
      badge: openCount,
      badgeTone: 'bg-danger-solid text-on-danger',
    });
  }

  if (caps.canSchedule) {
    const swapCount = summary?.pendingDayOffSwapsCount || 0;
    tabs.push({
      id: 'schedule',
      label: 'الإجازات',
      shortLabel: 'الإجازات',
      fullLabel: 'جدول الإجازات',
      icon: 'calendar_month',
      count: 0,
      alertCount: swapCount,
      badge: swapCount,
      badgeTone: 'bg-danger-solid text-on-danger',
    });
  }

  if (caps.canTrucks) {
    const unloading = summary?.unloadingTrucksCount || 0;
    tabs.push({
      id: 'trucks',
      label: 'العربيات',
      shortLabel: 'العربيات',
      fullLabel: 'عربيات البضاعة',
      icon: 'local_shipping',
      count: unloading,
      alertCount: 0,
      badge: unloading,
      isWarning: unloading > 0,
      badgeTone: 'bg-warning-solid text-on-warning',
    });
  }

  if (caps.canNotes) {
    const urgent = summary?.urgentNotesCount || 0;
    const handoverOpen = summary?.openHandoverNotesCount || 0;
    tabs.push({
      id: 'notes',
      label: 'الملاحظات',
      shortLabel: 'الملاحظات',
      fullLabel: 'الملاحظات والوردية',
      icon: 'sticky_note_2',
      count: handoverOpen,
      alertCount: urgent,
      badge: urgent + handoverOpen,
      badgeTone:
        urgent > 0
          ? 'bg-danger-solid text-on-danger'
          : 'bg-primary-solid text-on-primary',
    });
  }

  if (caps.canChat) {
    const urgentChat = summary?.urgentMessagesCount || 0;
    tabs.push({
      id: 'chat',
      label: 'التيم',
      shortLabel: 'التيم',
      fullLabel: 'تواصل التيم',
      icon: 'forum',
      count: 0,
      alertCount: urgentChat,
      badge: urgentChat,
      badgeTone: 'bg-danger-solid text-on-danger',
    });
  }

  if (caps.canSettings && caps.canProfileView) {
    tabs.push({
      id: 'profile',
      label: 'حسابي',
      shortLabel: 'حسابي',
      fullLabel: 'حسابي وسجلي',
      icon: 'account_circle',
      count: 0,
      alertCount: 0,
      badge: 0,
      badgeTone: 'bg-primary-solid text-on-primary',
    });
  }

  if (includeSettings && caps.canSettings) {
    tabs.push({
      id: 'settings',
      label: 'الإعدادات',
      shortLabel: 'الإعدادات',
      fullLabel: 'الإعدادات',
      icon: 'settings',
      count: 0,
      alertCount: 0,
      badge: 0,
      badgeTone: 'bg-primary-solid text-on-primary',
    });
  }

  return tabs;
}

export function getPreferredAllowedTab(role = '', permissions = []) {
  const caps = getRoleCapabilities(permissions, role);
  if (role === 'hr' && caps.canHrReview) return 'hr';
  if (role === 'accountant' && caps.canPayrollRead) return 'payroll';
  if (role === 'chef' && caps.canChef) return 'chef';
  if (role === 'customer_service' && caps.canCustomerService) return 'customer_service';
  if (
    (role === 'owner' || role === 'manager' || role === 'supervisor') &&
    caps.canDashboard
  ) {
    return 'dashboard';
  }
  if ((role === 'security' || role === 'cctv') && caps.canAttendance) {
    return 'attendance';
  }
  if (
    role === 'cashier' ||
    role === 'hall' ||
    role === 'warehouse' ||
    role === 'delivery'
  ) {
    if (caps.canSelfRequest) return 'my_attendance';
    if (caps.canShortages) return 'shortages';
  }

  if (caps.canDashboard) return 'dashboard';
  if (caps.canHrReview) return 'hr';
  if (caps.canPayrollRead) return 'payroll';
  if (caps.canChef) return 'chef';
  if (caps.canCustomerService) return 'customer_service';
  if (caps.canAttendance) return 'attendance';
  if (caps.canApproveRequests) return 'requests';
  if (caps.canSelfRequest) return 'my_attendance';
  if (caps.canShortages) return 'shortages';
  if (caps.canSchedule) return 'schedule';
  if (caps.canTrucks) return 'trucks';
  if (caps.canNotes) return 'notes';
  if (caps.canChat) return 'chat';
  if (caps.canProfileView) return 'profile';
  return 'settings';
}
