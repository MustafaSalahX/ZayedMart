import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  FilterChipRail,
  GroupedList,
  Icon,
  RoleAvatar,
  SearchFilterBar,
  SectionHeader,
  SkeletonList,
  StatusDot,
  ToggleSwitch,
} from './ui/index.js';
import { apiRequest, clearMasterAuditLogs } from '../lib/api.js';
import {
  buildAuditLogsWhatsAppText,
  exportAuditLogsCsv,
  exportAuditLogsWord,
  formatTimeWithSeconds,
  openWhatsAppShare,
} from '../lib/exportUtils.js';
import { ROLE_DEFAULT_COLORS } from '../lib/navigation.js';

const ROLE_SWATCH_COLORS = [
  '#22A05B',
  '#0F766E',
  '#0EA5E9',
  '#1D4ED8',
  '#7627BB',
  '#D93025',
  '#EA580C',
  '#007B83',
  '#8430CE',
  '#334155',
];

const USER_SWATCH_COLORS = Array.from(
  new Set([...Object.values(ROLE_DEFAULT_COLORS), ...ROLE_SWATCH_COLORS])
);

const ROLE_ICON_OPTIONS = [
  { id: 'badge', label: 'شارة' },
  { id: 'storefront', label: 'المتجر' },
  { id: 'local_police', label: 'أمن' },
  { id: 'point_of_sale', label: 'كاشير' },
  { id: 'videocam', label: 'كاميرات' },
  { id: 'warehouse', label: 'مخزن' },
  { id: 'inventory_2', label: 'بضاعة' },
  { id: 'two_wheeler', label: 'دليفري' },
  { id: 'workspace_premium', label: 'مدير' },
  { id: 'manage_accounts', label: 'مشرف' },
  { id: 'admin_panel_settings', label: 'صلاحيات' },
  { id: 'shopping_basket', label: 'صالة' },
  { id: 'cleaning_services', label: 'نظافة' },
  { id: 'kitchen', label: 'مخبز' },
  { id: 'skillet', label: 'مطبخ / شيف' },
  { id: 'support_agent', label: 'خدمة عملاء' },
  { id: 'ac_unit', label: 'تجميد' },
  { id: 'star', label: 'مميز' },
  { id: 'bolt', label: 'سريع' },
  { id: 'person', label: 'موظف' },
];

const QUICK_ROLE_PRESETS = [
  { role: 'cashier', label: 'كاشير', color: ROLE_DEFAULT_COLORS.cashier || '#D93025' },
  { role: 'hall', label: 'صالة', color: ROLE_DEFAULT_COLORS.hall || '#007B83' },
  { role: 'security', label: 'أمن', color: ROLE_DEFAULT_COLORS.security || '#146C2E' },
  { role: 'cctv', label: 'كاميرات', color: ROLE_DEFAULT_COLORS.cctv || '#185ABC' },
  { role: 'hr', label: 'موارد بشرية', color: '#0F766E' },
  { role: 'accountant', label: 'محاسب', color: '#1D4ED8' },
  { role: 'supervisor', label: 'مشرف', color: ROLE_DEFAULT_COLORS.supervisor || '#0B57D0' },
  { role: 'warehouse', label: 'مخزن', color: ROLE_DEFAULT_COLORS.warehouse || '#8430CE' },
  { role: 'delivery', label: 'دليفري', color: ROLE_DEFAULT_COLORS.delivery || '#C26401' },
  {
    role: 'customer_service',
    label: 'خدمة العملاء',
    color: ROLE_DEFAULT_COLORS.customer_service || '#0284C7',
  },
  { role: 'chef', label: 'شيف / مطبخ', color: ROLE_DEFAULT_COLORS.chef || '#EA580C' },
  { role: 'kiosk', label: 'كشك', color: ROLE_DEFAULT_COLORS.kiosk || '#4E5661' },
];

const MATRIX_GROUPS_CONFIG = [
  {
    id: 'attendance_requests',
    title: 'الحضور والطلبات',
    icon: 'calendar_month',
    permIds: [
      'attendance:self',
      'attendance:self_request',
      'attendance:read',
      'attendance:mark_absent',
      'schedule:read',
      'schedule:swap_request',
    ],
  },
  {
    id: 'security_kiosk',
    title: 'الأمن والكشك',
    icon: 'local_police',
    permIds: [
      'attendance:kiosk',
      'attendance:write',
      'attendance:requests_approve',
      'attendance:verify',
    ],
  },
  {
    id: 'hr_module',
    title: 'الموارد البشرية HR',
    icon: 'badge',
    permIds: [
      'attendance:hr_review',
      'attendance:policy_manage',
      'staff:manage',
      'schedule:manage',
    ],
  },
  {
    id: 'accountant_payroll',
    title: 'المحاسب والرواتب',
    icon: 'bar_chart',
    permIds: [
      'payroll:read',
      'payroll:manage',
      'payroll:export',
      'reports:view',
      'reports:export',
    ],
  },
  {
    id: 'ops_suppliers_notes',
    title: 'الموردين والنواقص والملاحظات',
    icon: 'local_shipping',
    permIds: [
      'trucks:read',
      'trucks:write',
      'suppliers:clear_return',
      'suppliers:manage',
      'shortages:read',
      'shortages:write',
      'shortages:manage',
      'notes:read',
      'notes:write',
      'notes:resolve',
      'handover:manage',
    ],
  },
  {
    id: 'chef_ops',
    title: 'المطبخ والشيفات',
    icon: 'skillet',
    permIds: ['chef:read', 'chef:write'],
  },
  {
    id: 'cs_ops',
    title: 'خدمة العملاء',
    icon: 'support_agent',
    permIds: ['cs:read', 'cs:write'],
  },
  {
    id: 'admin_security',
    title: 'الإدارة والأمان',
    icon: 'admin_panel_settings',
    permIds: [
      'records:manage',
      'audit:view',
      'settings:manage',
      'backup:manage',
      'users:manage',
      'roles:manage',
      'profile:view',
      'profile:edit_self',
      'chat:read',
      'chat:write',
      'walkie:use',
      'walkie:all_channels',
    ],
  },
];

