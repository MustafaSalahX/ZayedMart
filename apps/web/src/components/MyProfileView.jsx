import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ROLES_METADATA } from '@zayed-mart/shared';
import {
  apiRequest,
  changeMyPassword,
  changeMyUsername,
  checkUsernameAvailable,
  computeShiftDurationHoursClient,
  deleteMyAvatar,
  fetchMyProfile,
  fetchMySessions,
  formatShiftDurationArabicClient,
  getCachedAuthSession,
  hasPermission,
  normalizeDigitsClient,
  revokeMyOtherSessions,
  updateMyProfile,
  uploadMyAvatar,
} from '../lib/api.js';
import {
  ACTION_LABELS,
  formatShiftRangeArabic,
  formatTimeArabic,
  getCctvStatusType,
} from '../lib/exportUtils.js';
import { ROLE_ARABIC_FULL } from '../lib/navigation.js';
import AvatarCropModal from './settings/AvatarCropModal.jsx';
import AvatarPickerSheet from './settings/AvatarPickerSheet.jsx';
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  FilterChipRail,
  GroupedList,
  GroupedRow,
  Icon,
  RoleAvatar,
  SectionHeader,
  SkeletonKpiStrip,
  SkeletonList,
  StatusDot,
  ToggleSwitch,
} from './ui/index.js';

const SATURDAY_WEEKDAYS = [
  { code: 'sat', label: 'السبت', short: 'سبت' },
  { code: 'sun', label: 'الأحد', short: 'أحد' },
  { code: 'mon', label: 'الإثنين', short: 'إثنين' },
  { code: 'tue', label: 'الثلاثاء', short: 'ثلاثاء' },
  { code: 'wed', label: 'الأربعاء', short: 'أربعاء' },
  { code: 'thu', label: 'الخميس', short: 'خميس' },
  { code: 'fri', label: 'الجمعة', short: 'جمعة' },
];

const WEEKDAY_INDEX_SAT_FIRST = {
  sat: 0,
  sun: 1,
  mon: 2,
  tue: 3,
  wed: 4,
  thu: 5,
  fri: 6,
};

const ARABIC_MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

const DAY_STATUS_META = {
  on_time: {
    label: 'منتظم',
    shortLabel: 'منتظم',
    cellCls: 'bg-[#ECFDF3] text-[#15803D] border-[#86EFAC]',
    badgeTone: 'success',
    dotCls: 'bg-[#16A34A]',
  },
  early: {
    label: 'حضور مبكر',
    shortLabel: 'مبكر',
    cellCls: 'bg-[#D1FAE5] text-[#047857] border-[#34D399]',
    badgeTone: 'success',
    dotCls: 'bg-[#059669]',
    star: true,
  },
  late: {
    label: 'تأخير',
    shortLabel: 'تأخير',
    cellCls: 'bg-[#FEF2F2] text-[#DC2626] border-[#FCA5A5]',
    badgeTone: 'danger',
    dotCls: 'bg-[#DC2626]',
  },
  auto_closed: {
    label: 'إغلاق تلقائي',
    shortLabel: 'تلقائي',
    cellCls: 'bg-[#EFF6FF] text-[#2563EB] border-[#93C5FD]',
    badgeTone: 'accent',
    dotCls: 'bg-[#2563EB]',
  },
  day_off: {
    label: 'إجازة أسبوعية',
    shortLabel: 'إجازة',
    cellCls: 'bg-[#F3F4F6] text-[#526058] border-[#E5ECE7]',
    badgeTone: 'neutral',
    dotCls: 'bg-[#9CA3AF]',
  },
  worked_on_off: {
    label: 'عمل في الإجازة',
    shortLabel: 'عمل/إجازة',
    cellCls: 'bg-[#F3E8FF] text-[#6D28D9] border-[#C4B5FD]',
    badgeTone: 'purple',
    dotCls: 'bg-[#6D28D9]',
  },
  absent: {
    label: 'غياب',
    shortLabel: 'غياب',
    cellCls: 'bg-surface text-[#DC2626] border-2 border-[#DC2626]',
    badgeTone: 'danger',
    dotCls: 'bg-[#DC2626]',
  },
  upcoming: {
    label: 'قادم',
    shortLabel: '—',
    cellCls: 'bg-surface text-ink-muted border-line',
    badgeTone: 'neutral',
    dotCls: 'bg-line-strong',
  },
};

const REQUEST_TYPE_LABELS = {
  check_in: 'طلب حضور',
  break_start: 'طلب بريك',
  break_end: 'طلب عودة من البريك',
  check_out: 'طلب انصراف',
};

const REQUEST_STATUS_META = {
  pending: {
    label: 'معلق',
    badgeCls: 'bg-[#FFF1EB] text-[#E85D26] border border-[#F4A27E]',
    tone: 'orange',
  },
  approved: {
    label: 'معتمد',
    badgeCls: 'bg-[#ECFDF3] text-[#15803D] border border-[#86EFAC]',
    tone: 'success',
  },
  rejected: {
    label: 'مرفوض',
    badgeCls: 'bg-[#FEF2F2] text-[#DC2626] border border-[#FCA5A5]',
    tone: 'danger',
  },
  cancelled: {
    label: 'ملغي',
    badgeCls: 'bg-surface-2 text-ink-muted border border-line',
    tone: 'neutral',
  },
};

