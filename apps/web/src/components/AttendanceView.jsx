import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_TIMEZONE,
  getCairoDateKey,
  getZonedParts,
  zonedWallTimeToUtcDate,
} from '@zayed-mart/shared';
import ProofUploader from './ProofUploader.jsx';
import SecurityRequestsQueue from './SecurityRequestsQueue.jsx';
import VoiceMicButton from './VoiceMicButton.jsx';

const MyAttendanceView = React.lazy(() => import('./MyAttendanceView.jsx'));
import {
  Badge,
  BottomSheet,
  Button,
  CockpitMetricStrip,
  ConfirmSheet,
  EmptyState,
  FilterChipRail,
  GroupedList,
  GroupedRow,
  Icon,
  RoleAvatar,
  SearchFilterBar,
  SectionHeader,
  SegmentedControl,
  SkeletonKpiStrip,
  SkeletonList,
  StatusDot,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  ToggleSwitch,
} from './ui/index.js';
import { useThemeArchitecture } from '../lib/themeContext.jsx';
import {
  postActionWithOfflineSupport,
  apiRequest,
  hasAnyPermission,
  hasPermission,
  lockDeviceToKiosk,
  verifyAttendanceLog,
  computeShiftDurationHoursClient,
  formatShiftDurationArabicClient,
} from '../lib/api.js';
import { playSuccessChime, speakArabicConfirmation } from '../lib/audio.js';
import {
  formatShiftRangeArabic,
  formatTimeArabic,
  exportDailyAttendanceExcel,
  buildAttendanceWhatsAppText,
  openWhatsAppShare,
} from '../lib/exportUtils.js';

const STATUS_META = {
  present: { label: 'حاضر', tone: 'success' },
  on_break: { label: 'بريك', tone: 'warning' },
  checked_out: { label: 'منصرف', tone: 'primary' },
  absent: { label: 'غائب', tone: 'neutral' },
};

function getLogCctvStatus(log) {
  if (!log) return 'none';
  if (
    log.cctv_status === 'confirmed' ||
    log.cctv_status === 'mismatch' ||
    log.cctv_status === 'pending'
  ) {
    return log.cctv_status;
  }
  return Number(log.verified_by_cctv) ? 'confirmed' : 'pending';
}

function getEmployeeCctvStatus(emp) {
  if (!emp || !emp.latestLogId) return 'none';
  if (
    emp.latestCctvStatus === 'confirmed' ||
    emp.latestCctvStatus === 'mismatch' ||
    emp.latestCctvStatus === 'pending'
  ) {
    return emp.latestCctvStatus;
  }
  return emp.latestVerified ? 'confirmed' : 'pending';
}

function extractLocalHHMM(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return getZonedParts(d, DEFAULT_TIMEZONE).hhmm;
}

function getShiftModeBadgeMeta(emp) {
  if (!emp) return null;
  if (emp.shift_mode === 'shift_24h' || Number(emp.shiftDurationHours) === 24) {
    return { label: '24 ساعة', tone: 'purple' };
  }
  if (emp.shift_mode === 'night_cross_day' || emp.isCrossDayShift) {
    return { label: 'شفت ليلي', tone: 'accent' };
  }
  if (emp.shift_mode === 'reopen_new_shift') {
    return { label: 'شفت جديد', tone: 'primary' };
  }
  if (emp.shift_mode === 'extra_shift') {
    return { label: 'شفت إضافي', tone: 'accent' };
  }
  if (emp.shift_mode === 'flexible') {
    return { label: 'مرن', tone: 'neutral' };
  }
  return null;
}

