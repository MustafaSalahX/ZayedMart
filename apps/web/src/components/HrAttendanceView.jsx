import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_TIMEZONE,
  getCairoDateKey,
  getZonedParts,
  zonedWallTimeToUtcDate,
} from '@zayed-mart/shared';
import { apiRequest, hasAnyPermission, hasPermission } from '../lib/api.js';
import { formatTimeArabic, openWhatsAppShare } from '../lib/exportUtils.js';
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
  const canSweep = hasAnyPermission(permissions, role, [
    'attendance:hr_review',
    'attendance:write',
    'settings:manage',
  ]);

  const todayKey = useMemo(
    () => data?.dateKey || getCairoDateKey(),
    [data?.dateKey]
  );

  const [monthInput, setMonthInput] = useState(() => todayKey.slice(0, 7));
  const [fromDate, setFromDate] = useState(() => `${todayKey.slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(() => todayKey);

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

  // Adjust checkout modal state
  const [adjustShift, setAdjustShift] = useState(null);
  const [adjustCheckoutLocal, setAdjustCheckoutLocal] = useState('');
  const [adjustNote, setAdjustNote] = useState('');

  // Policy modal state
  const [policyOpen, setPolicyOpen] = useState(false);
  const [policyLoading, setPolicyLoading] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [policyForm, setPolicyForm] = useState(DEFAULT_POLICY);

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

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  function handleMonthChange(nextMonth) {
    setMonthInput(nextMonth);
    if (/^\d{4}-\d{2}$/.test(nextMonth)) {
      const bounds = getMonthBounds(nextMonth, todayKey);
      setFromDate(bounds.from);
      setToDate(bounds.to);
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
    let scoreSum = 0;
    let evalCount = 0;

    for (const emp of filteredEmployees) {
      workedHours += Number(emp.totalNetHours || 0);
      overtimeHours += Number(emp.totalOvertimeHours || 0);
      lateMinutes += Number(emp.totalLateMinutes || 0);
      absentDays += Number(emp.daysAbsent || 0);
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
        kpis: computedKpis,
        employees: filteredEmployees,
      },
      { storeName, branchName, from: fromDate, to: toDate }
    );
    openWhatsAppShare(text);
  }

  return (
    <div className={arch.surfaces.sectionGapClass}>
      {/* Page Header & Primary Actions */}
      <SectionHeader
        title="إدارة الموارد البشرية والالتزام"
        subtitle={`تحليل الدوام والانضباط ومراجعة الإغلاق التلقائي (${fromDate} إلى ${toDate})`}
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

      {/* Date Range + Search + Filters */}
      <Card padding="md" className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
          <div className="lg:col-span-3 space-y-1">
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

          <div className="lg:col-span-2 space-y-1">
            <label className="block text-xs font-medium text-ink-muted" htmlFor="hr-from-date">
              من تاريخ
            </label>
            <input
              id="hr-from-date"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="g-input num-ltr"
            />
          </div>

          <div className="lg:col-span-2 space-y-1">
            <label className="block text-xs font-medium text-ink-muted" htmlFor="hr-to-date">
              إلى تاريخ
            </label>
            <input
              id="hr-to-date"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="g-input num-ltr"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-5">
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
                  onClick={loadSummary}
                  loading={loading}
                />
              }
            />
          </div>
        </div>

        {/* Department FilterChipRail */}
        {departmentItems.length > 1 && (
          <FilterChipRail
            items={departmentItems}
            activeId={departmentFilter}
            onSelect={setDepartmentFilter}
          />
        )}

        {/* Shift Mode + Quick Filters */}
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
              className={`min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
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
              className={`min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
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
      </Card>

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
            onClick={() => setReviewOnly((v) => !v)}
            active={reviewOnly}
          />
          <StatCard
            label="إجمالي التأخير"
            value={`${computedKpis.totalLateMinutes ?? 0} د`}
            sublabel={`أيام الغياب: ${computedKpis.totalAbsentDays ?? 0}`}
            tone={(computedKpis.totalLateMinutes ?? 0) > 0 ? 'danger' : 'neutral'}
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

      {/* Auto-Checkout Review Queue */}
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
                    <TableHead>حضور / غياب / إجازة</TableHead>
                    <TableHead>في الموعد / مبكر</TableHead>
                    <TableHead>صافي الساعات</TableHead>
                    <TableHead>الإضافي</TableHead>
                    <TableHead>التأخير</TableHead>
                    <TableHead>الالتزام والبونص</TableHead>
                    <TableHead>السجل</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredEmployees.map((emp) => {
                    const shiftBadge = resolveShiftModeBadge(emp);
                    return (
                      <TableRow
                        key={emp.id}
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
                              {emp.shift_start || '08:00'} - {emp.shift_end || '20:00'}
                            </span>
                          </div>
                        </TableCell>

                        <TableCell>
                          <div className="flex items-center gap-2 text-xs num-ltr">
                            <span className="font-semibold text-success">
                              {emp.daysPresent ?? 0}
                            </span>
                            <span className="text-ink-muted">/</span>
                            <span
                              className={
                                Number(emp.daysAbsent || 0) > 0
                                  ? 'font-semibold text-danger'
                                  : 'text-ink-muted'
                              }
                            >
                              {emp.daysAbsent ?? 0}
                            </span>
                            <span className="text-ink-muted">/</span>
                            <span className="text-ink-muted">{emp.daysScheduledOff ?? 0}</span>
                          </div>
                        </TableCell>

                        <TableCell>
                          <div className="text-xs space-y-0.5">
                            <div className="font-semibold text-ink num-ltr">
                              {emp.daysOnTime ?? 0} يوم
                            </div>
                            <div className="text-[11px] text-ink-muted num-ltr">
                              مبكر: {emp.totalEarlyArrivalMinutes ?? 0} د
                            </div>
                          </div>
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
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* Mobile Cards */}
            <div className="grid grid-cols-1 gap-2.5 md:hidden">
              {filteredEmployees.map((emp) => {
                const shiftBadge = resolveShiftModeBadge(emp);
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
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-muted">إضافي</div>
                        <div className="text-xs font-bold text-success num-ltr mt-0.5">
                          {round2(emp.totalOvertimeHours || 0)} س
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-muted">تأخير</div>
                        <div
                          className={`text-xs font-bold num-ltr mt-0.5 ${
                            Number(emp.totalLateMinutes || 0) > 0
                              ? 'text-danger'
                              : 'text-ink'
                          }`}
                        >
                          {emp.totalLateMinutes ?? 0} د
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-muted">الالتزام</div>
                        <div className="text-xs font-bold text-ink num-ltr mt-0.5">
                          {emp.punctualityScore ?? 100}%
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-ink-muted">
                      <span>
                        في الموعد:{' '}
                        <strong className="text-ink num-ltr">{emp.daysOnTime ?? 0}</strong> يوم
                        {' · '}مبكر:{' '}
                        <strong className="text-ink num-ltr">
                          {emp.totalEarlyArrivalMinutes ?? 0} د
                        </strong>
                      </span>
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        {Number(emp.pendingReviewCount || 0) > 0 && (
                          <Badge tone="orange" numeric>
                            مراجعة {emp.pendingReviewCount}
                          </Badge>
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
                  </Card>
                );
              })}
            </div>
          </>
        )}
      </section>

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
