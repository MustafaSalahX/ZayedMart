import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_TIMEZONE,
  getCairoDateKey,
  getPreviousDateKey,
  getZonedParts,
  zonedWallTimeToUtcDate,
} from '@zayed-mart/shared';
import { apiRequest, hasAnyPermission, hasPermission } from '../lib/api.js';
import {
  formatShiftRangeArabic,
  formatTimeArabic,
  openWhatsAppShare,
} from '../lib/exportUtils.js';
import {
  buildHrWhatsAppSummary,
  exportHrAttendanceExcel,
  printHrAttendancePdf,
} from '../lib/payrollExport.js';
import { useThemeArchitecture } from '../lib/themeContext.jsx';
import {
  Badge,
  BottomSheet,
  Button,
  Card,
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
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui/index.js';

const PERIOD_PRESETS = [
  { id: 'current_month', label: 'الشهر الحالي' },
  { id: 'last_month', label: 'الشهر اللي فات' },
  { id: 'last_3m', label: 'آخر 3 شهور' },
  { id: 'last_6m', label: 'آخر 6 شهور' },
  { id: 'custom', label: 'فترة مخصصة' },
];

const ABSENCE_TYPE_OPTIONS = [
  { id: 'unexcused', label: 'غياب بدون إذن', tone: 'danger' },
  { id: 'excused', label: 'إجازة / إذن غياب', tone: 'purple' },
  { id: 'sick', label: 'إجازة مرضية', tone: 'warning' },
  { id: 'emergency', label: 'ظرف طارئ', tone: 'orange' },
];

const ROLL_CALL_STATUS_META = {
  present: { label: 'حاضر', tone: 'success', group: 'attended' },
  late: { label: 'متأخر', tone: 'warning', group: 'attended' },
  on_break: { label: 'في استراحة', tone: 'primary', group: 'attended' },
  checked_out: { label: 'انصرف', tone: 'neutral', group: 'attended' },
  absent_marked: { label: 'غائب (مسجل)', tone: 'danger', group: 'absent' },
  absent_unmarked: { label: 'لم يحضر بعد', tone: 'orange', group: 'absent' },
  excused: { label: 'إجازة بعذر', tone: 'purple', group: 'excused' },
  day_off: { label: 'إجازة أسبوعية', tone: 'neutral', group: 'excused' },
};

const SHIFT_FILTER_ITEMS = [
  { id: 'all', label: 'الكل' },
  { id: '8h', label: '8س' },
  { id: '12h', label: '12س' },
  { id: '24h', label: '24س' },
  { id: 'night', label: 'ليلي' },
];

const DEFAULT_POLICY = {
  late_grace_minutes: 10,
  early_arrival_min_minutes: 5,
  overtime_min_minutes: 15,
  early_leave_min_minutes: 10,
  auto_checkout_grace_minutes: 120,
  max_break_minutes: 30,
  bonus_perfect_attendance_days: 26,
  bonus_max_late_minutes_month: 30,
  overtime_rate_multiplier: 1.5,
  request_timestamp_mode: 'employee_submit',
};

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function shiftMonthKey(monthKey, delta) {
  const [y, m] = String(monthKey || '').split('-').map(Number);
  if (!y || !m) return monthKey;
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getMonthBounds(monthKey, todayKey) {
  if (!/^\d{4}-\d{2}$/.test(String(monthKey || ''))) {
    const t = todayKey || getCairoDateKey();
    return { from: `${t.slice(0, 7)}-01`, to: t };
  }
  const [y, m] = monthKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const monthStart = `${monthKey}-01`;
  const monthEnd = `${monthKey}-${String(lastDay).padStart(2, '0')}`;
  const currentMonth = (todayKey || getCairoDateKey()).slice(0, 7);
  return {
    from: monthStart,
    to: monthKey === currentMonth ? todayKey || monthEnd : monthEnd,
  };
}

function getPresetBounds(presetId, todayKey) {
  const safeToday = todayKey || getCairoDateKey();
  const currentMonth = safeToday.slice(0, 7);
  if (presetId === 'current_month') {
    return { from: `${currentMonth}-01`, to: safeToday, month: currentMonth, label: 'الشهر الحالي' };
  }
  if (presetId === 'last_month') {
    const prevMonth = shiftMonthKey(currentMonth, -1);
    const bounds = getMonthBounds(prevMonth, safeToday);
    return { from: bounds.from, to: bounds.to, month: prevMonth, label: 'الشهر اللي فات' };
  }
  if (presetId === 'last_3m') {
    const startMonth = shiftMonthKey(currentMonth, -2);
    return { from: `${startMonth}-01`, to: safeToday, month: currentMonth, label: 'آخر 3 شهور' };
  }
  if (presetId === 'last_6m') {
    const startMonth = shiftMonthKey(currentMonth, -5);
    return { from: `${startMonth}-01`, to: safeToday, month: currentMonth, label: 'آخر 6 شهور' };
  }
  return { from: `${currentMonth}-01`, to: safeToday, month: currentMonth, label: 'فترة مخصصة' };
}

function resolveShiftModeBadge(emp) {
  const mode = String(emp?.shift_mode || 'standard');
  const hrs = Math.round(Number(emp?.shift_duration_hours || 12));
  if (mode === 'shift_24h' || hrs >= 24) {
    return { label: '24س', tone: 'purple' };
  }
  if (mode === 'night_cross_day') {
    return { label: 'ليلي', tone: 'primary' };
  }
  if (hrs > 0 && hrs <= 9) {
    return { label: '8س', tone: 'success' };
  }
  return { label: `${hrs || 12}س`, tone: 'neutral' };
}

function matchesShiftFilter(emp, filterId) {
  if (!filterId || filterId === 'all') return true;
  const mode = String(emp?.shift_mode || 'standard');
  const hrs = Math.round(Number(emp?.shift_duration_hours || 12));
  if (filterId === '24h') return mode === 'shift_24h' || hrs >= 24;
  if (filterId === 'night') return mode === 'night_cross_day';
  if (filterId === '8h') return hrs > 0 && hrs <= 9 && mode !== 'night_cross_day';
  if (filterId === '12h') {
    return hrs > 9 && hrs < 24 && mode !== 'night_cross_day' && mode !== 'shift_24h';
  }
  return true;
}

function isoToCairoDateTimeLocal(isoString, tz = DEFAULT_TIMEZONE) {
  if (!isoString) return '';
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '';
  const parts = getZonedParts(dt, tz);
  return `${parts.dateKey}T${parts.hhmm}`;
}

function cairoDateTimeLocalToIso(localValue, tz = DEFAULT_TIMEZONE) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(localValue || '').trim());
  if (!match) return '';
  const dt = zonedWallTimeToUtcDate(match[1], match[2], tz);
  return Number.isNaN(dt.getTime()) ? '' : dt.toISOString();
}