const AttendanceEmployeeRow = React.memo(function AttendanceEmployeeRow({
  emp,
  row,
  onOpenModal,
  actionsNode,
}) {
  const shiftBadge = getShiftModeBadgeMeta(emp);

  return (
    <div
      className={`min-h-[60px] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
        row.isSelfCard ? 'bg-surface-tint' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => onOpenModal(emp)}
        className="flex items-center gap-3 min-w-0 flex-1 text-start bg-transparent border-0 p-0 cursor-pointer"
      >
        <RoleAvatar
          src={emp.avatar_url || ''}
          name={emp.name}
          role={emp.system_role || ''}
          color={emp.avatar_color || ''}
          preset={emp.avatar_preset || 'initials_gradient'}
          size="sm"
          shape="circle"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="text-sm font-semibold text-ink truncate">
              {emp.name}
            </span>
            <StatusDot
              tone={row.dotTone}
              label={row.dotLabel}
              tintedText={row.dotTone === 'danger' || row.dotTone === 'warning'}
            />
            {row.isAutoClosed && (
              <Badge tone="accent">إغلاق تلقائي</Badge>
            )}
            {row.activeAbsence && (
              <Badge tone={row.activeAbsenceTone}>
                غائب: {row.activeAbsenceLabel}
              </Badge>
            )}
            {shiftBadge && (
              <Badge tone={shiftBadge.tone}>{shiftBadge.label}</Badge>
            )}
            {row.cctvStatus === 'confirmed' && (
              <Icon
                name="verified"
                size={14}
                filled
                className="text-success shrink-0"
                ariaLabel="مؤكد بالكاميرا"
              />
            )}
          </div>

          <div className="text-xs text-ink-muted truncate num-ltr mt-0.5">
            {row.metaParts.join(' · ')}
            {emp.lateMinutes > 0 && (
              <span className="text-warning font-medium">
                {' '}
                · تأخير {emp.lateMinutes}د
              </span>
            )}
            {row.cctvStatus === 'mismatch' && (
              <span className="text-danger font-medium"> · تعارض كاميرا</span>
            )}
            {row.breakExceeded && (
              <span className="text-danger font-medium">
                {' '}
                · تجاوز +{row.breakMins - row.empAllowedBreak}د
              </span>
            )}
          </div>
        </div>
      </button>

      <div className="flex items-center justify-end gap-1.5 flex-wrap shrink-0">
        {actionsNode}
      </div>
    </div>
  );
});

const CCTV_NOTE_PRESETS = [
  'حضر في الموعد وظاهر على DVR',
  'لم يظهر بالكاميرا في الموعد',
  'وقت الكاميرا مختلف عن المسجل',
  'انصرف قبل الموعد المسجل',
];

const CALL_ALLOWED_ROLES = new Set(['owner', 'manager', 'supervisor', 'cctv', 'security']);

const QUICK_ATTENDANCE_NOTES = [
  'حضور منتظم',
  'بإذن مسبق',
  'تأخير مواصلات',
  'غداء / صلاة',
  'مأمورية خاصة',
  'إضافي',
];

const BREAK_PRESETS = [15, 30, 45, 60];
const BREAK_REASONS = ['غداء', 'صلاة', 'راحة قصيرة', 'إذن خاص', 'طارئ'];

const ACTION_META = {
  check_in: { label: 'حضور', dotTone: 'success' },
  break_start: { label: 'بريك', dotTone: 'warning' },
  break_end: { label: 'عودة', dotTone: 'primary' },
  check_out: { label: 'انصراف', dotTone: 'danger' },
};

const ABSENCE_TYPES = [
  { id: 'unexcused', label: 'غياب بدون إذن', tone: 'danger' },
  { id: 'excused', label: 'إجازة / إذن غياب', tone: 'warning' },
  { id: 'sick', label: 'إجازة مرضية', tone: 'warning' },
  { id: 'emergency', label: 'ظرف طارئ', tone: 'danger' },
];

const ABSENCE_TYPE_MAP = Object.fromEntries(ABSENCE_TYPES.map((t) => [t.id, t]));

const PERMISSION_ACTION_TYPES = [
  { id: 'check_in', label: 'حضور', icon: 'how_to_reg' },
  { id: 'check_out', label: 'انصراف', icon: 'logout' },
  { id: 'break_start', label: 'بريك', icon: 'free_breakfast' },
  { id: 'break_end', label: 'عودة', icon: 'check' },
];

/**
 * Attendance & Security Gate Control View (`الحضور` / `بوابة الأمن`):
 * - Auto-renders `<MyAttendanceView />` for self-request employees without gate read/write access.
 * - Includes 1-tap `فتح وضع الكشك` + `QR / رمز سريع`, live `<SecurityRequestsQueue />`,
 *   4 crisp status pills (`حاضر / في بريك / متأخر / غائب`), and `React.memo` employee rows.
 */
export default function AttendanceView({
  employees = [],
  attendanceLogs = [],
  storeName = 'زايد مارت',
  branchName = '',
  dateKey = '',
  maxBreakMinutes = 30,
  actorName = 'الأمن',
  actorRole = '',
  permissions = [],
  todayAbsences = null,
  myProfile = null,
  filterRequest = null,
  loading = false,
  canWrite = true,
  canSelfAttendance = false,
  canVerify = false,
  canReadLogs = true,
  canPrintCards = true,
  canExport = false,
  canManageStaff = false,
  canManageRecords = false,
  canLockToKiosk,
  canApproveRequests,
  onLockToKiosk,
  onOpenMyProfile,
  onJumpToRealData,
  voiceConfirmEnabled = true,
  onOpenQrModal,
  onOpenPersonLog,
  onRefresh,
  onToast,
  onPreviewImage,
}) {
  const arch = useThemeArchitecture();
  const isMinimalTable = arch.id === 'minimal';
  const [gateTab, setGateTab] = useState('gate');
  const [lockingKiosk, setLockingKiosk] = useState(false);
  const [, setTick] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDept, setSelectedDept] = useState('الكل');
  const [statusFilter, setStatusFilter] = useState('all');

  const [activeEmployee, setActiveEmployee] = useState(null);
  const [note, setNote] = useState('');
  const [allowedBreakMins, setAllowedBreakMins] = useState(maxBreakMinutes || 30);
  const [breakReason, setBreakReason] = useState('غداء');
  const [customTimeHHMM, setCustomTimeHHMM] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState('');
  const [confirmByCctv, setConfirmByCctv] = useState(true);
  const [cctvNote, setCctvNote] = useState('');
  const [cctvObservedTime, setCctvObservedTime] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [busyEmployeeId, setBusyEmployeeId] = useState('');
  const [verifyBusyLogId, setVerifyBusyLogId] = useState('');
  const [exportingExcel, setExportingExcel] = useState(false);

  const [editingLog, setEditingLog] = useState(null);
  const [editSubmitting, setEditSubmitting] = useState(false);

  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  const [exportSheetOpen, setExportSheetOpen] = useState(false);

  const [confirmCheckoutEmp, setConfirmCheckoutEmp] = useState(null);
  const [confirmReopenEmp, setConfirmReopenEmp] = useState(null);
  const [deleteLogTarget, setDeleteLogTarget] = useState(null);
  const [deletingLogId, setDeletingLogId] = useState('');

  const [absences, setAbsences] = useState(() =>
    Array.isArray(todayAbsences) ? todayAbsences : []
  );
  const [absenceBusyId, setAbsenceBusyId] = useState('');
  const [markAbsentTarget, setMarkAbsentTarget] = useState(null);
  const [absenceType, setAbsenceType] = useState('unexcused');
  const [absenceReason, setAbsenceReason] = useState('');
  const [markAbsentSubmitting, setMarkAbsentSubmitting] = useState(false);

  const [grantSheetOpen, setGrantSheetOpen] = useState(false);
  const [grantEmpId, setGrantEmpId] = useState('');
  const [grantActionType, setGrantActionType] = useState('check_in');
  const [grantBreakMins, setGrantBreakMins] = useState(maxBreakMinutes || 30);
  const [grantTimeHHMM, setGrantTimeHHMM] = useState('');
  const [grantNote, setGrantNote] = useState('');
  const [grantSubmitting, setGrantSubmitting] = useState(false);

  const cardsSectionRef = useRef(null);
  const effectiveDateKey = useMemo(() => dateKey || getCairoDateKey(), [dateKey]);
  const hasExplicitPermissions = Array.isArray(permissions) && permissions.length > 0;
  const canCallPhone = CALL_ALLOWED_ROLES.has(actorRole) || canReadLogs;
  const isOwner = actorRole === 'owner';
  const resolvedCanLockToKiosk =
    canLockToKiosk !== undefined
      ? Boolean(canLockToKiosk)
      : Boolean(
          canWrite || ['owner', 'manager', 'supervisor', 'security', 'cctv'].includes(actorRole)
        );
  const resolvedCanApproveRequests =
    canApproveRequests !== undefined
      ? Boolean(canApproveRequests)
      : Boolean(
          canVerify ||
            canWrite ||
            ['owner', 'manager', 'supervisor', 'security', 'cctv', 'hr'].includes(actorRole)
        );
  const canMarkAbsent = hasExplicitPermissions
    ? hasPermission(permissions, actorRole, 'attendance:mark_absent')
    : Boolean(
        ['owner', 'manager', 'supervisor', 'hr', 'security', 'cctv'].includes(actorRole) ||
          (canWrite && actorRole !== 'kiosk')
      );
  const canGrantPermission = hasExplicitPermissions
    ? hasAnyPermission(permissions, actorRole, ['attendance:requests_approve', 'attendance:write'])
    : Boolean(resolvedCanApproveRequests || canWrite);
  const canSeeGate = Boolean(canWrite || canReadLogs);
  void canSelfAttendance;
  void onOpenMyProfile;

  useEffect(() => {
    if (Array.isArray(todayAbsences)) {
      setAbsences(todayAbsences);
    }
  }, [todayAbsences]);

  const loadAbsences = useCallback(async () => {
    if (!canSeeGate || !canMarkAbsent) return;
    try {
      const res = await apiRequest(
        `/api/attendance/absences?date=${encodeURIComponent(effectiveDateKey)}`,
        'GET'
      );
      if (Array.isArray(res?.absences)) {
        setAbsences(res.absences);
      } else if (Array.isArray(res)) {
        setAbsences(res);
      }
    } catch {
      if (Array.isArray(todayAbsences)) {
        setAbsences(todayAbsences);
      }
    }
  }, [canSeeGate, canMarkAbsent, effectiveDateKey, todayAbsences]);

  useEffect(() => {
    loadAbsences();
    const handleRefreshEvent = () => {
      loadAbsences();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('zayed:store-changed', handleRefreshEvent);
      window.addEventListener('zayed:attendance-requests-updated', handleRefreshEvent);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('zayed:store-changed', handleRefreshEvent);
        window.removeEventListener('zayed:attendance-requests-updated', handleRefreshEvent);
      }
    };
  }, [loadAbsences]);

  const absenceByEmpId = useMemo(() => {
    const map = new Map();
    for (const item of absences) {
      if (item?.employee_id && item.status !== 'cancelled' && !map.has(item.employee_id)) {
        map.set(item.employee_id, item);
      }
    }
    return map;
  }, [absences]);

  const handleKioskLaunch = useCallback(async () => {
    if (lockingKiosk) return;
    if (onLockToKiosk) {
      onLockToKiosk();
      return;
    }
    setLockingKiosk(true);
    try {
      await lockDeviceToKiosk();
      onToast?.('تم تفعيل وضع الكشك');
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تفعيل وضع الكشك', 'error');
    } finally {
      setLockingKiosk(false);
    }
  }, [lockingKiosk, onLockToKiosk, onRefresh, onToast]);

  const resolvedActiveEmployee = useMemo(() => {
    if (!activeEmployee) return null;
    return employees.find((e) => e.id === activeEmployee.id) || activeEmployee;
  }, [activeEmployee, employees]);

  function isOwnEmployeeRecord(emp) {
    if (!emp) return false;
    if (myProfile?.employee_id && myProfile.employee_id === emp.id) return true;
    return String(emp.name || '').trim() === String(actorName || '').trim();
  }

  function canActOnEmployee() {
    return Boolean(canWrite);
  }

  useEffect(() => {
    if (filterRequest?.status) {
      const incoming =
        filterRequest.status === 'mismatch'
          ? 'mismatch_cctv'
          : filterRequest.status === 'unverified'
          ? 'pending_cctv'
          : filterRequest.status;
      setStatusFilter(incoming);
      setSelectedDept('الكل');
      setSearchQuery('');
      setTimeout(() => {
        cardsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }, [filterRequest]);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 15000);
    return () => clearInterval(id);
  }, []);

  const departmentChipItems = useMemo(() => {
    const counts = new Map();
    for (const e of employees) {
      const d = e.department || 'أخرى';
      counts.set(d, (counts.get(d) || 0) + 1);
    }
    const items = [{ id: 'الكل', label: 'الكل', count: employees.length }];
    for (const [dept, count] of counts.entries()) {
      items.push({ id: dept, label: dept, count });
    }
    return items;
  }, [employees]);

  const scheduledOffCount = useMemo(
    () => employees.filter((e) => e.isScheduledOff && !e.workedOnDayOff).length,
    [employees]
  );

  const employeeById = useMemo(() => {
    const map = new Map();
    for (const emp of employees) {
      if (emp?.id) map.set(emp.id, emp);
    }
    return map;
  }, [employees]);

  const empCctvLogFlags = useMemo(() => {
    const map = new Map();
    for (const log of attendanceLogs) {
      if (!log?.employee_id || !employeeById.has(log.employee_id)) continue;
      if (Number(log.auto_closed) === 1) continue;
      const entry = map.get(log.employee_id) || { hasPending: false, hasMismatch: false };
      const st = getLogCctvStatus(log);
      if (st === 'pending') entry.hasPending = true;
      if (st === 'mismatch') entry.hasMismatch = true;
      map.set(log.employee_id, entry);
    }
    return map;
  }, [attendanceLogs, employeeById]);

  const pendingCctvCount = useMemo(
    () =>
      employees.filter((emp) => {
        const st = getEmployeeCctvStatus(emp);
        return st === 'pending' || Boolean(empCctvLogFlags.get(emp.id)?.hasPending);
      }).length,
    [employees, empCctvLogFlags]
  );

  const pendingCctvLogCount = useMemo(
    () =>
      attendanceLogs.filter(
        (l) =>
          l?.employee_id &&
          employeeById.has(l.employee_id) &&
          Number(l.auto_closed) !== 1 &&
          getLogCctvStatus(l) === 'pending'
      ).length,
    [attendanceLogs, employeeById]
  );

  const mismatchCctvCount = useMemo(
    () =>
      employees.filter((emp) => {
        const st = getEmployeeCctvStatus(emp);
        return st === 'mismatch' || Boolean(empCctvLogFlags.get(emp.id)?.hasMismatch);
      }).length,
    [employees, empCctvLogFlags]
  );

  const autoClosedByEmpId = useMemo(() => {
    const map = new Map();
    for (const log of attendanceLogs) {
      if (!log?.employee_id) continue;
      if (Number(log.auto_closed) === 1 && !map.has(log.employee_id)) {
        map.set(log.employee_id, true);
      }
    }
    return map;
  }, [attendanceLogs]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employees.filter((emp) => {
      if (selectedDept !== 'الكل' && emp.department !== selectedDept) return false;
      if (statusFilter === 'present' && emp.currentStatus !== 'present') return false;
      if (statusFilter === 'on_break' && emp.currentStatus !== 'on_break') return false;
      if (statusFilter === 'late' && !((emp.lateMinutes || 0) > 0)) return false;
      if (statusFilter === 'absent' && emp.currentStatus !== 'absent') return false;
      if (statusFilter === 'checked_out' && emp.currentStatus !== 'checked_out') return false;
      if (statusFilter === 'scheduled_off' && !(emp.isScheduledOff && !emp.workedOnDayOff))
        return false;
      if (statusFilter === 'pending_cctv') {
        const st = getEmployeeCctvStatus(emp);
        if (st !== 'pending' && !empCctvLogFlags.get(emp.id)?.hasPending) return false;
      }
      if (statusFilter === 'mismatch_cctv') {
        const st = getEmployeeCctvStatus(emp);
        if (st !== 'mismatch' && !empCctvLogFlags.get(emp.id)?.hasMismatch) return false;
      }
      if (q) {
        const hay = `${emp.name || ''} ${isOwner ? emp.emp_code || '' : ''} ${emp.department || ''} ${emp.role_title || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, selectedDept, statusFilter, searchQuery, isOwner, empCctvLogFlags]);

  const displayedLogs = useMemo(() => {
    if (statusFilter === 'pending_cctv') {
      return attendanceLogs.filter(
        (l) =>
          l?.employee_id &&
          employeeById.has(l.employee_id) &&
          Number(l.auto_closed) !== 1 &&
          getLogCctvStatus(l) === 'pending'
      );
    }
    if (statusFilter === 'mismatch_cctv') {
      return attendanceLogs.filter(
        (l) =>
          l?.employee_id &&
          employeeById.has(l.employee_id) &&
          Number(l.auto_closed) !== 1 &&
          getLogCctvStatus(l) === 'mismatch'
      );
    }
    return attendanceLogs;
  }, [attendanceLogs, statusFilter, employeeById]);

  const presentCount = useMemo(
    () => employees.filter((e) => e.currentStatus === 'present').length,
    [employees]
  );
  const onBreakCount = useMemo(
    () => employees.filter((e) => e.currentStatus === 'on_break').length,
    [employees]
  );
  const checkedOutCount = useMemo(
    () => employees.filter((e) => e.currentStatus === 'checked_out').length,
    [employees]
  );
  const lateCount = useMemo(
    () => employees.filter((e) => (e.lateMinutes || 0) > 0).length,
    [employees]
  );
  const absentCount = useMemo(
    () => employees.filter((e) => e.currentStatus === 'absent').length,
    [employees]
  );

  const attendanceExportData = useMemo(() => {
    const computedAbsentCount = Math.max(
      0,
      employees.length - presentCount - onBreakCount - checkedOutCount
    );
    const unverifiedAttendanceCount = attendanceLogs.filter(
      (l) =>
        l?.employee_id &&
        employeeById.has(l.employee_id) &&
        Number(l.auto_closed) !== 1 &&
        getLogCctvStatus(l) === 'pending'
    ).length;
    const mismatchAttendanceCount = attendanceLogs.filter(
      (l) =>
        l?.employee_id &&
        employeeById.has(l.employee_id) &&
        Number(l.auto_closed) !== 1 &&
        getLogCctvStatus(l) === 'mismatch'
    ).length;

    return {
      dateKey: dateKey || new Date().toISOString().slice(0, 10),
      settings: {
        store_name: storeName || 'زايد مارت',
        branch_name: branchName || '',
        max_break_minutes: maxBreakMinutes || 30,
      },
      employees,
      attendanceLogs,
      summary: {
        totalEmployees: employees.length,
        presentCount,
        onBreakCount,
        checkedOutCount,
        absentCount: computedAbsentCount,
        lateCount,
        unverifiedAttendanceCount,
        mismatchAttendanceCount,
      },
    };
  }, [
    employees,
    attendanceLogs,
    dateKey,
    storeName,
    branchName,
    maxBreakMinutes,
    presentCount,
    onBreakCount,
    checkedOutCount,
    lateCount,
  ]);

  const metricItems = useMemo(
    () => [
      {
        id: 'present',
        label: 'حاضر',
        value: presentCount,
        dotTone: presentCount > 0 ? 'success' : '',
        active: statusFilter === 'present',
        onClick: () => setStatusFilter((p) => (p === 'present' ? 'all' : 'present')),
      },
      {
        id: 'on_break',
        label: 'في بريك',
        value: onBreakCount,
        secondary: onBreakCount > 0 ? `حد ${maxBreakMinutes}د` : '',
        dotTone: onBreakCount > 0 ? 'warning' : '',
        active: statusFilter === 'on_break',
        onClick: () => setStatusFilter((p) => (p === 'on_break' ? 'all' : 'on_break')),
      },
      {
        id: 'late',
        label: 'متأخر',
        value: lateCount,
        dotTone: lateCount > 0 ? 'danger' : '',
        active: statusFilter === 'late',
        onClick: () => setStatusFilter((p) => (p === 'late' ? 'all' : 'late')),
      },
      {
        id: 'absent',
        label: 'غائب',
        value: absentCount,
        dotTone: absentCount > 0 ? 'neutral' : '',
        active: statusFilter === 'absent',
        onClick: () => setStatusFilter((p) => (p === 'absent' ? 'all' : 'absent')),
      },
    ],
    [presentCount, onBreakCount, lateCount, absentCount, maxBreakMinutes, statusFilter]
  );

  function getBreakElapsedMinutes(emp) {
    if (emp.currentStatus !== 'on_break') return 0;
    const startTs = emp.activeBreakStart || emp.latestActionTime;
    if (!startTs) return 0;
    return Math.max(0, Math.floor((Date.now() - new Date(startTs).getTime()) / 60000));
  }

  function openEmployeeModal(emp, defaultBreakMins = null) {
    if (!emp) return;
    setActiveEmployee(emp);
    setNote('');
    setAllowedBreakMins(defaultBreakMins || emp.allowedBreakMinutes || maxBreakMinutes || 30);
    setBreakReason('غداء');
    setCustomTimeHHMM('');
    setProofDataUrl('');
    setConfirmByCctv(true);
    setCctvNote('');
    setCctvObservedTime('');
  }

  async function submitAttendance(
    actionType,
    customBreakOverride = null,
    allowReopenShift = false,
    extraShift = false,
    checkInMode = ''
  ) {
    const targetEmp = resolvedActiveEmployee;
    if (!targetEmp || submitting || !canWrite) return;
    setSubmitting(true);
    setBusyEmployeeId(targetEmp.id);
    try {
      let manualIso = undefined;
      if (canManageRecords && customTimeHHMM) {
        const now = new Date();
        const [hh, mm] = customTimeHHMM.split(':').map(Number);
        if (!Number.isNaN(hh) && !Number.isNaN(mm)) {
          now.setHours(hh, mm, 0, 0);
          manualIso = now.toISOString();
        }
      }

      const finalBreakMins =
        actionType === 'break_start'
          ? Number(customBreakOverride || allowedBreakMins || maxBreakMinutes || 30)
          : 0;

      const res = await postActionWithOfflineSupport(
        '/api/attendance',
        {
          employee_id: targetEmp.id,
          action_type: actionType,
          note: note.trim() || (actionType === 'break_start' ? breakReason : ''),
          allowed_break_minutes: finalBreakMins,
          break_reason: actionType === 'break_start' ? breakReason : '',
          allow_reopen_shift: Boolean(allowReopenShift),
          extra_shift: Boolean(extraShift),
          ...(checkInMode ? { check_in_mode: checkInMode } : {}),
          recorded_by: actorName,
          ...(manualIso ? { timestamp: manualIso } : {}),
          ...(canVerify
            ? {
                confirm_by_cctv: Boolean(confirmByCctv),
                ...(confirmByCctv && (cctvObservedTime || customTimeHHMM)
                  ? { cctv_observed_time: cctvObservedTime || customTimeHHMM }
                  : {}),
                ...(confirmByCctv && cctvNote.trim() ? { cctv_note: cctvNote.trim() } : {}),
              }
            : {}),
        },
        {
          rawDataUrl: proofDataUrl,
          proofField: 'proof_url',
        }
      );

      playSuccessChime(actionType === 'check_out' ? 'out' : 'in');
      const actionAr = ACTION_META[actionType]?.label || 'حركة';
      speakArabicConfirmation(
        `تم تسجيل ${actionAr}، ${targetEmp.name}`,
        voiceConfirmEnabled
      );

      onToast?.(
        res.queuedOffline
          ? `تم حفظ ${actionAr} (${targetEmp.name}) محلياً`
          : `تم تسجيل ${actionAr} — ${targetEmp.name}`
      );
      setActiveEmployee(null);
      onRefresh?.();
    } catch (err) {
      onToast?.(err.message || 'تعذر تسجيل الحركة', 'error');
    } finally {
      setSubmitting(false);
      setBusyEmployeeId('');
    }
  }

  async function handleQuickCardAction(
    emp,
    actionType,
    e,
    customBreakMinutes = null,
    allowReopenShift = false
  ) {
    e?.stopPropagation?.();
    if (!canActOnEmployee(emp) || submitting || busyEmployeeId) return;
    setSubmitting(true);
    setBusyEmployeeId(emp.id);
    try {
      const res = await postActionWithOfflineSupport('/api/attendance', {
        employee_id: emp.id,
        action_type: actionType,
        allowed_break_minutes:
          actionType === 'break_start' ? Number(customBreakMinutes || maxBreakMinutes || 30) : 0,
        break_reason: actionType === 'break_start' ? 'استراحة' : '',
        allow_reopen_shift: Boolean(allowReopenShift),
        note: allowReopenShift ? 'إعادة فتح الشفت استثنائياً' : '',
        recorded_by: actorName,
      });
      playSuccessChime(actionType === 'check_out' ? 'out' : 'in');
      const actionAr = ACTION_META[actionType]?.label || 'حركة';
      speakArabicConfirmation(`تم تسجيل ${actionAr}، ${emp.name}`, voiceConfirmEnabled);
      onToast?.(
        res.queuedOffline
          ? `تم حفظ ${actionAr} (${emp.name}) محلياً`
          : `تم تسجيل ${actionAr} — ${emp.name}`
      );
      onRefresh?.();
    } catch (err) {
      onToast?.(err.message || 'تعذر تسجيل الحركة', 'error');
    } finally {
      setSubmitting(false);
      setBusyEmployeeId('');
    }
  }

  async function handleVerifyLog(logId, e) {
    e?.stopPropagation?.();
    if (!logId || verifyBusyLogId) return;
    setVerifyBusyLogId(logId);
    try {
      await verifyAttendanceLog(logId, { status: 'confirmed' });
      playSuccessChime('in');
      onToast?.('تم تأكيد الحضور بالكاميرا');
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تأكيد الحركة', 'error');
    } finally {
      setVerifyBusyLogId('');
    }
  }

  function openCctvReviewForLog(log, e) {
    e?.stopPropagation?.();
    if (!log?.id) return;
    setActiveEmployee(null);
    const currentStatus = getLogCctvStatus(log);
    const meta = ACTION_META[log.action_type] || ACTION_META.check_in;
    setReviewTarget({
      logId: log.id,
      employeeName: log.employee_name || 'موظف',
      department: log.department || '',
      actionLabel: meta.label,
      recordedTimeIso: log.timestamp || '',
      recordedBy: log.recorded_by || '',
      currentStatus,
      status: currentStatus === 'mismatch' ? 'mismatch' : 'confirmed',
      observedTime: log.cctv_observed_time || extractLocalHHMM(log.timestamp),
      note: log.cctv_note || '',
    });
  }

  function openCctvReviewForEmployee(emp, e) {
    e?.stopPropagation?.();
    if (!emp?.latestLogId) return;
    setActiveEmployee(null);
    const matchedLog = attendanceLogs.find((l) => l.id === emp.latestLogId);
    if (matchedLog) {
      openCctvReviewForLog(matchedLog, e);
      return;
    }
    const currentStatus = getEmployeeCctvStatus(emp);
    const actionLabel = ACTION_META[emp.latestActionType]?.label || 'حضور';
    setReviewTarget({
      logId: emp.latestLogId,
      employeeName: emp.name || 'موظف',
      department: emp.department || '',
      actionLabel,
      recordedTimeIso: emp.latestActionTime || emp.checkInTime || '',
      recordedBy: emp.latestRecordedBy || '',
      currentStatus,
      status: currentStatus === 'mismatch' ? 'mismatch' : 'confirmed',
      observedTime:
        emp.latestCctvObservedTime ||
        extractLocalHHMM(emp.latestActionTime || emp.checkInTime),
      note: emp.latestCctvNote || '',
    });
  }

  async function handleSubmitCctvReview(e) {
    e?.preventDefault?.();
    if (!reviewTarget?.logId || reviewSubmitting) return;
    setReviewSubmitting(true);
    try {
      await verifyAttendanceLog(reviewTarget.logId, {
        status: reviewTarget.status,
        observed_time: (reviewTarget.observedTime || '').trim(),
        note: (reviewTarget.note || '').trim(),
      });
      playSuccessChime(reviewTarget.status === 'mismatch' ? 'alert' : 'in');
      onToast?.(
        reviewTarget.status === 'mismatch'
          ? `تم تسجيل تعارض كاميرا — ${reviewTarget.employeeName}`
          : `تم تأكيد الحضور — ${reviewTarget.employeeName}`
      );
      setReviewTarget(null);
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ المراجعة', 'error');
    } finally {
      setReviewSubmitting(false);
    }
  }

  async function handleExportAttendanceExcel() {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      await exportDailyAttendanceExcel(attendanceExportData);
      onToast?.('تم تحميل ملف Excel');
    } catch (err) {
      onToast?.(err?.message || 'تعذر تصدير Excel', 'error');
    } finally {
      setExportingExcel(false);
    }
  }

  async function handleCopyAttendanceText() {
    try {
      const text = buildAttendanceWhatsAppText(attendanceExportData);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      onToast?.('تم نسخ التقرير');
    } catch {
      onToast?.('تعذر النسخ التلقائي', 'error');
    }
  }

  function handleShareAttendanceWhatsApp() {
    const text = buildAttendanceWhatsAppText(attendanceExportData);
    openWhatsAppShare(text);
  }

  function openEditAttendanceLog(log) {
    const hhmm = extractLocalHHMM(log.timestamp) || '08:00';
    setEditingLog({
      ...log,
      hhmm,
    });
  }

  async function handleSaveEditedLog(e) {
    e?.preventDefault?.();
    if (!editingLog || editSubmitting) return;
    setEditSubmitting(true);
    try {
      const logDateKey =
        editingLog.date_key || getCairoDateKey(new Date(editingLog.timestamp));
      const cleanHHMM = String(editingLog.hhmm || '08:00').trim();
      const cairoDate = zonedWallTimeToUtcDate(logDateKey, cleanHHMM, DEFAULT_TIMEZONE);
      const nextIso = !Number.isNaN(cairoDate.getTime())
        ? cairoDate.toISOString()
        : editingLog.timestamp;
      await apiRequest(`/api/attendance/${editingLog.id}`, 'PUT', {
        action_type: editingLog.action_type,
        timestamp: nextIso,
        late_minutes: Number(editingLog.late_minutes) || 0,
        allowed_break_minutes: Number(editingLog.allowed_break_minutes) || 0,
        break_duration_minutes: Number(editingLog.break_duration_minutes) || 0,
        break_reason: editingLog.break_reason || '',
        note: editingLog.note || '',
        verified_by_cctv: Boolean(editingLog.verified_by_cctv),
        cctv_status: editingLog.verified_by_cctv
          ? 'confirmed'
          : editingLog.cctv_status === 'mismatch'
          ? 'mismatch'
          : 'pending',
      });
      setEditingLog(null);
      onToast?.('تم حفظ التعديل');
      onRefresh?.();
    } catch (err) {
      onToast?.(err.message || 'تعذر حفظ التعديل', 'error');
    } finally {
      setEditSubmitting(false);
    }
  }

  async function handleConfirmDeleteLog() {
    if (!deleteLogTarget || deletingLogId) return;
    setDeletingLogId(deleteLogTarget.id);
    try {
      await apiRequest(`/api/attendance/${deleteLogTarget.id}`, 'DELETE');
      setDeleteLogTarget(null);
      onToast?.('تم حذف الحركة');
      onRefresh?.();
    } catch (err) {
      onToast?.(err.message || 'تعذر حذف الحركة', 'error');
    } finally {
      setDeletingLogId('');
    }
  }

  function openMarkAbsentSheet(emp, e) {
    e?.stopPropagation?.();
    if (!emp || !canMarkAbsent) return;
    setMarkAbsentTarget(emp);
    setAbsenceType('unexcused');
    setAbsenceReason('');
  }

  async function handleConfirmMarkAbsent(e) {
    e?.preventDefault?.();
    if (!markAbsentTarget?.id || markAbsentSubmitting || !canMarkAbsent) return;
    setMarkAbsentSubmitting(true);
    try {
      await apiRequest('/api/attendance/mark-absent', 'POST', {
        employee_id: markAbsentTarget.id,
        date_key: effectiveDateKey,
        absence_type: absenceType,
        ...(absenceReason.trim() ? { reason: absenceReason.trim() } : {}),
      });
      playSuccessChime('out');
      onToast?.(`تم تسجيل غياب ${markAbsentTarget.name}`);
      setMarkAbsentTarget(null);
      await loadAbsences();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تسجيل الغياب', 'error');
    } finally {
      setMarkAbsentSubmitting(false);
    }
  }

  async function handleCancelAbsence(absence, e) {
    e?.stopPropagation?.();
    if (!absence?.id || absenceBusyId || !canMarkAbsent) return;
    setAbsenceBusyId(absence.id);
    try {
      await apiRequest(
        `/api/attendance/mark-absent/${encodeURIComponent(absence.id)}`,
        'DELETE'
      );
      playSuccessChime('in');
      onToast?.(`تم إلغاء غياب ${absence.employee_name || ''}`.trim());
      setAbsences((prev) => prev.filter((item) => item.id !== absence.id));
      await loadAbsences();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إلغاء الغياب', 'error');
    } finally {
      setAbsenceBusyId('');
    }
  }

  function openGrantPermissionSheet() {
    if (!canGrantPermission) return;
    setGrantEmpId((prev) => prev || employees[0]?.id || '');
    setGrantActionType('check_in');
    setGrantBreakMins(maxBreakMinutes || 30);
    setGrantTimeHHMM('');
    setGrantNote('');
    setGrantSheetOpen(true);
  }

  async function handleConfirmGrantPermission(e) {
    e?.preventDefault?.();
    if (!grantEmpId || grantSubmitting || !canGrantPermission) return;
    if (grantActionType === 'break_start') {
      const mins = Number(grantBreakMins);
      if (!Number.isFinite(mins) || mins < 1 || mins > 240) {
        onToast?.('مدة البريك يجب أن تكون بين 1 و 240 دقيقة', 'error');
        return;
      }
    }
    setGrantSubmitting(true);
    try {
      await apiRequest('/api/attendance/grant-permission', 'POST', {
        employee_id: grantEmpId,
        action_type: grantActionType,
        date_key: effectiveDateKey,
        ...(grantTimeHHMM.trim() ? { time_hhmm: grantTimeHHMM.trim() } : {}),
        ...(grantActionType === 'break_start'
          ? { allowed_break_minutes: Math.round(Number(grantBreakMins) || 30) }
          : {}),
        ...(grantNote.trim() ? { note: grantNote.trim() } : {}),
      });
      playSuccessChime(grantActionType === 'check_out' ? 'out' : 'in');
      onToast?.('تم منح الإذن الفوري وتسجيل الحركة ✓');
      setGrantSheetOpen(false);
      await loadAbsences();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر منح الإذن الفوري', 'error');
    } finally {
      setGrantSubmitting(false);
    }
  }

  if (!canSeeGate) {
    return (
      <Suspense fallback={<SkeletonList rows={4} />}>
        <MyAttendanceView
          authUser={
            myProfile
              ? {
                  ...myProfile,
                  role: actorRole,
                  display_name: myProfile.display_name || actorName,
                }
              : { display_name: actorName, role: actorRole }
          }
          myProfile={myProfile}
          employees={employees}
          attendanceLogs={attendanceLogs}
          maxBreakMinutes={maxBreakMinutes}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      </Suspense>
    );
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonKpiStrip count={4} />
        <SkeletonList rows={5} />
      </div>
    );
  }

  const hasAnyActiveFilter =
    statusFilter !== 'all' || selectedDept !== 'الكل' || searchQuery.trim() !== '';

  const secondaryFilterChips = [];
  if (checkedOutCount > 0) {
    secondaryFilterChips.push({
      id: 'checked_out',
      label: 'منصرف',
      count: checkedOutCount,
    });
  }
  if (canVerify) {
    secondaryFilterChips.push(
      {
        id: 'pending_cctv',
        label: 'بانتظار الكاميرا',
        count: pendingCctvLogCount || pendingCctvCount,
      },
      {
        id: 'mismatch_cctv',
        label: 'تعارض كاميرا',
        count: mismatchCctvCount,
        alert: mismatchCctvCount > 0,
      }
    );
  }
  if (scheduledOffCount > 0) {
    secondaryFilterChips.push({
      id: 'scheduled_off',
      label: 'إجازة اليوم',
      count: scheduledOffCount,
    });
  }

  function getEmployeeRowState(emp) {
    const breakMins = getBreakElapsedMinutes(emp);
    const empAllowedBreak = emp.allowedBreakMinutes || maxBreakMinutes || 30;
    const breakExceeded =
      emp.currentStatus === 'on_break' && breakMins > empAllowedBreak;
    const cctvStatus = getEmployeeCctvStatus(emp);
    const canEmpWrite = canActOnEmployee();
    const isSelfCard = isOwnEmployeeRecord(emp);
    const isCardBusy = busyEmployeeId === emp.id;
    const canCheckInAfterCheckout = Boolean(
      emp.nextCheckInAvailability?.canCheckIn
    );
    const nextWindowTimeStr =
      emp.nextCheckInAvailability?.windowOpenTimeStr ||
      emp.shift_start ||
      '08:00';
    const isAutoClosed = Boolean(
      emp.auto_closed ||
        emp.autoClosed ||
        emp.latestAutoClosed ||
        emp.punctuality_status === 'auto_closed' ||
        autoClosedByEmpId.get(emp.id)
    );

    const isOffToday =
      emp.currentStatus === 'absent' &&
      emp.isScheduledOff &&
      !emp.workedOnDayOff;

    const activeAbsence =
      emp.currentStatus === 'absent' ? absenceByEmpId.get(emp.id) || null : null;
    const absenceMeta = activeAbsence
      ? ABSENCE_TYPE_MAP[activeAbsence.absence_type] || {
          label: activeAbsence.absence_type || 'غياب',
          tone: 'danger',
        }
      : null;
    const activeAbsenceTone = absenceMeta?.tone || 'danger';
    const activeAbsenceLabel = activeAbsence
      ? activeAbsence.reason
        ? `${absenceMeta.label} (${activeAbsence.reason})`
        : absenceMeta.label
      : '';

    const dotTone = isOffToday
      ? 'purple'
      : emp.currentStatus === 'present'
      ? 'success'
      : emp.currentStatus === 'on_break'
      ? breakExceeded
        ? 'danger'
        : 'warning'
      : emp.currentStatus === 'checked_out'
      ? 'primary'
      : 'neutral';

    const dotLabel = isOffToday
      ? 'إجازة'
      : emp.currentStatus === 'present'
      ? 'حاضر'
      : emp.currentStatus === 'on_break'
      ? `بريك ${breakMins}د`
      : emp.currentStatus === 'checked_out'
      ? 'منصرف'
      : 'غائب';

    const metaParts = [
      emp.department,
      formatShiftRangeArabic(emp.shift_start || '08:00', emp.shift_end || '20:00'),
      emp.checkInTime ? `حضور ${formatTimeArabic(emp.checkInTime)}` : '',
      emp.checkOutTime ? `انصراف ${formatTimeArabic(emp.checkOutTime)}` : '',
      isOwner && emp.emp_code ? `#${emp.emp_code}` : '',
    ].filter(Boolean);

    return {
      breakMins,
      empAllowedBreak,
      breakExceeded,
      cctvStatus,
      canEmpWrite,
      isSelfCard,
      isCardBusy,
      canCheckInAfterCheckout,
      nextWindowTimeStr,
      isAutoClosed,
      activeAbsence,
      activeAbsenceTone,
      activeAbsenceLabel,
      dotTone,
      dotLabel,
      metaParts,
    };
  }

  function renderEmployeeActions(emp, row) {
    return (
      <>
        {canVerify &&
          emp.latestLogId &&
          (row.cctvStatus === 'pending' || row.cctvStatus === 'mismatch') && (
            <Button
              variant={row.cctvStatus === 'mismatch' ? 'dangerTonal' : 'secondary'}
              size="sm"
              loading={verifyBusyLogId === emp.latestLogId}
              onClick={(e) => handleVerifyLog(emp.latestLogId, e)}
            >
              تأكيد
            </Button>
          )}

        {row.canEmpWrite && emp.currentStatus === 'absent' && (
          <Button
            variant="success"
            size="sm"
            loading={row.isCardBusy}
            disabled={submitting && !row.isCardBusy}
            onClick={(e) => handleQuickCardAction(emp, 'check_in', e)}
          >
            حضور
          </Button>
        )}

        {canMarkAbsent && emp.currentStatus === 'absent' && (
          row.activeAbsence ? (
            <Button
              variant="secondary"
              size="sm"
              loading={absenceBusyId === row.activeAbsence.id}
              disabled={Boolean(absenceBusyId) && absenceBusyId !== row.activeAbsence.id}
              onClick={(e) => handleCancelAbsence(row.activeAbsence, e)}
            >
              إلغاء الغياب
            </Button>
          ) : (
            <Button
              variant="dangerTonal"
              size="sm"
              disabled={submitting || Boolean(absenceBusyId)}
              onClick={(e) => openMarkAbsentSheet(emp, e)}
            >
              تغييب
            </Button>
          )
        )}

        {row.canEmpWrite && emp.currentStatus === 'present' && (
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={submitting}
              onClick={() => openEmployeeModal(emp, 30)}
            >
              بريك
            </Button>
            <Button
              variant="dangerTonal"
              size="sm"
              disabled={submitting}
              onClick={() => setConfirmCheckoutEmp(emp)}
            >
              انصراف
            </Button>
          </>
        )}

        {row.canEmpWrite && emp.currentStatus === 'on_break' && (
          <>
            <Button
              variant="primary"
              size="sm"
              loading={row.isCardBusy}
              disabled={submitting && !row.isCardBusy}
              onClick={(e) => handleQuickCardAction(emp, 'break_end', e)}
            >
              عودة
            </Button>
            <Button
              variant="dangerTonal"
              size="sm"
              disabled={submitting}
              onClick={() => setConfirmCheckoutEmp(emp)}
            >
              انصراف
            </Button>
          </>
        )}

        {row.canEmpWrite && emp.currentStatus === 'checked_out' && (
          <>
            {row.canCheckInAfterCheckout ? (
              <Button
                variant="success"
                size="sm"
                loading={row.isCardBusy}
                disabled={submitting && !row.isCardBusy}
                onClick={(e) => handleQuickCardAction(emp, 'check_in', e)}
              >
                حضور
              </Button>
            ) : (
              <>
                <span className="num-ltr text-xs text-ink-muted px-1">
                  يفتح {row.nextWindowTimeStr}
                </span>
                {canManageRecords && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setConfirmReopenEmp(emp)}
                  >
                    إعادة فتح
                  </Button>
                )}
              </>
            )}
          </>
        )}
      </>
    );
  }

  function renderLogActions(log, meta, logCctvStatus) {
    return (
      <>
        {log.proof_url && (
          <button
            type="button"
            onClick={() =>
              onPreviewImage?.(
                log.proof_url,
                `${log.employee_name} - ${meta.label}`
              )
            }
            aria-label="عرض الإثبات"
            className="w-11 h-11 sm:w-9 sm:h-9 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-surface-2 text-ink-muted hover:text-primary inline-flex items-center justify-center cursor-pointer"
          >
            <Icon name="image" size={18} />
          </button>
        )}

        {canVerify && logCctvStatus !== 'confirmed' && (
          <Button
            variant="secondary"
            size="sm"
            loading={verifyBusyLogId === log.id}
            onClick={(e) => handleVerifyLog(log.id, e)}
          >
            تأكيد
          </Button>
        )}

        {canVerify && (
          <button
            type="button"
            onClick={(e) => openCctvReviewForLog(log, e)}
            aria-label="مراجعة بالكاميرا"
            className="w-11 h-11 sm:w-9 sm:h-9 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-surface-2 text-ink-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
          >
            <Icon name="videocam" size={18} />
          </button>
        )}

        {canManageRecords && (
          <>
            <button
              type="button"
              onClick={() => openEditAttendanceLog(log)}
              aria-label={`تعديل حركة ${log.employee_name}`}
              className="w-11 h-11 sm:w-9 sm:h-9 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-surface-2 text-ink-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
            >
              <Icon name="edit" size={18} />
            </button>
            <button
              type="button"
              onClick={() => setDeleteLogTarget(log)}
              aria-label={`حذف حركة ${log.employee_name}`}
              className="w-11 h-11 sm:w-9 sm:h-9 rounded-[var(--g-radius-btn)] bg-transparent hover:bg-danger-bg text-ink-muted hover:text-danger inline-flex items-center justify-center cursor-pointer"
            >
              <Icon name="delete" size={18} />
            </button>
          </>
        )}
      </>
    );
  }

  function renderCctvStatusCell(status, observedTime = '') {
    if (status === 'none') {
      return <span className="text-xs text-ink-muted">—</span>;
    }
    const tone =
      status === 'confirmed'
        ? 'success'
        : status === 'mismatch'
        ? 'danger'
        : 'warning';
    const label =
      status === 'confirmed'
        ? 'مؤكد'
        : status === 'mismatch'
        ? 'تعارض'
        : 'بانتظار';
    return (
      <div className="inline-flex flex-col gap-0.5">
        <StatusDot
          tone={tone}
          label={label}
          tintedText={status === 'mismatch'}
        />
        {observedTime && (
          <span className="num-ltr text-[11px] text-ink-muted">
            DVR {formatTimeArabic(observedTime)}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* 1. Borderless Header, Gate/Personal Toggle & 1-Tap Kiosk/QR Bar */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <SegmentedControl
            fullWidthOnMobile
            value={gateTab}
            onChange={setGateTab}
            ariaLabel="اختيار عرض الحضور"
            options={[
              { id: 'gate', label: 'بوابة الأمن والحضور', icon: 'local_police' },
              { id: 'my_attendance', label: 'طلباتي الشخصية', icon: 'how_to_reg' },
            ]}
          />

          {gateTab === 'gate' && (
            <div className="flex items-center gap-2 flex-wrap">
              {resolvedCanLockToKiosk && (
                <Button
                  variant="primary"
                  size="lg"
                  icon="touch_app"
                  iconFilled
                  loading={lockingKiosk}
                  onClick={handleKioskLaunch}
                  className="min-h-[48px] flex-1 sm:flex-none bg-[#22A05B] hover:bg-[#1B874B] text-white"
                >
                  فتح وضع الكشك
                </Button>
              )}
              {canGrantPermission && employees.length > 0 && (
                <Button
                  variant="secondary"
                  size="lg"
                  icon="verified"
                  onClick={openGrantPermissionSheet}
                  className="min-h-[48px] flex-1 sm:flex-none bg-[#FFFFFF] border-[#E5ECE7] text-ink"
                >
                  منح إذن فوري
                </Button>
              )}
              {canWrite && (
                <Button
                  variant={resolvedCanLockToKiosk ? 'secondary' : 'primary'}
                  size="lg"
                  icon="qr_code_scanner"
                  iconFilled
                  onClick={() => onOpenQrModal?.('scan')}
                  className="min-h-[48px] flex-1 sm:flex-none"
                >
                  QR / رمز سريع
                </Button>
              )}
            </div>
          )}
        </div>

        {gateTab === 'gate' && (
          <>
            <SectionHeader
              title="الحضور"
              subtitle={!canWrite ? 'للعرض فقط' : dateKey}
              actions={
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(canPrintCards || canExport || canWrite || canVerify) && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon="ios_share"
                      onClick={() => setExportSheetOpen(true)}
                      className="md:hidden min-h-[44px]"
                    >
                      تصدير
                    </Button>
                  )}

                  <div className="hidden md:flex items-center gap-1.5 flex-wrap">
                    {canPrintCards && (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="print"
                        onClick={() => onOpenQrModal?.('cards')}
                      >
                        كروت QR
                      </Button>
                    )}
                    {(canExport || canWrite || canVerify) && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          icon="table_view"
                          loading={exportingExcel}
                          onClick={handleExportAttendanceExcel}
                        >
                          Excel
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="content_copy"
                          onClick={handleCopyAttendanceText}
                        >
                          نسخ
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="share"
                          onClick={handleShareAttendanceWhatsApp}
                        >
                          واتساب
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              }
            />

            <SearchFilterBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="بحث بالاسم أو القسم..."
            />
          </>
        )}
      </div>

      {gateTab === 'my_attendance' ? (
        <Suspense fallback={<SkeletonList rows={4} />}>
          <MyAttendanceView
            authUser={
              myProfile
                ? {
                    ...myProfile,
                    role: actorRole,
                    display_name: myProfile.display_name || actorName,
                  }
                : { display_name: actorName, role: actorRole }
            }
            myProfile={myProfile}
            employees={employees}
            attendanceLogs={attendanceLogs}
            maxBreakMinutes={maxBreakMinutes}
            onRefresh={onRefresh}
            onToast={onToast}
          />
        </Suspense>
      ) : (
        <>
          {/* Live Security & CCTV Self-Request Approval Queue */}
          <SecurityRequestsQueue
            canApprove={resolvedCanApproveRequests}
            onResolved={() => onRefresh?.()}
            onToast={onToast}
          />

          {/* 2. Adaptive 4-Metric Status Pills (حاضر / في بريك / متأخر / غائب) */}
          <CockpitMetricStrip items={metricItems} columns={4} />

          {/* 3. Filters */}
          <div className="space-y-2">
            {(secondaryFilterChips.length > 0 || hasAnyActiveFilter) && (
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <FilterChipRail
                  items={secondaryFilterChips}
                  activeId={statusFilter}
                  onSelect={(id) => setStatusFilter((prev) => (prev === id ? 'all' : id))}
                />
                {hasAnyActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('all');
                      setSelectedDept('الكل');
                      setSearchQuery('');
                    }}
                    className="text-xs font-medium text-primary hover:underline cursor-pointer min-h-[36px] px-1"
                  >
                    إعادة ضبط
                  </button>
                )}
              </div>
            )}

            <FilterChipRail
              items={departmentChipItems}
              activeId={selectedDept}
              onSelect={setSelectedDept}
            />
          </div>

          {/* 4. Detoxed Hairline React.memo Employee List */}
          <div ref={cardsSectionRef} className="scroll-mt-24">
            {employees.length === 0 ? (
              <EmptyState
                title="لا يوجد موظفون"
                actionLabel={canManageStaff ? 'إضافة موظف' : ''}
                actionIcon="add"
                onAction={canManageStaff ? () => onJumpToRealData?.('staff') : undefined}
              />
            ) : filteredEmployees.length === 0 ? (
              <EmptyState
                compact
                title="لا توجد نتائج مطابقة"
                actionLabel={hasAnyActiveFilter ? 'عرض الكل' : ''}
                onAction={
                  hasAnyActiveFilter
                    ? () => {
                        setStatusFilter('all');
                        setSelectedDept('الكل');
                        setSearchQuery('');
                      }
                    : undefined
                }
              />
            ) : (
              <>
                {isMinimalTable && (
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead className="min-w-[200px]">الموظف</TableHead>
                          <TableHead>القسم والشفت</TableHead>
                          <TableHead>الحالة</TableHead>
                          <TableHead>الوقت والمدة</TableHead>
                          <TableHead>الكاميرا</TableHead>
                          <TableHead className="text-end">إجراءات</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredEmployees.map((emp) => {
                          const row = getEmployeeRowState(emp);
                          const shiftBadge = getShiftModeBadgeMeta(emp);
                          const shiftLabel =
                            emp.shiftDurationLabel ||
                            formatShiftDurationArabicClient(
                              emp.shiftDurationHours ||
                                computeShiftDurationHoursClient(emp.shift_start, emp.shift_end)
                            );
                          const punchStr = emp.checkInTime
                            ? emp.checkOutTime
                              ? `${formatTimeArabic(emp.checkInTime)} – ${formatTimeArabic(emp.checkOutTime)}`
                              : formatTimeArabic(emp.checkInTime)
                            : '—';

                          return (
                            <TableRow
                              key={emp.id}
                              className={row.isSelfCard ? 'bg-surface-tint' : undefined}
                            >
                              <TableCell>
                                <button
                                  type="button"
                                  onClick={() => openEmployeeModal(emp)}
                                  className="flex items-center gap-2.5 min-w-0 text-start bg-transparent border-0 p-0 cursor-pointer group"
                                >
                                  <RoleAvatar
                                    src={emp.avatar_url || ''}
                                    name={emp.name}
                                    role={emp.system_role || ''}
                                    color={emp.avatar_color || ''}
                                    preset="initials_gradient"
                                    size="sm"
                                    shape="circle"
                                  />
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold text-ink truncate group-hover:underline">
                                      {emp.name}
                                    </div>
                                    {isOwner && emp.emp_code && (
                                      <div className="num-ltr text-xs text-ink-muted">
                                        #{emp.emp_code}
                                      </div>
                                    )}
                                  </div>
                                </button>
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-sm text-ink truncate">
                                    {emp.department || '—'}
                                  </span>
                                  {shiftBadge && (
                                    <Badge tone={shiftBadge.tone}>{shiftBadge.label}</Badge>
                                  )}
                                </div>
                                <div className="num-ltr text-xs text-ink-muted">
                                  {formatShiftRangeArabic(
                                    emp.shift_start || '08:00',
                                    emp.shift_end || '20:00'
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-col gap-0.5">
                                  <StatusDot
                                    tone={row.dotTone}
                                    label={row.dotLabel}
                                    tintedText={row.dotTone === 'danger' || row.dotTone === 'warning'}
                                  />
                                  {row.isAutoClosed && (
                                    <Badge tone="accent">إغلاق تلقائي</Badge>
                                  )}
                                  {row.activeAbsence && (
                                    <Badge tone={row.activeAbsenceTone}>
                                      غائب: {row.activeAbsenceLabel}
                                    </Badge>
                                  )}
                                  {emp.lateMinutes > 0 && (
                                    <span className="num-ltr text-xs text-warning font-medium">
                                      تأخير {emp.lateMinutes}د
                                    </span>
                                  )}
                                  {row.breakExceeded && (
                                    <span className="num-ltr text-xs text-danger font-medium">
                                      تجاوز +{row.breakMins - row.empAllowedBreak}د
                                    </span>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="num-ltr text-sm font-medium text-ink">
                                  {punchStr}
                                </div>
                                <div className="num-ltr text-xs text-ink-muted">
                                  {emp.totalBreakMinutes > 0
                                    ? `بريك ${emp.totalBreakMinutes}د`
                                    : shiftLabel}
                                </div>
                              </TableCell>
                              <TableCell>
                                {renderCctvStatusCell(
                                  row.cctvStatus,
                                  row.cctvStatus !== 'none' ? emp.latestCctvObservedTime || '' : ''
                                )}
                              </TableCell>
                              <TableCell className="text-end">
                                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                  {renderEmployeeActions(emp, row)}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}

                <div className={isMinimalTable ? 'md:hidden' : undefined}>
                  <GroupedList>
                    {filteredEmployees.map((emp) => {
                      const row = getEmployeeRowState(emp);
                      return (
                        <AttendanceEmployeeRow
                          key={emp.id}
                          emp={emp}
                          row={row}
                          onOpenModal={openEmployeeModal}
                          actionsNode={renderEmployeeActions(emp, row)}
                        />
                      );
                    })}
                  </GroupedList>
                </div>
              </>
            )}
          </div>

      {/* 5. Chronological Hairline Attendance Logs */}
      {canReadLogs && (
        <section className="space-y-3">
          <SectionHeader
            title="سجل الحضور"
            count={displayedLogs.length}
            actions={
              (statusFilter === 'pending_cctv' || statusFilter === 'mismatch_cctv') && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setStatusFilter('all')}
                >
                  عرض الكل
                </Button>
              )
            }
          />

          {displayedLogs.length === 0 ? (
            <EmptyState
              compact
              title={
                attendanceLogs.length === 0
                  ? 'لا توجد حركات اليوم'
                  : 'لا توجد حركات مطابقة'
              }
            />
          ) : (
            <>
              {isMinimalTable && (
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="min-w-[180px]">الموظف</TableHead>
                        <TableHead>القسم / المسجل</TableHead>
                        <TableHead>الحركة</TableHead>
                        <TableHead>الوقت والمدة</TableHead>
                        <TableHead>الكاميرا</TableHead>
                        <TableHead className="text-end">إجراءات</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {displayedLogs.map((log) => {
                        const meta = ACTION_META[log.action_type] || ACTION_META.check_in;
                        const logCctvStatus = getLogCctvStatus(log);
                        const empMatch = employeeById.get(log.employee_id);
                        const noteText = log.note || log.break_reason || '';

                        return (
                          <TableRow key={log.id}>
                            <TableCell>
                              <div className="flex items-center gap-2.5 min-w-0">
                                <RoleAvatar
                                  src={empMatch?.avatar_url || ''}
                                  name={log.employee_name}
                                  role={empMatch?.system_role || ''}
                                  color={empMatch?.avatar_color || ''}
                                  preset="initials_gradient"
                                  size="xs"
                                  shape="circle"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPersonLog?.(log.employee_id, log.employee_name)
                                  }
                                  className="text-sm font-semibold text-ink hover:underline text-start bg-transparent border-0 p-0 cursor-pointer truncate"
                                >
                                  {log.employee_name}
                                </button>
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="text-sm text-ink truncate">
                                {log.department || empMatch?.department || '—'}
                              </div>
                              {log.recorded_by && (
                                <div className="text-xs text-ink-muted truncate">
                                  {log.recorded_by}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="flex flex-col gap-0.5 min-w-0">
                                <StatusDot
                                  tone={logCctvStatus === 'mismatch' ? 'danger' : meta.dotTone}
                                  label={meta.label}
                                />
                                {noteText && (
                                  <span className="text-xs text-ink-muted truncate max-w-[200px]">
                                    {noteText}
                                  </span>
                                )}
                              </div>
                            </TableCell>
                            <TableCell>
                              <div className="num-ltr text-sm font-medium text-ink">
                                {formatTimeArabic(log.timestamp) || '—'}
                              </div>
                              {(log.late_minutes > 0 || log.break_duration_minutes > 0) && (
                                <div className="num-ltr text-xs text-ink-muted">
                                  {[
                                    log.late_minutes > 0 ? `تأخير ${log.late_minutes}د` : '',
                                    log.break_duration_minutes > 0
                                      ? `بريك ${log.break_duration_minutes}د`
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              {renderCctvStatusCell(
                                logCctvStatus,
                                log.cctv_observed_time || ''
                              )}
                            </TableCell>
                            <TableCell className="text-end">
                              <div className="flex items-center justify-end gap-1 flex-wrap">
                                {renderLogActions(log, meta, logCctvStatus)}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}

              <div className={isMinimalTable ? 'md:hidden' : undefined}>
                <GroupedList>
                  {displayedLogs.map((log) => {
                    const meta = ACTION_META[log.action_type] || ACTION_META.check_in;
                    const logCctvStatus = getLogCctvStatus(log);
                    const subParts = [
                      log.department,
                      log.recorded_by,
                      log.late_minutes > 0 ? `تأخير ${log.late_minutes}د` : '',
                      log.break_duration_minutes > 0 ? `بريك ${log.break_duration_minutes}د` : '',
                      log.cctv_observed_time ? `DVR ${formatTimeArabic(log.cctv_observed_time)}` : '',
                      log.note || log.break_reason || '',
                    ].filter(Boolean);

                    return (
                      <div
                        key={log.id}
                        className="min-h-[54px] px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <StatusDot
                            tone={logCctvStatus === 'mismatch' ? 'danger' : meta.dotTone}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <span className="text-xs sm:text-sm font-medium text-ink truncate">
                                {meta.label} ·{' '}
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPersonLog?.(log.employee_id, log.employee_name)
                                  }
                                  className="font-semibold hover:underline text-ink bg-transparent border-0 p-0 cursor-pointer"
                                >
                                  {log.employee_name}
                                </button>
                              </span>
                              {logCctvStatus === 'confirmed' && (
                                <Icon
                                  name="verified"
                                  size={14}
                                  filled
                                  className="text-success shrink-0"
                                  ariaLabel="مؤكد بالكاميرا"
                                />
                              )}
                              {logCctvStatus === 'mismatch' && (
                                <span className="text-xs font-medium text-danger shrink-0">
                                  تعارض
                                </span>
                              )}
                            </div>
                            {subParts.length > 0 && (
                              <div className="text-xs text-ink-muted truncate">
                                {subParts.join(' · ')}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="w-full sm:w-auto flex items-center justify-between sm:justify-end gap-1.5 flex-wrap pt-1 sm:pt-0 shrink-0">
                          <span className="num-ltr text-xs font-medium text-ink-muted px-1">
                            {formatTimeArabic(log.timestamp)}
                          </span>
                          {renderLogActions(log, meta, logCctvStatus)}
                        </div>
                      </div>
                    );
                  })}
                </GroupedList>
              </div>
            </>
          )}
        </section>
      )}
        </>
      )}

      {/* MODAL 1: Employee Details & Control Sheet */}
      {resolvedActiveEmployee &&
        (() => {
          const activeCctvStatus = getEmployeeCctvStatus(resolvedActiveEmployee);
          const activeStatusMeta =
            STATUS_META[resolvedActiveEmployee.currentStatus || 'absent'] ||
            STATUS_META.absent;
          const activeShiftHours =
            resolvedActiveEmployee.shiftDurationHours ||
            computeShiftDurationHoursClient(
              resolvedActiveEmployee.shift_start,
              resolvedActiveEmployee.shift_end
            );
          const activeShiftLabel =
            resolvedActiveEmployee.shiftDurationLabel ||
            formatShiftDurationArabicClient(activeShiftHours);

          const activeEmpAbsence =
            !resolvedActiveEmployee.currentStatus ||
            resolvedActiveEmployee.currentStatus === 'absent'
              ? absenceByEmpId.get(resolvedActiveEmployee.id) || null
              : null;

          const stickyFooter =
            canWrite || (canMarkAbsent && (!resolvedActiveEmployee.currentStatus || resolvedActiveEmployee.currentStatus === 'absent')) ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(!resolvedActiveEmployee.currentStatus ||
                  resolvedActiveEmployee.currentStatus === 'absent') && (
                  <>
                    {canWrite && (
                      <Button
                        variant="success"
                        size="lg"
                        fullWidth
                        loading={submitting}
                        onClick={() => submitAttendance('check_in')}
                        className={canMarkAbsent ? '' : 'sm:col-span-2'}
                      >
                        تسجيل حضور
                      </Button>
                    )}
                    {canMarkAbsent && (
                      activeEmpAbsence ? (
                        <Button
                          variant="secondary"
                          size="lg"
                          fullWidth
                          loading={absenceBusyId === activeEmpAbsence.id}
                          onClick={async (e) => {
                            await handleCancelAbsence(activeEmpAbsence, e);
                            setActiveEmployee(null);
                          }}
                          className={canWrite ? '' : 'sm:col-span-2'}
                        >
                          إلغاء الغياب
                        </Button>
                      ) : (
                        <Button
                          variant="dangerTonal"
                          size="lg"
                          fullWidth
                          disabled={submitting}
                          onClick={() => {
                            const emp = resolvedActiveEmployee;
                            setActiveEmployee(null);
                            openMarkAbsentSheet(emp);
                          }}
                          className={canWrite ? '' : 'sm:col-span-2'}
                        >
                          تغييب
                        </Button>
                      )
                    )}
                  </>
                )}

              {resolvedActiveEmployee.currentStatus === 'present' && (
                <>
                  <Button
                    variant="warning"
                    size="lg"
                    fullWidth
                    loading={submitting}
                    onClick={() => submitAttendance('break_start')}
                  >
                    بريك ({allowedBreakMins}د)
                  </Button>
                  <Button
                    variant="danger"
                    size="lg"
                    fullWidth
                    loading={submitting}
                    onClick={() => submitAttendance('check_out')}
                  >
                    انصراف
                  </Button>
                </>
              )}

              {resolvedActiveEmployee.currentStatus === 'on_break' && (
                <>
                  <Button
                    variant="primary"
                    size="lg"
                    fullWidth
                    loading={submitting}
                    onClick={() => submitAttendance('break_end')}
                  >
                    عودة من البريك
                  </Button>
                  <Button
                    variant="danger"
                    size="lg"
                    fullWidth
                    loading={submitting}
                    onClick={() => submitAttendance('check_out')}
                  >
                    انصراف
                  </Button>
                </>
              )}

              {resolvedActiveEmployee.currentStatus === 'checked_out' && (
                <>
                  {resolvedActiveEmployee.nextCheckInAvailability?.canCheckIn ? (
                    <Button
                      variant="success"
                      size="lg"
                      fullWidth
                      loading={submitting}
                      onClick={() => submitAttendance('check_in')}
                      className="sm:col-span-2"
                    >
                      تسجيل حضور
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="success"
                        size="lg"
                        fullWidth
                        loading={submitting}
                        onClick={() =>
                          submitAttendance('check_in', null, true, false, 'reopen_new_shift')
                        }
                      >
                        إعادة فتح (شفت/يوم جديد)
                      </Button>
                      <Button
                        variant="secondary"
                        size="lg"
                        fullWidth
                        loading={submitting}
                        onClick={() =>
                          submitAttendance('check_in', null, false, true, 'extra_shift')
                        }
                      >
                        حضور إضافي (أوفر تايم)
                      </Button>
                      <div className="sm:col-span-2 text-[11px] text-ink-muted text-center">
                        الشفت القديم يظل مقفولاً — إعادة الفتح تبدأ وردية جديدة مستقلة، والإضافي يُحسب أوفر تايم.
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          ) : null;

          return (
            <BottomSheet
              open={Boolean(resolvedActiveEmployee)}
              onClose={() => !submitting && setActiveEmployee(null)}
              title={resolvedActiveEmployee.name || 'موظف'}
              subtitle={`${resolvedActiveEmployee.department || '—'} · ${formatShiftRangeArabic(
                resolvedActiveEmployee.shift_start || '08:00',
                resolvedActiveEmployee.shift_end || '20:00'
              )} (${activeShiftLabel})`}
              badge={
                <StatusDot
                  tone={activeStatusMeta.tone}
                  label={activeStatusMeta.label}
                  tintedText
                />
              }
              maxWidth="max-w-lg"
              footer={stickyFooter}
            >
              <div className="space-y-4">
                <div className="flex items-center gap-2 flex-wrap">
                  {canCallPhone && resolvedActiveEmployee.phone && (
                    <a
                      href={`tel:${resolvedActiveEmployee.phone}`}
                      className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-[var(--g-radius-btn)] bg-surface-2 border border-line text-xs font-semibold text-ink inline-flex items-center gap-1.5 no-underline"
                    >
                      <Icon name="call" size={16} className="text-primary" />
                      <span className="num-ltr">{resolvedActiveEmployee.phone}</span>
                    </a>
                  )}
                  {canReadLogs && onOpenPersonLog && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const emp = resolvedActiveEmployee;
                        setActiveEmployee(null);
                        onOpenPersonLog(emp.id, emp.name);
                      }}
                    >
                      السجل الكامل
                    </Button>
                  )}
                </div>

                {/* Flat 3-cell Summary */}
                <CockpitMetricStrip
                  columns={3}
                  items={[
                    {
                      id: 'in',
                      label: 'الحضور',
                      value: resolvedActiveEmployee.checkInTime
                        ? formatTimeArabic(resolvedActiveEmployee.checkInTime)
                        : '—',
                    },
                    {
                      id: 'out',
                      label: 'الانصراف',
                      value: resolvedActiveEmployee.checkOutTime
                        ? formatTimeArabic(resolvedActiveEmployee.checkOutTime)
                        : '—',
                    },
                    {
                      id: 'late',
                      label: 'التأخير',
                      value:
                        resolvedActiveEmployee.lateMinutes > 0
                          ? `${resolvedActiveEmployee.lateMinutes}د`
                          : '0',
                      secondary:
                        resolvedActiveEmployee.totalBreakMinutes > 0
                          ? `بريك ${resolvedActiveEmployee.totalBreakMinutes}د`
                          : '',
                    },
                  ]}
                />

                {/* CCTV Status & Review */}
                {resolvedActiveEmployee.latestLogId && activeCctvStatus !== 'none' && (
                  <div className="py-2.5 border-y border-line space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <StatusDot
                        tone={
                          activeCctvStatus === 'confirmed'
                            ? 'success'
                            : activeCctvStatus === 'mismatch'
                            ? 'danger'
                            : 'warning'
                        }
                        label={
                          activeCctvStatus === 'confirmed'
                            ? 'مؤكد بالكاميرا'
                            : activeCctvStatus === 'mismatch'
                            ? 'تعارض كاميرا'
                            : 'بانتظار الكاميرا'
                        }
                        tintedText
                      />
                      {resolvedActiveEmployee.latestCctvObservedTime && (
                        <span className="num-ltr text-xs text-ink-muted">
                          DVR {resolvedActiveEmployee.latestCctvObservedTime}
                        </span>
                      )}
                    </div>

                    {(resolvedActiveEmployee.latestVerifiedBy ||
                      resolvedActiveEmployee.latestCctvNote) && (
                      <div className="text-xs text-ink-muted">
                        {[
                          resolvedActiveEmployee.latestVerifiedBy,
                          resolvedActiveEmployee.latestCctvNote,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    )}

                    {canVerify && (
                      <div className="flex items-center gap-2">
                        {activeCctvStatus !== 'confirmed' && (
                          <Button
                            variant="success"
                            size="sm"
                            loading={verifyBusyLogId === resolvedActiveEmployee.latestLogId}
                            onClick={(e) =>
                              handleVerifyLog(resolvedActiveEmployee.latestLogId, e)
                            }
                          >
                            تأكيد
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={(e) =>
                            openCctvReviewForEmployee(resolvedActiveEmployee, e)
                          }
                        >
                          مراجعة
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {canWrite && (
                  <>
                    {resolvedActiveEmployee.currentStatus === 'present' && (
                      <div className="space-y-2.5 pt-1">
                        <div className="flex items-center justify-between text-xs text-ink-muted">
                          <span className="font-medium">مدة البريك</span>
                          <span className="num-ltr font-semibold text-ink">
                            {allowedBreakMins}د
                          </span>
                        </div>

                        <div className="grid grid-cols-4 gap-1.5">
                          {BREAK_PRESETS.map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => setAllowedBreakMins(mins)}
                              className={`min-h-[42px] rounded-[var(--g-radius-btn)] text-xs font-medium border num-ltr transition-[background-color,color,border-color] duration-150 cursor-pointer ${
                                Number(allowedBreakMins) === mins
                                  ? 'bg-primary-solid text-on-primary border-transparent'
                                  : 'bg-transparent text-ink border-line hover:border-line-strong'
                              }`}
                            >
                              {mins}د
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-ink-muted">
                            مدة مخصصة
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={(Number(allowedBreakMins) || 30) <= 5}
                              aria-label="تقليل 5 دقائق"
                              onClick={() =>
                                setAllowedBreakMins((prev) =>
                                  Math.max(5, (Number(prev) || 30) - 5)
                                )
                              }
                              className="w-11 h-11 rounded-[var(--g-radius-btn)] bg-surface-2 border border-line text-ink hover:border-line-strong disabled:opacity-40 inline-flex items-center justify-center cursor-pointer transition-colors duration-150"
                            >
                              <Icon name="remove" size={18} />
                            </button>
                            <span
                              className="min-w-[3.25rem] text-center text-sm font-semibold text-ink num-ltr"
                              aria-live="polite"
                            >
                              {allowedBreakMins}د
                            </span>
                            <button
                              type="button"
                              disabled={(Number(allowedBreakMins) || 30) >= 240}
                              aria-label="زيادة 5 دقائق"
                              onClick={() =>
                                setAllowedBreakMins((prev) =>
                                  Math.min(240, (Number(prev) || 30) + 5)
                                )
                              }
                              className="w-11 h-11 rounded-[var(--g-radius-btn)] bg-surface-2 border border-line text-ink hover:border-line-strong disabled:opacity-40 inline-flex items-center justify-center cursor-pointer transition-colors duration-150"
                            >
                              <Icon name="add" size={18} />
                            </button>
                          </div>
                        </div>

                        <FilterChipRail
                          activeId={breakReason}
                          onSelect={setBreakReason}
                          items={BREAK_REASONS.map((r) => ({ id: r, label: r }))}
                        />
                      </div>
                    )}

                    {resolvedActiveEmployee.currentStatus === 'checked_out' &&
                      !resolvedActiveEmployee.nextCheckInAvailability?.canCheckIn && (
                        <div className="text-xs text-ink-muted">
                          {resolvedActiveEmployee.nextCheckInAvailability?.lockReasonArabic ||
                            `يفتح الشفت القادم الساعة ${formatTimeArabic(resolvedActiveEmployee.nextCheckInAvailability?.windowOpenTimeStr || resolvedActiveEmployee.shift_start || '08:00')}`}
                        </div>
                      )}

                    <ProofUploader
                      value={proofDataUrl}
                      onChange={setProofDataUrl}
                      label="صورة إثبات"
                      compact
                    />

                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-ink-muted">ملاحظة</span>
                        <VoiceMicButton
                          small
                          onToast={onToast}
                          onTranscript={(txt) =>
                            setNote((prev) => (prev ? `${prev} ${txt}` : txt))
                          }
                        />
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {QUICK_ATTENDANCE_NOTES.map((chip) => (
                          <button
                            key={chip}
                            type="button"
                            onClick={() => setNote(note === chip ? '' : chip)}
                            className={`min-h-[36px] text-xs px-2.5 py-1 rounded-[var(--g-radius-btn)] border transition-[background-color,color,border-color] duration-150 cursor-pointer ${
                              note === chip
                                ? 'bg-secondary-container text-on-secondary-container border-transparent font-semibold'
                                : 'bg-transparent border-line text-ink-muted hover:text-ink'
                            }`}
                          >
                            {chip}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="ملاحظة..."
                        className="g-input w-full"
                      />
                    </div>

                    {canVerify && (
                      <div className="space-y-2.5 pt-2 border-t border-line">
                        <ToggleSwitch
                          checked={confirmByCctv}
                          onChange={setConfirmByCctv}
                          label="تأكيد بالكاميرا"
                        />

                        {confirmByCctv && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div>
                              <label className="block text-xs font-medium text-ink-muted mb-1">
                                وقت DVR
                              </label>
                              <input
                                type="time"
                                value={cctvObservedTime}
                                onChange={(e) => setCctvObservedTime(e.target.value)}
                                className="g-input num-ltr"
                              />
                            </div>
                            <div className="sm:col-span-2">
                              <label className="block text-xs font-medium text-ink-muted mb-1">
                                ملاحظة الكاميرا
                              </label>
                              <input
                                type="text"
                                value={cctvNote}
                                onChange={(e) => setCctvNote(e.target.value)}
                                placeholder="ملاحظة..."
                                className="g-input"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {canManageRecords && (
                      <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-line">
                        <label className="text-xs font-medium text-ink-muted">
                          وقت مخصص
                        </label>
                        <input
                          type="time"
                          value={customTimeHHMM}
                          onChange={(e) => setCustomTimeHHMM(e.target.value)}
                          className="g-input w-36 num-ltr"
                        />
                      </div>
                    )}
                  </>
                )}
              </div>
            </BottomSheet>
          );
        })()}

      {/* MODAL 2: CCTV Review BottomSheet */}
      <BottomSheet
        open={Boolean(reviewTarget && canVerify)}
        onClose={() => !reviewSubmitting && setReviewTarget(null)}
        title="مراجعة الكاميرا"
        subtitle={
          reviewTarget
            ? `${reviewTarget.employeeName} · ${reviewTarget.actionLabel}${
                reviewTarget.recordedTimeIso
                  ? ` · ${formatTimeArabic(reviewTarget.recordedTimeIso)}`
                  : ''
              }`
            : ''
        }
        maxWidth="max-w-md"
        footer={
          reviewTarget && (
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                fullWidth
                disabled={reviewSubmitting}
                onClick={() => setReviewTarget(null)}
              >
                إلغاء
              </Button>
              <Button
                variant={reviewTarget.status === 'mismatch' ? 'danger' : 'success'}
                fullWidth
                loading={reviewSubmitting}
                onClick={handleSubmitCctvReview}
              >
                {reviewTarget.status === 'mismatch' ? 'تسجيل تعارض' : 'تأكيد'}
              </Button>
            </div>
          )
        }
      >
        {reviewTarget && (
          <form onSubmit={handleSubmitCctvReview} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget((r) => ({ ...r, status: 'confirmed' }))}
                className={`min-h-[48px] px-3 py-2.5 rounded-[var(--g-radius-md)] border text-xs sm:text-sm font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer ${
                  reviewTarget.status === 'confirmed'
                    ? 'bg-success-bg border-[var(--g-green-border)] text-success'
                    : 'bg-transparent border-line text-ink'
                }`}
              >
                مطابق
              </button>

              <button
                type="button"
                onClick={() => setReviewTarget((r) => ({ ...r, status: 'mismatch' }))}
                className={`min-h-[48px] px-3 py-2.5 rounded-[var(--g-radius-md)] border text-xs sm:text-sm font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer ${
                  reviewTarget.status === 'mismatch'
                    ? 'bg-danger-bg border-[var(--g-red-border)] text-danger'
                    : 'bg-transparent border-line text-ink'
                }`}
              >
                تعارض
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                وقت DVR
              </label>
              <input
                type="time"
                value={reviewTarget.observedTime || ''}
                onChange={(e) =>
                  setReviewTarget((r) => ({ ...r, observedTime: e.target.value }))
                }
                className="g-input num-ltr"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-ink-muted">ملاحظة</label>
              <div className="flex flex-wrap gap-1.5">
                {CCTV_NOTE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      setReviewTarget((r) => ({
                        ...r,
                        note: r.note === preset ? '' : preset,
                      }))
                    }
                    className={`min-h-[36px] text-xs px-2.5 py-1 rounded-[var(--g-radius-btn)] border transition-[background-color,border-color,color] duration-150 cursor-pointer ${
                      reviewTarget.note === preset
                        ? 'bg-secondary-container text-on-secondary-container border-transparent font-semibold'
                        : 'bg-transparent border-line text-ink-muted hover:text-ink'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <textarea
                rows={2}
                value={reviewTarget.note || ''}
                onChange={(e) =>
                  setReviewTarget((r) => ({ ...r, note: e.target.value }))
                }
                placeholder="ملاحظة الكاميرا..."
                className="g-input w-full resize-none"
              />
            </div>
          </form>
        )}
      </BottomSheet>

      {/* MODAL 3: Admin Edit Attendance Log BottomSheet */}
      <BottomSheet
        open={Boolean(editingLog && canManageRecords)}
        onClose={() => !editSubmitting && setEditingLog(null)}
        title="تعديل الحركة"
        subtitle={editingLog?.employee_name || ''}
        maxWidth="max-w-md"
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={editSubmitting}
              onClick={() => setEditingLog(null)}
            >
              إلغاء
            </Button>
            <Button
              variant="primary"
              fullWidth
              loading={editSubmitting}
              onClick={handleSaveEditedLog}
            >
              حفظ
            </Button>
          </div>
        }
      >
        {editingLog && (
          <form onSubmit={handleSaveEditedLog} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  الحركة
                </label>
                <select
                  value={editingLog.action_type}
                  onChange={(e) =>
                    setEditingLog((l) => ({ ...l, action_type: e.target.value }))
                  }
                  className="g-input"
                >
                  <option value="check_in">حضور</option>
                  <option value="break_start">بريك</option>
                  <option value="break_end">عودة</option>
                  <option value="check_out">انصراف</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  الوقت
                </label>
                <input
                  type="time"
                  value={editingLog.hhmm}
                  onChange={(e) =>
                    setEditingLog((l) => ({ ...l, hhmm: e.target.value }))
                  }
                  className="g-input num-ltr"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  التأخير (د)
                </label>
                <input
                  type="number"
                  min="0"
                  value={editingLog.late_minutes ?? 0}
                  onChange={(e) =>
                    setEditingLog((l) => ({ ...l, late_minutes: e.target.value }))
                  }
                  className="g-input num-ltr"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1">
                  البريك (د)
                </label>
                <input
                  type="number"
                  min="0"
                  value={editingLog.break_duration_minutes ?? 0}
                  onChange={(e) =>
                    setEditingLog((l) => ({
                      ...l,
                      break_duration_minutes: e.target.value,
                    }))
                  }
                  className="g-input num-ltr"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1">
                ملاحظة
              </label>
              <input
                type="text"
                value={editingLog.note || ''}
                onChange={(e) =>
                  setEditingLog((l) => ({ ...l, note: e.target.value }))
                }
                className="g-input"
              />
            </div>

            <div className="border-y border-line">
              <ToggleSwitch
                checked={Boolean(editingLog.verified_by_cctv)}
                onChange={(val) =>
                  setEditingLog((l) => ({ ...l, verified_by_cctv: val }))
                }
                label="مؤكد بالكاميرا"
              />
            </div>
          </form>
        )}
      </BottomSheet>

      {/* MODAL 4: Mobile Export & Print QR BottomSheet */}
      <BottomSheet
        open={exportSheetOpen}
        onClose={() => setExportSheetOpen(false)}
        title="تصدير الحضور"
        subtitle={dateKey || ''}
        maxWidth="max-w-md"
      >
        <GroupedList>
          {canPrintCards && (
            <GroupedRow
              onClick={() => {
                setExportSheetOpen(false);
                onOpenQrModal?.('cards');
              }}
            >
              <span className="text-sm font-medium text-ink">
                كروت QR ({employees.length})
              </span>
              <Icon name="print" size={18} className="text-ink-muted" />
            </GroupedRow>
          )}
          {(canExport || canWrite || canVerify) && (
            <>
              <GroupedRow
                onClick={async () => {
                  await handleExportAttendanceExcel();
                  setExportSheetOpen(false);
                }}
              >
                <span className="text-sm font-medium text-ink">Excel (.xlsx)</span>
                <Icon name="table_view" size={18} className="text-success" />
              </GroupedRow>
              <GroupedRow
                onClick={async () => {
                  await handleCopyAttendanceText();
                  setExportSheetOpen(false);
                }}
              >
                <span className="text-sm font-medium text-ink">نسخ النص</span>
                <Icon name="content_copy" size={18} className="text-ink-muted" />
              </GroupedRow>
              <GroupedRow
                onClick={() => {
                  handleShareAttendanceWhatsApp();
                  setExportSheetOpen(false);
                }}
              >
                <span className="text-sm font-medium text-ink">واتساب</span>
                <Icon name="send" size={18} className="text-[var(--g-whatsapp)]" />
              </GroupedRow>
            </>
          )}
        </GroupedList>
      </BottomSheet>

      <ConfirmSheet
        open={Boolean(confirmCheckoutEmp)}
        onClose={() => !submitting && setConfirmCheckoutEmp(null)}
        onConfirm={async () => {
          const emp = confirmCheckoutEmp;
          if (!emp) return;
          await handleQuickCardAction(emp, 'check_out');
          setConfirmCheckoutEmp(null);
        }}
        loading={submitting}
        tone="danger"
        title="تأكيد الانصراف"
        description={confirmCheckoutEmp ? `تسجيل انصراف "${confirmCheckoutEmp.name}"؟` : ''}
        confirmLabel="انصراف"
      />

      <ConfirmSheet
        open={Boolean(confirmReopenEmp)}
        onClose={() => !submitting && setConfirmReopenEmp(null)}
        onConfirm={async () => {
          const emp = confirmReopenEmp;
          if (!emp) return;
          await handleQuickCardAction(emp, 'check_in', null, null, true);
          setConfirmReopenEmp(null);
        }}
        loading={submitting}
        tone="warning"
        title="إعادة فتح الشفت"
        description={confirmReopenEmp ? `إعادة فتح الشفت لـ "${confirmReopenEmp.name}"؟` : ''}
        confirmLabel="إعادة فتح"
      />

      <ConfirmSheet
        open={Boolean(deleteLogTarget)}
        onClose={() => !deletingLogId && setDeleteLogTarget(null)}
        onConfirm={handleConfirmDeleteLog}
        loading={Boolean(deletingLogId)}
        tone="danger"
        title="حذف الحركة"
        description={
          deleteLogTarget
            ? `حذف "${ACTION_META[deleteLogTarget.action_type]?.label || deleteLogTarget.action_type} · ${deleteLogTarget.employee_name}"؟`
            : ''
        }
        confirmLabel="حذف"
      />

      {/* MODAL 5: Mark Absent BottomSheet */}
      <BottomSheet
        open={Boolean(markAbsentTarget && canMarkAbsent)}
        onClose={() => !markAbsentSubmitting && setMarkAbsentTarget(null)}
        title="تسجيل غياب موظف"
        subtitle={
          markAbsentTarget
            ? `${markAbsentTarget.name} · ${markAbsentTarget.department || '—'} · ${effectiveDateKey}`
            : ''
        }
        maxWidth="max-w-md"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              disabled={markAbsentSubmitting}
              onClick={() => setMarkAbsentTarget(null)}
              className="min-h-[48px]"
            >
              إلغاء
            </Button>
            <Button
              variant="danger"
              size="lg"
              fullWidth
              loading={markAbsentSubmitting}
              onClick={handleConfirmMarkAbsent}
              className="min-h-[48px]"
            >
              تأكيد التغييب
            </Button>
          </div>
        }
      >
        {markAbsentTarget && (
          <form onSubmit={handleConfirmMarkAbsent} className="space-y-4">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-ink-muted">
                نوع الغياب
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {ABSENCE_TYPES.map((item) => {
                  const active = absenceType === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setAbsenceType(item.id)}
                      className={`min-h-[48px] px-3 py-2 rounded-[var(--g-radius-btn)] border text-xs sm:text-sm font-semibold text-start transition-colors cursor-pointer ${
                        active
                          ? item.tone === 'warning'
                            ? 'bg-warning-bg border-warning text-warning'
                            : 'bg-danger-bg border-[var(--g-red-border)] text-danger'
                          : 'bg-[#FFFFFF] border-[#E5ECE7] text-ink hover:border-line-strong'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                سبب أو ملاحظة (اختياري)
              </label>
              <input
                type="text"
                value={absenceReason}
                onChange={(e) => setAbsenceReason(e.target.value)}
                placeholder="مثلاً: أبلغ قبل الشفت / لم يحضر بدون عذر..."
                maxLength={280}
                className="g-input min-h-[48px]"
              />
            </div>
          </form>
        )}
      </BottomSheet>

      {/* MODAL 6: Instant Permission Grant BottomSheet */}
      <BottomSheet
        open={Boolean(grantSheetOpen && canGrantPermission)}
        onClose={() => !grantSubmitting && setGrantSheetOpen(false)}
        title="منح إذن فوري"
        subtitle={`تسجيل فوري ومعتمد بتاريخ ${effectiveDateKey}`}
        maxWidth="max-w-md"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              disabled={grantSubmitting}
              onClick={() => setGrantSheetOpen(false)}
              className="min-h-[48px]"
            >
              إلغاء
            </Button>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              loading={grantSubmitting}
              disabled={!grantEmpId}
              onClick={handleConfirmGrantPermission}
              className="min-h-[48px] bg-[#22A05B] hover:bg-[#1B874B] text-white"
            >
              اعتماد الإذن ✓
            </Button>
          </div>
        }
      >
        <form onSubmit={handleConfirmGrantPermission} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-ink-muted mb-1">
              الموظف
            </label>
            <select
              value={grantEmpId}
              onChange={(e) => setGrantEmpId(e.target.value)}
              className="g-input min-h-[48px]"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} {emp.department ? `(${emp.department})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold text-ink-muted">
              نوع الإذن
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PERMISSION_ACTION_TYPES.map((item) => {
                const active = grantActionType === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setGrantActionType(item.id)}
                    className={`min-h-[48px] px-3 py-2 rounded-[var(--g-radius-btn)] border text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#E8F7EE] border-[#22A05B] text-[#166534]'
                        : 'bg-[#FFFFFF] border-[#E5ECE7] text-ink hover:border-line-strong'
                    }`}
                  >
                    <Icon
                      name={item.icon}
                      size={16}
                      className={active ? 'text-[#22A05B]' : 'text-ink-muted'}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {grantActionType === 'break_start' && (
            <div className="bg-[#E8F7EE]/70 border border-[#E5ECE7] rounded-[var(--g-radius-md)] p-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold text-[#166534]">
                <span>مدة البريك المسموحة</span>
                <span className="num-ltr font-bold">{grantBreakMins} د</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {BREAK_PRESETS.map((mins) => {
                  const active = Number(grantBreakMins) === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setGrantBreakMins(mins)}
                      className={`min-h-[44px] px-3 rounded-[var(--g-radius-btn)] text-xs font-bold border num-ltr transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#22A05B] text-white border-[#22A05B]'
                          : 'bg-[#FFFFFF] text-ink border-[#E5ECE7]'
                      }`}
                    >
                      {mins} د
                    </button>
                  );
                })}
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={grantBreakMins}
                  onChange={(e) => setGrantBreakMins(e.target.value)}
                  dir="ltr"
                  aria-label="مدة البريك المخصصة"
                  className="g-input num-ltr w-20 min-h-[44px] text-center font-bold bg-[#FFFFFF] ms-auto"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-ink-muted mb-1">
              الوقت (اختياري — اتركه فارغاً للوقت الحالي)
            </label>
            <input
              type="time"
              value={grantTimeHHMM}
              onChange={(e) => setGrantTimeHHMM(e.target.value)}
              dir="ltr"
              className="g-input num-ltr min-h-[48px]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-muted mb-1">
              ملاحظة (اختياري)
            </label>
            <input
              type="text"
              value={grantNote}
              onChange={(e) => setGrantNote(e.target.value)}
              placeholder="مثلاً: إذن انصراف مبكر / إذن بريك..."
              maxLength={280}
              className="g-input min-h-[48px]"
            />
          </div>
        </form>
      </BottomSheet>
    </div>
  );
}