const PERMISSION_DESCRIPTIONS = {
  'attendance:self': 'يسمح للموظف بتسجيل حضوره وبريكه وانصرافه مباشرة',
  'attendance:self_request': 'تقديم طلب حضور أو بريك أو انصراف لموافقة الأمن أو الكاميرات',
  'attendance:kiosk': 'فتح واستخدام شاشة كشك تسجيل الحضور باللمس وكود QR',
  'attendance:read': 'الاطلاع على جدول الحضور اليومي وحالة البريك الحالية',
  'attendance:write': 'تسجيل الحضور والانصراف لجميع الموظفين وتحديد مدة الاستراحة',
  'attendance:mark_absent': 'تغييب الموظفين غير الحاضرين رسمياً مع تحديد السبب وإمكانية إلغاء الغياب',
  'attendance:requests_approve': 'قبول أو تعديل وقت أو رفض طلبات الحضور والبريك المعلقة',
  'attendance:verify': 'تأكيد أو تسجيل تعارض مطابقة الحضور عبر كاميرات المراقبة',
  'attendance:hr_review': 'مراجعة واعتماد الورديات المغلقة تلقائياً والتأخيرات في شاشة HR',
  'attendance:policy_manage': 'تعديل قواعد سماحية التأخير والانصراف ومضاعف الإضافي والحوافز',
  'schedule:read': 'عرض جدول الإجازات الأسبوعي لجميع الأقسام',
  'schedule:manage': 'تعيين وتعديل أيام الإجازة الأسبوعية واعتماد طلبات التبديل',
  'schedule:swap_request': 'تقديم طلب تبديل إجازة مع زميل والموافقة عليه',
  'payroll:read': 'الاطلاع على مسير الرواتب الشهري وصافي المستحقات',
  'payroll:manage': 'تعديل الرواتب الأساسية وإضافة المكافآت والخصومات والسلف',
  'payroll:export': 'تصدير كشوف المرتبات بصيغة Excel أو طباعة قسائم الرواتب PDF',
  'reports:view': 'فتح لوحة التقارير الشاملة وإحصائيات التشغيل اليومية والشهرية',
  'reports:export': 'تصدير التقارير بصيغة Excel و Word ومشاركتها عبر واتساب',
  'trucks:read': 'متابعة سجل وصول وتنزيل سيارات الموردين',
  'trucks:write': 'تسجيل وصول وإنهاء تفريغ سيارات البضاعة والمرتجعات',
  'suppliers:clear_return': 'تسوية وإنهاء تنبيهات المرتجعات المعلقة لدى الموردين',
  'suppliers:manage': 'إضافة وتعديل وحذف الموردين الدائمين',
  'shortages:read': 'عرض قائمة نواقص الصالة ومقترحات الأصناف الجديدة',
  'shortages:write': 'إضافة أصناف ناقصة أو اقتراحات أصناف جديدة وتحديد الكمية',
  'shortages:manage': 'اعتماد توفير النواقص وإدارة كتالوج الأصناف',
  'chef:read': 'عرض لوحة التحضير اليومي وطلبات العملاء الخاصة وسجلات المطبخ',
  'chef:write': 'إدارة مهام التحضير وطلب خامات المطبخ وتسجيل الصلاحية والهالك والنظافة',
  'cs:read': 'عرض تذاكر وشكاوى وطلبات خدمة العملاء وحالات المتابعة',
  'cs:write': 'إنشاء ومتابعة وحل تذاكر العملاء وتحويلها للمطبخ أو النواقص',
  'notes:read': 'عرض ملاحظات ووقائع الكاشير والصالة والأمن',
  'notes:write': 'تسجيل ملاحظات جديدة أو بلاغات وردية',
  'notes:resolve': 'إغلاق الملاحظات المفتوحة بعد المعالجة',
  'handover:manage': 'تسليم واستلام الوردية مع توثيق الملاحظات المعلقة',
  'chat:read': 'قراءة رسائل وتنبيهات فريق العمل',
  'chat:write': 'إرسال رسائل ونداءات فورية لأقسام الفرع',
  'walkie:use': 'استخدام جهاز اللاسلكي الفوري للتواصل مع القسم',
  'walkie:all_channels': 'الوصول للتحدث والاستماع في كافة قنوات اللاسلكي',
  'profile:view': 'فتح صفحة حسابي وتقويم الحضور الشخصي وبطاقة QR',
  'profile:edit_self': 'تعديل الصورة الشخصية واسم المستخدم وكلمة المرور الخاصة بالحساب',
  'records:manage': 'تعديل وحذف السجلات التشغيلية والتصحيحات الإدارية',
  'staff:manage': 'إضافة وتعديل بيانات الموظفين والشفتات وإصدار بطاقات QR',
  'audit:view': 'استعراض سجل الرقابة والتدقيق الأمني (Master Audit Log)',
  'settings:manage': 'إدارة إعدادات الفرع والهوية التجارية والمزامنة السحابية وأودو',
  'backup:manage': 'إنشاء واستعادة النسخ الاحتياطية الكاملة لبيانات الفرع',
  'users:manage': 'إدارة حسابات الدخول وكلمات المرور وصلاحيات المستخدمين',
  'roles:manage': 'إنشاء وتعديل وحذف الأدوار المخصصة في مصفوفة الصلاحيات',
};

const CUSTOM_ROLE_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{1,39}$/;

function arraysEqualAsSets(a = [], b = []) {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((item) => setB.has(item));
}