export default function HrAttendanceView({
  data,
  authUser,
  permissions = [],
  onInspectEmployee,
  onOpenPersonLog,
  onRefresh,
  onToast,
}) {
  const arch = useThemeArchitecture();
  const role = authUser?.role || '';
  const branchId = data?.activeBranch?.id || authUser?.branch_id || 'main';
  const branchTz = data?.activeBranch?.timezone || DEFAULT_TIMEZONE;
  const storeName = data?.activeBranch?.name || data?.settings?.store_name || 'زايد مارت';
  const branchName = data?.settings?.branch_name || data?.activeBranch?.name || 'الفرع الرئيسي';

  const canHrReview = hasPermission(permissions, role, 'attendance:hr_review');
  const canManagePolicy = hasPermission(permissions, role, 'attendance:policy_manage');
  const canMarkAbsent = hasAnyPermission(permissions, role, [
    'attendance:mark_absent',
    'attendance:hr_review',
    'attendance:write',
  ]);
  const canSweep = hasAnyPermission(permissions, role, [
    'attendance:hr_review',
    'attendance:write',
    'settings:manage',
  ]);

  const todayKey = useMemo(
    () => data?.dateKey || getCairoDateKey(),
    [data?.dateKey]
  );
  const yesterdayKey = useMemo(() => getPreviousDateKey(todayKey), [todayKey]);

  const [activePreset, setActivePreset] = useState('current_month');
  const [monthInput, setMonthInput] = useState(() => todayKey.slice(0, 7));
  const [fromDate, setFromDate] = useState(() => `${todayKey.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(() => todayKey);

  const [viewMode, setViewMode] = useState('summary'); // 'summary' | 'roll_call' | 'review_queue'
  const [expandedEmpIds, setExpandedEmpIds] = useState({});

  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [shiftFilter, setShiftFilter] = useState('all');
  const [bonusOnly, setBonusOnly] = useState(false);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [sweeping, setSweeping] = useState(false);
  const [resolvingShiftId, setResolvingShiftId] = useState('');
  const [exportingExcel, setExportingExcel] = useState(false);

  // Daily Roll-Call state
  const [rollCallDate, setRollCallDate] = useState(() => todayKey);
  const [rollCallFilter, setRollCallFilter] = useState('all');
  const [rollCallData, setRollCallData] = useState(null);
  const [rollCallLoading, setRollCallLoading] = useState(false);
  const [rollCallError, setRollCallError] = useState('');
  const [absentSheetEmp, setAbsentSheetEmp] = useState(null);
  const [absentType, setAbsentType] = useState('unexcused');
  const [absentReason, setAbsentReason] = useState('');
  const [absentSubmitting, setAbsentSubmitting] = useState(false);
  const [cancellingAbsenceId, setCancellingAbsenceId] = useState('');

  // Adjust checkout modal state
  const [adjustShift, setAdjustShift] = useState(null);
  const [adjustCheckoutLocal, setAdjustCheckoutLocal] = useState('');
  const [adjustNote, setAdjustNote] = useState('');

  // Policy modal state
  const [policyOpen, setPolicyOpen] = useState(false);
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [policyForm, setPolicyForm] = useState(DEFAULT_POLICY);

  const activePeriodLabel = useMemo(() => {
    const preset = PERIOD_PRESETS.find((p) => p.id === activePreset);
    return preset ? preset.label : 'فترة مخصصة';
  }, [activePreset]);

  const loadSummary = useCallback(async () => {
    if (!fromDate || !toDate) return;
    if (fromDate > toDate) {
      setErrorMsg('تاريخ البداية يجب أن يكون قبل أو مساوياً لتاريخ النهاية');
      setLoading(false);
      return;
    }

    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams({
        from: fromDate,
        to: toDate,
        branch_id: branchId,
      });
      const res = await apiRequest(`/api/hr/attendance-summary?${params.toString()}`, 'GET');
      if (res?.ok) {
        setSummary(res);
      } else {
        setErrorMsg(res?.error || 'تعذر تحميل بيانات الحضور');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'تعذر تحميل بيانات الموارد البشرية');
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, branchId]);

  const loadRollCall = useCallback(async () => {
    if (!rollCallDate) return;
    setRollCallLoading(true);
    setRollCallError('');
    try {
      const params = new URLSearchParams({
        date: rollCallDate,
        branchId,
      });
      const res = await apiRequest(`/api/hr/roll-call?${params.toString()}`, 'GET');
      if (res?.ok) {
        setRollCallData(res);
      } else {
        setRollCallError(res?.error || 'تعذر تحميل كشف حصر اليوم');
      }
    } catch (err) {
      setRollCallError(err?.message || 'تعذر تحميل كشف حصر اليوم');
    } finally {
      setRollCallLoading(false);
    }
  }, [rollCallDate, branchId]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (viewMode === 'roll_call') {
      loadRollCall();
    }
  }, [viewMode, loadRollCall]);

  useEffect(() => {
    const handleStoreRefresh = () => {
      loadSummary();
      if (viewMode === 'roll_call') {
        loadRollCall();
      }
    };
    window.addEventListener('zayed:store-changed', handleStoreRefresh);
    window.addEventListener('zayed:attendance-requests-updated', handleStoreRefresh);
    return () => {
      window.removeEventListener('zayed:store-changed', handleStoreRefresh);
      window.removeEventListener('zayed:attendance-requests-updated', handleStoreRefresh);
    };
  }, [loadSummary, loadRollCall, viewMode]);

  function applyPeriodPreset(presetId) {
    setActivePreset(presetId);
    if (presetId === 'custom') return;
    const bounds = getPresetBounds(presetId, todayKey);
    setFromDate(bounds.from);
    setToDate(bounds.to);
    setMonthInput(bounds.month);
    if (viewMode === 'roll_call') {
      setViewMode('summary');
    }
  }

  function handleMonthChange(nextMonth) {
    setActivePreset('custom');
    setMonthInput(nextMonth);
    if (/^\d{4}-\d{2}$/.test(nextMonth)) {
      const bounds = getMonthBounds(nextMonth, todayKey);
      setFromDate(bounds.from);
      setToDate(bounds.to);
    }
  }

  function toggleExpandEmployee(empId) {
    setExpandedEmpIds((prev) => ({
      ...prev,
      [empId]: !prev[empId],
    }));
  }

  async function handleSubmitMarkAbsent(e) {
    e?.preventDefault?.();
    if (!canMarkAbsent || !absentSheetEmp?.id || absentSubmitting) return;
    setAbsentSubmitting(true);
    try {
      await apiRequest('/api/attendance/mark-absent', 'POST', {
        employee_id: absentSheetEmp.id,
        date_key: rollCallDate,
        absence_type: absentType,
        reason: absentReason.trim(),
        branch_id: branchId,
      });
      onToast?.(`تم تسجيل غياب ${absentSheetEmp.name} ليوم ${rollCallDate}`);
      setAbsentSheetEmp(null);
      setAbsentReason('');
      setAbsentType('unexcused');
      await Promise.all([loadRollCall(), loadSummary()]);
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تسجيل الغياب', 'error');
    } finally {
      setAbsentSubmitting(false);
    }
  }

  async function handleCancelAbsence(absenceId, empName) {
    if (!canMarkAbsent || !absenceId || cancellingAbsenceId) return;
    setCancellingAbsenceId(absenceId);
    try {
      await apiRequest(`/api/attendance/mark-absent/${encodeURIComponent(absenceId)}`, 'DELETE');
      onToast?.(`تم إلغاء الغياب المسجل لـ ${empName || 'الموظف'}`);
      await Promise.all([loadRollCall(), loadSummary()]);
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إلغاء الغياب', 'error');
    } finally {
      setCancellingAbsenceId('');
    }
  }

  const allEmployees = useMemo(
    () => (Array.isArray(summary?.employees) ? summary.employees : []),
    [summary?.employees]
  );

  const allReviewQueue = useMemo(
    () => (Array.isArray(summary?.autoCloseReviewQueue) ? summary.autoCloseReviewQueue : []),
    [summary?.autoCloseReviewQueue]
  );

  const departmentItems = useMemo(() => {
    const counts = new Map();
    for (const emp of allEmployees) {
      const dept = String(emp.department || '').trim();
      if (!dept) continue;
      counts.set(dept, (counts.get(dept) || 0) + 1);
    }
    return [
      { id: 'all', label: 'كل الأقسام', count: allEmployees.length },
      ...Array.from(counts.entries()).map(([dept, count]) => ({
        id: dept,
        label: dept,
        count,
      })),
    ];
  }, [allEmployees]);

  const shiftFilterItemsWithCounts = useMemo(() => {
    const basePool =
      departmentFilter === 'all'
        ? allEmployees
        : allEmployees.filter((e) => String(e.department || '').trim() === departmentFilter);
    return SHIFT_FILTER_ITEMS.map((item) => ({
      ...item,
      count: basePool.filter((e) => matchesShiftFilter(e, item.id)).length,
    }));
  }, [allEmployees, departmentFilter]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allEmployees.filter((emp) => {
      if (
        departmentFilter !== 'all' &&
        String(emp.department || '').trim() !== departmentFilter
      ) {
        return false;
      }
      if (!matchesShiftFilter(emp, shiftFilter)) {
        return false;
      }
      if (bonusOnly && !emp.bonusEligible) {
        return false;
      }
      if (
        reviewOnly &&
        Number(emp.pendingReviewCount || 0) === 0 &&
        Number(emp.autoClosedCount || 0) === 0
      ) {
        return false;
      }
      if (q) {
        const hay = `${emp.name || ''} ${emp.emp_code || ''} ${emp.department || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allEmployees, departmentFilter, shiftFilter, bonusOnly, reviewOnly, searchQuery]);

  const filteredReviewQueue = useMemo(() => {
    if (departmentFilter === 'all' && shiftFilter === 'all' && !searchQuery.trim()) {
      return allReviewQueue;
    }
    const visibleEmpIds = new Set(filteredEmployees.map((e) => String(e.id)));
    return allReviewQueue.filter((item) => visibleEmpIds.has(String(item.employee_id || '')));
  }, [allReviewQueue, filteredEmployees, departmentFilter, shiftFilter, searchQuery]);

  const rollCallBaseRows = useMemo(() => {
    const raw = Array.isArray(rollCallData?.rows) ? rollCallData.rows : [];
    const q = searchQuery.trim().toLowerCase();
    return raw.filter((row) => {
      if (
        departmentFilter !== 'all' &&
        String(row.department || '').trim() !== departmentFilter
      ) {
        return false;
      }
      if (q) {
        const hay = `${row.name || ''} ${row.emp_code || ''} ${row.department || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rollCallData?.rows, departmentFilter, searchQuery]);

  const rollCallCounts = useMemo(() => {
    let attended = 0;
    let absent = 0;
    let excused = 0;
    for (const r of rollCallBaseRows) {
      const grp = ROLL_CALL_STATUS_META[r.status]?.group || 'absent';
      if (grp === 'attended') attended += 1;
      else if (grp === 'excused') excused += 1;
      else absent += 1;
    }
    return {
      total: rollCallBaseRows.length,
      attended,
      absent,
      excused,
    };
  }, [rollCallBaseRows]);

  const filteredRollCallRows = useMemo(() => {
    if (rollCallFilter === 'all') return rollCallBaseRows;
    return rollCallBaseRows.filter((r) => {
      const grp = ROLL_CALL_STATUS_META[r.status]?.group || 'absent';
      return grp === rollCallFilter;
    });
  }, [rollCallBaseRows, rollCallFilter]);

  const showNewMonthHint = useMemo(() => {
    if (loading || errorMsg || activePreset !== 'current_month') return false;
    if (summary?.periodSummary?.isNewMonthEmptyHint) return true;
    const dayOfMonth = Number(todayKey.slice(8, 10) || '1');
    return (
      dayOfMonth <= 5 &&
      allEmployees.length > 0 &&
      Number(summary?.kpis?.totalWorkedHours || 0) === 0
    );
  }, [loading, errorMsg, activePreset, summary, todayKey, allEmployees.length]);

  const computedKpis = useMemo(() => {
    const isUnfiltered =
      departmentFilter === 'all' &&
      shiftFilter === 'all' &&
      !bonusOnly &&
      !reviewOnly &&
      !searchQuery.trim();
    if (isUnfiltered && summary?.kpis) {
      return summary.kpis;
    }
    let workedHours = 0;
    let overtimeHours = 0;
    let lateMinutes = 0;
    let bonusCount = 0;
    let absentDays = 0;
    let excusedDays = 0;
    let scoreSum = 0;
    let evalCount = 0;

    for (const emp of filteredEmployees) {
      workedHours += Number(emp.totalNetHours || 0);
      overtimeHours += Number(emp.totalOvertimeHours || 0);
      lateMinutes += Number(emp.totalLateMinutes || 0);
      absentDays += Number(emp.daysAbsent || 0);
      excusedDays += Number(emp.daysExcusedAbsence || 0);
      if (emp.bonusEligible) bonusCount += 1;
      if (Number(emp.daysPresent || 0) + Number(emp.daysAbsent || 0) > 0) {
        scoreSum += Number(emp.punctualityScore ?? 100);
        evalCount += 1;
      }
    }

    return {
      complianceRate: evalCount > 0 ? Math.round(scoreSum / evalCount) : 100,
      totalWorkedHours: round2(workedHours),
      totalOvertimeHours: round2(overtimeHours),
      pendingAutoClosedCount: filteredReviewQueue.length,
      totalLateMinutes: lateMinutes,
      bonusEligibleCount: bonusCount,
      totalAbsentDays: absentDays,
      totalExcusedDays: excusedDays,
    };
  }, [
    summary?.kpis,
    filteredEmployees,
    filteredReviewQueue.length,
    departmentFilter,
    shiftFilter,
    bonusOnly,
    reviewOnly,
    searchQuery,
  ]);

  async function handleSweepAutoCheckout() {
    if (!canSweep || sweeping) return;
    setSweeping(true);
    try {
      const res = await apiRequest('/api/attendance/sweep-auto-checkout', 'POST', {
        branch_id: branchId,
      });
      const count = Number(res?.closedCount || 0);
      onToast?.(
        count > 0
          ? `تم فحص وإغلاق ${count} وردية منتهية تلقائياً`
          : 'لا توجد ورديات منتهية تحتاج إغلاقاً الآن',
        'success'
      );
      await loadSummary();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر فحص الورديات المنتهية', 'error');
    } finally {
      setSweeping(false);
    }
  }

  async function handleConfirmAutoClose(shift) {
    if (!canHrReview || !shift?.id || resolvingShiftId) return;
    setResolvingShiftId(shift.id);
    try {
      await apiRequest(
        `/api/hr/shifts/${encodeURIComponent(shift.id)}/resolve-review`,
        'POST',
        { action: 'confirm_auto' }
      );
      onToast?.(`تم تأكيد الإغلاق التلقائي لـ ${shift.employee_name || 'الموظف'}`);
      await loadSummary();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تأكيد الإغلاق', 'error');
    } finally {
      setResolvingShiftId('');
    }
  }

  function openAdjustModal(shift) {
    setAdjustShift(shift);
    const defaultLocal = isoToCairoDateTimeLocal(
      shift?.check_out_at || shift?.scheduled_end || shift?.check_in_at,
      branchTz
    );
    setAdjustCheckoutLocal(defaultLocal);
    setAdjustNote(shift?.hr_review_note || '');
  }

  async function handleSubmitAdjustCheckout(e) {
    e.preventDefault();
    if (!canHrReview || !adjustShift?.id || resolvingShiftId) return;
    const isoOut = cairoDateTimeLocalToIso(adjustCheckoutLocal, branchTz);
    if (!isoOut) {
      onToast?.('يرجى إدخال وقت انصراف صحيح', 'error');
      return;
    }
    setResolvingShiftId(adjustShift.id);
    try {
      await apiRequest(
        `/api/hr/shifts/${encodeURIComponent(adjustShift.id)}/resolve-review`,
        'POST',
        {
          action: 'adjust_checkout',
          check_out_at: isoOut,
          hr_review_note: adjustNote.trim(),
        }
      );
      onToast?.(`تم تعديل وقت الانصراف لـ ${adjustShift.employee_name || 'الموظف'}`);
      setAdjustShift(null);
      await loadSummary();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر تعديل وقت الانصراف', 'error');
    } finally {
      setResolvingShiftId('');
    }
  }

  async function openPolicyModal() {
    if (!canManagePolicy) return;
    setPolicyOpen(true);
    setPolicyLoading(true);
    try {
      const res = await apiRequest(
        `/api/hr/policy?branch_id=${encodeURIComponent(branchId)}`,
        'GET'
      );
      if (res?.policy) {
        setPolicyForm({ ...DEFAULT_POLICY, ...res.policy });
      } else if (summary?.policy) {
        setPolicyForm({ ...DEFAULT_POLICY, ...summary.policy });
      }
    } catch {
      if (summary?.policy) {
        setPolicyForm({ ...DEFAULT_POLICY, ...summary.policy });
      }
    } finally {
      setPolicyLoading(false);
    }
  }

  async function handleSavePolicy(e) {
    e.preventDefault();
    if (!canManagePolicy || policySaving) return;
    setPolicySaving(true);
    try {
      await apiRequest('/api/hr/policy', 'PUT', {
        branch_id: branchId,
        late_grace_minutes: Number(policyForm.late_grace_minutes),
        early_arrival_min_minutes: Number(policyForm.early_arrival_min_minutes),
        overtime_min_minutes: Number(policyForm.overtime_min_minutes),
        early_leave_min_minutes: Number(policyForm.early_leave_min_minutes),
        auto_checkout_grace_minutes: Number(policyForm.auto_checkout_grace_minutes),
        max_break_minutes: Number(policyForm.max_break_minutes),
        bonus_perfect_attendance_days: Number(policyForm.bonus_perfect_attendance_days),
        bonus_max_late_minutes_month: Number(policyForm.bonus_max_late_minutes_month),
        overtime_rate_multiplier: Number(policyForm.overtime_rate_multiplier),
        request_timestamp_mode: policyForm.request_timestamp_mode,
      });
      onToast?.('تم حفظ سياسة الحضور والبونص بنجاح');
      setPolicyOpen(false);
      await loadSummary();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ السياسة', 'error');
    } finally {
      setPolicySaving(false);
    }
  }

  async function handleExportExcel() {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      await exportHrAttendanceExcel(filteredEmployees, {
        from: fromDate,
        to: toDate,
        periodLabel: activePeriodLabel,
        storeName,
        branchName,
        kpis: computedKpis,
      });
      onToast?.('تم تصدير تقرير الحضور بصيغة Excel');
    } catch (err) {
      onToast?.(err?.message || 'تعذر تصدير ملف Excel', 'error');
    } finally {
      setExportingExcel(false);
    }
  }

  function handlePrintPdf() {
    printHrAttendancePdf(filteredEmployees, {
      from: fromDate,
      to: toDate,
      periodLabel: activePeriodLabel,
      storeName,
      branchName,
      kpis: computedKpis,
    });
  }

  function handleShareWhatsApp() {
    const text = buildHrWhatsAppSummary(
      {
        from: fromDate,
        to: toDate,
        periodLabel: activePeriodLabel,
        kpis: computedKpis,
        employees: filteredEmployees,
      },
      {
        storeName,
        branchName,
        from: fromDate,
        to: toDate,
        periodLabel: activePeriodLabel,
      }
    );
    openWhatsAppShare(text);
  }

  const totalExcusedSum = useMemo(
    () =>
      computedKpis.totalExcusedDays ??
      filteredEmployees.reduce((acc, e) => acc + Number(e.daysExcusedAbsence || 0), 0),
    [computedKpis.totalExcusedDays, filteredEmployees]
  );

  return (
    <div className={arch.surfaces.sectionGapClass}>
      {/* Page Header & Primary Actions */}
      <SectionHeader
        title="إدارة الموارد البشرية والالتزام"
        subtitle={`تحليل الدوام والانضباط وحصر اليوم (${activePeriodLabel}: ${fromDate} إلى ${toDate})`}
        actions={
          <div className="flex items-center gap-1.5 flex-wrap">
            {canManagePolicy && (
              <Button variant="secondary" size="sm" icon="tune" onClick={openPolicyModal}>
                سياسة الحضور والبونص
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon="table_view"
              loading={exportingExcel}
              onClick={handleExportExcel}
            >
              Excel
            </Button>
            <Button variant="secondary" size="sm" icon="print" onClick={handlePrintPdf}>
              طباعة / PDF
            </Button>
            <Button variant="whatsapp" size="sm" icon="send" onClick={handleShareWhatsApp}>
              واتساب
            </Button>
          </div>
        }
      />

      {/* 1-Tap Period Preset Bar + Search + Filters */}
      <Card padding="md" className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            {PERIOD_PRESETS.map((preset) => {
              const active = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPeriodPreset(preset.id)}
                  aria-pressed={active}
                  className={`min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                    active
                      ? 'bg-primary-solid text-on-primary border-transparent'
                      : 'bg-surface text-ink-muted border-line hover:text-ink hover:border-line-strong'
                  }`}
                >
                  <Icon
                    name={preset.id === 'custom' ? 'tune' : 'calendar_month'}
                    size={15}
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <span className="px-2.5 py-1 rounded-full bg-surface-tint border border-line text-ink font-semibold num-ltr">
              {fromDate} — {toDate}
            </span>
          </div>
        </div>

        {activePreset === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-line-subtle items-end">
            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-muted" htmlFor="hr-month-picker">
                الشهر
              </label>
              <input
                id="hr-month-picker"
                type="month"
                value={monthInput}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="g-input num-ltr"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-muted" htmlFor="hr-from-date">
                من تاريخ
              </label>
              <input
                id="hr-from-date"
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setActivePreset('custom');
                  setFromDate(e.target.value);
                }}
                className="g-input num-ltr"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium text-ink-muted" htmlFor="hr-to-date">
                إلى تاريخ
              </label>
              <input
                id="hr-to-date"
                type="date"
                value={toDate}
                onChange={(e) => {
                  setActivePreset('custom');
                  setToDate(e.target.value);
                }}
                className="g-input num-ltr"
              />
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-1 border-t border-line-subtle">
          <div className="flex-1 min-w-0">
            <SearchFilterBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="بحث باسم الموظف أو الكود أو القسم..."
              rightSlot={
                <Button
                  variant="ghost"
                  size="icon"
                  icon="refresh"
                  aria-label="تحديث البيانات"
                  onClick={() => {
                    loadSummary();
                    if (viewMode === 'roll_call') loadRollCall();
                  }}
                  loading={loading || rollCallLoading}
                />
              }
            />
          </div>

          <SegmentedControl
            value={viewMode}
            onChange={setViewMode}
            ariaLabel="عرض الموارد البشرية"
            fullWidthOnMobile
            options={[
              { id: 'summary', label: 'ملخص الفترة', icon: 'bar_chart' },
              { id: 'roll_call', label: 'حصر اليوم', icon: 'how_to_reg' },
              {
                id: 'review_queue',
                label:
                  filteredReviewQueue.length > 0
                    ? `مراجعة الإغلاق (${filteredReviewQueue.length})`
                    : 'مراجعة الإغلاق',
                icon: 'warning',
              },
            ]}
          />
        </div>

        {/* Department FilterChipRail */}
        {departmentItems.length > 1 && (
          <FilterChipRail
            items={departmentItems}
            activeId={departmentFilter}
            onSelect={setDepartmentFilter}
          />
        )}

        {/* Shift Mode + Quick Filters (shown in summary mode) */}
        {viewMode === 'summary' && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 border-t border-line-subtle">
            <FilterChipRail
              items={shiftFilterItemsWithCounts}
              activeId={shiftFilter}
              onSelect={setShiftFilter}
            />

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setBonusOnly((v) => !v)}
                aria-pressed={bonusOnly}
                className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  bonusOnly
                    ? 'bg-primary-container text-on-primary-container border-[var(--g-primary)]'
                    : 'bg-surface text-ink-muted border-line hover:text-ink'
                }`}
              >
                <Icon name="star" size={14} filled={bonusOnly} />
                <span>مستحقي البونص فقط</span>
              </button>

              <button
                type="button"
                onClick={() => setReviewOnly((v) => !v)}
                aria-pressed={reviewOnly}
                className={`min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  reviewOnly
                    ? 'bg-[var(--g-orange-bg)] text-[var(--g-orange-text)] border-[var(--g-orange-border)]'
                    : 'bg-surface text-ink-muted border-line hover:text-ink'
                }`}
              >
                <Icon name="warning" size={14} filled={reviewOnly} />
                <span>تحتاج مراجعة الإغلاق التلقائي</span>
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* Smart New-Month Hint Banner */}
      {showNewMonthHint && (
        <div className="bg-surface-tint border border-line rounded-[var(--g-radius-card)] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
              <Icon name="calendar_month" size={20} />
            </div>
            <p className="text-xs sm:text-sm font-semibold text-ink leading-relaxed m-0">
              بدأ شهر جديد — يمكنك استعراض حصر الشهر الماضي أو آخر 6 شهور بضغطة واحدة
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <Button
              variant="primary"
              size="sm"
              icon="calendar_today"
              onClick={() => applyPeriodPreset('last_month')}
            >
              عرض الشهر اللي فات
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon="bar_chart"
              onClick={() => applyPeriodPreset('last_6m')}
            >
              آخر 6 شهور
            </Button>
          </div>
        </div>
      )}

      {/* VIEW MODE 1: SUMMARY (MONTHLY / MULTI-MONTH MATRIX) */}
      {viewMode === 'summary' && (
        <>
          {/* 5 KPI StatCards */}
          {loading && !summary ? (
            <SkeletonKpiStrip count={5} />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
              <StatCard
                label="نسبة الالتزام"
                value={`${computedKpis.complianceRate ?? 100}%`}
                sublabel="متوسط الانضباط العام"
                tone="success"
              />
              <StatCard
                label="إجمالي ساعات العمل"
                value={`${computedKpis.totalWorkedHours ?? 0} س`}
                sublabel={`موظفون: ${filteredEmployees.length}`}
                tone="primary"
              />
              <StatCard
                label="ساعات الإضافي والبونص"
                value={`${computedKpis.totalOvertimeHours ?? 0} س`}
                sublabel={`مستحقو البونص: ${computedKpis.bonusEligibleCount ?? 0}`}
                tone="success"
                onClick={() => setBonusOnly((v) => !v)}
                active={bonusOnly}
              />
              <StatCard
                label="تنبيهات الإغلاق التلقائي"
                value={computedKpis.pendingAutoClosedCount ?? 0}
                sublabel="ورديات بانتظار المراجعة"
                tone={(computedKpis.pendingAutoClosedCount ?? 0) > 0 ? 'warning' : 'neutral'}
                onClick={() => setViewMode('review_queue')}
              />
              <StatCard
                label="التأخير والغياب"
                value={`${computedKpis.totalLateMinutes ?? 0} د`}
                sublabel={`غياب: ${computedKpis.totalAbsentDays ?? 0} · بعذر: ${totalExcusedSum}`}
                tone={
                  (computedKpis.totalLateMinutes ?? 0) > 0 || (computedKpis.totalAbsentDays ?? 0) > 0
                    ? 'danger'
                    : 'neutral'
                }
              />
            </div>
          )}

          {errorMsg && (
            <Card padding="md" className="border-[var(--g-red-border)] bg-danger-bg">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-danger">
                  <Icon name="error" size={18} />
                  <span>{errorMsg}</span>
                </div>
                <Button variant="secondary" size="sm" icon="refresh" onClick={loadSummary}>
                  إعادة المحاولة
                </Button>
              </div>
            </Card>
          )}

          {filteredReviewQueue.length > 0 && (
            <Card
              padding="sm"
              className="bg-[var(--g-orange-bg)] border-[var(--g-orange-border)]"
            >
              <div className="flex items-center justify-between gap-2.5 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--g-orange-text)]">
                  <Icon name="warning" size={18} />
                  <span>
                    يوجد <span className="num-ltr">{filteredReviewQueue.length}</span> وردية مغلقة
                    تلقائياً بانتظار مراجعة الموارد البشرية
                  </span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="edit"
                  onClick={() => setViewMode('review_queue')}
                >
                  فتح قائمة المراجعة
                </Button>
              </div>
            </Card>
          )}

          {/* Employee Attendance Matrix */}
          <section className="space-y-2.5">
            <SectionHeader
              title="مصفوفة حضور والتزام الموظفين"
              count={filteredEmployees.length}
              subtitle="اضغط على أي موظف لعرض الملف والتقويم التفصيلي"
            />

            {loading && !summary ? (
              <SkeletonList count={6} />
            ) : filteredEmployees.length === 0 ? (
              <EmptyState
                icon="person"
                title="لا يوجد موظفون مطابقون للفلاتر المحددة"
                description="جرّب تغيير نطاق التاريخ أو إزالة أحد الفلاتر السريعة"
              />
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>الموظف</TableHead>
                        <TableHead>الشفت</TableHead>
                        <TableHead>حضور / تأخير / غياب / بعذر</TableHead>
                        <TableHead>صافي الساعات</TableHead>
                        <TableHead>الإضافي</TableHead>
                        <TableHead>التأخير</TableHead>
                        <TableHead>الالتزام والبونص</TableHead>
                        <TableHead>التفاصيل والسجل</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredEmployees.map((emp) => {
                        const shiftBadge = resolveShiftModeBadge(emp);
                        const breakdown = Array.isArray(emp.monthlyBreakdown)
                          ? emp.monthlyBreakdown
                          : [];
                        const hasBreakdown = breakdown.length > 1;
                        const isExpanded = Boolean(expandedEmpIds[emp.id]);

                        return (
                          <React.Fragment key={emp.id}>
                            <TableRow
                              onClick={() => onInspectEmployee?.(emp.id)}
                              className="cursor-pointer"
                            >
                              <TableCell>
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <RoleAvatar
                                    src={emp.avatar_url}
                                    name={emp.name}
                                    color={emp.avatar_color}
                                    preset={emp.avatar_preset}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold text-ink truncate">
                                      {emp.name}
                                    </div>
                                    <div className="text-xs text-ink-muted truncate">
                                      {emp.department || '—'}
                                      {emp.emp_code ? (
                                        <span className="num-ltr ms-1.5">· {emp.emp_code}</span>
                                      ) : null}
                                    </div>
                                  </div>
                                </div>
                              </TableCell>

                              <TableCell>
                                <div className="flex flex-col items-start gap-1">
                                  <Badge tone={shiftBadge.tone} numeric>
                                    {shiftBadge.label}
                                  </Badge>
                                  <span className="text-[11px] text-ink-muted num-ltr">
                                    {formatShiftRangeArabic(
                                      emp.shift_start || '08:00',
                                      emp.shift_end || '20:00'
                                    )}
                                  </span>
                                </div>
                              </TableCell>

                              <TableCell>
                                <div className="flex items-center gap-1.5 text-xs num-ltr flex-wrap">
                                  <span className="font-semibold text-success" title="أيام الحضور">
                                    {emp.daysPresent ?? 0}
                                  </span>
                                  <span className="text-ink-muted">/</span>
                                  <span
                                    className={
                                      Number(emp.daysLate || 0) > 0
                                        ? 'font-semibold text-warning'
                                        : 'text-ink-muted'
                                    }
                                    title="أيام التأخير"
                                  >
                                    {emp.daysLate ?? 0}
                                  </span>
                                  <span className="text-ink-muted">/</span>
                                  <span
                                    className={
                                      Number(emp.daysAbsent || 0) > 0
                                        ? 'font-semibold text-danger'
                                        : 'text-ink-muted'
                                    }
                                    title="أيام الغياب"
                                  >
                                    {emp.daysAbsent ?? 0}
                                  </span>
                                  <span className="text-ink-muted">/</span>
                                  <span
                                    className={
                                      Number(emp.daysExcusedAbsence || 0) > 0
                                        ? 'font-semibold text-purple'
                                        : 'text-ink-muted'
                                    }
                                    title="غياب بعذر"
                                  >
                                    {emp.daysExcusedAbsence ?? 0}
                                  </span>
                                </div>
                                {(Number(emp.countedShiftDays ?? emp.daysPresent ?? 0) !==
                                  Number(emp.daysPresent ?? 0) ||
                                  Number(emp.extraShiftsCount || 0) > 0) && (
                                  <div className="text-[11px] text-ink-muted num-ltr mt-0.5 flex items-center gap-1.5 flex-wrap">
                                    <span>({emp.countedShiftDays ?? emp.daysPresent ?? 0} وردية)</span>
                                    {Number(emp.extraShiftsCount || 0) > 0 && (
                                      <span className="text-warning font-semibold">
                                        +{emp.extraShiftsCount} إضافي
                                      </span>
                                    )}
                                  </div>
                                )}
                              </TableCell>

                              <TableCell className="num-ltr font-semibold text-ink">
                                {round2(emp.totalNetHours || 0)} س
                              </TableCell>

                              <TableCell className="num-ltr font-semibold text-success">
                                {round2(emp.totalOvertimeHours || 0)} س
                              </TableCell>

                              <TableCell>
                                <span
                                  className={`num-ltr text-xs font-semibold ${
                                    Number(emp.totalLateMinutes || 0) > 0
                                      ? 'text-danger'
                                      : 'text-ink-muted'
                                  }`}
                                >
                                  {emp.totalLateMinutes ?? 0} د
                                </span>
                              </TableCell>

                              <TableCell>
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="num-ltr text-xs font-bold text-ink">
                                    {emp.punctualityScore ?? 100}%
                                  </span>
                                  {emp.bonusEligible && (
                                    <Badge tone="primary" icon="star" iconFilled>
                                      مستحق بونص
                                    </Badge>
                                  )}
                                  {Number(emp.pendingReviewCount || 0) > 0 && (
                                    <Badge tone="orange" numeric>
                                      مراجعة {emp.pendingReviewCount}
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>

                              <TableCell>
                                <div
                                  className="flex items-center gap-1"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {hasBreakdown && (
                                    <Button
                                      variant={isExpanded ? 'tonal' : 'secondary'}
                                      size="sm"
                                      icon={isExpanded ? 'expand_less' : 'expand_more'}
                                      onClick={() => toggleExpandEmployee(emp.id)}
                                    >
                                      <span className="num-ltr">{breakdown.length}</span> شهور
                                    </Button>
                                  )}
                                  {onOpenPersonLog && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      icon="history"
                                      onClick={() => onOpenPersonLog(emp.id, emp.name)}
                                    >
                                      السجل
                                    </Button>
                                  )}
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    icon="chevron_left"
                                    aria-label={`عرض ملف ${emp.name}`}
                                    className="ltr:rotate-180"
                                    onClick={() => onInspectEmployee?.(emp.id)}
                                  />
                                </div>
                              </TableCell>
                            </TableRow>

                            {hasBreakdown && isExpanded && (
                              <TableRow className="bg-surface-tint hover:bg-surface-tint">
                                <TableCell colSpan={8} className="p-3">
                                  <div className="space-y-2">
                                    <div className="flex items-center justify-between text-xs font-bold text-ink">
                                      <span>
                                        تفصيل الـ <span className="num-ltr">{breakdown.length}</span>{' '}
                                        شهور بالشهر — {emp.name}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2">
                                      {breakdown.map((m) => {
                                        const mNetHours =
                                          m.totalNetHours !== undefined
                                            ? round2(m.totalNetHours)
                                            : round2(Number(m.totalNetMinutes || 0) / 60);
                                        return (
                                          <div
                                            key={m.monthKey}
                                            className="rounded-[var(--g-radius-md)] bg-surface border border-line p-2.5 space-y-1.5"
                                          >
                                            <div className="flex items-center justify-between gap-1">
                                              <span className="text-xs font-bold text-ink truncate">
                                                {m.labelAr || m.monthKey}
                                              </span>
                                              <span className="text-[11px] font-bold text-primary num-ltr">
                                                {m.punctualityScore ?? 100}%
                                              </span>
                                            </div>
                                            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-ink-muted">
                                              <span>
                                                حضور:{' '}
                                                <strong className="text-success num-ltr">
                                                  {m.daysPresent ?? 0}
                                                </strong>
                                              </span>
                                              <span>
                                                غياب:{' '}
                                                <strong className="text-danger num-ltr">
                                                  {m.daysAbsent ?? 0}
                                                </strong>
                                              </span>
                                              <span>
                                                بعذر:{' '}
                                                <strong className="text-purple num-ltr">
                                                  {m.daysExcusedAbsence ?? 0}
                                                </strong>
                                              </span>
                                              <span>
                                                ساعات:{' '}
                                                <strong className="text-ink num-ltr">
                                                  {mNetHours} س
                                                </strong>
                                              </span>
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  </div>
                                </TableCell>
                              </TableRow>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                {/* Mobile Cards */}
                <div className="grid grid-cols-1 gap-2.5 md:hidden">
                  {filteredEmployees.map((emp) => {
                    const shiftBadge = resolveShiftModeBadge(emp);
                    const breakdown = Array.isArray(emp.monthlyBreakdown)
                      ? emp.monthlyBreakdown
                      : [];
                    const hasBreakdown = breakdown.length > 1;
                    const isExpanded = Boolean(expandedEmpIds[emp.id]);

                    return (
                      <Card
                        key={emp.id}
                        interactive
                        padding="md"
                        onClick={() => onInspectEmployee?.(emp.id)}
                        className="space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <RoleAvatar
                              src={emp.avatar_url}
                              name={emp.name}
                              color={emp.avatar_color}
                              preset={emp.avatar_preset}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-ink truncate">
                                {emp.name}
                              </div>
                              <div className="text-xs text-ink-muted truncate">
                                {emp.department || '—'}
                                {emp.emp_code ? (
                                  <span className="num-ltr ms-1.5">· {emp.emp_code}</span>
                                ) : null}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
                            <Badge tone={shiftBadge.tone} numeric>
                              {shiftBadge.label}
                            </Badge>
                            {emp.bonusEligible && (
                              <Badge tone="primary" icon="star" iconFilled>
                                مستحق بونص
                              </Badge>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-2 pt-2 border-t border-line-subtle text-center">
                          <div>
                            <div className="text-[11px] text-ink-muted">حضور / غياب</div>
                            <div className="text-xs font-bold text-ink num-ltr mt-0.5">
                              {emp.daysPresent ?? 0} / {emp.daysAbsent ?? 0}
                            </div>
                            {(Number(emp.countedShiftDays ?? emp.daysPresent ?? 0) !==
                              Number(emp.daysPresent ?? 0) ||
                              Number(emp.extraShiftsCount || 0) > 0) && (
                              <div className="text-[10px] text-success font-semibold num-ltr">
                                {emp.countedShiftDays ?? emp.daysPresent ?? 0} وردية
                                {Number(emp.extraShiftsCount || 0) > 0
                                  ? ` · +${emp.extraShiftsCount} إضافي`
                                  : ''}
                              </div>
                            )}
                          </div>
                          <div>
                            <div className="text-[11px] text-ink-muted">بعذر / تأخير</div>
                            <div className="text-xs font-bold text-ink num-ltr mt-0.5">
                              {emp.daysExcusedAbsence ?? 0} / {emp.daysLate ?? 0}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-ink-muted">ساعات / إضافي</div>
                            <div className="text-xs font-bold text-success num-ltr mt-0.5">
                              {round2(emp.totalNetHours || 0)} / {round2(emp.totalOvertimeHours || 0)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-ink-muted">الالتزام</div>
                            <div className="text-xs font-bold text-ink num-ltr mt-0.5">
                              {emp.punctualityScore ?? 100}%
                            </div>
                          </div>
                        </div>

                        <div
                          className="flex items-center justify-between gap-2 pt-1 text-[11px] text-ink-muted flex-wrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span>
                            تأخير:{' '}
                            <strong
                              className={`num-ltr ${
                                Number(emp.totalLateMinutes || 0) > 0 ? 'text-danger' : 'text-ink'
                              }`}
                            >
                              {emp.totalLateMinutes ?? 0} د
                            </strong>
                          </span>
                          <div className="flex items-center gap-1 flex-wrap">
                            {hasBreakdown && (
                              <Button
                                variant={isExpanded ? 'tonal' : 'secondary'}
                                size="sm"
                                icon={isExpanded ? 'expand_less' : 'expand_more'}
                                onClick={() => toggleExpandEmployee(emp.id)}
                              >
                                تفصيل الـ <span className="num-ltr">{breakdown.length}</span> شهور
                              </Button>
                            )}
                            {onOpenPersonLog && (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon="history"
                                onClick={() => onOpenPersonLog(emp.id, emp.name)}
                              >
                                السجل
                              </Button>
                            )}
                          </div>
                        </div>

                        {hasBreakdown && isExpanded && (
                          <div
                            className="pt-2.5 border-t border-line-subtle space-y-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="text-xs font-bold text-ink">
                              التفصيل الشهري بالشهر:
                            </div>
                            <div className="space-y-1.5">
                              {breakdown.map((m) => {
                                const mNetHours =
                                  m.totalNetHours !== undefined
                                    ? round2(m.totalNetHours)
                                    : round2(Number(m.totalNetMinutes || 0) / 60);
                                return (
                                  <div
                                    key={m.monthKey}
                                    className="rounded-[var(--g-radius-md)] bg-surface-tint border border-line px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <div className="font-bold text-ink truncate">
                                        {m.labelAr || m.monthKey}
                                      </div>
                                      <div className="text-[11px] text-ink-muted num-ltr">
                                        حضور {m.daysPresent ?? 0} · غياب {m.daysAbsent ?? 0} · بعذر{' '}
                                        {m.daysExcusedAbsence ?? 0}
                                      </div>
                                    </div>
                                    <div className="text-left shrink-0">
                                      <div className="font-bold text-primary num-ltr">
                                        {m.punctualityScore ?? 100}%
                                      </div>
                                      <div className="text-[11px] text-ink-muted num-ltr">
                                        {mNetHours} س
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </Card>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* VIEW MODE 2: DAILY ROLL-CALL */}
      {viewMode === 'roll_call' && (
        <section className="space-y-3">
          <Card padding="md" className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setRollCallDate(todayKey)}
                  aria-pressed={rollCallDate === todayKey}
                  className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                    rollCallDate === todayKey
                      ? 'bg-primary-solid text-on-primary border-transparent'
                      : 'bg-surface text-ink-muted border-line hover:text-ink'
                  }`}
                >
                  اليوم
                </button>
                <button
                  type="button"
                  onClick={() => setRollCallDate(yesterdayKey)}
                  aria-pressed={rollCallDate === yesterdayKey}
                  className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                    rollCallDate === yesterdayKey
                      ? 'bg-primary-solid text-on-primary border-transparent'
                      : 'bg-surface text-ink-muted border-line hover:text-ink'
                  }`}
                >
                  أمس
                </button>
                <input
                  type="date"
                  aria-label="تاريخ حصر اليوم"
                  value={rollCallDate}
                  onChange={(e) => setRollCallDate(e.target.value)}
                  className="g-input num-ltr w-auto min-h-[44px] sm:min-h-[36px]"
                />
              </div>

              <Button
                variant="secondary"
                size="sm"
                icon="refresh"
                loading={rollCallLoading}
                onClick={loadRollCall}
              >
                تحديث الحصر
              </Button>
            </div>

            {/* Roll-call Filter Pills */}
            <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-line-subtle">
              {[
                { id: 'all', label: 'الكل', count: rollCallCounts.total, tone: 'neutral', icon: 'person' },
                { id: 'attended', label: 'حضر', count: rollCallCounts.attended, tone: 'success', icon: 'check_circle' },
                { id: 'absent', label: 'محضرش / غياب', count: rollCallCounts.absent, tone: 'danger', icon: 'error' },
                { id: 'excused', label: 'إجازة بعذر', count: rollCallCounts.excused, tone: 'purple', icon: 'calendar_today' },
              ].map((pill) => {
                const active = rollCallFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setRollCallFilter(pill.id)}
                    aria-pressed={active}
                    className={`min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary-solid text-on-primary border-transparent'
                        : 'bg-surface text-ink border-line hover:border-line-strong'
                    }`}
                  >
                    <Icon name={pill.icon} size={15} filled={active} />
                    <span>{pill.label}</span>
                    <span
                      className={`num-ltr px-1.5 py-0.5 rounded-full text-[11px] font-bold ${
                        active ? 'bg-white/20 text-on-primary' : 'bg-surface-2 text-ink-muted'
                      }`}
                    >
                      {pill.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>

          {rollCallError && (
            <Card padding="md" className="border-[var(--g-red-border)] bg-danger-bg">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-danger">
                  <Icon name="error" size={18} />
                  <span>{rollCallError}</span>
                </div>
                <Button variant="secondary" size="sm" icon="refresh" onClick={loadRollCall}>
                  إعادة المحاولة
                </Button>
              </div>
            </Card>
          )}

          <SectionHeader
            title={`حصر اليوم (${rollCallDate}) — مين حضر ومين محضرش`}
            count={filteredRollCallRows.length}
          />

          {rollCallLoading && !rollCallData ? (
            <SkeletonList count={6} />
          ) : filteredRollCallRows.length === 0 ? (
            <EmptyState
              compact
              icon="how_to_reg"
              title="لا يوجد موظفون في هذا التصنيف"
            />
          ) : (
            <GroupedList>
              {filteredRollCallRows.map((row) => {
                const statusMeta =
                  ROLL_CALL_STATUS_META[row.status] || ROLL_CALL_STATUS_META.absent_unmarked;
                const absenceId = row.absence?.id || '';
                const hasActiveAbsence =
                  Boolean(absenceId) &&
                  (row.status === 'absent_marked' || row.status === 'excused');
                const canMarkThisRow =
                  canMarkAbsent &&
                  (row.status === 'absent_unmarked' || row.status === 'day_off');

                return (
                  <GroupedRow
                    key={row.id}
                    className="flex-col sm:flex-row sm:items-center items-stretch gap-3"
                  >
                    <div
                      className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
                      onClick={() => onInspectEmployee?.(row.id)}
                    >
                      <RoleAvatar
                        src={row.avatar_url}
                        name={row.name}
                        color={row.avatar_color}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-ink truncate">
                            {row.name}
                          </span>
                          {row.department && (
                            <Badge tone="neutral">{row.department}</Badge>
                          )}
                          <Badge tone={statusMeta.tone}>
                            {row.status === 'late' && Number(row.lateMinutes || 0) > 0
                              ? `متأخر ${row.lateMinutes} د`
                              : statusMeta.label}
                          </Badge>
                        </div>

                        <div className="flex items-center gap-3 flex-wrap text-xs text-ink-muted">
                          <span className="num-ltr">
                            الشفت:{' '}
                            {formatShiftRangeArabic(
                              row.shift_start || '08:00',
                              row.shift_end || '20:00'
                            )}
                          </span>
                          {row.checkInAt && (
                            <span>
                              حضور:{' '}
                              <strong className="num-ltr text-ink">
                                {formatTimeArabic(row.checkInAt)}
                              </strong>
                            </span>
                          )}
                          {row.checkOutAt && (
                            <span>
                              انصراف:{' '}
                              <strong className="num-ltr text-ink">
                                {formatTimeArabic(row.checkOutAt)}
                              </strong>
                            </span>
                          )}
                          {row.absence?.reason && (
                            <span className="text-[11px] text-ink">
                              السبب: {row.absence.reason}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 justify-end">
                      {hasActiveAbsence && canMarkAbsent && (
                        <Button
                          variant="secondary"
                          size="sm"
                          icon="close"
                          loading={cancellingAbsenceId === absenceId}
                          onClick={() => handleCancelAbsence(absenceId, row.name)}
                        >
                          إلغاء الغياب
                        </Button>
                      )}
                      {canMarkThisRow && (
                        <Button
                          variant="dangerTonal"
                          size="sm"
                          icon="error"
                          onClick={() => {
                            setAbsentSheetEmp(row);
                            setAbsentType('unexcused');
                            setAbsentReason('');
                          }}
                        >
                          تغييب
                        </Button>
                      )}
                      {onOpenPersonLog && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="history"
                          onClick={() => onOpenPersonLog(row.id, row.name)}
                        >
                          السجل
                        </Button>
                      )}
                    </div>
                  </GroupedRow>
                );
              })}
            </GroupedList>
          )}
        </section>
      )}

      {/* VIEW MODE 3: AUTO-CHECKOUT REVIEW QUEUE */}
      {viewMode === 'review_queue' && (
        <section className="space-y-2.5">
          <SectionHeader
            title="قائمة مراجعة الإغلاق التلقائي"
            count={filteredReviewQueue.length}
            badge={
              filteredReviewQueue.length > 0 ? (
                <Badge tone="orange" numeric>
                  {filteredReviewQueue.length} معلق
                </Badge>
              ) : null
            }
            actions={
              canSweep ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="sync"
                  loading={sweeping}
                  onClick={handleSweepAutoCheckout}
                >
                  فحص وإغلاق الورديات المنتهية الآن
                </Button>
              ) : null
            }
          />

          {filteredReviewQueue.length === 0 ? (
            <EmptyState
              compact
              icon="check_circle"
              title="لا توجد ورديات مغلقة تلقائياً تحتاج مراجعة في هذا النطاق"
            />
          ) : (
            <GroupedList>
              {filteredReviewQueue.map((shift) => {
                const isBusy = resolvingShiftId === shift.id;
                return (
                  <GroupedRow
                    key={shift.id}
                    className="flex-col sm:flex-row sm:items-center items-stretch gap-3"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-full bg-[var(--g-orange-bg)] text-[var(--g-orange-text)] flex items-center justify-center shrink-0 mt-0.5">
                        <Icon name="warning" size={18} />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-ink">
                            {shift.employee_name || 'موظف'}
                          </span>
                          {shift.department && (
                            <Badge tone="neutral">{shift.department}</Badge>
                          )}
                          <Badge tone="orange" numeric>
                            {shift.shift_date_key || ''}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-3 flex-wrap text-xs text-ink-muted">
                          <span>
                            الحضور:{' '}
                            <span className="num-ltr font-semibold text-ink">
                              {formatTimeArabic(shift.check_in_at)}
                            </span>
                          </span>
                          <span>
                            الإغلاق التلقائي:{' '}
                            <span className="num-ltr font-semibold text-ink">
                              {shift.check_out_at ? formatTimeArabic(shift.check_out_at) : '—'}
                            </span>
                          </span>
                          {shift.auto_close_reason && (
                            <span className="text-[11px] text-[var(--g-orange-text)]">
                              {shift.auto_close_reason}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {canHrReview && (
                      <div className="flex items-center gap-2 shrink-0 justify-end">
                        <Button
                          variant="primary"
                          size="sm"
                          icon="check_circle"
                          loading={isBusy}
                          onClick={() => handleConfirmAutoClose(shift)}
                        >
                          تأكيد الإغلاق
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          icon="edit"
                          disabled={isBusy}
                          onClick={() => openAdjustModal(shift)}
                        >
                          تعديل وقت الانصراف
                        </Button>
                      </div>
                    )}
                  </GroupedRow>
                );
              })}
            </GroupedList>
          )}
        </section>
      )}

      {/* Mark Absent BottomSheet */}
      <BottomSheet
        open={Boolean(absentSheetEmp)}
        onClose={() => !absentSubmitting && setAbsentSheetEmp(null)}
        title="تسجيل غياب موظف"
        subtitle={
          absentSheetEmp ? `${absentSheetEmp.name || ''} — تاريخ ${rollCallDate}` : ''
        }
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={absentSubmitting}
              onClick={() => setAbsentSheetEmp(null)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="hr-mark-absent-form"
              variant="danger"
              fullWidth
              icon="check"
              loading={absentSubmitting}
            >
              تأكيد تسجيل الغياب
            </Button>
          </div>
        }
      >
        <form id="hr-mark-absent-form" onSubmit={handleSubmitMarkAbsent} className="space-y-4">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-ink">نوع الغياب</div>
            <div className="grid grid-cols-2 gap-2">
              {ABSENCE_TYPE_OPTIONS.map((opt) => {
                const active = absentType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAbsentType(opt.id)}
                    aria-pressed={active}
                    className={`min-h-[44px] px-3 py-2 rounded-[var(--g-radius-btn)] border text-xs font-semibold text-right flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      active
                        ? 'bg-primary-container text-on-primary-container border-[var(--g-primary)]'
                        : 'bg-surface text-ink border-line hover:border-line-strong'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Icon name="check_circle" size={16} filled />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="hr-absent-reason" className="block text-xs font-semibold text-ink">
              السبب أو الملاحظة (اختياري)
            </label>
            <textarea
              id="hr-absent-reason"
              rows={2}
              value={absentReason}
              onChange={(e) => setAbsentReason(e.target.value)}
              placeholder="مثال: اتصال هاتفي مسبق أو إجازة مرضية"
              className="g-input resize-none"
            />
          </div>
        </form>
      </BottomSheet>

      {/* Adjust Checkout BottomSheet */}
      <BottomSheet
        open={Boolean(adjustShift)}
        onClose={() => !resolvingShiftId && setAdjustShift(null)}
        title="تعديل وقت الانصراف"
        subtitle={
          adjustShift
            ? `${adjustShift.employee_name || ''} — وردية ${adjustShift.shift_date_key || ''}`
            : ''
        }
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={Boolean(resolvingShiftId)}
              onClick={() => setAdjustShift(null)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="hr-adjust-checkout-form"
              variant="primary"
              fullWidth
              icon="check"
              loading={Boolean(resolvingShiftId)}
            >
              حفظ واعتماد الانصراف
            </Button>
          </div>
        }
      >
        <form id="hr-adjust-checkout-form" onSubmit={handleSubmitAdjustCheckout} className="space-y-4">
          {adjustShift?.check_in_at && (
            <div className="p-3 rounded-[var(--g-radius-md)] bg-surface-2 text-xs text-ink-muted flex items-center justify-between">
              <span>وقت الحضور المسجل:</span>
              <span className="num-ltr font-bold text-ink">
                {formatTimeArabic(adjustShift.check_in_at)}
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="hr-adjust-checkout-dt" className="block text-xs font-semibold text-ink">
              وقت الانصراف الفعلي (توقيت الفرع)
            </label>
            <input
              id="hr-adjust-checkout-dt"
              type="datetime-local"
              required
              value={adjustCheckoutLocal}
              onChange={(e) => setAdjustCheckoutLocal(e.target.value)}
              className="g-input num-ltr"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="hr-adjust-checkout-note" className="block text-xs font-semibold text-ink">
              ملاحظة المراجعة (اختياري)
            </label>
            <textarea
              id="hr-adjust-checkout-note"
              rows={3}
              value={adjustNote}
              onChange={(e) => setAdjustNote(e.target.value)}
              placeholder="مثال: تم تأكيد الانصراف من كاميرا البوابة"
              className="g-input resize-none"
            />
          </div>
        </form>
      </BottomSheet>

      {/* Attendance & Bonus Policy Modal */}
      <BottomSheet
        open={policyOpen}
        onClose={() => !policySaving && setPolicyOpen(false)}
        title="سياسة الحضور والبونص"
        subtitle="إعدادات السماحية والإضافي والإغلاق التلقائي للفرع"
        maxWidth="max-w-2xl"
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={policySaving}
              onClick={() => setPolicyOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="hr-policy-form"
              variant="primary"
              fullWidth
              icon="check_circle"
              loading={policySaving}
              disabled={policyLoading}
            >
              حفظ السياسة
            </Button>
          </div>
        }
      >
        {policyLoading ? (
          <SkeletonList count={4} />
        ) : (
          <form id="hr-policy-form" onSubmit={handleSavePolicy} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="pol-late-grace" className="block text-xs font-semibold text-ink">
                  سماحية التأخير (دقيقة)
                </label>
                <input
                  id="pol-late-grace"
                  type="number"
                  min={0}
                  max={120}
                  value={policyForm.late_grace_minutes}
                  onChange={(e) =>
                    setPolicyForm((p) => ({ ...p, late_grace_minutes: e.target.value }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-early-arrival" className="block text-xs font-semibold text-ink">
                  الحد الأدنى للحضور المبكر (دقيقة)
                </label>
                <input
                  id="pol-early-arrival"
                  type="number"
                  min={0}
                  max={120}
                  value={policyForm.early_arrival_min_minutes}
                  onChange={(e) =>
                    setPolicyForm((p) => ({ ...p, early_arrival_min_minutes: e.target.value }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-overtime-min" className="block text-xs font-semibold text-ink">
                  بداية احتساب الإضافي بعد (دقيقة)
                </label>
                <input
                  id="pol-overtime-min"
                  type="number"
                  min={0}
                  max={240}
                  value={policyForm.overtime_min_minutes}
                  onChange={(e) =>
                    setPolicyForm((p) => ({ ...p, overtime_min_minutes: e.target.value }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-early-leave" className="block text-xs font-semibold text-ink">
                  سماحية الانصراف المبكر (دقيقة)
                </label>
                <input
                  id="pol-early-leave"
                  type="number"
                  min={0}
                  max={240}
                  value={policyForm.early_leave_min_minutes}
                  onChange={(e) =>
                    setPolicyForm((p) => ({ ...p, early_leave_min_minutes: e.target.value }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-auto-close" className="block text-xs font-semibold text-ink">
                  مهلة الإغلاق التلقائي للوردية (دقيقة)
                </label>
                <input
                  id="pol-auto-close"
                  type="number"
                  min={15}
                  max={720}
                  value={policyForm.auto_checkout_grace_minutes}
                  onChange={(e) =>
                    setPolicyForm((p) => ({
                      ...p,
                      auto_checkout_grace_minutes: e.target.value,
                    }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-max-break" className="block text-xs font-semibold text-ink">
                  الحد الأقصى للاستراحة (دقيقة)
                </label>
                <input
                  id="pol-max-break"
                  type="number"
                  min={5}
                  max={180}
                  value={policyForm.max_break_minutes}
                  onChange={(e) =>
                    setPolicyForm((p) => ({ ...p, max_break_minutes: e.target.value }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-bonus-days" className="block text-xs font-semibold text-ink">
                  أيام الحضور لاستحقاق بونص الانتظام
                </label>
                <input
                  id="pol-bonus-days"
                  type="number"
                  min={1}
                  max={31}
                  value={policyForm.bonus_perfect_attendance_days}
                  onChange={(e) =>
                    setPolicyForm((p) => ({
                      ...p,
                      bonus_perfect_attendance_days: e.target.value,
                    }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-bonus-late" className="block text-xs font-semibold text-ink">
                  الحد الأقصى للتأخير الشهري للبونص (دقيقة)
                </label>
                <input
                  id="pol-bonus-late"
                  type="number"
                  min={0}
                  max={600}
                  value={policyForm.bonus_max_late_minutes_month}
                  onChange={(e) =>
                    setPolicyForm((p) => ({
                      ...p,
                      bonus_max_late_minutes_month: e.target.value,
                    }))
                  }
                  className="g-input num-ltr"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="pol-ot-mult" className="block text-xs font-semibold text-ink">
                  معامل احتساب ساعة الإضافي
                </label>
                <input
                  id="pol-ot-mult"
                  type="number"
                  step="0.1"
                  min={1}
                  max={5}
                  value={policyForm.overtime_rate_multiplier}
                  onChange={(e) =>
                    setPolicyForm((p) => ({
                      ...p,
                      overtime_rate_multiplier: e.target.value,
                    }))
                  }
                  className="g-input num-ltr"
                />
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-line-subtle">
              <div className="text-xs font-semibold text-ink">
                توقيت اعتماد طلبات الحضور والانصراف الذاتية
              </div>
              <SegmentedControl
                value={policyForm.request_timestamp_mode || 'employee_submit'}
                onChange={(val) =>
                  setPolicyForm((p) => ({ ...p, request_timestamp_mode: val }))
                }
                fullWidth
                options={[
                  { id: 'employee_submit', label: 'وقت إرسال الموظف' },
                  { id: 'approver_action', label: 'وقت اعتماد البوابة / الكاميرات' },
                ]}
              />
            </div>
          </form>
        )}
      </BottomSheet>
    </div>
  );
}