function getCurrentCairoMonthKey() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    if (y && m) return `${y}-${m}`;
  } catch {
    // fallback below
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftMonthKey(monthKey, delta) {
  const [y, m] = String(monthKey || '').split('-').map(Number);
  if (!y || !m) return getCurrentCairoMonthKey();
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabelArabic(monthKey) {
  const [y, m] = String(monthKey || '').split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return monthKey;
  return `${ARABIC_MONTHS[m - 1]} ${y}`;
}

function formatHoursFromMinutes(minutes) {
  const mins = Math.max(0, Number(minutes) || 0);
  return (Math.round((mins / 60) * 10) / 10).toString();
}

function formatIsoDateTimeArabic(iso) {
  if (!iso) return 'لم يتغير بعد';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const datePart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
  return `${datePart} · ${formatTimeArabic(iso)}`;
}

function parseDeviceLabel(ua = '') {
  const s = String(ua || '').toLowerCase();
  if (!s || s === 'rehydrated') return 'جلسة نشطة';
  if (s.includes('android')) return 'أندرويد';
  if (s.includes('iphone') || s.includes('ipad')) return 'آيفون / آيباد';
  if (s.includes('windows')) return 'Windows';
  if (s.includes('macintosh') || s.includes('mac os')) return 'Mac';
  return 'متصفح ويب';
}

function evaluatePasswordStrength(rawPass = '', currentPass = '') {
  const pass = String(rawPass || '');
  const hasMinLen = pass.length >= 4;
  const hasGoodLen = pass.length >= 6;
  const hasStrongLen = pass.length >= 8;
  const hasDigits = /\d/.test(pass);
  const hasLettersOrSymbols =
    /[A-Za-z\u0600-\u06FF!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(pass);
  const differsFromCurrent = Boolean(pass && pass !== String(currentPass || ''));

  let score = 0;
  if (hasMinLen) score += 1;
  if (hasGoodLen) score += 1;
  if (hasDigits && hasLettersOrSymbols) score += 1;
  if (hasStrongLen && (hasLettersOrSymbols || new Set(pass).size >= 4)) score += 1;

  const level =
    !pass || !hasMinLen
      ? { bars: pass ? 1 : 0, label: 'قصيرة', tone: 'danger', barCls: 'bg-danger-solid' }
      : score <= 1
      ? { bars: 1, label: 'مقبولة', tone: 'warning', barCls: 'bg-warning-solid' }
      : score === 2
      ? { bars: 2, label: 'جيدة', tone: 'primary', barCls: 'bg-primary-solid' }
      : score === 3
      ? { bars: 3, label: 'قوية', tone: 'success', barCls: 'bg-success-solid' }
      : { bars: 4, label: 'ممتازة', tone: 'success', barCls: 'bg-success-solid' };

  return {
    ...level,
    hasMinLen,
    differsFromCurrent,
  };
}

function extractBreakIntervals(logs = []) {
  const sorted = [...logs].sort((a, b) =>
    String(a.timestamp || '').localeCompare(String(b.timestamp || ''))
  );
  const intervals = [];
  let pendingStart = null;

  for (const log of sorted) {
    if (log.action_type === 'break_start') {
      if (pendingStart) {
        intervals.push({
          startAt: pendingStart.timestamp,
          endAt: null,
          durationMinutes: Number(pendingStart.allowed_break_minutes) || 0,
          allowedMinutes: Number(pendingStart.allowed_break_minutes) || 0,
          reason: pendingStart.break_reason || '',
          recordedBy: pendingStart.recorded_by || '',
        });
      }
      pendingStart = log;
    } else if (log.action_type === 'break_end') {
      intervals.push({
        startAt: pendingStart?.timestamp || null,
        endAt: log.timestamp,
        durationMinutes: Number(log.break_duration_minutes) || 0,
        allowedMinutes:
          Number(log.allowed_break_minutes || pendingStart?.allowed_break_minutes) || 0,
        reason: pendingStart?.break_reason || log.break_reason || '',
        recordedBy: log.recorded_by || pendingStart?.recorded_by || '',
      });
      pendingStart = null;
    }
  }

  if (pendingStart) {
    intervals.push({
      startAt: pendingStart.timestamp,
      endAt: null,
      durationMinutes: 0,
      allowedMinutes: Number(pendingStart.allowed_break_minutes) || 0,
      reason: pendingStart.break_reason || '',
      recordedBy: pendingStart.recorded_by || '',
      ongoing: true,
    });
  }

  return intervals;
}

function resolveDayApproverAndCctv(day) {
  const logs = Array.isArray(day?.logs) ? day.logs : [];
  const requests = Array.isArray(day?.requests) ? day.requests : [];
  const shifts = Array.isArray(day?.shifts) ? day.shifts : [];

  const checkInLog = logs.find((l) => l.action_type === 'check_in') || logs[0] || null;
  const checkOutLog =
    [...logs].reverse().find((l) => l.action_type === 'check_out') || null;
  const approvedReqs = requests.filter((r) => r.status === 'approved');

  const approverParts = [];
  if (checkInLog?.recorded_by) approverParts.push(`دخول: ${checkInLog.recorded_by}`);
  if (checkOutLog?.recorded_by && checkOutLog.recorded_by !== checkInLog?.recorded_by) {
    approverParts.push(`خروج: ${checkOutLog.recorded_by}`);
  }
  for (const rq of approvedReqs) {
    if (rq.reviewed_by_name) {
      const roleTxt = ROLE_ARABIC_FULL[rq.reviewed_by_role] || rq.reviewed_by_role || '';
      const label = roleTxt ? `${rq.reviewed_by_name} (${roleTxt})` : rq.reviewed_by_name;
      if (!approverParts.some((p) => p.includes(rq.reviewed_by_name))) {
        approverParts.push(`اعتماد: ${label}`);
      }
    }
  }

  // CCTV status resolution
  const primaryLog = checkInLog || checkOutLog;
  const cctvType = primaryLog ? getCctvStatusType(primaryLog) : 'none';
  const verifiedBy = String(
    primaryLog?.verified_by || checkOutLog?.verified_by || ''
  ).trim();
  const observedTime = String(
    primaryLog?.cctv_observed_time || checkOutLog?.cctv_observed_time || ''
  ).trim();
  const cctvNote = String(primaryLog?.cctv_note || checkOutLog?.cctv_note || '').trim();

  const notes = [];
  for (const l of logs) {
    if (l.note) notes.push(l.note);
  }
  for (const sh of shifts) {
    if (sh.hr_review_note) notes.push(`ملاحظة HR: ${sh.hr_review_note}`);
    if (sh.auto_close_reason) notes.push(`سبب الإغلاق التلقائي: ${sh.auto_close_reason}`);
  }
  if (cctvNote) notes.push(`الكاميرات: ${cctvNote}`);

  return {
    approverLabel: approverParts.length > 0 ? approverParts.join(' · ') : '—',
    cctvType,
    verifiedBy,
    observedTime,
    notes: Array.from(new Set(notes.filter(Boolean))),
  };
}

export default function MyProfileView({
  authUser,
  myProfile,
  permissions: permissionsProp = [],
  inspectEmployeeId = null,
  onClearInspect = null,
  onUserUpdated,
  onRefresh,
  onToast,
}) {
  const isInspecting = Boolean(inspectEmployeeId);
  const role = authUser?.role || '';
  const permissions = useMemo(() => {
    if (Array.isArray(permissionsProp) && permissionsProp.length > 0) return permissionsProp;
    if (Array.isArray(authUser?.permissions) && authUser.permissions.length > 0) {
      return authUser.permissions;
    }
    const cachedPerms = getCachedAuthSession()?.permissions;
    return Array.isArray(cachedPerms) ? cachedPerms : [];
  }, [permissionsProp, authUser?.permissions]);
  const canEditSelf =
    !isInspecting &&
    (role === 'owner' ||
      permissions.length === 0 ||
      hasPermission(permissions, role, 'profile:edit_self'));
  const canManageUsers = !isInspecting && hasPermission(permissions, role, 'users:manage');

  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const [selectedMonth, setSelectedMonth] = useState(() => getCurrentCairoMonthKey());
  const [activeTab, setActiveTab] = useState('calendar');
  const [loadingCalendar, setLoadingCalendar] = useState(true);
  const [calendarError, setCalendarError] = useState('');
  const [calendarData, setCalendarData] = useState(null);
  const [selectedDateKey, setSelectedDateKey] = useState('');

  const [selfProfile, setSelfProfile] = useState(myProfile || null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const [cropFile, setCropFile] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [savingPhoto, setSavingPhoto] = useState(false);

  const [requestStatusFilter, setRequestStatusFilter] = useState('all');
  const [cancellingReqId, setCancellingReqId] = useState('');

  // Security sub-tab states
  const [newUsername, setNewUsername] = useState('');
  const [userCurrentPass, setUserCurrentPass] = useState('');
  const [showUserPass, setShowUserPass] = useState(false);
  const [availState, setAvailState] = useState({ status: 'idle', reason: '', normalized: '' });
  const [savingUsername, setSavingUsername] = useState(false);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showOldPass, setShowOldPass] = useState(false);
  const [showNewPass, setShowNewPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [revokeOtherDevices, setRevokeOtherDevices] = useState(true);
  const [savingPassword, setSavingPassword] = useState(false);

  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [confirmRevokeOpen, setConfirmRevokeOpen] = useState(false);
  const [revokingSessions, setRevokingSessions] = useState(false);

  // Force back to calendar if switching into inspect mode while on security tab
  useEffect(() => {
    if (isInspecting && activeTab === 'security') {
      setActiveTab('calendar');
    }
  }, [isInspecting, activeTab]);

  useEffect(() => {
    if (!isInspecting && myProfile) {
      setSelfProfile((prev) => ({ ...(prev || {}), ...myProfile }));
    }
  }, [isInspecting, myProfile]);

  const loadCalendar = useCallback(async () => {
    setLoadingCalendar(true);
    setCalendarError('');
    try {
      const qs = new URLSearchParams();
      qs.set('month', selectedMonth);
      if (inspectEmployeeId) {
        qs.set('employee_id', String(inspectEmployeeId));
      }
      const res = await apiRequest(`/api/profile/calendar?${qs.toString()}`, 'GET');
      setCalendarData(res);

      const days = Array.isArray(res?.calendar) ? res.calendar : [];
      if (days.length > 0) {
        const todayMatch = days.find((d) => d.dateKey === res.todayCairoKey);
        const workedMatch = [...days].reverse().find((d) => d.shiftCount > 0);
        setSelectedDateKey((prev) => {
          if (prev && days.some((d) => d.dateKey === prev)) return prev;
          return todayMatch?.dateKey || workedMatch?.dateKey || days[0].dateKey;
        });
      } else {
        setSelectedDateKey('');
      }
    } catch (err) {
      setCalendarError(err?.message || 'تعذر تحميل سجل الحضور الشهري');
    } finally {
      setLoadingCalendar(false);
    }
  }, [selectedMonth, inspectEmployeeId]);

  useEffect(() => {
    loadCalendar();
  }, [loadCalendar]);

  const loadSelfDetails = useCallback(async () => {
    if (isInspecting) return;
    try {
      const res = await fetchMyProfile();
      if (res?.profile) {
        setSelfProfile(res.profile);
      }
    } catch {
      // keep cached myProfile
    }
  }, [isInspecting]);

  const loadSessions = useCallback(async () => {
    if (isInspecting) return;
    setLoadingSessions(true);
    try {
      const res = await fetchMySessions();
      if (Array.isArray(res?.sessions)) {
        setSessions(res.sessions);
      }
    } catch {
      // ignore offline
    } finally {
      setLoadingSessions(false);
    }
  }, [isInspecting]);

  useEffect(() => {
    loadSelfDetails();
    loadSessions();
  }, [loadSelfDetails, loadSessions]);

  const emp = calendarData?.employee || (!isInspecting ? selfProfile?.employee : null) || null;
  const resolvedEmpId =
    emp?.id ||
    (isInspecting
      ? inspectEmployeeId
      : selfProfile?.employee_id || authUser?.employee_id || authUser?.id || '');

  useEffect(() => {
    let cancelled = false;
    if (!resolvedEmpId) {
      setQrDataUrl('');
      return undefined;
    }
    QRCode.toDataURL(`ZMART:EMP:${resolvedEmpId}`, {
      width: 260,
      margin: 1,
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [resolvedEmpId]);

  // Resolved display profile fields
  const displayName = isInspecting
    ? emp?.name || 'ملف الموظف'
    : selfProfile?.display_name || emp?.name || authUser?.display_name || 'حسابي';
  const displayRole = isInspecting
    ? emp?.system_role || ''
    : selfProfile?.role || authUser?.role || '';
  const roleLabel = isInspecting
    ? emp?.role_title ||
      ROLES_METADATA[displayRole]?.label ||
      ROLE_ARABIC_FULL[displayRole] ||
      'موظف'
    : selfProfile?.role_label ||
      authUser?.role_label ||
      ROLES_METADATA[displayRole]?.label ||
      ROLE_ARABIC_FULL[displayRole] ||
      displayRole;
  const department = emp?.department || (!isInspecting ? selfProfile?.department : '') || '';
  const empCode = emp?.emp_code || (!isInspecting ? selfProfile?.emp_code : '') || '';
  const avatarUrl = isInspecting
    ? emp?.avatar_url || ''
    : selfProfile?.effective_avatar_url ?? selfProfile?.avatar_url ?? authUser?.avatar_url ?? '';
  const ownAvatar = isInspecting
    ? ''
    : selfProfile?.own_avatar_url ?? selfProfile?.avatar_url ?? authUser?.avatar_url ?? '';
  const avatarColor = isInspecting
    ? emp?.avatar_color || '#22A05B'
    : selfProfile?.avatar_color || authUser?.avatar_color || '#22A05B';
  const avatarPreset = isInspecting
    ? emp?.avatar_preset || 'role_default'
    : selfProfile?.avatar_preset || authUser?.avatar_preset || 'role_default';

  const shiftStart = emp?.shift_start || (!isInspecting ? selfProfile?.shift_start : '') || '08:00';
  const shiftEnd = emp?.shift_end || (!isInspecting ? selfProfile?.shift_end : '') || '20:00';
  const shiftHours =
    emp?.shift_duration_hours || computeShiftDurationHoursClient(shiftStart, shiftEnd);
  const shiftSummaryLabel =
    emp?.shift_summary || `شفت ${formatShiftDurationArabicClient(shiftHours)}`;

  const summary = calendarData?.summary || null;
  const calendarDays = useMemo(
    () => (Array.isArray(calendarData?.calendar) ? calendarData.calendar : []),
    [calendarData]
  );

  // Leading blank slots so day 1 aligns with Saturday..Friday column headers
  const leadingEmptySlots = useMemo(() => {
    if (calendarDays.length === 0) return 0;
    const firstWeekday = calendarDays[0]?.weekday || 'sat';
    return WEEKDAY_INDEX_SAT_FIRST[firstWeekday] ?? 0;
  }, [calendarDays]);

  const selectedDay = useMemo(
    () => calendarDays.find((d) => d.dateKey === selectedDateKey) || null,
    [calendarDays, selectedDateKey]
  );

  const selectedDayDetails = useMemo(() => {
    if (!selectedDay) return null;
    const breaks = extractBreakIntervals(selectedDay.logs || []);
    const meta = resolveDayApproverAndCctv(selectedDay);
    const weekdayLabel =
      SATURDAY_WEEKDAYS.find((w) => w.code === selectedDay.weekday)?.label || selectedDay.weekday;
    return {
      ...selectedDay,
      weekdayLabel,
      breaks,
      ...meta,
    };
  }, [selectedDay]);

  const monthRequests = useMemo(() => {
    const list = Array.isArray(calendarData?.requests) ? calendarData.requests : [];
    if (requestStatusFilter === 'all') return list;
    return list.filter((r) => r.status === requestStatusFilter);
  }, [calendarData, requestStatusFilter]);

  const currentUsername = selfProfile?.username || authUser?.username || '';
  const activeSessionsCount =
    sessions.length > 0 ? sessions.length : Number(selfProfile?.active_sessions_count || 1);

  // Username availability live check
  useEffect(() => {
    if (isInspecting) return undefined;
    const clean = newUsername.trim().toLowerCase();
    if (!clean) {
      setAvailState({ status: 'idle', reason: '', normalized: '' });
      return undefined;
    }
    if (clean === String(currentUsername).toLowerCase()) {
      setAvailState({ status: 'same', reason: 'اسم المستخدم الحالي', normalized: clean });
      return undefined;
    }
    if (!/^[a-z0-9._-]+$/.test(clean) || clean.length < 3 || clean.length > 32) {
      setAvailState({
        status: 'invalid',
        reason: 'يُسمح بـ 3–32 حرفاً إنجليزياً صغيراً أو أرقاماً أو (. _ -)',
        normalized: clean,
      });
      return undefined;
    }

    setAvailState({ status: 'checking', reason: 'جاري التحقق...', normalized: clean });
    const timer = setTimeout(async () => {
      try {
        const res = await checkUsernameAvailable(clean);
        if (res?.available) {
          setAvailState({
            status: 'available',
            reason: 'متاح',
            normalized: res.normalized || clean,
          });
        } else {
          setAvailState({
            status: 'taken',
            reason: res?.reason || 'محجوز لحساب آخر',
            normalized: res?.normalized || clean,
          });
        }
      } catch {
        setAvailState({ status: 'idle', reason: '', normalized: clean });
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [isInspecting, newUsername, currentUsername]);

  const strength = useMemo(
    () => evaluatePasswordStrength(newPassword, oldPassword),
    [newPassword, oldPassword]
  );
  const passwordsMatch = Boolean(
    newPassword && confirmPassword && newPassword === confirmPassword
  );
  const passwordsMismatch = Boolean(confirmPassword && newPassword !== confirmPassword);

  // Photo handlers
  function handleSelectImageFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCropFile(file);
  }

  async function handleConfirmCrop({ dataUrl, applyToRoleDefault }) {
    setSavingPhoto(true);
    try {
      const res = await uploadMyAvatar(dataUrl, { applyToRoleDefault });
      setCropFile(null);
      if (res?.user) {
        setSelfProfile((prev) => ({
          ...(prev || {}),
          ...res.user,
          effective_avatar_url: res.user.effective_avatar_url ?? res.user.avatar_url ?? '',
          own_avatar_url: res.user.own_avatar_url ?? '',
        }));
        onUserUpdated?.(res.user);
      }
      onToast?.(
        applyToRoleDefault ? 'تم حفظ الصورة وتعيينها افتراضياً للدور' : 'تم تحديث الصورة بنجاح'
      );
      loadSelfDetails();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر رفع الصورة', 'error');
    } finally {
      setSavingPhoto(false);
    }
  }

  async function handleSavePresetAndColor({ avatar_preset, avatar_color, clear_photo }) {
    setSavingPhoto(true);
    try {
      const res = await updateMyProfile({
        avatar_preset,
        avatar_color,
        clear_photo,
      });
      setPickerOpen(false);
      if (res?.user) {
        setSelfProfile((prev) => ({
          ...(prev || {}),
          ...res.user,
          effective_avatar_url: res.user.effective_avatar_url ?? res.user.avatar_url ?? '',
          own_avatar_url: res.user.own_avatar_url ?? '',
        }));
        onUserUpdated?.(res.user);
      }
      onToast?.('تم تحديث الصورة الرمزية');
      loadSelfDetails();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ التغيير', 'error');
    } finally {
      setSavingPhoto(false);
    }
  }

  async function handleConfirmRemovePhoto() {
    setSavingPhoto(true);
    try {
      const res = await deleteMyAvatar();
      setConfirmRemoveOpen(false);
      if (res?.user) {
        setSelfProfile((prev) => ({
          ...(prev || {}),
          ...res.user,
          effective_avatar_url: res.user.effective_avatar_url ?? res.user.avatar_url ?? '',
          own_avatar_url: res.user.own_avatar_url ?? '',
        }));
        onUserUpdated?.(res.user);
      }
      onToast?.('تمت إزالة الصورة المخصصة');
      loadSelfDetails();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حذف الصورة', 'error');
    } finally {
      setSavingPhoto(false);
    }
  }

  async function handleCancelRequest(reqId) {
    if (!reqId || cancellingReqId) return;
    setCancellingReqId(reqId);
    try {
      await apiRequest(`/api/attendance-requests/${encodeURIComponent(reqId)}/cancel`, 'POST', {});
      onToast?.('تم إلغاء الطلب المعلق');
      await loadCalendar();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إلغاء الطلب', 'error');
    } finally {
      setCancellingReqId('');
    }
  }

  async function handleSubmitUsername(e) {
    e.preventDefault();
    if (!canEditSelf || savingUsername) return;
    const cleanNew = newUsername.trim().toLowerCase();
    if (!cleanNew || availState.status !== 'available') {
      onToast?.(availState.reason || 'اسم المستخدم غير متاح', 'error');
      return;
    }
    if (!userCurrentPass.trim()) {
      onToast?.('أدخل كلمة المرور الحالية للتأكيد', 'error');
      return;
    }
    setSavingUsername(true);
    try {
      const res = await changeMyUsername({
        new_username: cleanNew,
        current_password: userCurrentPass,
      });
      setNewUsername('');
      setUserCurrentPass('');
      setAvailState({ status: 'idle', reason: '', normalized: '' });
      if (res?.user) {
        setSelfProfile((prev) => ({ ...(prev || {}), ...res.user }));
        onUserUpdated?.(res.user);
      }
      onToast?.(`تم تغيير اسم المستخدم إلى @${res?.user?.username || cleanNew}`);
      loadSelfDetails();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تغيير اسم المستخدم', 'error');
    } finally {
      setSavingUsername(false);
    }
  }

  async function handleSubmitPassword(e) {
    e.preventDefault();
    if (!canEditSelf || savingPassword) return;
    if (!oldPassword.trim()) {
      onToast?.('أدخل كلمة المرور الحالية', 'error');
      return;
    }
    if (!strength.hasMinLen) {
      onToast?.('كلمة المرور الجديدة 4 أحرف أو أرقام على الأقل', 'error');
      return;
    }
    if (!strength.differsFromCurrent) {
      onToast?.('كلمة المرور الجديدة مطابقة للحالية', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      onToast?.('تأكيد كلمة المرور غير متطابق', 'error');
      return;
    }
    setSavingPassword(true);
    try {
      const res = await changeMyPassword({
        current_password: oldPassword,
        new_password: newPassword,
        confirm_password: confirmPassword,
        revoke_other_sessions: revokeOtherDevices,
      });
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      if (res?.user) {
        setSelfProfile((prev) => ({ ...(prev || {}), ...res.user }));
        onUserUpdated?.(res.user, res.token);
      }
      onToast?.('تم تغيير كلمة المرور بنجاح');
      loadSelfDetails();
      loadSessions();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تغيير كلمة المرور', 'error');
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleConfirmRevokeOthers() {
    setRevokingSessions(true);
    try {
      const res = await revokeMyOtherSessions();
      setConfirmRevokeOpen(false);
      onToast?.(`تم إنهاء ${res?.revokedCount || 0} جلسة أخرى`);
      loadSessions();
      loadSelfDetails();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إنهاء الجلسات', 'error');
    } finally {
      setRevokingSessions(false);
    }
  }

  const subTabs = useMemo(() => {
    const items = [
      {
        id: 'calendar',
        label: 'تقويم الحضور الشهري',
        icon: 'calendar_month',
        count: summary?.daysPresent ?? null,
      },
      {
        id: 'requests',
        label: 'سجل طلباتي',
        icon: 'history',
        count: Array.isArray(calendarData?.requests) ? calendarData.requests.length : null,
      },
    ];
    if (!isInspecting) {
      items.push({
        id: 'security',
        label: 'الأمان وكلمة المرور',
        icon: 'lock_reset',
      });
    }
    return items;
  }, [isInspecting, summary?.daysPresent, calendarData?.requests]);

  const otherSessionsCount = Math.max(0, sessions.filter((s) => !s.is_current).length);

  return (
    <div className="space-y-5 pb-6">
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handleSelectImageFile}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleSelectImageFile}
        className="hidden"
      />

      {/* Top Back Bar when HR/Admin inspects an employee */}
      {isInspecting && (
        <div className="flex items-center justify-between gap-3">
          <Button
            variant="secondary"
            size="md"
            icon="chevron_right"
            className="min-h-[48px]"
            onClick={() => onClearInspect?.()}
          >
            رجوع
          </Button>
          <Badge tone="primary" icon="person_search">
            استعراض ملف موظف
          </Badge>
        </div>
      )}

      {/* Hero Profile Header */}
      <Card padding="lg" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="flex flex-col items-center gap-2 shrink-0">
              <RoleAvatar
                src={avatarUrl}
                name={displayName}
                role={displayRole}
                color={avatarColor}
                preset={avatarPreset}
                size="xl"
                shape="circle"
                editable={canEditSelf}
                onClick={canEditSelf ? () => setPickerOpen(true) : undefined}
              />
              {canEditSelf && (
                <button
                  type="button"
                  disabled={savingPhoto}
                  onClick={() => setPickerOpen(true)}
                  className="min-h-[48px] px-3 py-1.5 rounded-[var(--g-radius-pill)] bg-primary-container text-on-primary-container text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 active:scale-95 transition-transform cursor-pointer"
                >
                  <Icon name="photo_camera" size={16} />
                  <span>تغيير الصورة</span>
                </button>
              )}
            </div>

            <div className="min-w-0 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-bold text-[var(--g-brand-deep)] tracking-tight m-0 truncate">
                  {displayName}
                </h1>
                {roleLabel && <Badge tone="primary">{roleLabel}</Badge>}
              </div>

              <div className="flex items-center gap-2.5 flex-wrap text-xs sm:text-sm text-ink-muted">
                {department && (
                  <span className="inline-flex items-center gap-1">
                    <Icon name="storefront" size={15} />
                    <span>{department}</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <Icon name="history" size={15} />
                  <span>{shiftSummaryLabel}</span>
                  <span className="num-ltr font-semibold text-ink">
                    ({formatShiftRangeArabic(shiftStart, shiftEnd)})
                  </span>
                </span>
                {empCode && (
                  <span className="inline-flex items-center gap-1">
                    <Icon name="badge" size={15} />
                    <span className="num-ltr font-semibold text-ink">#{empCode}</span>
                  </span>
                )}
              </div>

              {!isInspecting && currentUsername && (
                <div className="text-xs text-ink-muted num-ltr">@{currentUsername}</div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {resolvedEmpId && (
              <Button
                variant="secondary"
                size="md"
                icon="qr_code_2"
                className="min-h-[48px]"
                onClick={() => setQrModalOpen(true)}
              >
                بطاقة QR
              </Button>
            )}
            <Button
              variant="ghost"
              size="md"
              icon="refresh"
              className="min-h-[48px]"
              onClick={() => {
                loadCalendar();
                loadSelfDetails();
              }}
            >
              تحديث
            </Button>
          </div>
        </div>

        {/* Month Selector Bar */}
        <div className="pt-3 border-t border-line flex items-center justify-between gap-2 flex-wrap">
          <div className="text-xs sm:text-sm font-semibold text-ink-muted">
            ملخص الشهر
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="الشهر السابق"
              onClick={() => {
                setSelectedDateKey('');
                setSelectedMonth((m) => shiftMonthKey(m, -1));
              }}
              className="w-12 h-12 rounded-[var(--g-radius-btn)] border border-line bg-surface-2 hover:border-line-strong text-ink flex items-center justify-center cursor-pointer active:scale-95"
            >
              <Icon name="chevron_right" size={18} />
            </button>
            <div className="min-w-[140px] min-h-[48px] px-3 rounded-[var(--g-radius-btn)] border border-line bg-surface flex flex-col items-center justify-center">
              <span className="text-xs sm:text-sm font-bold text-ink">
                {formatMonthLabelArabic(selectedMonth)}
              </span>
              <span className="text-[11px] text-ink-muted num-ltr">{selectedMonth}</span>
            </div>
            <button
              type="button"
              aria-label="الشهر التالي"
              onClick={() => {
                setSelectedDateKey('');
                setSelectedMonth((m) => shiftMonthKey(m, 1));
              }}
              className="w-12 h-12 rounded-[var(--g-radius-btn)] border border-line bg-surface-2 hover:border-line-strong text-ink flex items-center justify-center cursor-pointer active:scale-95"
            >
              <Icon name="chevron_left" size={18} />
            </button>
          </div>
        </div>
      </Card>

      {/* Monthly KPI Strip (8 KPIs) */}
      {loadingCalendar && !summary ? (
        <SkeletonKpiStrip count={8} className="lg:grid-cols-4" />
      ) : summary ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <span className="text-xs font-medium text-ink-muted">أيام الحضور</span>
            <div className="num-ltr text-2xl font-bold text-[#16A34A]">{summary.daysPresent}</div>
            <span className="text-[11px] text-ink-muted truncate">
              منتظم <span className="num-ltr font-semibold">{summary.daysOnTime}</span> · مبكر{' '}
              <span className="num-ltr font-semibold">{summary.daysEarly}</span>
            </span>
          </div>

          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <span className="text-xs font-medium text-ink-muted">أيام الغياب</span>
            <div
              className={`num-ltr text-2xl font-bold ${
                summary.daysAbsent > 0 ? 'text-[#DC2626]' : 'text-ink'
              }`}
            >
              {summary.daysAbsent}
            </div>
            <span className="text-[11px] text-ink-muted truncate">
              إغلاق تلقائي <span className="num-ltr font-semibold">{summary.autoClosedCount}</span>
            </span>
          </div>

          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <span className="text-xs font-medium text-ink-muted">أيام الإجازة</span>
            <div className="num-ltr text-2xl font-bold text-ink">{summary.daysScheduledOff}</div>
            <span className="text-[11px] text-ink-muted truncate">
              عمل بالإجازة{' '}
              <span className="num-ltr font-semibold text-[#6D28D9]">
                {summary.daysWorkedOnOff}
              </span>
            </span>
          </div>

          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <span className="text-xs font-medium text-ink-muted">صافي الساعات</span>
            <div className="num-ltr text-2xl font-bold text-ink">
              {formatHoursFromMinutes(summary.totalNetMinutes)} س
            </div>
            <span className="text-[11px] text-ink-muted truncate">
              المجدول{' '}
              <span className="num-ltr font-semibold">
                {formatHoursFromMinutes(summary.totalScheduledMinutes)} س
              </span>
            </span>
          </div>

          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <span className="text-xs font-medium text-ink-muted">الإضافي</span>
            <div
              className={`num-ltr text-2xl font-bold ${
                summary.totalOvertimeMinutes > 0 ? 'text-[#22A05B]' : 'text-ink'
              }`}
            >
              {formatHoursFromMinutes(summary.totalOvertimeMinutes)} س
            </div>
            <span className="text-[11px] text-ink-muted truncate num-ltr">
              {summary.totalOvertimeMinutes} د
            </span>
          </div>

          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <span className="text-xs font-medium text-ink-muted">التأخير</span>
            <div
              className={`num-ltr text-2xl font-bold ${
                summary.totalLateMinutes > 0 ? 'text-[#DC2626]' : 'text-ink'
              }`}
            >
              {summary.totalLateMinutes} د
            </div>
            <span className="text-[11px] text-ink-muted truncate">
              أيام التأخير <span className="num-ltr font-semibold">{summary.daysLate}</span>
            </span>
          </div>

          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <span className="text-xs font-medium text-ink-muted">التبكير</span>
            <div
              className={`num-ltr text-2xl font-bold ${
                summary.totalEarlyArrivalMinutes > 0 ? 'text-[#059669]' : 'text-ink'
              }`}
            >
              {summary.totalEarlyArrivalMinutes} د
            </div>
            <span className="text-[11px] text-ink-muted truncate">
              انصراف مبكر{' '}
              <span className="num-ltr font-semibold">{summary.totalEarlyLeaveMinutes} د</span>
            </span>
          </div>

          <div className="g-card p-3.5 flex flex-col justify-between gap-1.5 min-h-[88px]">
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-medium text-ink-muted truncate">
                نقاط الالتزام / البونص
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="num-ltr text-2xl font-bold text-[var(--g-brand-deep)]">
                {summary.punctualityScore}%
              </span>
              <Badge tone={summary.bonusEligible ? 'success' : 'orange'}>
                {summary.bonusEligible ? 'مستحق للبونص' : 'غير مستحق'}
              </Badge>
            </div>
            <span className="text-[11px] text-ink-muted truncate" title={summary.bonusReason}>
              {summary.bonusReason}
            </span>
          </div>
        </div>
      ) : null}

      {/* 3 Clean Sub-Tabs */}
      <FilterChipRail
        items={subTabs}
        activeId={activeTab}
        onSelect={setActiveTab}
        showIcons
      />

      {/* TAB 1: MONTHLY CALENDAR + DAY INSPECTION CARD */}
      {activeTab === 'calendar' && (
        <div className="space-y-4">
          {loadingCalendar ? (
            <SkeletonList rows={4} />
          ) : calendarError ? (
            <EmptyState
              icon="cloud_off"
              title={calendarError}
              actionLabel="إعادة المحاولة"
              actionIcon="refresh"
              onAction={loadCalendar}
            />
          ) : calendarDays.length === 0 ? (
            <EmptyState
              icon="calendar_month"
              title="لا يوجد ملف موظف مرتبط لعرض التقويم"
              description="الحساب الإداري غير مرتبط بجدول موظف نشط حالياً."
            />
          ) : (
            <>
              <Card padding="md" className="space-y-3.5">
                <SectionHeader
                  title="تقويم الحضور الشهري"
                  subtitle="اضغط على أي يوم لعرض تفاصيل الدخول والبريك والانصراف والمطابقة"
                />

                {/* Weekday Headers Sat -> Fri */}
                <div className="grid grid-cols-7 gap-1.5 text-center">
                  {SATURDAY_WEEKDAYS.map((w) => (
                    <div
                      key={w.code}
                      className="py-1.5 text-[11px] sm:text-xs font-semibold text-ink-muted"
                    >
                      <span className="hidden sm:inline">{w.label}</span>
                      <span className="sm:hidden">{w.short}</span>
                    </div>
                  ))}
                </div>

                {/* Sat-Fri Day Cells */}
                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: leadingEmptySlots }).map((_, idx) => (
                    <div key={`empty-${idx}`} aria-hidden="true" className="min-h-[54px]" />
                  ))}

                  {calendarDays.map((day) => {
                    const meta = DAY_STATUS_META[day.status] || DAY_STATUS_META.upcoming;
                    const dayNum = day.dateKey.slice(-2);
                    const isSelected = selectedDateKey === day.dateKey;
                    const isToday = day.dateKey === calendarData?.todayCairoKey;

                    return (
                      <button
                        key={day.dateKey}
                        type="button"
                        onClick={() => setSelectedDateKey(day.dateKey)}
                        aria-pressed={isSelected}
                        className={`min-h-[54px] sm:min-h-[62px] p-1.5 rounded-[var(--g-radius-md)] border flex flex-col items-center justify-between gap-0.5 text-center transition-transform active:scale-95 cursor-pointer ${
                          meta.cellCls
                        } ${
                          isSelected
                            ? 'ring-2 ring-offset-1 ring-[var(--g-primary-solid)]'
                            : isToday
                            ? 'ring-1 ring-[var(--g-brand-deep)]'
                            : ''
                        }`}
                      >
                        <div className="w-full flex items-center justify-between gap-0.5">
                          <span className="num-ltr text-xs sm:text-sm font-bold leading-none">
                            {Number(dayNum)}
                          </span>
                          {meta.star ? (
                            <Icon name="star" size={12} filled className="text-[#047857]" />
                          ) : day.needsHrReview ? (
                            <span
                              className="w-2 h-2 rounded-full bg-[#E85D26]"
                              title="بانتظار مراجعة HR"
                            />
                          ) : null}
                        </div>

                        <span className="text-[10px] font-semibold leading-tight truncate max-w-full">
                          {day.netWorkedMinutes > 0
                            ? `${formatHoursFromMinutes(day.netWorkedMinutes)}س`
                            : meta.shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Legend */}
                <div className="pt-2 border-t border-line flex flex-wrap items-center gap-3 text-[11px] text-ink-muted">
                  {[
                    { key: 'on_time', label: 'منتظم' },
                    { key: 'early', label: 'مبكر' },
                    { key: 'late', label: 'تأخير' },
                    { key: 'auto_closed', label: 'إغلاق تلقائي' },
                    { key: 'day_off', label: 'إجازة' },
                    { key: 'worked_on_off', label: 'عمل بالإجازة' },
                    { key: 'absent', label: 'غياب' },
                  ].map((item) => {
                    const m = DAY_STATUS_META[item.key];
                    return (
                      <span key={item.key} className="inline-flex items-center gap-1.5">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            item.key === 'absent'
                              ? 'border-2 border-[#DC2626] bg-white'
                              : m.dotCls
                          }`}
                        />
                        <span>{item.label}</span>
                      </span>
                    );
                  })}
                </div>
              </Card>

              {/* Day Inspection Card */}
              {selectedDayDetails && (
                <Card padding="md" className="space-y-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap pb-2.5 border-b border-line">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Icon name="calendar_today" size={18} className="text-primary" />
                      <h3 className="text-sm sm:text-base font-bold text-[var(--g-brand-deep)] m-0">
                        {selectedDayDetails.weekdayLabel}
                      </h3>
                      <span className="num-ltr text-xs sm:text-sm font-semibold text-ink-muted">
                        {selectedDayDetails.dateKey}
                      </span>
                    </div>
                    <Badge
                      tone={
                        (DAY_STATUS_META[selectedDayDetails.status] || DAY_STATUS_META.upcoming)
                          .badgeTone
                      }
                      icon={selectedDayDetails.status === 'early' ? 'star' : ''}
                      iconFilled={selectedDayDetails.status === 'early'}
                    >
                      {(DAY_STATUS_META[selectedDayDetails.status] || DAY_STATUS_META.upcoming).label}
                    </Badge>
                  </div>

                  {/* Core Check-in / Check-out / Net / Approver / CCTV */}
                  <GroupedList>
                    <GroupedRow>
                      <span className="text-xs sm:text-sm text-ink-muted">وقت الحضور الفعلي</span>
                      <span className="num-ltr text-xs sm:text-sm font-bold text-ink">
                        {selectedDayDetails.checkInAt
                          ? formatTimeArabic(selectedDayDetails.checkInAt)
                          : '—'}
                      </span>
                    </GroupedRow>

                    <GroupedRow>
                      <span className="text-xs sm:text-sm text-ink-muted">وقت الانصراف الفعلي</span>
                      <span className="num-ltr text-xs sm:text-sm font-bold text-ink">
                        {selectedDayDetails.checkOutAt
                          ? `${formatTimeArabic(selectedDayDetails.checkOutAt)}${
                              selectedDayDetails.autoClosed ? ' (تلقائي)' : ''
                            }`
                          : selectedDayDetails.shiftCount > 0
                          ? 'وردية مفتوحة'
                          : '—'}
                      </span>
                    </GroupedRow>

                    <GroupedRow>
                      <span className="text-xs sm:text-sm text-ink-muted">
                        الاستراحات (البريك)
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-ink num-ltr">
                        {selectedDayDetails.breaks.length > 0
                          ? `${selectedDayDetails.breaks.length} استراحة · ${selectedDayDetails.totalBreakMinutes} د`
                          : selectedDayDetails.totalBreakMinutes > 0
                          ? `${selectedDayDetails.totalBreakMinutes} د`
                          : 'لا يوجد'}
                      </span>
                    </GroupedRow>

                    <GroupedRow>
                      <span className="text-xs sm:text-sm text-ink-muted">
                        المُعتمِد (الأمن / الكاميرات)
                      </span>
                      <span className="text-xs sm:text-sm font-medium text-ink text-end">
                        {selectedDayDetails.approverLabel}
                      </span>
                    </GroupedRow>

                    <GroupedRow>
                      <span className="text-xs sm:text-sm text-ink-muted">حالة الكاميرات (CCTV)</span>
                      <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold">
                        {selectedDayDetails.cctvType === 'confirmed' ? (
                          <span className="text-[#16A34A] inline-flex items-center gap-1">
                            <Icon name="verified" size={16} filled />
                            <span>
                              مؤكد بالكاميرا
                              {selectedDayDetails.verifiedBy
                                ? ` (${selectedDayDetails.verifiedBy})`
                                : ''}
                            </span>
                          </span>
                        ) : selectedDayDetails.cctvType === 'mismatch' ? (
                          <span className="text-[#DC2626] inline-flex items-center gap-1">
                            <Icon name="warning" size={16} filled />
                            <span>
                              تعارض كاميرا
                              {selectedDayDetails.observedTime
                                ? ` (${selectedDayDetails.observedTime})`
                                : ''}
                            </span>
                          </span>
                        ) : selectedDayDetails.cctvType === 'pending' ? (
                          <span className="text-[#D97706] inline-flex items-center gap-1">
                            <Icon name="history" size={16} />
                            <span>بانتظار مراجعة الكاميرا</span>
                          </span>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </span>
                    </GroupedRow>
                  </GroupedList>

                  {/* Minutes Summary Row */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="px-3 py-2 rounded-[var(--g-radius-md)] bg-surface-2 border border-line">
                      <div className="text-[11px] text-ink-muted">صافي العمل</div>
                      <div className="num-ltr text-sm font-bold text-ink">
                        {selectedDayDetails.netWorkedMinutes} د
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-[var(--g-radius-md)] bg-surface-2 border border-line">
                      <div className="text-[11px] text-ink-muted">التأخير</div>
                      <div
                        className={`num-ltr text-sm font-bold ${
                          selectedDayDetails.lateMinutes > 0 ? 'text-[#DC2626]' : 'text-ink'
                        }`}
                      >
                        {selectedDayDetails.lateMinutes} د
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-[var(--g-radius-md)] bg-surface-2 border border-line">
                      <div className="text-[11px] text-ink-muted">التبكير</div>
                      <div
                        className={`num-ltr text-sm font-bold ${
                          selectedDayDetails.earlyArrivalMinutes > 0
                            ? 'text-[#059669]'
                            : 'text-ink'
                        }`}
                      >
                        {selectedDayDetails.earlyArrivalMinutes} د
                      </div>
                    </div>
                    <div className="px-3 py-2 rounded-[var(--g-radius-md)] bg-surface-2 border border-line">
                      <div className="text-[11px] text-ink-muted">الإضافي</div>
                      <div
                        className={`num-ltr text-sm font-bold ${
                          selectedDayDetails.overtimeMinutes > 0 ? 'text-[#22A05B]' : 'text-ink'
                        }`}
                      >
                        {selectedDayDetails.overtimeMinutes} د
                      </div>
                    </div>
                  </div>

                  {/* Detailed Break Intervals */}
                  {selectedDayDetails.breaks.length > 0 && (
                    <GroupedList label="تفاصيل الاستراحات">
                      {selectedDayDetails.breaks.map((br, i) => (
                        <GroupedRow key={i}>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-ink">
                              استراحة {i + 1}
                              {br.reason ? ` · ${br.reason}` : ''}
                            </div>
                            <div className="text-[11px] text-ink-muted num-ltr">
                              {br.startAt ? formatTimeArabic(br.startAt) : '—'} {'->'}{' '}
                              {br.endAt
                                ? formatTimeArabic(br.endAt)
                                : br.ongoing
                                ? 'جارية الآن'
                                : '—'}
                            </div>
                          </div>
                          <Badge tone="warning" numeric>
                            {br.durationMinutes > 0
                              ? `${br.durationMinutes} د`
                              : br.allowedMinutes > 0
                              ? `مسموح ${br.allowedMinutes} د`
                              : '—'}
                          </Badge>
                        </GroupedRow>
                      ))}
                    </GroupedList>
                  )}

                  {/* Notes */}
                  {selectedDayDetails.notes.length > 0 && (
                    <div className="px-3.5 py-2.5 rounded-[var(--g-radius-md)] bg-surface-2 border border-line space-y-1">
                      <div className="text-xs font-semibold text-ink-muted">ملاحظات اليوم</div>
                      {selectedDayDetails.notes.map((n, idx) => (
                        <div key={idx} className="text-xs text-ink">
                          {n}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Chronological Log Timeline for that Day */}
                  {selectedDayDetails.logs?.length > 0 && (
                    <GroupedList label="الحركات المسجلة في هذا اليوم" count={selectedDayDetails.logs.length}>
                      {selectedDayDetails.logs.map((l) => (
                        <GroupedRow key={l.id}>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-ink truncate">
                              {ACTION_LABELS[l.action_type] || l.action_type}
                              {l.recorded_by ? ` · ${l.recorded_by}` : ''}
                            </div>
                            {(l.note || l.break_reason) && (
                              <div className="text-[11px] text-ink-muted truncate">
                                {l.note || l.break_reason}
                              </div>
                            )}
                          </div>
                          <span className="num-ltr text-xs font-semibold text-ink shrink-0">
                            {formatTimeArabic(l.timestamp)}
                          </span>
                        </GroupedRow>
                      ))}
                    </GroupedList>
                  )}
                </Card>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: MY ATTENDANCE REQUESTS LOG */}
      {activeTab === 'requests' && (
        <div className="space-y-4">
          <FilterChipRail
            activeId={requestStatusFilter}
            onSelect={setRequestStatusFilter}
            items={[
              {
                id: 'all',
                label: 'الكل',
                count: (calendarData?.requests || []).length,
              },
              {
                id: 'pending',
                label: 'معلق',
                count: (calendarData?.requests || []).filter((r) => r.status === 'pending').length,
                alert: true,
              },
              {
                id: 'approved',
                label: 'معتمد',
                count: (calendarData?.requests || []).filter((r) => r.status === 'approved').length,
              },
              {
                id: 'rejected',
                label: 'مرفوض',
                count: (calendarData?.requests || []).filter((r) => r.status === 'rejected').length,
              },
            ]}
          />

          {loadingCalendar ? (
            <SkeletonList rows={4} />
          ) : monthRequests.length === 0 ? (
            <EmptyState
              icon="history"
              title="لا توجد طلبات حضور في هذا الشهر"
              description="تظهر هنا جميع طلبات الحضور والبريك والانصراف وحالة مراجعتها."
            />
          ) : (
            <GroupedList label="سجل طلبات الحضور" count={monthRequests.length}>
              {monthRequests.map((rq) => {
                const stMeta = REQUEST_STATUS_META[rq.status] || REQUEST_STATUS_META.pending;
                const reqLabel = REQUEST_TYPE_LABELS[rq.request_type] || rq.request_type;
                const reviewerRoleLabel =
                  ROLE_ARABIC_FULL[rq.reviewed_by_role] || rq.reviewed_by_role || '';

                return (
                  <div
                    key={rq.id}
                    className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-1 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-ink">{reqLabel}</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${stMeta.badgeCls}`}
                        >
                          {stMeta.label}
                        </span>
                        {rq.requested_break_minutes > 0 && (
                          <Badge tone="warning" numeric>
                            {rq.requested_break_minutes} د
                          </Badge>
                        )}
                      </div>

                      <div className="text-xs text-ink-muted flex items-center gap-2 flex-wrap">
                        <span className="num-ltr">
                          تاريخ الطلب: {rq.date_key} · {formatTimeArabic(rq.requested_at)}
                        </span>
                        {rq.status === 'approved' && rq.reviewed_by_name && (
                          <span className="text-[#15803D] font-medium">
                            اعتمدها: {rq.reviewed_by_name}
                            {reviewerRoleLabel ? ` (${reviewerRoleLabel})` : ''}
                            {rq.approved_effective_at ? (
                              <>
                                {' '}
                                · الساعة{' '}
                                <span className="num-ltr font-semibold">
                                  {formatTimeArabic(rq.approved_effective_at)}
                                </span>
                              </>
                            ) : null}
                          </span>
                        )}
                        {rq.status === 'rejected' && (
                          <span className="text-[#DC2626] font-medium">
                            سبب الرفض: {rq.rejection_reason || 'غير محدد'}
                            {rq.reviewed_by_name ? ` (${rq.reviewed_by_name})` : ''}
                          </span>
                        )}
                      </div>

                      {(rq.employee_note || rq.break_reason) && (
                        <div className="text-xs text-ink-muted">
                          ملاحظة: {rq.employee_note || rq.break_reason}
                        </div>
                      )}
                    </div>

                    {rq.status === 'pending' && !isInspecting && (
                      <Button
                        variant="dangerTonal"
                        size="sm"
                        className="min-h-[48px] shrink-0"
                        loading={cancellingReqId === rq.id}
                        onClick={() => handleCancelRequest(rq.id)}
                      >
                        إلغاء الطلب
                      </Button>
                    )}
                  </div>
                );
              })}
            </GroupedList>
          )}
        </div>
      )}

      {/* TAB 3: SECURITY & PASSWORD (Hidden when inspecting another employee) */}
      {activeTab === 'security' && !isInspecting && (
        <div className="space-y-6">
          {/* Security Metadata Summary */}
          <GroupedList label="حالة أمان الحساب">
            <GroupedRow>
              <span className="text-xs sm:text-sm text-ink-muted">الجلسات النشطة</span>
              <Badge tone="primary" numeric>
                {activeSessionsCount} جهاز
              </Badge>
            </GroupedRow>
            <GroupedRow>
              <span className="text-xs sm:text-sm text-ink-muted">آخر تغيير لكلمة المرور</span>
              <span className="num-ltr text-xs sm:text-sm font-medium text-ink">
                {formatIsoDateTimeArabic(selfProfile?.password_changed_at)}
              </span>
            </GroupedRow>
            <GroupedRow>
              <span className="text-xs sm:text-sm text-ink-muted">آخر تغيير لاسم المستخدم</span>
              <span className="num-ltr text-xs sm:text-sm font-medium text-ink">
                {formatIsoDateTimeArabic(selfProfile?.username_changed_at)}
              </span>
            </GroupedRow>
          </GroupedList>

          {!canEditSelf && (
            <StatusDot tone="neutral" label="تعديل بيانات الدخول مقيد لهذا الحساب" />
          )}

          {/* Username Update Form */}
          <form onSubmit={handleSubmitUsername} className="space-y-3">
            <GroupedList
              label="تعديل اسم المستخدم"
              actions={
                currentUsername ? (
                  <span className="num-ltr text-xs font-semibold text-primary">
                    @{currentUsername}
                  </span>
                ) : null
              }
            >
              <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <label
                  htmlFor="profile-new-username"
                  className="text-xs sm:text-sm font-medium text-ink-muted sm:w-32 sm:pt-2.5 shrink-0"
                >
                  المعرف الجديد
                </label>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="relative">
                    <input
                      id="profile-new-username"
                      type="text"
                      dir="ltr"
                      autoComplete="username"
                      disabled={!canEditSelf}
                      value={newUsername}
                      onChange={(e) =>
                        setNewUsername(e.target.value.replace(/\s+/g, '_').toLowerCase())
                      }
                      placeholder="ahmed.cashier"
                      className="g-input num-ltr pl-9 pr-3.5 placeholder:text-right min-h-[48px]"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted font-semibold num-ltr pointer-events-none"
                    >
                      @
                    </span>
                  </div>
                  {availState.status !== 'idle' && (
                    <StatusDot
                      tone={
                        availState.status === 'available'
                          ? 'success'
                          : availState.status === 'checking'
                          ? 'neutral'
                          : 'danger'
                      }
                      tintedText={availState.status !== 'checking'}
                      label={availState.reason}
                    />
                  )}
                </div>
              </div>

              <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label
                  htmlFor="profile-username-pass"
                  className="text-xs sm:text-sm font-medium text-ink-muted sm:w-32 shrink-0"
                >
                  كلمة المرور
                </label>
                <div className="relative flex-1 min-w-0">
                  <input
                    id="profile-username-pass"
                    type={showUserPass ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="current-password"
                    disabled={!canEditSelf}
                    value={userCurrentPass}
                    onChange={(e) => setUserCurrentPass(normalizeDigitsClient(e.target.value))}
                    placeholder="كلمة المرور الحالية للتأكيد"
                    className="g-input num-ltr pl-12 pr-3.5 placeholder:text-right min-h-[48px]"
                  />
                  <button
                    type="button"
                    aria-label={showUserPass ? 'إخفاء' : 'إظهار'}
                    onClick={() => setShowUserPass((v) => !v)}
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-ink-muted hover:bg-surface-2 flex items-center justify-center cursor-pointer"
                  >
                    <Icon name={showUserPass ? 'visibility_off' : 'visibility'} size={18} />
                  </button>
                </div>
              </div>
            </GroupedList>

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="md"
                className="w-full sm:w-auto min-h-[48px]"
                loading={savingUsername}
                disabled={
                  !canEditSelf ||
                  availState.status !== 'available' ||
                  !userCurrentPass.trim()
                }
              >
                حفظ اسم المستخدم
              </Button>
            </div>
          </form>

          {/* Password Change Form */}
          <form onSubmit={handleSubmitPassword} className="space-y-3">
            <GroupedList label="تغيير كلمة المرور">
              <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label
                  htmlFor="profile-old-pass"
                  className="text-xs sm:text-sm font-medium text-ink-muted sm:w-32 shrink-0"
                >
                  الحالية
                </label>
                <div className="relative flex-1 min-w-0">
                  <input
                    id="profile-old-pass"
                    type={showOldPass ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="current-password"
                    disabled={!canEditSelf}
                    value={oldPassword}
                    onChange={(e) => setOldPassword(normalizeDigitsClient(e.target.value))}
                    placeholder="كلمة المرور الحالية"
                    className="g-input num-ltr pl-12 pr-3.5 placeholder:text-right min-h-[48px]"
                  />
                  <button
                    type="button"
                    aria-label={showOldPass ? 'إخفاء' : 'إظهار'}
                    onClick={() => setShowOldPass((v) => !v)}
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-ink-muted hover:bg-surface-2 flex items-center justify-center cursor-pointer"
                  >
                    <Icon name={showOldPass ? 'visibility_off' : 'visibility'} size={18} />
                  </button>
                </div>
              </div>

              <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <label
                  htmlFor="profile-new-pass"
                  className="text-xs sm:text-sm font-medium text-ink-muted sm:w-32 sm:pt-2.5 shrink-0"
                >
                  الجديدة
                </label>
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="relative">
                    <input
                      id="profile-new-pass"
                      type={showNewPass ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete="new-password"
                      disabled={!canEditSelf}
                      value={newPassword}
                      onChange={(e) => setNewPassword(normalizeDigitsClient(e.target.value))}
                      placeholder="4 أحرف أو أرقام فأكثر"
                      className="g-input num-ltr pl-12 pr-3.5 placeholder:text-right min-h-[48px]"
                    />
                    <button
                      type="button"
                      aria-label={showNewPass ? 'إخفاء' : 'إظهار'}
                      onClick={() => setShowNewPass((v) => !v)}
                      className="absolute left-1 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-ink-muted hover:bg-surface-2 flex items-center justify-center cursor-pointer"
                    >
                      <Icon name={showNewPass ? 'visibility_off' : 'visibility'} size={18} />
                    </button>
                  </div>
                  {newPassword && (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-4 gap-1.5">
                        {[1, 2, 3, 4].map((idx) => (
                          <div
                            key={idx}
                            className={`h-1.5 rounded-full transition-colors ${
                              idx <= strength.bars ? strength.barCls : 'bg-line'
                            }`}
                          />
                        ))}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <StatusDot tone={strength.tone} tintedText label={strength.label} />
                        {!strength.differsFromCurrent && oldPassword && (
                          <span className="text-danger font-medium">مطابقة للحالية</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <label
                  htmlFor="profile-confirm-pass"
                  className="text-xs sm:text-sm font-medium text-ink-muted sm:w-32 sm:pt-2.5 shrink-0"
                >
                  التأكيد
                </label>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="relative">
                    <input
                      id="profile-confirm-pass"
                      type={showConfirmPass ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete="new-password"
                      disabled={!canEditSelf}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(normalizeDigitsClient(e.target.value))}
                      placeholder="أعد كتابة كلمة المرور الجديدة"
                      className="g-input num-ltr pl-12 pr-3.5 placeholder:text-right min-h-[48px]"
                    />
                    <button
                      type="button"
                      aria-label={showConfirmPass ? 'إخفاء' : 'إظهار'}
                      onClick={() => setShowConfirmPass((v) => !v)}
                      className="absolute left-1 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full text-ink-muted hover:bg-surface-2 flex items-center justify-center cursor-pointer"
                    >
                      <Icon name={showConfirmPass ? 'visibility_off' : 'visibility'} size={18} />
                    </button>
                  </div>
                  {confirmPassword && (
                    <StatusDot
                      tone={passwordsMatch ? 'success' : 'danger'}
                      tintedText
                      label={passwordsMatch ? 'متطابق' : 'غير متطابق'}
                    />
                  )}
                </div>
              </div>

              <ToggleSwitch
                grouped
                checked={revokeOtherDevices}
                onChange={setRevokeOtherDevices}
                disabled={!canEditSelf}
                label="إنهاء الجلسات الأخرى بعد التغيير"
              />
            </GroupedList>

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="md"
                className="w-full sm:w-auto min-h-[48px]"
                loading={savingPassword}
                disabled={
                  !canEditSelf ||
                  !oldPassword.trim() ||
                  !strength.hasMinLen ||
                  !strength.differsFromCurrent ||
                  passwordsMismatch ||
                  !confirmPassword
                }
              >
                حفظ كلمة المرور
              </Button>
            </div>
          </form>

          {/* Active Sessions */}
          <GroupedList
            label="الجلسات المتصلة"
            count={activeSessionsCount}
            actions={
              otherSessionsCount > 0 ? (
                <Button
                  variant="dangerTonal"
                  size="sm"
                  className="min-h-[44px]"
                  onClick={() => setConfirmRevokeOpen(true)}
                >
                  إنهاء الأخرى ({otherSessionsCount})
                </Button>
              ) : null
            }
          >
            {loadingSessions && sessions.length === 0 ? (
              <div className="px-3.5 py-3 text-xs text-ink-muted">جاري تحميل الجلسات...</div>
            ) : (
              (sessions.length > 0
                ? sessions
                : [
                    {
                      id: 'current',
                      is_current: true,
                      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
                      created_at: new Date().toISOString(),
                    },
                  ]
              ).map((s) => {
                const ua = String(s.user_agent || '').toLowerCase();
                const isMobile = ua.includes('android') || ua.includes('iphone');
                const createdLabel = s.created_at
                  ? String(s.created_at).slice(0, 16).replace('T', ' ')
                  : '';
                return (
                  <GroupedRow key={s.id}>
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        name={isMobile ? 'smartphone' : 'computer'}
                        size={18}
                        className="text-ink-muted shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-medium text-ink truncate">
                          {parseDeviceLabel(s.user_agent)}
                        </div>
                        <div className="text-[11px] text-ink-muted num-ltr truncate">
                          {s.ip_address ? `${s.ip_address} · ` : ''}
                          {createdLabel}
                        </div>
                      </div>
                    </div>
                    {s.is_current && <StatusDot tone="success" label="الجهاز الحالي" />}
                  </GroupedRow>
                );
              })
            )}
          </GroupedList>
        </div>
      )}

      {/* Expandable Personal QR Card Modal */}
      <BottomSheet
        open={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        title="بطاقة الحضور الشخصية (QR)"
        subtitle={displayName}
        maxWidth="max-w-sm"
      >
        <div className="py-3 flex flex-col items-center text-center space-y-4">
          {qrDataUrl ? (
            <div className="p-3 rounded-2xl bg-white border border-line">
              <img
                src={qrDataUrl}
                alt={`QR ${displayName}`}
                className="w-52 h-52 block rounded-lg"
              />
            </div>
          ) : (
            <div className="w-52 h-52 rounded-2xl bg-surface-2 border border-line flex items-center justify-center text-xs text-ink-muted">
              QR
            </div>
          )}

          <div className="space-y-1">
            <div className="text-base font-bold text-[var(--g-brand-deep)]">{displayName}</div>
            <div className="text-xs text-ink-muted">
              {roleLabel}
              {department ? ` · ${department}` : ''}
            </div>
            {empCode && (
              <div className="num-ltr text-xs font-semibold text-primary">#{empCode}</div>
            )}
          </div>

          <p className="text-xs text-ink-muted m-0">
            امسح هذا الكود على شاشة كشك الحضور أو جهاز الأمن لتسجيل الدخول والخروج بسرعة.
          </p>
        </div>
      </BottomSheet>

      {/* Avatar Crop & Picker Modals */}
      <AvatarCropModal
        open={Boolean(cropFile)}
        onClose={() => setCropFile(null)}
        imageFileOrSrc={cropFile}
        targetLabel={displayName}
        roleLabel={roleLabel}
        canSetRoleDefault={canManageUsers}
        saving={savingPhoto}
        onConfirmCrop={handleConfirmCrop}
      />

      <AvatarPickerSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        userName={displayName}
        userRole={displayRole}
        currentPreset={avatarPreset}
        currentColor={avatarColor}
        hasCustomPhoto={Boolean(ownAvatar)}
        saving={savingPhoto}
        onSavePresetAndColor={handleSavePresetAndColor}
        onTriggerCamera={() => cameraInputRef.current?.click()}
        onTriggerGallery={() => galleryInputRef.current?.click()}
        onRequestRemovePhoto={() => setConfirmRemoveOpen(true)}
      />

      <ConfirmSheet
        open={confirmRemoveOpen}
        onClose={() => setConfirmRemoveOpen(false)}
        onConfirm={handleConfirmRemovePhoto}
        loading={savingPhoto}
        tone="danger"
        title="حذف الصورة"
        description="إزالة الصورة المخصصة واستعادة رمز الدور الافتراضي؟"
        confirmLabel="حذف"
      />

      <ConfirmSheet
        open={confirmRevokeOpen}
        onClose={() => setConfirmRevokeOpen(false)}
        onConfirm={handleConfirmRevokeOthers}
        loading={revokingSessions}
        tone="danger"
        title="إنهاء الجلسات الأخرى"
        description={`تسجيل خروج ${otherSessionsCount} جهاز آخر مع بقاء هذا الجهاز متصلاً؟`}
        confirmLabel="إنهاء الجلسات"
      />
    </div>
  );
}