function generateSlugSuggestion(rawLabel = '') {
  const ascii = String(rawLabel || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .trim()
    .replace(/[\s]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '');
  if (CUSTOM_ROLE_SLUG_REGEX.test(ascii)) {
    return ascii.slice(0, 32);
  }
  const suffix = Math.random().toString(36).slice(2, 6);
  return `role_${suffix}`;
}

/**
 * Upgraded Security, Accounts, Dynamic Custom Role Builder, Role Matrix & Audit Log Panel.
 * Supports built-in roles (including hr & accountant), customRoles CRUD, grouped matrix cards,
 * permission search, and dirty-state ConfirmSheet guards.
 */
export default function RbacSecurityPanel({
  canManageUsers = false,
  canManageRoles = false,
  canViewAudit = false,
  currentUserId = '',
  onOpenPersonLog,
  onRefreshParent,
  onToast,
}) {
  const canEditRoles = Boolean(canManageUsers || canManageRoles);
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState({
    rolesMeta: {},
    customRoles: [],
    permissionsCatalog: [],
    policies: {},
    defaultPolicies: {},
    users: [],
    activeSessionsCount: 0,
    auditLogs: [],
  });

  const [section, setSection] = useState(
    canManageUsers ? 'users' : canEditRoles ? 'matrix' : 'audit'
  );
  const [revealedIds, setRevealedIds] = useState({});

  const [newDisplayName, setNewDisplayName] = useState('كاشير الشفت');
  const [newRole, setNewRole] = useState('cashier');
  const [newPassword, setNewPassword] = useState('');
  const [newColor, setNewColor] = useState(ROLE_DEFAULT_COLORS.cashier || '#D93025');
  const [creatingUser, setCreatingUser] = useState(false);

  const [editingUser, setEditingUser] = useState(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('cashier');
  const [editPassword, setEditPassword] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editCustomPerms, setEditCustomPerms] = useState([]);
  const [savingUserEdit, setSavingUserEdit] = useState(false);

  const [selectedMatrixRole, setSelectedMatrixRole] = useState('cashier');
  const [draftPerms, setDraftPerms] = useState([]);
  const [permSearch, setPermSearch] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [pendingRoleSwitch, setPendingRoleSwitch] = useState(null);
  const [pendingSectionSwitch, setPendingSectionSwitch] = useState(null);

  // Custom Role Create / Edit Modal state
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [editingRoleId, setEditingRoleId] = useState('');
  const [roleFormLabel, setRoleFormLabel] = useState('');
  const [roleFormShortLabel, setRoleFormShortLabel] = useState('');
  const [roleFormSlug, setRoleFormSlug] = useState('');
  const [roleSlugTouched, setRoleSlugTouched] = useState(false);
  const [roleFormDesc, setRoleFormDesc] = useState('');
  const [roleFormIcon, setRoleFormIcon] = useState('badge');
  const [roleFormColor, setRoleFormColor] = useState('#22A05B');
  const [roleCloneFrom, setRoleCloneFrom] = useState('');
  const [roleFormPerms, setRoleFormPerms] = useState([]);
  const [roleModalSearch, setRoleModalSearch] = useState('');
  const [savingRole, setSavingRole] = useState(false);

  const [deleteRoleTarget, setDeleteRoleTarget] = useState(null);
  const [deletingRole, setDeletingRole] = useState(false);

  const [deleteUserTarget, setDeleteUserTarget] = useState(null);
  const [deletingUser, setDeletingUser] = useState(false);
  const [confirmRevokeSessions, setConfirmRevokeSessions] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [confirmClearAudit, setConfirmClearAudit] = useState(false);
  const [clearingAudit, setClearingAudit] = useState(false);

  const [auditRoleFilter, setAuditRoleFilter] = useState('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [showAllAudit, setShowAllAudit] = useState(false);

  const loadRbac = useCallback(async () => {
    try {
      const res = await apiRequest('/api/rbac/overview');
      setOverview(res);
    } catch (err) {
      onToast?.(err?.message || 'تعذر تحميل بيانات الأمان', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadRbac();
  }, [loadRbac]);

  useEffect(() => {
    setDraftPerms(overview.policies?.[selectedMatrixRole] || []);
  }, [overview.policies, selectedMatrixRole]);

  const allRolesList = useMemo(
    () => Object.values(overview.rolesMeta || {}),
    [overview.rolesMeta]
  );

  const customRolesList = useMemo(() => {
    if (Array.isArray(overview.customRoles) && overview.customRoles.length > 0) {
      return overview.customRoles;
    }
    return allRolesList.filter((r) => r.isCustom);
  }, [overview.customRoles, allRolesList]);

  const selectedRoleMeta = overview.rolesMeta?.[selectedMatrixRole] || null;
  const isSelectedCustomRole = Boolean(selectedRoleMeta?.isCustom);

  const savedRolePerms = useMemo(
    () => overview.policies?.[selectedMatrixRole] || [],
    [overview.policies, selectedMatrixRole]
  );

  const isMatrixDirty = useMemo(() => {
    if (selectedMatrixRole === 'owner') return false;
    return !arraysEqualAsSets(draftPerms, savedRolePerms);
  }, [draftPerms, savedRolePerms, selectedMatrixRole]);

  // Build structured 6-group permission cards (plus any unmatched permissions safely)
  const matrixPermissionGroups = useMemo(() => {
    const catalog = overview.permissionsCatalog || [];
    const byId = new Map(catalog.map((p) => [p.id, p]));
    const assigned = new Set();
    const q = permSearch.trim().toLowerCase();

    const groups = MATRIX_GROUPS_CONFIG.map((cfg) => {
      const items = [];
      for (const pid of cfg.permIds) {
        const p = byId.get(pid);
        if (!p) continue;
        assigned.add(pid);
        const desc = PERMISSION_DESCRIPTIONS[p.id] || '';
        if (q) {
          const hay = `${p.label} ${desc} ${p.id}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        items.push({ ...p, description: desc });
      }
      const allGroupPerms = cfg.permIds.filter((pid) => byId.has(pid));
      return {
        id: cfg.id,
        title: cfg.title,
        icon: cfg.icon,
        allPermIds: allGroupPerms,
        items,
      };
    }).filter((g) => (q ? g.items.length > 0 : g.allPermIds.length > 0));

    const leftovers = catalog.filter((p) => !assigned.has(p.id));
    if (leftovers.length > 0) {
      const filteredLeftovers = leftovers
        .map((p) => ({ ...p, description: PERMISSION_DESCRIPTIONS[p.id] || '' }))
        .filter((p) =>
          q
            ? `${p.label} ${p.description} ${p.id}`.toLowerCase().includes(q)
            : true
        );
      if (filteredLeftovers.length > 0) {
        groups.push({
          id: 'other_perms',
          title: 'صلاحيات إضافية',
          icon: 'tune',
          allPermIds: leftovers.map((p) => p.id),
          items: filteredLeftovers,
        });
      }
    }

    return groups;
  }, [overview.permissionsCatalog, permSearch]);

  // Modal permission groups (separate search inside Create/Edit Role modal)
  const modalPermissionGroups = useMemo(() => {
    const catalog = overview.permissionsCatalog || [];
    const byId = new Map(catalog.map((p) => [p.id, p]));
    const assigned = new Set();
    const q = roleModalSearch.trim().toLowerCase();

    const groups = MATRIX_GROUPS_CONFIG.map((cfg) => {
      const items = [];
      for (const pid of cfg.permIds) {
        const p = byId.get(pid);
        if (!p) continue;
        assigned.add(pid);
        const desc = PERMISSION_DESCRIPTIONS[p.id] || '';
        if (q && !`${p.label} ${desc} ${p.id}`.toLowerCase().includes(q)) {
          continue;
        }
        items.push({ ...p, description: desc });
      }
      return {
        id: cfg.id,
        title: cfg.title,
        allPermIds: cfg.permIds.filter((pid) => byId.has(pid)),
        items,
      };
    }).filter((g) => (q ? g.items.length > 0 : g.allPermIds.length > 0));

    const leftovers = catalog.filter((p) => !assigned.has(p.id));
    if (leftovers.length > 0) {
      const filteredLeftovers = leftovers
        .map((p) => ({ ...p, description: PERMISSION_DESCRIPTIONS[p.id] || '' }))
        .filter((p) =>
          q ? `${p.label} ${p.description} ${p.id}`.toLowerCase().includes(q) : true
        );
      if (filteredLeftovers.length > 0) {
        groups.push({
          id: 'other_modal',
          title: 'صلاحيات إضافية',
          allPermIds: leftovers.map((p) => p.id),
          items: filteredLeftovers,
        });
      }
    }
    return groups;
  }, [overview.permissionsCatalog, roleModalSearch]);

  function applyQuickPreset(preset) {
    setNewRole(preset.role);
    setNewDisplayName(preset.label);
    setNewColor(preset.color);
  }

  function toggleReveal(id) {
    setRevealedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  async function copyPasswordSafe(val) {
    if (!val) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(val);
        onToast?.('تم نسخ كلمة المرور');
        return;
      }
    } catch {
      // fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      onToast?.('تم نسخ كلمة المرور');
    } catch {
      onToast?.('تعذر نسخ كلمة المرور', 'error');
    }
  }

  function requestSelectMatrixRole(roleId) {
    if (roleId === selectedMatrixRole) return;
    if (isMatrixDirty) {
      setPendingRoleSwitch(roleId);
      return;
    }
    setSelectedMatrixRole(roleId);
  }

  function requestSwitchSection(nextSec) {
    if (nextSec === section) return;
    if (section === 'matrix' && isMatrixDirty) {
      setPendingSectionSwitch(nextSec);
      return;
    }
    setSection(nextSec);
  }

  function toggleDraftPerm(permId) {
    if (selectedMatrixRole === 'owner') return;
    setDraftPerms((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    );
  }

  function setGroupPermsSelected(groupPermIds, selectAll) {
    if (selectedMatrixRole === 'owner') return;
    setDraftPerms((prev) => {
      const set = new Set(prev);
      for (const pid of groupPermIds) {
        if (selectAll) set.add(pid);
        else set.delete(pid);
      }
      return Array.from(set);
    });
  }

  async function handleSaveRolePolicy() {
    if (selectedMatrixRole === 'owner' || savingPolicy) return;
    setSavingPolicy(true);
    try {
      await apiRequest(`/api/rbac/policies/${selectedMatrixRole}`, 'PUT', {
        permissions: draftPerms,
      });
      onToast?.('تم حفظ التغييرات');
      await loadRbac();
      onRefreshParent?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ الصلاحيات', 'error');
    } finally {
      setSavingPolicy(false);
    }
  }

  async function handleResetRolePolicy() {
    if (selectedMatrixRole === 'owner' || savingPolicy) return;
    setSavingPolicy(true);
    try {
      const res = await apiRequest(
        `/api/rbac/policies/${selectedMatrixRole}/reset`,
        'POST'
      );
      if (Array.isArray(res?.permissions)) {
        setDraftPerms(res.permissions);
      }
      onToast?.('تمت الاستعادة للافتراضي');
      await loadRbac();
      onRefreshParent?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر استعادة الافتراضي', 'error');
    } finally {
      setSavingPolicy(false);
    }
  }

  function handleSelectAllRolePerms() {
    if (selectedMatrixRole === 'owner') return;
    setDraftPerms((overview.permissionsCatalog || []).map((p) => p.id));
  }

  function handleClearAllRolePerms() {
    if (selectedMatrixRole === 'owner') return;
    setDraftPerms([]);
  }

  // Open Create Custom Role modal
  function openCreateRoleModal() {
    setEditingRoleId('');
    setRoleFormLabel('');
    setRoleFormShortLabel('');
    setRoleFormSlug('');
    setRoleSlugTouched(false);
    setRoleFormDesc('');
    setRoleFormIcon('badge');
    setRoleFormColor('#22A05B');
    setRoleCloneFrom('');
    setRoleFormPerms(['profile:view', 'profile:edit_self', 'attendance:self_request']);
    setRoleModalSearch('');
    setRoleModalOpen(true);
  }

  // Open Edit Custom Role modal
  function openEditRoleModal(roleMeta) {
    if (!roleMeta || !roleMeta.isCustom) return;
    setEditingRoleId(roleMeta.id);
    setRoleFormLabel(roleMeta.label || '');
    setRoleFormShortLabel(roleMeta.shortLabel || roleMeta.short_label || roleMeta.label || '');
    setRoleFormSlug(roleMeta.id);
    setRoleSlugTouched(true);
    setRoleFormDesc(roleMeta.description || '');
    setRoleFormIcon(roleMeta.icon || 'badge');
    setRoleFormColor(roleMeta.color || '#22A05B');
    setRoleCloneFrom('');
    setRoleFormPerms(
      Array.isArray(overview.policies?.[roleMeta.id])
        ? [...overview.policies[roleMeta.id]]
        : []
    );
    setRoleModalSearch('');
    setRoleModalOpen(true);
  }

  function handleCloneRoleChange(sourceRoleId) {
    setRoleCloneFrom(sourceRoleId);
    if (!sourceRoleId) return;
    const sourcePerms = overview.policies?.[sourceRoleId] || [];
    setRoleFormPerms([...sourcePerms]);
  }

  function toggleRoleFormPerm(permId) {
    setRoleFormPerms((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    );
  }

  function setRoleFormGroupSelected(groupPermIds, selectAll) {
    setRoleFormPerms((prev) => {
      const set = new Set(prev);
      for (const pid of groupPermIds) {
        if (selectAll) set.add(pid);
        else set.delete(pid);
      }
      return Array.from(set);
    });
  }

  async function handleSaveCustomRole(e) {
    e?.preventDefault?.();
    if (savingRole) return;
    const cleanLabel = roleFormLabel.trim();
    if (!cleanLabel) {
      onToast?.('يرجى كتابة اسم الدور بالعربية', 'error');
      return;
    }

    const cleanShort = roleFormShortLabel.trim() || cleanLabel;
    const cleanSlug = (roleFormSlug || generateSlugSuggestion(cleanLabel)).trim().toLowerCase();

    if (!editingRoleId && !CUSTOM_ROLE_SLUG_REGEX.test(cleanSlug)) {
      onToast?.(
        'المعرف البرمجي (Slug) يجب أن يبدأ بحرف أو رقم إنجليزي صغير ويحتوي فقط على (a-z, 0-9, _, -) بطول 2-40',
        'error'
      );
      return;
    }

    setSavingRole(true);
    try {
      if (editingRoleId) {
        await apiRequest(`/api/rbac/roles/${encodeURIComponent(editingRoleId)}`, 'PUT', {
          label: cleanLabel,
          short_label: cleanShort,
          description: roleFormDesc.trim(),
          icon: roleFormIcon,
          color: roleFormColor,
          permissions: roleFormPerms,
        });
        onToast?.(`تم تعديل الدور "${cleanLabel}"`);
      } else {
        await apiRequest('/api/rbac/roles', 'POST', {
          id: cleanSlug,
          label: cleanLabel,
          short_label: cleanShort,
          description: roleFormDesc.trim(),
          icon: roleFormIcon,
          color: roleFormColor,
          permissions: roleFormPerms,
        });
        onToast?.(`تم إنشاء الدور "${cleanLabel}" بنجاح`);
        setSelectedMatrixRole(cleanSlug);
      }
      setRoleModalOpen(false);
      await loadRbac();
      onRefreshParent?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ الدور المخصص', 'error');
    } finally {
      setSavingRole(false);
    }
  }

  async function handleConfirmDeleteCustomRole() {
    if (!deleteRoleTarget || deletingRole) return;
    setDeletingRole(true);
    try {
      await apiRequest(`/api/rbac/roles/${encodeURIComponent(deleteRoleTarget.id)}`, 'DELETE');
      onToast?.(`تم حذف الدور "${deleteRoleTarget.label}"`);
      if (selectedMatrixRole === deleteRoleTarget.id) {
        setSelectedMatrixRole('cashier');
      }
      if (newRole === deleteRoleTarget.id) {
        setNewRole('cashier');
      }
      setDeleteRoleTarget(null);
      await loadRbac();
      onRefreshParent?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حذف الدور المخصص', 'error');
    } finally {
      setDeletingRole(false);
    }
  }

  async function handleCreatePassword(e) {
    e?.preventDefault?.();
    if (!newPassword.trim() || creatingUser) return;
    setCreatingUser(true);
    try {
      await apiRequest('/api/rbac/users', 'POST', {
        display_name: newDisplayName.trim(),
        role: newRole,
        password: newPassword.trim(),
        avatar_color: newColor,
      });
      setNewPassword('');
      onToast?.(`تم إنشاء حساب "${newDisplayName.trim()}"`);
      await loadRbac();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إنشاء الحساب', 'error');
    } finally {
      setCreatingUser(false);
    }
  }

  function openEditUserModal(u) {
    setEditingUser(u);
    setEditName(u.display_name);
    setEditRole(u.role);
    setEditPassword('');
    setEditActive(Boolean(u.is_active));
    setEditCustomPerms(
      Array.isArray(u.custom_permissions) ? u.custom_permissions : []
    );
  }

  function toggleUserCustomPerm(permId) {
    setEditCustomPerms((prev) =>
      prev.includes(permId) ? prev.filter((p) => p !== permId) : [...prev, permId]
    );
  }

  async function handleSaveUserEdit(e) {
    e?.preventDefault?.();
    if (!editingUser || savingUserEdit) return;
    setSavingUserEdit(true);
    try {
      await apiRequest(`/api/rbac/users/${editingUser.id}`, 'PUT', {
        display_name: editName.trim(),
        role: editRole,
        password: editPassword.trim() || undefined,
        is_active: editActive,
        avatar_color: editingUser.avatar_color,
        custom_permissions: editCustomPerms,
      });
      setEditingUser(null);
      onToast?.('تم حفظ التعديلات');
      await loadRbac();
      onRefreshParent?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ التعديلات', 'error');
    } finally {
      setSavingUserEdit(false);
    }
  }

  async function handleConfirmDeletePassword() {
    if (!deleteUserTarget || deletingUser) return;
    setDeletingUser(true);
    try {
      await apiRequest(`/api/rbac/users/${deleteUserTarget.id}`, 'DELETE');
      setDeleteUserTarget(null);
      onToast?.('تم حذف الحساب');
      await loadRbac();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حذف الحساب', 'error');
    } finally {
      setDeletingUser(false);
    }
  }

  async function handleConfirmRevokeAllSessions() {
    if (revokingSessions) return;
    setRevokingSessions(true);
    try {
      const res = await apiRequest('/api/rbac/sessions/revoke-all', 'POST');
      setConfirmRevokeSessions(false);
      onToast?.(`تم إنهاء ${res.revokedCount} جلسة`);
      await loadRbac();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إنهاء الجلسات', 'error');
    } finally {
      setRevokingSessions(false);
    }
  }

  async function handleConfirmClearAuditLogs() {
    if (clearingAudit) return;
    setClearingAudit(true);
    try {
      await clearMasterAuditLogs();
      setConfirmClearAudit(false);
      onToast?.('تم مسح السجل');
      await loadRbac();
    } catch (err) {
      onToast?.(err?.message || 'تعذر مسح السجل', 'error');
    } finally {
      setClearingAudit(false);
    }
  }

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return (overview.auditLogs || []).filter((log) => {
      const actorRole = log.actor_role || log.role || '';
      if (auditRoleFilter !== 'all' && actorRole !== auditRoleFilter) return false;
      if (q) {
        const hay = `${log.actor_name || log.user_name || ''} ${log.action || ''} ${
          log.target_label || ''
        } ${log.details || ''} ${actorRole}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview.auditLogs, auditRoleFilter, auditSearch]);

  const auditRoleChips = useMemo(() => {
    const base = [
      { id: 'all', label: 'الكل' },
      { id: 'owner', label: 'الإدارة' },
      { id: 'hr', label: 'HR' },
      { id: 'accountant', label: 'المحاسب' },
      { id: 'cashier', label: 'الكاشير' },
      { id: 'security', label: 'الأمن' },
      { id: 'supervisor', label: 'المشرفون' },
      { id: 'cctv', label: 'الكاميرات' },
      { id: 'customer_service', label: 'خدمة العملاء' },
      { id: 'chef', label: 'الشيف' },
    ];
    for (const cr of customRolesList) {
      base.push({ id: cr.id, label: cr.shortLabel || cr.label });
    }
    return base;
  }, [customRolesList]);

  const sectionTabs = useMemo(() => {
    const items = [];
    if (canManageUsers) {
      items.push({
        id: 'users',
        label: 'الحسابات',
        count: overview.users?.length || 0,
      });
    }
    if (canEditRoles) {
      items.push({
        id: 'matrix',
        label: 'الأدوار والصلاحيات',
        count: allRolesList.length || 0,
      });
    }
    if (canViewAudit) {
      items.push({
        id: 'audit',
        label: 'السجل',
        count: overview.auditLogs?.length || 0,
      });
    }
    return items;
  }, [
    canManageUsers,
    canEditRoles,
    canViewAudit,
    overview.users?.length,
    allRolesList.length,
    overview.auditLogs?.length,
  ]);

  if (loading) {
    return <SkeletonList rows={5} />;
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="الأمان والأدوار"
        subtitle={`أجهزة متصلة: ${overview.activeSessionsCount}`}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {canEditRoles && (
              <Button
                variant="primary"
                size="sm"
                icon="add"
                className="min-h-[44px]"
                onClick={openCreateRoleModal}
              >
                + إنشاء دور جديد
              </Button>
            )}
            {canManageUsers && (
              <Button
                variant="dangerTonal"
                size="sm"
                icon="phonelink_erase"
                className="min-h-[44px]"
                onClick={() => setConfirmRevokeSessions(true)}
              >
                إنهاء باقي الأجهزة
              </Button>
            )}
          </div>
        }
      />

      <FilterChipRail
        items={sectionTabs}
        activeId={section}
        onSelect={requestSwitchSection}
      />

      {/* SECTION 1: ACCOUNTS & PASSWORDS */}
      {canManageUsers && section === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <Card padding="md" className="lg:col-span-5 space-y-4">
            <SectionHeader title="حساب جديد" />

            <form onSubmit={handleCreatePassword} className="space-y-3.5">
              <div className="flex flex-wrap gap-1.5">
                {QUICK_ROLE_PRESETS.map((p) => (
                  <button
                    key={p.role}
                    type="button"
                    onClick={() => applyQuickPreset(p)}
                    className={`min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-[var(--g-radius-btn)] text-xs font-medium border transition-[background-color,color,border-color] duration-150 cursor-pointer ${
                      newRole === p.role
                        ? 'bg-primary-solid text-on-primary border-transparent'
                        : 'bg-transparent border-line text-ink hover:border-line-strong'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
                {customRolesList.map((cr) => (
                  <button
                    key={cr.id}
                    type="button"
                    onClick={() =>
                      applyQuickPreset({
                        role: cr.id,
                        label: cr.shortLabel || cr.label,
                        color: cr.color || '#22A05B',
                      })
                    }
                    className={`min-h-[44px] sm:min-h-[36px] px-3 py-1 rounded-[var(--g-radius-btn)] text-xs font-medium border inline-flex items-center gap-1 transition-[background-color,color,border-color] duration-150 cursor-pointer ${
                      newRole === cr.id
                        ? 'bg-primary-solid text-on-primary border-transparent'
                        : 'bg-primary-container/50 border-line text-on-primary-container hover:border-line-strong'
                    }`}
                  >
                    <Icon name={cr.icon || 'badge'} size={14} />
                    <span>{cr.shortLabel || cr.label}</span>
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  الدور *
                </label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  className="g-input min-h-[48px]"
                >
                  {allRolesList.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                      {r.isCustom ? ' (مخصص)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  الاسم *
                </label>
                <input
                  type="text"
                  required
                  value={newDisplayName}
                  onChange={(e) => setNewDisplayName(e.target.value)}
                  placeholder="كاشير صباحي"
                  className="g-input min-h-[48px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  كلمة المرور *
                </label>
                <input
                  type="text"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="205"
                  className="g-input num-ltr min-h-[48px]"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-ink-muted mb-1">
                  اللون
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {USER_SWATCH_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewColor(c)}
                      aria-label={`اللون ${c}`}
                      className="w-11 h-11 rounded-full flex items-center justify-center bg-transparent hover:bg-surface-2 cursor-pointer"
                    >
                      <span
                        style={{ backgroundColor: c }}
                        className={`w-6 h-6 rounded-full ${
                          newColor === c
                            ? 'ring-2 ring-offset-2 ring-[var(--g-primary)]'
                            : ''
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="md"
                fullWidth
                className="min-h-[48px]"
                loading={creatingUser}
              >
                إنشاء الحساب
              </Button>
            </form>
          </Card>

          <div className="lg:col-span-7">
            <GroupedList label="الحسابات" count={overview.users?.length || 0}>
              {(overview.users || []).map((u) => {
                const roleMeta = overview.rolesMeta?.[u.role] || { label: u.role };
                const isRevealed = Boolean(revealedIds[u.id]);
                const customCount = Array.isArray(u.custom_permissions)
                  ? u.custom_permissions.length
                  : 0;
                const metaParts = [
                  roleMeta.shortLabel || roleMeta.label,
                  roleMeta.isCustom ? 'دور مخصص' : '',
                  customCount > 0 ? `+${customCount} صلاحية` : '',
                  u.id === currentUserId ? 'أنت' : '',
                  !u.is_active ? 'موقوف' : '',
                ].filter(Boolean);

                return (
                  <div
                    key={u.id}
                    className={`min-h-[60px] px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      u.is_active ? '' : 'opacity-60'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <RoleAvatar
                        src={u.avatar_url || ''}
                        name={u.display_name}
                        role={u.role}
                        color={u.avatar_color || roleMeta.color || ''}
                        size="sm"
                        shape="circle"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-ink truncate">
                          {u.display_name}
                        </div>
                        <div className="text-xs text-ink-muted truncate">
                          {metaParts.join(' · ')}
                        </div>
                      </div>
                    </div>

                    <div className="w-full sm:w-auto flex items-center justify-between sm:justify-end gap-1 flex-wrap shrink-0">
                      <span className="num-ltr text-xs font-semibold text-ink px-2">
                        {isRevealed ? u.password_value || '—' : '••••'}
                      </span>

                      {u.password_value && (
                        <>
                          <button
                            type="button"
                            onClick={() => toggleReveal(u.id)}
                            aria-label={isRevealed ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                            className="w-11 h-11 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-surface-2 text-ink-muted hover:text-ink inline-flex items-center justify-center cursor-pointer transition-[background-color,color] duration-150"
                          >
                            <Icon
                              name={isRevealed ? 'visibility_off' : 'visibility'}
                              size={18}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => copyPasswordSafe(u.password_value)}
                            aria-label="نسخ كلمة المرور"
                            className="w-11 h-11 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-surface-2 text-ink-muted hover:text-primary inline-flex items-center justify-center cursor-pointer transition-[background-color,color] duration-150"
                          >
                            <Icon name="content_copy" size={18} />
                          </button>
                        </>
                      )}

                      {onOpenPersonLog && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onOpenPersonLog(u.id, u.display_name)}
                        >
                          سجل
                        </Button>
                      )}

                      <button
                        type="button"
                        onClick={() => openEditUserModal(u)}
                        aria-label={`تعديل ${u.display_name}`}
                        className="w-11 h-11 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-surface-2 text-ink-muted hover:text-ink inline-flex items-center justify-center cursor-pointer transition-[background-color,color] duration-150"
                      >
                        <Icon name="edit" size={18} />
                      </button>

                      {u.id !== currentUserId && (
                        <button
                          type="button"
                          onClick={() => setDeleteUserTarget(u)}
                          aria-label={`حذف ${u.display_name}`}
                          className="w-11 h-11 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-danger-bg text-ink-muted hover:text-danger inline-flex items-center justify-center cursor-pointer transition-[background-color,color] duration-150"
                        >
                          <Icon name="delete" size={18} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </GroupedList>
          </div>
        </div>
      )}

      {/* SECTION 2: ROLE PERMISSIONS MATRIX + CUSTOM ROLES */}
      {canEditRoles && section === 'matrix' && (
        <div className="space-y-4">
          <SectionHeader
            title="مصفوفة الصلاحيات والأدوار"
            subtitle={selectedRoleMeta?.description || ''}
            badge={
              isMatrixDirty ? (
                <StatusDot tone="warning" label="تعديلات غير محفوظة" tintedText pulse />
              ) : isSelectedCustomRole ? (
                <Badge tone="primary" icon={selectedRoleMeta?.icon || 'badge'}>
                  دور مخصص
                </Badge>
              ) : null
            }
            actions={
              <div className="flex items-center gap-1.5 flex-wrap">
                {isSelectedCustomRole && selectedRoleMeta && (
                  <>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="edit"
                      className="min-h-[44px]"
                      onClick={() => openEditRoleModal(selectedRoleMeta)}
                    >
                      تعديل الدور
                    </Button>
                    {!selectedRoleMeta.is_system && (
                      <Button
                        variant="dangerTonal"
                        size="sm"
                        icon="delete"
                        className="min-h-[44px]"
                        onClick={() => setDeleteRoleTarget(selectedRoleMeta)}
                      >
                        حذف الدور
                      </Button>
                    )}
                  </>
                )}

                {selectedMatrixRole !== 'owner' && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={savingPolicy}
                      onClick={handleSelectAllRolePerms}
                    >
                      تحديد الكل
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={savingPolicy}
                      onClick={handleClearAllRolePerms}
                    >
                      إلغاء الكل
                    </Button>
                    {!isSelectedCustomRole && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="restart_alt"
                        disabled={savingPolicy}
                        onClick={handleResetRolePolicy}
                      >
                        استعادة الافتراضي
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      loading={savingPolicy}
                      onClick={handleSaveRolePolicy}
                    >
                      حفظ التغييرات
                    </Button>
                  </>
                )}
              </div>
            }
          />

          <FilterChipRail
            activeId={selectedMatrixRole}
            onSelect={requestSelectMatrixRole}
            showIcons
            items={allRolesList.map((r) => ({
              id: r.id,
              icon: r.icon || 'badge',
              label: r.isCustom
                ? `${r.shortLabel || r.label} (مخصص)`
                : r.shortLabel || r.label,
              count: (overview.policies?.[r.id] || []).length,
            }))}
          />

          <SearchFilterBar
            value={permSearch}
            onChange={setPermSearch}
            placeholder="ابحث في الصلاحيات (اسم الصلاحية أو الوصف)..."
          />

          {selectedMatrixRole === 'owner' && (
            <Card padding="sm" className="bg-primary-container/40">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-on-primary-container">
                <Icon name="shield_person" size={18} />
                <span>المالك العام يمتلك كافة الصلاحيات تلقائياً ولا يمكن سحبها.</span>
              </div>
            </Card>
          )}

          {matrixPermissionGroups.length === 0 ? (
            <EmptyState
              icon="search"
              title="لا توجد صلاحيات مطابقة للبحث"
              actionLabel="مسح البحث"
              actionIcon="close"
              onAction={() => setPermSearch('')}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {matrixPermissionGroups.map((group) => {
                const selectedInGroup = group.allPermIds.filter(
                  (pid) => selectedMatrixRole === 'owner' || draftPerms.includes(pid)
                ).length;
                const allChecked =
                  group.allPermIds.length > 0 &&
                  selectedInGroup === group.allPermIds.length;

                return (
                  <Card key={group.id} padding="none" className="overflow-hidden">
                    <div className="px-4 py-3 bg-surface-2 border-b border-line flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0">
                        <Icon name={group.icon} size={18} className="text-primary shrink-0" />
                        <h3 className="text-sm font-bold text-[var(--g-brand-deep)] m-0 truncate">
                          {group.title}
                        </h3>
                        <span className="num-ltr text-xs font-semibold text-ink-muted">
                          ({selectedInGroup}/{group.allPermIds.length})
                        </span>
                      </div>

                      {selectedMatrixRole !== 'owner' && (
                        <button
                          type="button"
                          disabled={savingPolicy}
                          onClick={() =>
                            setGroupPermsSelected(group.allPermIds, !allChecked)
                          }
                          className="min-h-[36px] px-2.5 rounded-[var(--g-radius-btn)] text-xs font-semibold text-primary hover:bg-primary-container/60 transition-colors cursor-pointer"
                        >
                          {allChecked ? 'إلغاء الكل' : 'تحديد الكل'}
                        </button>
                      )}
                    </div>

                    <div className="divide-y divide-line-subtle">
                      {group.items.map((perm) => {
                        const checked =
                          selectedMatrixRole === 'owner' || draftPerms.includes(perm.id);
                        return (
                          <label
                            key={perm.id}
                            className={`min-h-[54px] px-4 py-2.5 flex items-center justify-between gap-3 transition-[background-color] duration-150 ${
                              selectedMatrixRole === 'owner'
                                ? 'opacity-75 cursor-not-allowed'
                                : 'cursor-pointer hover:bg-surface-tint'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div
                                className={`text-xs sm:text-sm font-semibold ${
                                  checked ? 'text-ink' : 'text-ink-muted'
                                }`}
                              >
                                {perm.label}
                              </div>
                              {perm.description && (
                                <div className="text-[11px] text-ink-muted mt-0.5 leading-snug">
                                  {perm.description}
                                </div>
                              )}
                            </div>

                            <input
                              type="checkbox"
                              disabled={selectedMatrixRole === 'owner'}
                              checked={checked}
                              onChange={() => toggleDraftPerm(perm.id)}
                              className="w-5 h-5 accent-[var(--g-primary-solid)] shrink-0 cursor-pointer"
                            />
                          </label>
                        );
                      })}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {isMatrixDirty && (
            <div className="sticky bottom-[calc(var(--bottom-nav-h)+0.75rem)] md:bottom-4 z-20 px-4 py-3 rounded-[var(--g-radius-md)] bg-surface-elevated border border-line-strong shadow-[var(--g-shadow-elevated)] flex items-center justify-between gap-3 flex-wrap">
              <StatusDot tone="warning" label="تعديلات غير محفوظة" tintedText pulse />
              <div className="flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="md"
                  className="min-h-[48px]"
                  disabled={savingPolicy}
                  onClick={() => setDraftPerms(savedRolePerms)}
                >
                  تراجع
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  className="min-h-[48px]"
                  loading={savingPolicy}
                  onClick={handleSaveRolePolicy}
                >
                  حفظ التغييرات
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: AUDIT LOG */}
      {canViewAudit && section === 'audit' && (
        <div className="space-y-4">
          <SectionHeader
            title="السجل"
            count={filteredAuditLogs.length}
            actions={
              <div className="flex items-center gap-1.5 flex-wrap">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => exportAuditLogsCsv(filteredAuditLogs)}
                >
                  Excel
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => exportAuditLogsWord(filteredAuditLogs)}
                >
                  Word
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    openWhatsAppShare(buildAuditLogsWhatsAppText(filteredAuditLogs))
                  }
                >
                  واتساب
                </Button>
                {canManageUsers && filteredAuditLogs.length > 0 && (
                  <Button
                    variant="dangerTonal"
                    size="sm"
                    onClick={() => setConfirmClearAudit(true)}
                  >
                    مسح
                  </Button>
                )}
              </div>
            }
          />

          <div className="space-y-2.5">
            <SearchFilterBar
              value={auditSearch}
              onChange={setAuditSearch}
              placeholder="بحث في السجل..."
            />

            <FilterChipRail
              activeId={auditRoleFilter}
              onSelect={setAuditRoleFilter}
              items={auditRoleChips}
            />
          </div>

          {filteredAuditLogs.length === 0 ? (
            <EmptyState compact title="لا توجد أحداث مطابقة" />
          ) : (
            <>
              <GroupedList>
                {(showAllAudit
                  ? filteredAuditLogs
                  : filteredAuditLogs.slice(0, 25)
                ).map((log) => {
                  const actorName = log.actor_name || log.user_name || 'النظام';
                  const actorRole = log.actor_role || log.role || '';
                  const roleShort = actorRole
                    ? overview.rolesMeta?.[actorRole]?.shortLabel || actorRole
                    : '';
                  const headlineParts = [
                    log.action,
                    actorName,
                    roleShort,
                    log.target_label,
                  ].filter(Boolean);

                  return (
                    <div
                      key={log.id}
                      className="min-h-[52px] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs sm:text-sm font-medium text-ink truncate">
                          {headlineParts.join(' · ')}
                        </div>
                        {log.details && (
                          <div className="text-xs text-ink-muted truncate mt-0.5">
                            {log.details}
                          </div>
                        )}
                      </div>

                      <div className="text-xs text-ink-muted flex items-center gap-2 shrink-0 num-ltr">
                        {log.ip_address && (
                          <span className="hidden sm:inline">{log.ip_address}</span>
                        )}
                        <span className="font-medium text-ink">
                          {log.timestamp
                            ? `${String(log.timestamp).slice(0, 10)} · ${formatTimeWithSeconds(log.timestamp)}`
                            : '—'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </GroupedList>

              {filteredAuditLogs.length > 25 && (
                <Button
                  variant="ghost"
                  size="sm"
                  fullWidth
                  onClick={() => setShowAllAudit((v) => !v)}
                >
                  {showAllAudit
                    ? 'عرض أقل'
                    : `عرض الكل (${filteredAuditLogs.length})`}
                </Button>
              )}
            </>
          )}
        </div>
      )}

      {/* Create / Edit Custom Role BottomSheet */}
      <BottomSheet
        open={roleModalOpen}
        onClose={() => !savingRole && setRoleModalOpen(false)}
        title={editingRoleId ? 'تعديل الدور المخصص' : '+ إنشاء دور جديد'}
        subtitle={
          editingRoleId
            ? `المعرف: ${editingRoleId}`
            : 'أنشئ دوراً جديداً بصلاحيات مخصصة بالكامل'
        }
        maxWidth="max-w-2xl"
        footer={
          <div className="flex items-center gap-2.5">
            <Button
              variant="secondary"
              fullWidth
              className="min-h-[48px]"
              disabled={savingRole}
              onClick={() => setRoleModalOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              variant="primary"
              fullWidth
              className="min-h-[48px]"
              loading={savingRole}
              onClick={handleSaveCustomRole}
            >
              {editingRoleId ? 'حفظ تعديلات الدور' : 'إنشاء الدور'}
            </Button>
          </div>
        }
      >
        <form onSubmit={handleSaveCustomRole} className="space-y-4 py-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                اسم الدور (بالعربية) *
              </label>
              <input
                type="text"
                required
                value={roleFormLabel}
                onChange={(e) => {
                  const val = e.target.value;
                  setRoleFormLabel(val);
                  if (!editingRoleId && !roleSlugTouched) {
                    setRoleFormSlug(generateSlugSuggestion(val));
                  }
                }}
                placeholder="مثال: مشرف المخبز"
                className="g-input min-h-[48px]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                الاسم المختصر (للشارات والقوائم)
              </label>
              <input
                type="text"
                value={roleFormShortLabel}
                onChange={(e) => setRoleFormShortLabel(e.target.value)}
                placeholder="مثال: المخبز"
                className="g-input min-h-[48px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                المعرف البرمجي (Slug ID) *
              </label>
              <input
                type="text"
                dir="ltr"
                disabled={Boolean(editingRoleId)}
                value={roleFormSlug}
                onChange={(e) => {
                  setRoleSlugTouched(true);
                  setRoleFormSlug(
                    e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '')
                  );
                }}
                placeholder="bakery_lead"
                className="g-input num-ltr min-h-[48px]"
              />
              {!editingRoleId && (
                <p className="text-[11px] text-ink-muted m-0 mt-1">
                  حروف إنجليزية صغيرة وأرقام و (_ -) فقط
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                استنساخ الصلاحيات من دور موجود
              </label>
              <select
                value={roleCloneFrom}
                onChange={(e) => handleCloneRoleChange(e.target.value)}
                className="g-input min-h-[48px]"
              >
                <option value="">— اختيار يدوي —</option>
                {allRolesList
                  .filter((r) => r.id !== editingRoleId)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label} ({(overview.policies?.[r.id] || []).length} صلاحية)
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1">
              وصف الدور
            </label>
            <input
              type="text"
              value={roleFormDesc}
              onChange={(e) => setRoleFormDesc(e.target.value)}
              placeholder="وصف موجز لمسؤوليات هذا الدور داخل الفرع"
              className="g-input min-h-[48px]"
            />
          </div>

          {/* Icon Selector */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">أيقونة الدور</span>
            <div className="grid grid-cols-6 sm:grid-cols-9 gap-1.5">
              {ROLE_ICON_OPTIONS.map((ic) => {
                const active = roleFormIcon === ic.id;
                return (
                  <button
                    key={ic.id}
                    type="button"
                    title={ic.label}
                    aria-label={ic.label}
                    onClick={() => setRoleFormIcon(ic.id)}
                    className={`min-h-[48px] rounded-[var(--g-radius-md)] border flex items-center justify-center transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary-container border-[var(--g-primary-solid)] text-on-primary-container'
                        : 'bg-surface border-line text-ink-muted hover:text-ink hover:border-line-strong'
                    }`}
                  >
                    <Icon name={ic.id} size={20} filled={active} />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Color Swatches */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">لون الدور</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {ROLE_SWATCH_COLORS.map((c) => {
                const active = roleFormColor.toUpperCase() === c.toUpperCase();
                return (
                  <button
                    key={c}
                    type="button"
                    aria-label={`اللون ${c}`}
                    onClick={() => setRoleFormColor(c)}
                    className="w-12 h-12 rounded-full flex items-center justify-center bg-transparent hover:bg-surface-2 cursor-pointer"
                  >
                    <span
                      style={{ backgroundColor: c }}
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-white ${
                        active ? 'ring-2 ring-offset-2 ring-[var(--g-primary)]' : ''
                      }`}
                    >
                      {active && <Icon name="check" size={14} weight="bold" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Initial Permissions Selection */}
          <div className="space-y-2.5 pt-2 border-t border-line">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-ink">
                الصلاحيات ({roleFormPerms.length})
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setRoleFormPerms((overview.permissionsCatalog || []).map((p) => p.id))
                  }
                >
                  تحديد الكل
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setRoleFormPerms([])}
                >
                  إلغاء الكل
                </Button>
              </div>
            </div>

            <SearchFilterBar
              value={roleModalSearch}
              onChange={setRoleModalSearch}
              placeholder="ابحث داخل صلاحيات الدور..."
            />

            <div className="space-y-3">
              {modalPermissionGroups.map((group) => {
                const selectedCount = group.allPermIds.filter((pid) =>
                  roleFormPerms.includes(pid)
                ).length;
                const allChecked =
                  group.allPermIds.length > 0 &&
                  selectedCount === group.allPermIds.length;
                return (
                  <GroupedList
                    key={group.id}
                    label={group.title}
                    count={`${selectedCount}/${group.allPermIds.length}`}
                    actions={
                      <button
                        type="button"
                        onClick={() =>
                          setRoleFormGroupSelected(group.allPermIds, !allChecked)
                        }
                        className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                      >
                        {allChecked ? 'إلغاء الكل' : 'تحديد الكل'}
                      </button>
                    }
                  >
                    {group.items.map((perm) => {
                      const checked = roleFormPerms.includes(perm.id);
                      return (
                        <label
                          key={perm.id}
                          className="min-h-[48px] px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-medium text-ink cursor-pointer hover:bg-surface-tint"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold">{perm.label}</div>
                            {perm.description && (
                              <div className="text-[11px] text-ink-muted truncate">
                                {perm.description}
                              </div>
                            )}
                          </div>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleRoleFormPerm(perm.id)}
                            className="w-5 h-5 accent-[var(--g-primary-solid)] shrink-0 cursor-pointer"
                          />
                        </label>
                      );
                    })}
                  </GroupedList>
                );
              })}
            </div>
          </div>
        </form>
      </BottomSheet>

      {/* Edit User / Custom Permissions BottomSheet */}
      <BottomSheet
        open={Boolean(editingUser)}
        onClose={() => !savingUserEdit && setEditingUser(null)}
        title="تعديل الحساب"
        subtitle={editingUser?.display_name || ''}
        maxWidth="max-w-xl"
        footer={
          <div className="flex items-center gap-2.5">
            <Button
              variant="secondary"
              fullWidth
              disabled={savingUserEdit}
              onClick={() => setEditingUser(null)}
            >
              إلغاء
            </Button>
            <Button
              variant="primary"
              fullWidth
              loading={savingUserEdit}
              onClick={handleSaveUserEdit}
            >
              حفظ
            </Button>
          </div>
        }
      >
        {editingUser && (
          <form onSubmit={handleSaveUserEdit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  الاسم *
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="g-input min-h-[48px]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  الدور
                </label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value)}
                  className="g-input min-h-[48px]"
                >
                  {allRolesList.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                      {r.isCustom ? ' (مخصص)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                كلمة مرور جديدة
              </label>
              <input
                type="text"
                value={editPassword}
                onChange={(e) => setEditPassword(e.target.value)}
                placeholder={editingUser.password_value || 'اتركها فارغة بدون تغيير'}
                className="g-input num-ltr min-h-[48px]"
              />
            </div>

            <div className="border-y border-line">
              <ToggleSwitch
                checked={editActive}
                onChange={setEditActive}
                label="تفعيل الحساب"
              />
            </div>

            {editRole !== 'owner' && (
              <GroupedList label="صلاحيات إضافية" count={editCustomPerms.length}>
                {(overview.permissionsCatalog || []).map((perm) => {
                  const roleHasIt = (overview.policies?.[editRole] || []).includes(
                    perm.id
                  );
                  const userHasExtra = editCustomPerms.includes(perm.id);
                  return (
                    <label
                      key={perm.id}
                      className={`min-h-[48px] px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-medium ${
                        roleHasIt
                          ? 'opacity-65 cursor-not-allowed text-ink-muted'
                          : 'text-ink cursor-pointer hover:bg-surface-tint'
                      }`}
                    >
                      <span className="truncate">
                        {perm.label}
                        {roleHasIt ? ' · ضمن الدور' : ''}
                      </span>
                      <input
                        type="checkbox"
                        checked={roleHasIt || userHasExtra}
                        disabled={roleHasIt}
                        onChange={() => toggleUserCustomPerm(perm.id)}
                        className="w-5 h-5 accent-[var(--g-primary-solid)] shrink-0"
                      />
                    </label>
                  );
                })}
              </GroupedList>
            )}
          </form>
        )}
      </BottomSheet>

      <ConfirmSheet
        open={Boolean(pendingRoleSwitch || pendingSectionSwitch)}
        onClose={() => {
          setPendingRoleSwitch(null);
          setPendingSectionSwitch(null);
        }}
        onConfirm={() => {
          if (pendingRoleSwitch) {
            setSelectedMatrixRole(pendingRoleSwitch);
            setPendingRoleSwitch(null);
          } else if (pendingSectionSwitch) {
            setDraftPerms(savedRolePerms);
            setSection(pendingSectionSwitch);
            setPendingSectionSwitch(null);
          }
        }}
        tone="warning"
        title="تجاهل التعديلات؟"
        description="توجد تعديلات غير محفوظة على صلاحيات الدور الحالي."
        confirmLabel="تجاهل"
        cancelLabel="البقاء"
      />

      <ConfirmSheet
        open={Boolean(deleteRoleTarget)}
        onClose={() => !deletingRole && setDeleteRoleTarget(null)}
        onConfirm={handleConfirmDeleteCustomRole}
        loading={deletingRole}
        tone="danger"
        title="حذف الدور المخصص"
        description={
          deleteRoleTarget
            ? `هل تريد حذف الدور "${deleteRoleTarget.label}"؟ يجب ألا يكون مرتبطاً بأي مستخدمين نشطين.`
            : ''
        }
        confirmLabel="حذف الدور"
      />

      <ConfirmSheet
        open={Boolean(deleteUserTarget)}
        onClose={() => !deletingUser && setDeleteUserTarget(null)}
        onConfirm={handleConfirmDeletePassword}
        loading={deletingUser}
        tone="danger"
        title="حذف الحساب"
        description={
          deleteUserTarget ? `حذف "${deleteUserTarget.display_name}" وإنهاء جلساته؟` : ''
        }
        confirmLabel="حذف"
      />

      <ConfirmSheet
        open={confirmRevokeSessions}
        onClose={() => !revokingSessions && setConfirmRevokeSessions(false)}
        onConfirm={handleConfirmRevokeAllSessions}
        loading={revokingSessions}
        tone="danger"
        title="إنهاء باقي الأجهزة"
        description="تسجيل خروج جميع الأجهزة الأخرى مع بقاء جهازك الحالي متصلاً؟"
        confirmLabel="إنهاء الجلسات"
      />

      <ConfirmSheet
        open={confirmClearAudit}
        onClose={() => !clearingAudit && setConfirmClearAudit(false)}
        onConfirm={handleConfirmClearAuditLogs}
        loading={clearingAudit}
        tone="danger"
        title="مسح السجل"
        description="أرشفة ومسح السجل الرقابي الحالي؟"
        confirmLabel="مسح"
      />
    </div>
  );
}
