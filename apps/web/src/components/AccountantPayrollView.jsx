import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getCairoDateKey } from '@zayed-mart/shared';
import { apiRequest, hasAnyPermission, hasPermission } from '../lib/api.js';
import {
  exportPayrollExcel,
  printPayrollPdf,
  printSinglePayslipPdf,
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

const ADJUSTMENT_META = {
  bonus: { label: 'بونص / مكافأة', tone: 'success', sign: '+' },
  advance: { label: 'سلفة', tone: 'warning', sign: '-' },
  deduction: { label: 'خصم', tone: 'danger', sign: '-' },
};

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function formatMoney(n, currency = 'ج.م') {
  const val = round2(n);
  return `${val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

function formatNumCompact(n) {
  return round2(n).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatShiftTag(row) {
  if (row?.shift_mode === 'shift_24h') return '24س';
  if (row?.shift_mode === 'night_cross_day') return 'ليلي';
  return 'دوام';
}

export default function AccountantPayrollView({
  data,
  authUser,
  permissions = [],
  onRefresh,
  onToast,
}) {
  const arch = useThemeArchitecture();
  const role = authUser?.role || '';
  const branchId = data?.activeBranch?.id || authUser?.branch_id || 'main';
  const storeName = data?.activeBranch?.name || data?.settings?.store_name || 'زايد مارت';
  const branchName = data?.settings?.branch_name || data?.activeBranch?.name || 'الفرع الرئيسي';
  const currency = 'ج.م';

  const canManagePayroll = hasPermission(permissions, role, 'payroll:manage');
  const canExportPayroll = hasAnyPermission(permissions, role, [
    'payroll:export',
    'payroll:read',
    'reports:export',
  ]);

  const initialMonth = useMemo(() => {
    const dk = data?.dateKey || getCairoDateKey();
    return dk.slice(0, 7);
  }, [data?.dateKey]);

  const [month, setMonth] = useState(initialMonth);
  const [searchQuery, setSearchQuery] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('all');

  const [payroll, setPayroll] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [exportingExcel, setExportingExcel] = useState(false);

  // Rate modal state
  const [rateEmployee, setRateEmployee] = useState(null);
  const [rateForm, setRateForm] = useState({
    base_salary: '',
    daily_rate: '',
    hourly_rate: '',
  });
  const [savingRate, setSavingRate] = useState(false);

  // Adjustment modal state
  const [adjModalOpen, setAdjModalOpen] = useState(false);
  const [adjForm, setAdjForm] = useState({
    employee_id: '',
    type: 'bonus',
    amount: '',
    reason: '',
  });
  const [savingAdj, setSavingAdj] = useState(false);
  const [deletingAdjId, setDeletingAdjId] = useState('');

  const loadPayroll = useCallback(async () => {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams({
        month,
        branch_id: branchId,
      });
      const res = await apiRequest(`/api/payroll/monthly?${params.toString()}`, 'GET');
      if (res?.ok) {
        setPayroll(res);
      } else {
        setErrorMsg(res?.error || 'تعذر تحميل كشف المرتبات');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'تعذر تحميل كشف المرتبات الشهري');
    } finally {
      setLoading(false);
    }
  }, [month, branchId]);

  useEffect(() => {
    loadPayroll();
  }, [loadPayroll]);

  const allRows = useMemo(
    () => (Array.isArray(payroll?.rows) ? payroll.rows : []),
    [payroll?.rows]
  );

  const allAdjustments = useMemo(
    () => (Array.isArray(payroll?.adjustments) ? payroll.adjustments : []),
    [payroll?.adjustments]
  );

  const employeeNameMap = useMemo(() => {
    const map = new Map();
    for (const r of allRows) {
      map.set(String(r.employee_id), r.name);
    }
    return map;
  }, [allRows]);

  const departmentItems = useMemo(() => {
    const counts = new Map();
    for (const r of allRows) {
      const dept = String(r.department || '').trim();
      if (!dept) continue;
      counts.set(dept, (counts.get(dept) || 0) + 1);
    }
    return [
      { id: 'all', label: 'كل الأقسام', count: allRows.length },
      ...Array.from(counts.entries()).map(([dept, count]) => ({
        id: dept,
        label: dept,
        count,
      })),
    ];
  }, [allRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((row) => {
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
  }, [allRows, departmentFilter, searchQuery]);

  const filteredAdjustments = useMemo(() => {
    if (departmentFilter === 'all' && !searchQuery.trim()) {
      return allAdjustments;
    }
    const visibleIds = new Set(filteredRows.map((r) => String(r.employee_id)));
    return allAdjustments.filter((adj) => visibleIds.has(String(adj.employee_id)));
  }, [allAdjustments, filteredRows, departmentFilter, searchQuery]);

  const kpis = useMemo(() => {
    const isUnfiltered = departmentFilter === 'all' && !searchQuery.trim();
    if (isUnfiltered && payroll?.totals) {
      const t = payroll.totals;
      return {
        basePay: round2(t.basePay),
        extrasTotal: round2(
          Number(t.overtimePay || 0) +
            Number(t.punctualityBonus || 0) +
            Number(t.manualBonuses || 0)
        ),
        advances: round2(t.advances),
        deductionsTotal: round2(
          Number(t.lateDeduction || 0) +
            Number(t.absenceDeduction || 0) +
            Number(t.manualDeductions || 0)
        ),
        netSalary: round2(t.netSalary),
        totalOvertimeHours: round2(t.totalOvertimeHours),
        bonusEligibleCount: Number(t.bonusEligibleCount || 0),
      };
    }

    let basePay = 0;
    let extrasTotal = 0;
    let advances = 0;
    let deductionsTotal = 0;
    let netSalary = 0;
    let totalOvertimeHours = 0;
    let bonusEligibleCount = 0;

    for (const r of filteredRows) {
      basePay += Number(r.basePay || 0);
      extrasTotal +=
        Number(r.overtimePay || 0) +
        Number(r.punctualityBonus || 0) +
        Number(r.manualBonuses || 0);
      advances += Number(r.advances || 0);
      deductionsTotal +=
        Number(r.lateDeduction || 0) +
        Number(r.absenceDeduction || 0) +
        Number(r.manualDeductions || 0);
      netSalary += Number(r.netSalary || 0);
      totalOvertimeHours += Number(r.overtimeHours || 0);
      if (r.bonusEligible) bonusEligibleCount += 1;
    }

    return {
      basePay: round2(basePay),
      extrasTotal: round2(extrasTotal),
      advances: round2(advances),
      deductionsTotal: round2(deductionsTotal),
      netSalary: round2(netSalary),
      totalOvertimeHours: round2(totalOvertimeHours),
      bonusEligibleCount,
    };
  }, [payroll?.totals, filteredRows, departmentFilter, searchQuery]);

  function openRateModal(row) {
    setRateEmployee(row);
    setRateForm({
      base_salary: row?.base_salary ? String(row.base_salary) : '',
      daily_rate: row?.daily_rate ? String(row.daily_rate) : '',
      hourly_rate: row?.hourly_rate ? String(row.hourly_rate) : '',
    });
  }

  async function handleSaveRate(e) {
    e.preventDefault();
    if (!canManagePayroll || !rateEmployee || savingRate) return;
    setSavingRate(true);
    try {
      await apiRequest(
        `/api/payroll/employee-rate/${encodeURIComponent(rateEmployee.employee_id)}`,
        'PUT',
        {
          base_salary: rateForm.base_salary === '' ? 0 : Number(rateForm.base_salary),
          daily_rate: rateForm.daily_rate === '' ? 0 : Number(rateForm.daily_rate),
          hourly_rate: rateForm.hourly_rate === '' ? 0 : Number(rateForm.hourly_rate),
        }
      );
      onToast?.(`تم تحديث أجر ${rateEmployee.name}`);
      setRateEmployee(null);
      await loadPayroll();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ بيانات الراتب', 'error');
    } finally {
      setSavingRate(false);
    }
  }

  function openAdjustmentModal(row = null, defaultType = 'bonus') {
    setAdjForm({
      employee_id: row?.employee_id || allRows[0]?.employee_id || '',
      type: defaultType,
      amount: '',
      reason: '',
    });
    setAdjModalOpen(true);
  }

  async function handleCreateAdjustment(e) {
    e.preventDefault();
    if (!canManagePayroll || savingAdj) return;
    const amt = Number(adjForm.amount);
    if (!adjForm.employee_id) {
      onToast?.('يرجى اختيار الموظف', 'error');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      onToast?.('المبلغ يجب أن يكون أكبر من صفر', 'error');
      return;
    }

    setSavingAdj(true);
    try {
      await apiRequest('/api/payroll/adjustments', 'POST', {
        employee_id: adjForm.employee_id,
        branch_id: branchId,
        month_key: month,
        type: adjForm.type,
        amount: amt,
        reason: adjForm.reason.trim(),
      });
      const typeLabel = ADJUSTMENT_META[adjForm.type]?.label || 'التسوية';
      onToast?.(`تم تسجيل ${typeLabel} بنجاح`);
      setAdjForm((prev) => ({ ...prev, amount: '', reason: '' }));
      setAdjModalOpen(false);
      await loadPayroll();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إضافة التسوية', 'error');
    } finally {
      setSavingAdj(false);
    }
  }

  async function handleDeleteAdjustment(adjId) {
    if (!canManagePayroll || !adjId || deletingAdjId) return;
    setDeletingAdjId(adjId);
    try {
      await apiRequest(`/api/payroll/adjustments/${encodeURIComponent(adjId)}`, 'DELETE');
      onToast?.('تم حذف التسوية من كشف المرتبات');
      await loadPayroll();
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر حذف التسوية', 'error');
    } finally {
      setDeletingAdjId('');
    }
  }

  async function handleExportPayrollExcel() {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      await exportPayrollExcel(filteredRows, {
        month,
        storeName,
        branchName,
        adjustments: filteredAdjustments,
      });
      onToast?.('تم تصدير كشف المرتبات بصيغة Excel');
    } catch (err) {
      onToast?.(err?.message || 'تعذر تصدير ملف Excel', 'error');
    } finally {
      setExportingExcel(false);
    }
  }

  function handlePrintPayrollPdf() {
    printPayrollPdf(filteredRows, {
      month,
      storeName,
      branchName,
      currency,
    });
  }

  function handlePrintSinglePayslip(row) {
    printSinglePayslipPdf(row, {
      month,
      storeName,
      branchName,
      currency,
    });
  }

  const selectedModalEmployee = useMemo(
    () => allRows.find((r) => String(r.employee_id) === String(adjForm.employee_id)),
    [allRows, adjForm.employee_id]
  );

  return (
    <div className={arch.surfaces.sectionGapClass}>
      {/* Page Header & Exports */}
      <SectionHeader
        title="كشوف المرتبات والحسابات"
        subtitle={`حساب الرواتب والإضافي والسُلف والخصومات لشهر ${month}`}
        actions={
          <div className="flex items-center gap-1.5 flex-wrap">
            {canManagePayroll && (
              <Button
                variant="primary"
                size="sm"
                icon="add"
                onClick={() => openAdjustmentModal(null, 'bonus')}
              >
                إضافة بونص / سلفة / خصم
              </Button>
            )}
            {canExportPayroll && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="table_view"
                  loading={exportingExcel}
                  onClick={handleExportPayrollExcel}
                >
                  تصدير كشف المرتبات Excel
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="print"
                  onClick={handlePrintPayrollPdf}
                >
                  طباعة الكشف PDF
                </Button>
              </>
            )}
          </div>
        }
      />

      {/* Month & Filters */}
      <Card padding="md" className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-4 lg:col-span-3 space-y-1">
            <label htmlFor="payroll-month" className="block text-xs font-medium text-ink-muted">
              شهر الكشف
            </label>
            <input
              id="payroll-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="g-input num-ltr"
            />
          </div>

          <div className="sm:col-span-8 lg:col-span-9">
            <SearchFilterBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="بحث باسم الموظف أو الكود أو القسم..."
              rightSlot={
                <Button
                  variant="ghost"
                  size="icon"
                  icon="refresh"
                  aria-label="تحديث كشف المرتبات"
                  onClick={loadPayroll}
                  loading={loading}
                />
              }
            />
          </div>
        </div>

        {departmentItems.length > 1 && (
          <FilterChipRail
            items={departmentItems}
            activeId={departmentFilter}
            onSelect={setDepartmentFilter}
          />
        )}
      </Card>

      {/* 5 KPI Cards */}
      {loading && !payroll ? (
        <SkeletonKpiStrip count={5} />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
          <StatCard
            label="إجمالي الأساسي"
            value={formatMoney(kpis.basePay, currency)}
            sublabel={`عدد الموظفين: ${filteredRows.length}`}
            tone="primary"
          />
          <StatCard
            label="الإضافي والبونص"
            value={formatMoney(kpis.extrasTotal, currency)}
            sublabel={`إضافي ${kpis.totalOvertimeHours} س · بونص ${kpis.bonusEligibleCount}`}
            tone="success"
          />
          <StatCard
            label="السُلف"
            value={formatMoney(kpis.advances, currency)}
            sublabel="سُلف مسجلة بالشهر"
            tone={kpis.advances > 0 ? 'warning' : 'neutral'}
          />
          <StatCard
            label="الخصومات"
            value={formatMoney(kpis.deductionsTotal, currency)}
            sublabel="تأخير + غياب + يدوي"
            tone={kpis.deductionsTotal > 0 ? 'danger' : 'neutral'}
          />
          <StatCard
            label="صافي الرواتب المستحقة"
            value={formatMoney(kpis.netSalary, currency)}
            sublabel={`فترة ${month}`}
            tone="success"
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
            <Button variant="secondary" size="sm" icon="refresh" onClick={loadPayroll}>
              إعادة المحاولة
            </Button>
          </div>
        </Card>
      )}

      {/* Payroll Table (Desktop) & Cards (Mobile) */}
      <section className="space-y-2.5">
        <SectionHeader
          title="جدول رواتب الموظفين"
          count={filteredRows.length}
          subtitle="يشمل حساب الإضافي التلقائي وبونص الالتزام والتسويات اليدوية"
        />

        {loading && !payroll ? (
          <SkeletonList count={6} />
        ) : filteredRows.length === 0 ? (
          <EmptyState
            icon="receipt_long"
            title="لا توجد بيانات رواتب مطابقة"
            description="تأكد من اختيار الشهر الصحيح أو إزالة فلاتر البحث"
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>الموظف</TableHead>
                    <TableHead>حضور / غياب</TableHead>
                    <TableHead>صافي الساعات</TableHead>
                    <TableHead>الإضافي</TableHead>
                    <TableHead>التأخير</TableHead>
                    <TableHead>الراتب الأساسي</TableHead>
                    <TableHead>البونص والإضافي</TableHead>
                    <TableHead>السُلف</TableHead>
                    <TableHead>الخصومات</TableHead>
                    <TableHead>صافي الراتب</TableHead>
                    <TableHead>إجراءات</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRows.map((row) => {
                    const totalBonusAndOt = round2(
                      Number(row.overtimePay || 0) +
                        Number(row.punctualityBonus || 0) +
                        Number(row.manualBonuses || 0)
                    );
                    const totalDeductions = round2(
                      Number(row.lateDeduction || 0) +
                        Number(row.absenceDeduction || 0) +
                        Number(row.manualDeductions || 0)
                    );
                    const hasConfiguredRate =
                      Number(row.base_salary || 0) > 0 ||
                      Number(row.daily_rate || 0) > 0 ||
                      Number(row.hourly_rate || 0) > 0;

                    return (
                      <TableRow key={row.employee_id}>
                        <TableCell>
                          <div className="flex items-center gap-2.5 min-w-0">
                            <RoleAvatar
                              src={row.avatar_url}
                              name={row.name}
                              color={row.avatar_color}
                              preset={row.avatar_preset}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-ink truncate">
                                {row.name}
                              </div>
                              <div className="text-xs text-ink-muted truncate">
                                {row.department || '—'} · {formatShiftTag(row)}
                              </div>
                            </div>
                          </div>
                        </TableCell>

                        <TableCell className="num-ltr text-xs">
                          <div>
                            <span className="font-semibold text-success">
                              {row.daysPresent ?? 0}
                            </span>
                            <span className="text-ink-muted"> / </span>
                            <span
                              className={
                                Number(row.daysAbsent || 0) > 0
                                  ? 'font-semibold text-danger'
                                  : 'text-ink-muted'
                              }
                            >
                              {row.daysAbsent ?? 0}
                            </span>
                          </div>
                          {(Number(row.countedShiftDays ?? row.daysPresent ?? 0) !==
                            Number(row.daysPresent ?? 0) ||
                            Number(row.extraShiftsCount || 0) > 0) && (
                            <div className="text-[11px] text-ink-muted mt-0.5">
                              ({row.countedShiftDays ?? row.daysPresent ?? 0} وردية)
                              {Number(row.extraShiftsCount || 0) > 0
                                ? ` · +${row.extraShiftsCount} إضافي`
                                : ''}
                            </div>
                          )}
                        </TableCell>

                        <TableCell className="num-ltr text-xs font-medium text-ink">
                          {formatNumCompact(row.netHours)} س
                        </TableCell>

                        <TableCell className="num-ltr text-xs font-semibold text-success">
                          {formatNumCompact(row.overtimeHours)} س
                        </TableCell>

                        <TableCell className="num-ltr text-xs">
                          <span
                            className={
                              Number(row.totalLateMinutes || 0) > 0
                                ? 'font-semibold text-danger'
                                : 'text-ink-muted'
                            }
                          >
                            {row.totalLateMinutes ?? 0} د
                          </span>
                        </TableCell>

                        <TableCell>
                          <div className="space-y-0.5">
                            <div className="num-ltr text-xs font-semibold text-ink">
                              {formatMoney(row.basePay, currency)}
                            </div>
                            {!hasConfiguredRate && (
                              <span className="text-[11px] text-[var(--g-orange-text)]">
                                لم يُحدد أجر
                              </span>
                            )}
                          </div>
                        </TableCell>

                        <TableCell>
                          <div className="space-y-0.5">
                            <div className="num-ltr text-xs font-semibold text-success">
                              +{formatMoney(totalBonusAndOt, currency)}
                            </div>
                            <div className="text-[11px] text-ink-muted flex items-center gap-1 flex-wrap">
                              {Number(row.punctualityBonus || 0) > 0 && (
                                <Badge tone="primary" icon="star" iconFilled>
                                  التزام
                                </Badge>
                              )}
                              {Number(row.manualBonuses || 0) > 0 && (
                                <span className="num-ltr">
                                  بونص: {formatNumCompact(row.manualBonuses)}
                                </span>
                              )}
                            </div>
                          </div>
                        </TableCell>

                        <TableCell>
                          <span
                            className={`num-ltr text-xs font-semibold ${
                              Number(row.advances || 0) > 0
                                ? 'text-warning'
                                : 'text-ink-muted'
                            }`}
                          >
                            {Number(row.advances || 0) > 0
                              ? `-${formatMoney(row.advances, currency)}`
                              : '0.00'}
                          </span>
                        </TableCell>

                        <TableCell>
                          <span
                            className={`num-ltr text-xs font-semibold ${
                              totalDeductions > 0 ? 'text-danger' : 'text-ink-muted'
                            }`}
                          >
                            {totalDeductions > 0
                              ? `-${formatMoney(totalDeductions, currency)}`
                              : '0.00'}
                          </span>
                        </TableCell>

                        <TableCell>
                          <span className="num-ltr text-sm font-bold text-[var(--g-brand-deep)]">
                            {formatMoney(row.netSalary, currency)}
                          </span>
                        </TableCell>

                        <TableCell>
                          <div className="flex items-center gap-1">
                            {canManagePayroll && (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  icon="edit"
                                  onClick={() => openRateModal(row)}
                                >
                                  تحديد الراتب
                                </Button>
                                <Button
                                  variant="tonal"
                                  size="sm"
                                  icon="add"
                                  onClick={() => openAdjustmentModal(row, 'bonus')}
                                >
                                  تسوية
                                </Button>
                              </>
                            )}
                            {canExportPayroll && (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon="print"
                                onClick={() => handlePrintSinglePayslip(row)}
                              >
                                قسيمة
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* Mobile Cards */}
            <div className="grid grid-cols-1 gap-2.5 lg:hidden">
              {filteredRows.map((row) => {
                const totalBonusAndOt = round2(
                  Number(row.overtimePay || 0) +
                    Number(row.punctualityBonus || 0) +
                    Number(row.manualBonuses || 0)
                );
                const totalDeductions = round2(
                  Number(row.lateDeduction || 0) +
                    Number(row.absenceDeduction || 0) +
                    Number(row.manualDeductions || 0)
                );

                return (
                  <Card key={row.employee_id} padding="md" className="space-y-3">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <RoleAvatar
                          src={row.avatar_url}
                          name={row.name}
                          color={row.avatar_color}
                          preset={row.avatar_preset}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-ink truncate">{row.name}</div>
                          <div className="text-xs text-ink-muted truncate">
                            {row.department || '—'} ·{' '}
                            <span className="num-ltr">
                              {row.daysPresent ?? 0} حضور / {row.daysAbsent ?? 0} غياب
                              {Number(row.countedShiftDays ?? row.daysPresent ?? 0) !==
                              Number(row.daysPresent ?? 0)
                                ? ` · (${row.countedShiftDays} وردية)`
                                : ''}
                              {Number(row.extraShiftsCount || 0) > 0
                                ? ` · +${row.extraShiftsCount} إضافي`
                                : ''}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-end shrink-0">
                        <div className="text-[11px] text-ink-muted">صافي الراتب</div>
                        <div className="num-ltr text-base font-extrabold text-[var(--g-brand-deep)]">
                          {formatMoney(row.netSalary, currency)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2 pt-2 border-t border-line-subtle text-center">
                      <div>
                        <div className="text-[11px] text-ink-muted">الأساسي</div>
                        <div className="num-ltr text-xs font-bold text-ink mt-0.5">
                          {formatNumCompact(row.basePay)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-muted">إضافي وبونص</div>
                        <div className="num-ltr text-xs font-bold text-success mt-0.5">
                          +{formatNumCompact(totalBonusAndOt)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-muted">السُلف</div>
                        <div className="num-ltr text-xs font-bold text-warning mt-0.5">
                          -{formatNumCompact(row.advances)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-ink-muted">الخصومات</div>
                        <div className="num-ltr text-xs font-bold text-danger mt-0.5">
                          -{formatNumCompact(totalDeductions)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
                      <span className="num-ltr">
                        ساعات: {formatNumCompact(row.netHours)} س · إضافي:{' '}
                        {formatNumCompact(row.overtimeHours)} س · تأخير:{' '}
                        {row.totalLateMinutes ?? 0} د
                      </span>
                      {row.bonusEligible && (
                        <Badge tone="primary" icon="star" iconFilled>
                          بونص التزام
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-line-subtle">
                      {canManagePayroll && (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            icon="edit"
                            onClick={() => openRateModal(row)}
                          >
                            تحديد الراتب
                          </Button>
                          <Button
                            variant="tonal"
                            size="sm"
                            icon="add"
                            onClick={() => openAdjustmentModal(row, 'bonus')}
                          >
                            بونص / سلفة / خصم
                          </Button>
                        </>
                      )}
                      {canExportPayroll && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon="print"
                          onClick={() => handlePrintSinglePayslip(row)}
                        >
                          قسيمة راتب PDF
                        </Button>
                      )}
                    </div>
                  </Card>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Monthly Adjustments Ledger */}
      <section className="space-y-2.5">
        <SectionHeader
          title="سجل المكافآت والسلف والخصومات"
          count={filteredAdjustments.length}
          subtitle={`التسويات المسجلة لشهر ${month}`}
        />

        {filteredAdjustments.length === 0 ? (
          <EmptyState
            compact
            icon="receipt_long"
            title="لا توجد مكافآت أو سُلف أو خصومات مسجلة في هذا الشهر"
            actionLabel={canManagePayroll ? 'إضافة تسوية' : ''}
            onAction={canManagePayroll ? () => openAdjustmentModal(null, 'bonus') : undefined}
          />
        ) : (
          <GroupedList>
            {filteredAdjustments.map((adj) => {
              const meta = ADJUSTMENT_META[adj.type] || {
                label: adj.type,
                tone: 'neutral',
                sign: '',
              };
              const empName =
                employeeNameMap.get(String(adj.employee_id)) || adj.employee_id || 'موظف';
              return (
                <GroupedRow key={adj.id}>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-ink">{empName}</span>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <span className="num-ltr text-xs font-bold text-ink">
                        {meta.sign}
                        {formatMoney(adj.amount, currency)}
                      </span>
                    </div>
                    <div className="text-xs text-ink-muted flex items-center gap-2 flex-wrap">
                      <span>{adj.reason || 'بدون ملاحظة'}</span>
                      {adj.created_by && <span>· بواسطة: {adj.created_by}</span>}
                    </div>
                  </div>

                  {canManagePayroll && (
                    <Button
                      variant="ghost"
                      size="icon"
                      icon="delete"
                      aria-label="حذف التسوية"
                      loading={deletingAdjId === adj.id}
                      onClick={() => handleDeleteAdjustment(adj.id)}
                      className="text-danger hover:bg-danger-bg shrink-0"
                    />
                  )}
                </GroupedRow>
              );
            })}
          </GroupedList>
        )}
      </section>

      {/* Set Employee Rate BottomSheet */}
      <BottomSheet
        open={Boolean(rateEmployee)}
        onClose={() => !savingRate && setRateEmployee(null)}
        title="تحديد الراتب والأجر"
        subtitle={
          rateEmployee
            ? `${rateEmployee.name} (${rateEmployee.department || '—'})`
            : ''
        }
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={savingRate}
              onClick={() => setRateEmployee(null)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="payroll-rate-form"
              variant="primary"
              fullWidth
              icon="check_circle"
              loading={savingRate}
            >
              حفظ بيانات الراتب
            </Button>
          </div>
        }
      >
        <form id="payroll-rate-form" onSubmit={handleSaveRate} className="space-y-4">
          <div className="p-3 rounded-[var(--g-radius-md)] bg-surface-2 text-xs text-ink-muted leading-relaxed">
            يُحسب الأساسي تلقائياً من الراتب الشهري إن وُجد (مع استنتاج اليومية والساعة تلقائياً)، أو من أجر اليومية × أيام الحضور، أو من أجر الساعة × صافي ساعات العمل.
          </div>

          <div className="space-y-1.5">
            <label htmlFor="rate-base" className="block text-xs font-semibold text-ink">
              الراتب الأساسي الشهري ({currency})
            </label>
            <input
              id="rate-base"
              type="number"
              min={0}
              step="0.01"
              value={rateForm.base_salary}
              onChange={(e) => setRateForm((p) => ({ ...p, base_salary: e.target.value }))}
              placeholder="مثال: 6000"
              className="g-input num-ltr"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="rate-daily" className="block text-xs font-semibold text-ink">
                اليومية ({currency}) — اختياري
              </label>
              <input
                id="rate-daily"
                type="number"
                min={0}
                step="0.01"
                value={rateForm.daily_rate}
                onChange={(e) => setRateForm((p) => ({ ...p, daily_rate: e.target.value }))}
                placeholder="مثال: 200"
                className="g-input num-ltr"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rate-hourly" className="block text-xs font-semibold text-ink">
                أجر الساعة ({currency}) — اختياري
              </label>
              <input
                id="rate-hourly"
                type="number"
                min={0}
                step="0.01"
                value={rateForm.hourly_rate}
                onChange={(e) => setRateForm((p) => ({ ...p, hourly_rate: e.target.value }))}
                placeholder="مثال: 25"
                className="g-input num-ltr"
              />
            </div>
          </div>
        </form>
      </BottomSheet>

      {/* Add Adjustment (Bonus / Advance / Deduction) BottomSheet */}
      <BottomSheet
        open={adjModalOpen}
        onClose={() => !savingAdj && setAdjModalOpen(false)}
        title="إضافة بونص / سلفة / خصم"
        subtitle={`الشهر المالي: ${month}`}
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={savingAdj}
              onClick={() => setAdjModalOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="payroll-adj-form"
              variant="primary"
              fullWidth
              icon="check_circle"
              loading={savingAdj}
            >
              تسجيل في كشف المرتبات
            </Button>
          </div>
        }
      >
        <form id="payroll-adj-form" onSubmit={handleCreateAdjustment} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="adj-employee" className="block text-xs font-semibold text-ink">
              الموظف
            </label>
            <select
              id="adj-employee"
              value={adjForm.employee_id}
              onChange={(e) => setAdjForm((p) => ({ ...p, employee_id: e.target.value }))}
              required
              className="g-input"
            >
              <option value="">اختر الموظف...</option>
              {allRows.map((r) => (
                <option key={r.employee_id} value={r.employee_id}>
                  {r.name} — {r.department || 'بدون قسم'}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-ink">نوع البند</div>
            <SegmentedControl
              value={adjForm.type}
              onChange={(val) => setAdjForm((p) => ({ ...p, type: val }))}
              fullWidth
              options={[
                { id: 'bonus', label: 'بونص / مكافأة' },
                { id: 'advance', label: 'سلفة' },
                { id: 'deduction', label: 'خصم' },
              ]}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="adj-amount" className="block text-xs font-semibold text-ink">
              المبلغ ({currency})
            </label>
            <input
              id="adj-amount"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={adjForm.amount}
              onChange={(e) => setAdjForm((p) => ({ ...p, amount: e.target.value }))}
              placeholder="0.00"
              className="g-input num-ltr"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="adj-reason" className="block text-xs font-semibold text-ink">
              السبب / البيان
            </label>
            <textarea
              id="adj-reason"
              rows={2}
              value={adjForm.reason}
              onChange={(e) => setAdjForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="مثال: مكافأة التميز أو سلفة منتصف الشهر"
              className="g-input resize-none"
            />
          </div>

          {selectedModalEmployee?.adjustments?.length > 0 && (
            <div className="pt-3 border-t border-line-subtle space-y-2">
              <div className="text-xs font-semibold text-ink-muted">
                التسويات المسجلة حالياً لـ {selectedModalEmployee.name}
              </div>
              <GroupedList>
                {selectedModalEmployee.adjustments.map((adj) => {
                  const meta = ADJUSTMENT_META[adj.type] || {
                    label: adj.type,
                    tone: 'neutral',
                    sign: '',
                  };
                  return (
                    <GroupedRow key={adj.id}>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge tone={meta.tone}>{meta.label}</Badge>
                          <span className="num-ltr text-xs font-bold text-ink">
                            {meta.sign}
                            {formatMoney(adj.amount, currency)}
                          </span>
                        </div>
                        {adj.reason && (
                          <div className="text-[11px] text-ink-muted mt-0.5 truncate">
                            {adj.reason}
                          </div>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        icon="delete"
                        aria-label="حذف"
                        loading={deletingAdjId === adj.id}
                        onClick={() => handleDeleteAdjustment(adj.id)}
                        className="text-danger hover:bg-danger-bg shrink-0"
                      />
                    </GroupedRow>
                  );
                })}
              </GroupedList>
            </div>
          )}
        </form>
      </BottomSheet>
    </div>
  );
}
