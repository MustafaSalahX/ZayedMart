/**
 * Payroll & HR Attendance Export Helpers
 * - Styled RTL .xlsx Excel workbooks (via ExcelJS + existing excelExport.js helpers) with CSV fallback
 * - Clean RTL Arabic printable PDF views (Payroll Sheet, Single Payslip, HR Attendance Summary)
 * - Zero-emoji structured WhatsApp HR summary builder
 */

import { buildStyledWorksheet, XLSX_MIME } from './excelExport.js';
import {
  downloadExcelCsv,
  formatShiftRangeArabic,
  triggerBlobDownloadOrAndroidShare,
} from './exportUtils.js';

const SHIFT_MODE_LABELS = {
  standard: 'اعتيادي',
  night_cross_day: 'ليلي ممتد',
  shift_24h: '24 ساعة',
  flexible: 'مرن',
};

const ADJUSTMENT_TYPE_LABELS = {
  bonus: 'بونص / مكافأة',
  advance: 'سلفة',
  deduction: 'خصم',
};

function escapeHtml(val) {
  const str = val === null || val === undefined ? '' : String(val);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function formatNum(val, decimals = 2) {
  const num = Number(val) || 0;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatMoney(val, currency = 'ج.م') {
  return `${formatNum(val, 2)} ${currency}`;
}

function formatShiftModeLabel(row) {
  const mode = String(row?.shift_mode || 'standard');
  const hrs = Number(row?.shift_duration_hours || 0);
  if (mode === 'shift_24h' || hrs >= 24) return '24 ساعة';
  if (mode === 'night_cross_day') return 'ليلي';
  if (hrs > 0 && hrs <= 9) return '8 ساعات';
  if (hrs === 12) return '12 ساعة';
  return SHIFT_MODE_LABELS[mode] || 'اعتيادي';
}

async function loadExcelJS() {
  const mod = await import('exceljs');
  const ExcelJS = mod.default || mod;
  if (ExcelJS?.Workbook) return ExcelJS;
  if (ExcelJS?.default?.Workbook) return ExcelJS.default;
  throw new Error('تعذر تحميل مكتبة تصدير Excel');
}

async function saveWorkbookXlsx(workbook, filename) {
  const safeName = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: XLSX_MIME });
  triggerBlobDownloadOrAndroidShare(blob, safeName, XLSX_MIME);
  return { filename: safeName, blob };
}

function openRtlPrintDocument(title, htmlContent, fallbackFilename) {
  if (typeof window === 'undefined') return false;
  const popup = window.open('', '_blank', 'width=1024,height=760');
  if (popup && !popup.closed) {
    popup.document.open();
    popup.document.write(htmlContent);
    popup.document.close();
    popup.focus();
    setTimeout(() => {
      try {
        popup.print();
      } catch {
        // user can trigger print manually from the opened preview tab
      }
    }, 280);
    return true;
  }

  // Fallback for strict popup blockers / embedded WebViews: deliver printable HTML file
  const blob = new Blob(['\uFEFF', htmlContent], { type: 'text/html;charset=utf-8' });
  triggerBlobDownloadOrAndroidShare(
    blob,
    fallbackFilename || `${title.replace(/\s+/g, '_')}.html`,
    'text/html'
  );
  return false;
}

const SHARED_PRINT_CSS = `
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px;
    font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
    background: #FFFFFF;
    color: #111827;
    direction: rtl;
    text-align: right;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .num-ltr {
    direction: ltr;
    unicode-bidi: isolate;
    font-variant-numeric: tabular-nums;
    display: inline-block;
  }
  .doc-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    padding: 16px 20px;
    border-radius: 14px;
    background: #F6FAF7;
    border: 1px solid #E5ECE7;
    margin-bottom: 16px;
  }
  .doc-title {
    margin: 0 0 4px 0;
    font-size: 20px;
    font-weight: 800;
    color: #11442B;
  }
  .doc-sub {
    margin: 0;
    font-size: 12px;
    color: #526058;
  }
  .doc-meta {
    text-align: left;
    font-size: 11px;
    color: #526058;
    line-height: 1.6;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 16px;
  }
  .kpi-box {
    background: #FFFFFF;
    border: 1px solid #E5ECE7;
    border-radius: 10px;
    padding: 10px 12px;
  }
  .kpi-label {
    font-size: 11px;
    color: #526058;
    margin-bottom: 4px;
  }
  .kpi-val {
    font-size: 16px;
    font-weight: 700;
    color: #11442B;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11px;
  }
  th {
    background: #11442B;
    color: #FFFFFF;
    padding: 8px 7px;
    border: 1px solid #D1DDD5;
    font-weight: 700;
    text-align: right;
    white-space: nowrap;
  }
  td {
    padding: 7px;
    border: 1px solid #E5ECE7;
    vertical-align: middle;
  }
  tbody tr:nth-child(even) {
    background: #F6FAF7;
  }
  tfoot td {
    background: #E8F7EE;
    color: #11442B;
    font-weight: 700;
    border-top: 2px solid #22A05B;
  }
  .pill-ok {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    background: #E8F7EE;
    color: #11442B;
    font-weight: 700;
    font-size: 10px;
  }
  .pill-warn {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    background: #FFF1EB;
    color: #E85D26;
    font-weight: 700;
    font-size: 10px;
  }
  .sign-row {
    margin-top: 24px;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 20px;
    font-size: 12px;
    color: #526058;
  }
  .sign-box {
    border-top: 1px dashed #9EB3A6;
    padding-top: 8px;
    text-align: center;
  }
  .print-toolbar {
    margin-bottom: 14px;
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }
  .btn-print {
    background: #22A05B;
    color: #FFFFFF;
    border: none;
    border-radius: 8px;
    padding: 8px 16px;
    font-family: inherit;
    font-size: 13px;
    font-weight: 700;
    cursor: pointer;
  }
  @media print {
    .print-toolbar { display: none !important; }
    body { padding: 0; }
  }
`;

/**
 * 1) Export HR Attendance Matrix to Excel (.xlsx with CSV fallback)
 * Supports 1-6 month ranges, daysExcusedAbsence, and optional Monthly Breakdown worksheet.
 */
function buildHrExportData(rows = [], meta = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const kpis = meta.kpis || {};

  const headers = [
    'الكود',
    'الموظف',
    'القسم',
    'نظام الشفت',
    'مواعيد الشفت',
    'أيام الحضور',
    'أيام الغياب',
    'غياب بعذر',
    'أيام الإجازة',
    'حضور في الموعد',
    'حضور مبكر (د)',
    'إجمالي ساعات العمل',
    'ساعات الإضافي',
    'إجمالي التأخير (د)',
    'إغلاق تلقائي',
    'نسبة الالتزام %',
    'استحقاق البونص',
  ];

  const dataRows = safeRows.map((emp) => [
    emp.emp_code || '—',
    emp.name || '—',
    emp.department || '—',
    formatShiftModeLabel(emp),
    formatShiftRangeArabic(emp.shift_start || '08:00', emp.shift_end || '20:00'),
    Number(emp.daysPresent || 0),
    Number(emp.daysAbsent || 0),
    Number(emp.daysExcusedAbsence || 0),
    Number(emp.daysScheduledOff || 0),
    Number(emp.daysOnTime || 0),
    Number(emp.totalEarlyArrivalMinutes || 0),
    round2(emp.totalNetHours || 0),
    round2(emp.totalOvertimeHours || 0),
    Number(emp.totalLateMinutes || 0),
    Number(emp.autoClosedCount || 0),
    Number(emp.punctualityScore ?? 100),
    emp.bonusEligible ? 'مستحق بونص' : emp.bonusReason || 'غير مستحق',
  ]);

  const summaryRow = [
    `الإجمالي (${safeRows.length})`,
    '—',
    '—',
    '—',
    '—',
    safeRows.reduce((acc, e) => acc + Number(e.daysPresent || 0), 0),
    safeRows.reduce((acc, e) => acc + Number(e.daysAbsent || 0), 0),
    safeRows.reduce((acc, e) => acc + Number(e.daysExcusedAbsence || 0), 0),
    safeRows.reduce((acc, e) => acc + Number(e.daysScheduledOff || 0), 0),
    safeRows.reduce((acc, e) => acc + Number(e.daysOnTime || 0), 0),
    safeRows.reduce((acc, e) => acc + Number(e.totalEarlyArrivalMinutes || 0), 0),
    round2(safeRows.reduce((acc, e) => acc + Number(e.totalNetHours || 0), 0)),
    round2(safeRows.reduce((acc, e) => acc + Number(e.totalOvertimeHours || 0), 0)),
    safeRows.reduce((acc, e) => acc + Number(e.totalLateMinutes || 0), 0),
    safeRows.reduce((acc, e) => acc + Number(e.autoClosedCount || 0), 0),
    `${kpis.complianceRate ?? 100}%`,
    `مستحق: ${safeRows.filter((e) => e.bonusEligible).length}`,
  ];

  const breakdownRows = [];
  for (const emp of safeRows) {
    const breakdown = Array.isArray(emp.monthlyBreakdown) ? emp.monthlyBreakdown : [];
    if (breakdown.length <= 1) continue;
    for (const m of breakdown) {
      const netHours =
        m.totalNetHours !== undefined
          ? round2(m.totalNetHours)
          : round2(Number(m.totalNetMinutes || 0) / 60);
      const otHours =
        m.totalOvertimeHours !== undefined
          ? round2(m.totalOvertimeHours)
          : round2(Number(m.totalOvertimeMinutes || 0) / 60);
      breakdownRows.push([
        emp.emp_code || '—',
        emp.name || '—',
        emp.department || '—',
        m.labelAr || m.monthKey || '—',
        Number(m.daysPresent || 0),
        Number(m.daysLate || 0),
        Number(m.daysAbsent || 0),
        Number(m.daysExcusedAbsence || 0),
        netHours,
        otHours,
        Number(m.totalLateMinutes || 0),
        Number(m.punctualityScore ?? 100),
      ]);
    }
  }

  return { safeRows, headers, dataRows, summaryRow, breakdownRows };
}

export function exportHrAttendanceCsv(rows = [], meta = {}) {
  const from = meta.from || '';
  const to = meta.to || '';
  const { headers, dataRows, summaryRow, breakdownRows } = buildHrExportData(rows, meta);
  const fileSlug = from && to ? `${from}_الى_${to}` : new Date().toISOString().slice(0, 10);

  const csvRows = [...dataRows, summaryRow];
  if (breakdownRows.length > 0) {
    csvRows.push([]);
    csvRows.push([
      'تفصيل الشهور',
      'الموظف',
      'القسم',
      'الشهر',
      'أيام الحضور',
      'أيام التأخير',
      'أيام الغياب',
      'غياب بعذر',
      'صافي الساعات',
      'ساعات الإضافي',
      'التأخير (د)',
      'نسبة الالتزام %',
    ]);
    csvRows.push(...breakdownRows);
  }

  downloadExcelCsv(`تقرير_التزام_HR_${fileSlug}.csv`, headers, csvRows);
  return true;
}

export async function exportHrAttendanceExcel(rows = [], meta = {}) {
  const from = meta.from || '';
  const to = meta.to || '';
  const periodLabel = meta.periodLabel || '';
  const storeName = meta.storeName || 'زايد مارت';
  const branchName = meta.branchName || 'الفرع الرئيسي';
  const kpis = meta.kpis || {};
  const { safeRows, headers, dataRows, summaryRow, breakdownRows } = buildHrExportData(rows, meta);

  const fileSlug = from && to ? `${from}_الى_${to}` : new Date().toISOString().slice(0, 10);
  const periodDisplay = periodLabel ? `${periodLabel} (${from || '—'} إلى ${to || '—'})` : `${from || '—'} إلى ${to || '—'}`;

  try {
    const ExcelJS = await loadExcelJS();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = storeName;
    workbook.created = new Date();
    const usedNames = new Set();

    buildStyledWorksheet(workbook, {
      name: 'التزام الموظفين HR',
      title: `تقرير الحضور والالتزام (HR) — ${storeName} (${branchName})`,
      subtitle: `الفترة: ${periodDisplay} | نسبة الالتزام: ${kpis.complianceRate ?? 100}% | مستحقو البونص: ${safeRows.filter((e) => e.bonusEligible).length}`,
      headers,
      rows: dataRows,
      statusColIndexes: [16],
      summaryRow,
      usedNames,
    });

    if (breakdownRows.length > 0) {
      buildStyledWorksheet(workbook, {
        name: 'تفصيل الشهور',
        title: `التفصيل الشهري للحضور — ${storeName} (${branchName})`,
        subtitle: `الفترة: ${periodDisplay} | عدد السجلات الشهرية: ${breakdownRows.length}`,
        headers: [
          'الكود',
          'الموظف',
          'القسم',
          'الشهر',
          'أيام الحضور',
          'أيام التأخير',
          'أيام الغياب',
          'غياب بعذر',
          'صافي الساعات',
          'ساعات الإضافي',
          'إجمالي التأخير (د)',
          'نسبة الالتزام %',
        ],
        rows: breakdownRows,
        statusColIndexes: [],
        usedNames,
      });
    }

    return await saveWorkbookXlsx(workbook, `تقرير_التزام_HR_${fileSlug}.xlsx`);
  } catch {
    exportHrAttendanceCsv(rows, meta);
    return null;
  }
}

/**
 * 2) Export Monthly Payroll to Excel (.xlsx with CSV fallback)
 */
export async function exportPayrollExcel(rows = [], meta = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const month = meta.month || new Date().toISOString().slice(0, 7);
  const storeName = meta.storeName || 'زايد مارت';
  const branchName = meta.branchName || 'الفرع الرئيسي';

  const headers = [
    'الكود',
    'الموظف',
    'القسم',
    'نظام الشفت',
    'أيام الحضور',
    'أيام الغياب',
    'صافي الساعات',
    'ساعات الإضافي',
    'التأخير (د)',
    'الراتب الأساسي',
    'أجر الإضافي',
    'بونص الانتظام',
    'مكافآت يدوية',
    'السُلف',
    'خصم التأخير',
    'خصم الغياب',
    'خصومات يدوية',
    'صافي الراتب المستحق',
  ];

  const dataRows = safeRows.map((r) => [
    r.emp_code || '—',
    r.name || '—',
    r.department || '—',
    formatShiftModeLabel(r),
    Number(r.daysPresent || 0),
    Number(r.daysAbsent || 0),
    round2(r.netHours || 0),
    round2(r.overtimeHours || 0),
    Number(r.totalLateMinutes || 0),
    round2(r.basePay || 0),
    round2(r.overtimePay || 0),
    round2(r.punctualityBonus || 0),
    round2(r.manualBonuses || 0),
    round2(r.advances || 0),
    round2(r.lateDeduction || 0),
    round2(r.absenceDeduction || 0),
    round2(r.manualDeductions || 0),
    round2(r.netSalary || 0),
  ]);

  const sumCol = (fn) => round2(safeRows.reduce((acc, r) => acc + Number(fn(r) || 0), 0));
  const summaryRow = [
    `الإجمالي (${safeRows.length})`,
    '—',
    '—',
    '—',
    sumCol((r) => r.daysPresent),
    sumCol((r) => r.daysAbsent),
    sumCol((r) => r.netHours),
    sumCol((r) => r.overtimeHours),
    sumCol((r) => r.totalLateMinutes),
    sumCol((r) => r.basePay),
    sumCol((r) => r.overtimePay),
    sumCol((r) => r.punctualityBonus),
    sumCol((r) => r.manualBonuses),
    sumCol((r) => r.advances),
    sumCol((r) => r.lateDeduction),
    sumCol((r) => r.absenceDeduction),
    sumCol((r) => r.manualDeductions),
    sumCol((r) => r.netSalary),
  ];

  const adjustmentList = Array.isArray(meta.adjustments)
    ? meta.adjustments
    : safeRows.flatMap((r) =>
        (r.adjustments || []).map((adj) => ({ ...adj, employee_name: r.name }))
      );

  const empNameById = new Map(safeRows.map((r) => [String(r.employee_id), r.name]));

  try {
    const ExcelJS = await loadExcelJS();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = storeName;
    workbook.created = new Date();
    const usedNames = new Set();

    buildStyledWorksheet(workbook, {
      name: 'كشف المرتبات الشهري',
      title: `كشف المرتبات والأجور الشهري — ${storeName} (${branchName})`,
      subtitle: `الشهر: ${month} | عدد الموظفين: ${safeRows.length} | صافي الرواتب: ${formatNum(sumCol((r) => r.netSalary))}`,
      headers,
      rows: dataRows,
      statusColIndexes: [],
      summaryRow,
      usedNames,
    });

    const adjRows = adjustmentList.map((adj) => [
      adj.employee_name || empNameById.get(String(adj.employee_id)) || adj.employee_id || '—',
      adj.month_key || month,
      ADJUSTMENT_TYPE_LABELS[adj.type] || adj.type || '—',
      round2(adj.amount || 0),
      adj.reason || '—',
      adj.created_by || '—',
      adj.created_at ? String(adj.created_at).slice(0, 16).replace('T', ' ') : '—',
    ]);

    buildStyledWorksheet(workbook, {
      name: 'المكافآت والسلف والخصومات',
      title: `تفاصيل التسويات المالية — شهر ${month}`,
      subtitle: `${storeName} (${branchName}) | إجمالي البنود: ${adjRows.length}`,
      headers: ['الموظف', 'الشهر', 'النوع', 'المبلغ', 'السبب', 'مسجل بواسطة', 'التاريخ'],
      rows: adjRows,
      statusColIndexes: [2],
      usedNames,
    });

    return await saveWorkbookXlsx(workbook, `كشف_المرتبات_${month}.xlsx`);
  } catch {
    downloadExcelCsv(`كشف_المرتبات_${month}.csv`, headers, [...dataRows, summaryRow]);
    return null;
  }
}

/**
 * 3) Print Monthly Payroll Sheet as Clean RTL PDF
 */
export function printPayrollPdf(rows = [], meta = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const month = meta.month || new Date().toISOString().slice(0, 7);
  const storeName = meta.storeName || 'زايد مارت';
  const branchName = meta.branchName || 'الفرع الرئيسي';
  const currency = meta.currency || 'ج.م';

  const sumCol = (fn) => round2(safeRows.reduce((acc, r) => acc + Number(fn(r) || 0), 0));
  const totalBase = sumCol((r) => r.basePay);
  const totalAdd = sumCol(
    (r) => Number(r.overtimePay || 0) + Number(r.punctualityBonus || 0) + Number(r.manualBonuses || 0)
  );
  const totalAdvances = sumCol((r) => r.advances);
  const totalDeductions = sumCol(
    (r) =>
      Number(r.lateDeduction || 0) +
      Number(r.absenceDeduction || 0) +
      Number(r.manualDeductions || 0)
  );
  const totalNet = sumCol((r) => r.netSalary);

  const tableRowsHtml =
    safeRows.length > 0
      ? safeRows
          .map((r, idx) => {
            const addTotal = round2(
              Number(r.overtimePay || 0) +
                Number(r.punctualityBonus || 0) +
                Number(r.manualBonuses || 0)
            );
            const dedTotal = round2(
              Number(r.lateDeduction || 0) +
                Number(r.absenceDeduction || 0) +
                Number(r.manualDeductions || 0)
            );
            return `
              <tr>
                <td class="num-ltr">${idx + 1}</td>
                <td>
                  <strong>${escapeHtml(r.name || '—')}</strong>
                  <div style="font-size:10px;color:#526058;">${escapeHtml(r.department || '—')}${r.emp_code ? ` · ${escapeHtml(r.emp_code)}` : ''}</div>
                </td>
                <td><span class="num-ltr">${Number(r.daysPresent || 0)} / ${Number(r.daysAbsent || 0)}</span></td>
                <td><span class="num-ltr">${formatNum(r.netHours || 0, 1)} س</span></td>
                <td><span class="num-ltr">${formatNum(r.overtimeHours || 0, 1)} س</span></td>
                <td><span class="num-ltr">${Number(r.totalLateMinutes || 0)} د</span></td>
                <td><span class="num-ltr">${formatNum(r.basePay || 0)}</span></td>
                <td><span class="num-ltr" style="color:#16A34A;font-weight:600;">+${formatNum(addTotal)}</span></td>
                <td><span class="num-ltr" style="color:#D97706;font-weight:600;">-${formatNum(r.advances || 0)}</span></td>
                <td><span class="num-ltr" style="color:#DC2626;font-weight:600;">-${formatNum(dedTotal)}</span></td>
                <td><span class="num-ltr" style="color:#11442B;font-weight:800;">${formatNum(r.netSalary || 0)}</span></td>
              </tr>
            `;
          })
          .join('')
      : `<tr><td colspan="11" style="text-align:center;padding:18px;color:#526058;">لا توجد سجلات رواتب لهذا الشهر</td></tr>`;

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <title>كشف المرتبات — ${escapeHtml(month)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    ${SHARED_PRINT_CSS}
  </style>
</head>
<body>
  <div class="print-toolbar">
    <button class="btn-print" onclick="window.print()">طباعة / حفظ كملف PDF</button>
  </div>
  <div class="doc-header">
    <div>
      <h1 class="doc-title">كشف المرتبات والأجور الشهري — ${escapeHtml(storeName)}</h1>
      <p class="doc-sub">الفرع: ${escapeHtml(branchName)} | الفترة المالية: <span class="num-ltr">${escapeHtml(month)}</span></p>
    </div>
    <div class="doc-meta">
      <div>تاريخ الإصدار: <span class="num-ltr">${escapeHtml(new Date().toLocaleDateString('en-CA'))}</span></div>
      <div>عدد الموظفين: <span class="num-ltr">${safeRows.length}</span></div>
    </div>
  </div>
  <div class="kpi-grid">
    <div class="kpi-box"><div class="kpi-label">إجمالي الأساسي</div><div class="kpi-val num-ltr">${escapeHtml(formatMoney(totalBase, currency))}</div></div>
    <div class="kpi-box"><div class="kpi-label">الإضافي والبونص</div><div class="kpi-val num-ltr">${escapeHtml(formatMoney(totalAdd, currency))}</div></div>
    <div class="kpi-box"><div class="kpi-label">السُلف</div><div class="kpi-val num-ltr">${escapeHtml(formatMoney(totalAdvances, currency))}</div></div>
    <div class="kpi-box"><div class="kpi-label">الخصومات</div><div class="kpi-val num-ltr">${escapeHtml(formatMoney(totalDeductions, currency))}</div></div>
    <div class="kpi-box" style="background:#E8F7EE;border-color:#22A05B;"><div class="kpi-label" style="color:#11442B;">صافي الرواتب المستحقة</div><div class="kpi-val num-ltr">${escapeHtml(formatMoney(totalNet, currency))}</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>الموظف</th>
        <th>حضور / غياب</th>
        <th>الساعات</th>
        <th>الإضافي</th>
        <th>التأخير</th>
        <th>الأساسي</th>
        <th>إضافي وبونص</th>
        <th>السُلف</th>
        <th>الخصومات</th>
        <th>صافي الراتب (${escapeHtml(currency)})</th>
      </tr>
    </thead>
    <tbody>${tableRowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="6">الإجمالي العام (${safeRows.length} موظف)</td>
        <td class="num-ltr">${formatNum(totalBase)}</td>
        <td class="num-ltr">+${formatNum(totalAdd)}</td>
        <td class="num-ltr">-${formatNum(totalAdvances)}</td>
        <td class="num-ltr">-${formatNum(totalDeductions)}</td>
        <td class="num-ltr">${formatNum(totalNet)} ${escapeHtml(currency)}</td>
      </tr>
    </tfoot>
  </table>
  <div class="sign-row">
    <div class="sign-box">إعداد: المحاسب</div>
    <div class="sign-box">مراجعة: الموارد البشرية (HR)</div>
    <div class="sign-box">اعتماد: الإدارة العامة</div>
  </div>
</body>
</html>`;

  return openRtlPrintDocument(`كشف_المرتبات_${month}`, html, `كشف_المرتبات_${month}.html`);
}

/**
 * 4) Print Single Employee Payslip as Clean RTL PDF
 */
export function printSinglePayslipPdf(row, meta = {}) {
  if (!row) return false;
  const month = meta.month || new Date().toISOString().slice(0, 7);
  const storeName = meta.storeName || 'زايد مارت';
  const branchName = meta.branchName || 'الفرع الرئيسي';
  const currency = meta.currency || 'ج.م';

  const earningsTotal = round2(
    Number(row.basePay || 0) +
      Number(row.overtimePay || 0) +
      Number(row.punctualityBonus || 0) +
      Number(row.manualBonuses || 0)
  );
  const deductionsTotal = round2(
    Number(row.advances || 0) +
      Number(row.lateDeduction || 0) +
      Number(row.absenceDeduction || 0) +
      Number(row.manualDeductions || 0)
  );

  const adjustments = Array.isArray(row.adjustments) ? row.adjustments : [];
  const adjHtml =
    adjustments.length > 0
      ? `
      <div style="margin-top:16px;">
        <h3 style="font-size:13px;color:#11442B;margin:0 0 8px 0;">تفاصيل المكافآت والسلف والخصومات</h3>
        <table>
          <thead>
            <tr>
              <th>النوع</th>
              <th>المبلغ</th>
              <th>السبب</th>
              <th>بواسطة</th>
            </tr>
          </thead>
          <tbody>
            ${adjustments
              .map(
                (adj) => `
              <tr>
                <td>${escapeHtml(ADJUSTMENT_TYPE_LABELS[adj.type] || adj.type)}</td>
                <td class="num-ltr">${escapeHtml(formatMoney(adj.amount || 0, currency))}</td>
                <td>${escapeHtml(adj.reason || '—')}</td>
                <td>${escapeHtml(adj.created_by || '—')}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
      : '';

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <title>قسيمة راتب — ${escapeHtml(row.name || '')} (${escapeHtml(month)})</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    ${SHARED_PRINT_CSS}
    .payslip-wrap { max-width: 720px; margin: 0 auto; }
    .info-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 16px;
      background: #FFFFFF;
      border: 1px solid #E5ECE7;
      border-radius: 12px;
      padding: 12px 14px;
      font-size: 12px;
    }
    .split-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 16px;
    }
    .net-banner {
      background: #E8F7EE;
      border: 1.5px solid #22A05B;
      border-radius: 12px;
      padding: 14px 18px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
  </style>
</head>
<body>
  <div class="payslip-wrap">
    <div class="print-toolbar">
      <button class="btn-print" onclick="window.print()">طباعة قسيمة الراتب / PDF</button>
    </div>
    <div class="doc-header">
      <div>
        <h1 class="doc-title">قسيمة راتب شهرية — ${escapeHtml(storeName)}</h1>
        <p class="doc-sub">الفرع: ${escapeHtml(branchName)} | شهر: <span class="num-ltr">${escapeHtml(month)}</span></p>
      </div>
      <div class="doc-meta">
        <div>تاريخ الاستخراج: <span class="num-ltr">${escapeHtml(new Date().toLocaleDateString('en-CA'))}</span></div>
        <div>نسبة الالتزام: <span class="num-ltr">${Number(row.punctualityScore ?? 100)}%</span></div>
      </div>
    </div>
    <div class="info-grid">
      <div><strong>اسم الموظف:</strong> ${escapeHtml(row.name || '—')}</div>
      <div><strong>الكود الوظيفي:</strong> <span class="num-ltr">${escapeHtml(row.emp_code || '—')}</span></div>
      <div><strong>القسم:</strong> ${escapeHtml(row.department || '—')}</div>
      <div><strong>نظام الشفت:</strong> ${escapeHtml(formatShiftModeLabel(row))}</div>
      <div><strong>أيام العمل / الغياب:</strong> <span class="num-ltr">${Number(row.daysPresent || 0)} حضور / ${Number(row.daysAbsent || 0)} غياب</span></div>
      <div><strong>صافي الساعات / الإضافي:</strong> <span class="num-ltr">${formatNum(row.netHours || 0, 1)} س / ${formatNum(row.overtimeHours || 0, 1)} س</span></div>
    </div>
    <div class="split-grid">
      <table>
        <thead><tr><th colspan="2">المستحقات والإضافات</th></tr></thead>
        <tbody>
          <tr><td>الراتب الأساسي / العمل</td><td class="num-ltr">${escapeHtml(formatMoney(row.basePay || 0, currency))}</td></tr>
          <tr><td>أجر الساعات الإضافية</td><td class="num-ltr">${escapeHtml(formatMoney(row.overtimePay || 0, currency))}</td></tr>
          <tr><td>بونص الالتزام بالدوام</td><td class="num-ltr">${escapeHtml(formatMoney(row.punctualityBonus || 0, currency))}</td></tr>
          <tr><td>مكافآت وبونص يدوي</td><td class="num-ltr">${escapeHtml(formatMoney(row.manualBonuses || 0, currency))}</td></tr>
        </tbody>
        <tfoot>
          <tr><td>إجمالي المستحقات</td><td class="num-ltr">${escapeHtml(formatMoney(earningsTotal, currency))}</td></tr>
        </tfoot>
      </table>
      <table>
        <thead><tr><th colspan="2" style="background:#991B1B;">الاستقطاعات والسُلف</th></tr></thead>
        <tbody>
          <tr><td>السُلف المسجلة</td><td class="num-ltr">${escapeHtml(formatMoney(row.advances || 0, currency))}</td></tr>
          <tr><td>خصم التأخير (<span class="num-ltr">${Number(row.totalLateMinutes || 0)}</span> د)</td><td class="num-ltr">${escapeHtml(formatMoney(row.lateDeduction || 0, currency))}</td></tr>
          <tr><td>خصم الغياب (<span class="num-ltr">${Number(row.daysAbsent || 0)}</span> يوم)</td><td class="num-ltr">${escapeHtml(formatMoney(row.absenceDeduction || 0, currency))}</td></tr>
          <tr><td>خصومات يدوية أخرى</td><td class="num-ltr">${escapeHtml(formatMoney(row.manualDeductions || 0, currency))}</td></tr>
        </tbody>
        <tfoot>
          <tr><td style="background:#FEF2F2;color:#991B1B;">إجمالي الاستقطاعات</td><td class="num-ltr" style="background:#FEF2F2;color:#991B1B;">${escapeHtml(formatMoney(deductionsTotal, currency))}</td></tr>
        </tfoot>
      </table>
    </div>
    <div class="net-banner">
      <div>
        <div style="font-size:12px;color:#11442B;font-weight:700;">صافي الراتب المستحق للصرف</div>
        <div style="font-size:11px;color:#526058;">${row.bonusEligible ? 'مستحق لبونص الالتزام الشهري' : escapeHtml(row.bonusReason || '')}</div>
      </div>
      <div class="num-ltr" style="font-size:22px;font-weight:800;color:#11442B;">${escapeHtml(formatMoney(row.netSalary || 0, currency))}</div>
    </div>
    ${adjHtml}
    <div class="sign-row">
      <div class="sign-box">توقيع الموظف بالاستلام</div>
      <div class="sign-box">المحاسب</div>
      <div class="sign-box">اعتماد الإدارة</div>
    </div>
  </div>
</body>
</html>`;

  const slug = String(row.name || 'employee').replace(/\s+/g, '_');
  return openRtlPrintDocument(`قسيمة_راتب_${slug}_${month}`, html, `قسيمة_راتب_${slug}_${month}.html`);
}

/**
 * Print HR Attendance Matrix as Clean RTL PDF
 * Supports 1-6 month ranges, daysExcusedAbsence, periodLabel, and Monthly Breakdown section.
 */
export function printHrAttendancePdf(rows = [], meta = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const from = meta.from || '';
  const to = meta.to || '';
  const periodLabel = meta.periodLabel || '';
  const storeName = meta.storeName || 'زايد مارت';
  const branchName = meta.branchName || 'الفرع الرئيسي';
  const kpis = meta.kpis || {};
  const { breakdownRows } = buildHrExportData(safeRows, meta);

  const periodText = periodLabel
    ? `${escapeHtml(periodLabel)} (<span class="num-ltr">${escapeHtml(from)} -> ${escapeHtml(to)}</span>)`
    : `<span class="num-ltr">${escapeHtml(from)} -> ${escapeHtml(to)}</span>`;

  const bodyHtml =
    safeRows.length > 0
      ? safeRows
          .map(
            (emp, idx) => `
          <tr>
            <td class="num-ltr">${idx + 1}</td>
            <td><strong>${escapeHtml(emp.name || '—')}</strong><div style="font-size:10px;color:#526058;">${escapeHtml(emp.department || '—')}</div></td>
            <td>${escapeHtml(formatShiftModeLabel(emp))}</td>
            <td class="num-ltr">${Number(emp.daysPresent || 0)} / ${Number(emp.daysAbsent || 0)} / ${Number(emp.daysExcusedAbsence || 0)} / ${Number(emp.daysScheduledOff || 0)}</td>
            <td class="num-ltr">${Number(emp.daysOnTime || 0)}</td>
            <td class="num-ltr">${Number(emp.totalEarlyArrivalMinutes || 0)} د</td>
            <td class="num-ltr">${formatNum(emp.totalNetHours || 0, 1)} س</td>
            <td class="num-ltr">${formatNum(emp.totalOvertimeHours || 0, 1)} س</td>
            <td class="num-ltr">${Number(emp.totalLateMinutes || 0)} د</td>
            <td class="num-ltr">${Number(emp.punctualityScore ?? 100)}%</td>
            <td>${emp.bonusEligible ? '<span class="pill-ok">مستحق بونص</span>' : Number(emp.pendingReviewCount || 0) > 0 ? '<span class="pill-warn">مراجعة إغلاق</span>' : '—'}</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="11" style="text-align:center;padding:18px;color:#526058;">لا توجد سجلات حضور في هذه الفترة</td></tr>`;

  const breakdownHtml =
    breakdownRows.length > 0
      ? `
      <div style="margin-top:20px;page-break-inside:auto;">
        <h2 style="font-size:15px;color:#11442B;margin:0 0 8px 0;">التفصيل الشهري للحضور خلال الفترة</h2>
        <table>
          <thead>
            <tr>
              <th>الكود</th>
              <th>الموظف</th>
              <th>القسم</th>
              <th>الشهر</th>
              <th>حضور</th>
              <th>تأخير (أيام)</th>
              <th>غياب</th>
              <th>بعذر</th>
              <th>صافي الساعات</th>
              <th>الإضافي</th>
              <th>التأخير (د)</th>
              <th>الالتزام</th>
            </tr>
          </thead>
          <tbody>
            ${breakdownRows
              .map(
                (r) => `
              <tr>
                <td class="num-ltr">${escapeHtml(r[0])}</td>
                <td><strong>${escapeHtml(r[1])}</strong></td>
                <td>${escapeHtml(r[2])}</td>
                <td>${escapeHtml(r[3])}</td>
                <td class="num-ltr">${r[4]}</td>
                <td class="num-ltr">${r[5]}</td>
                <td class="num-ltr">${r[6]}</td>
                <td class="num-ltr">${r[7]}</td>
                <td class="num-ltr">${formatNum(r[8], 1)} س</td>
                <td class="num-ltr">${formatNum(r[9], 1)} س</td>
                <td class="num-ltr">${r[10]} د</td>
                <td class="num-ltr">${r[11]}%</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>`
      : '';

  const html = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <title>تقرير التزام الحضور (HR) — ${escapeHtml(from)} إلى ${escapeHtml(to)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    ${SHARED_PRINT_CSS}
  </style>
</head>
<body>
  <div class="print-toolbar">
    <button class="btn-print" onclick="window.print()">طباعة / حفظ كملف PDF</button>
  </div>
  <div class="doc-header">
    <div>
      <h1 class="doc-title">تقرير الموارد البشرية للحضور والالتزام — ${escapeHtml(storeName)}</h1>
      <p class="doc-sub">الفرع: ${escapeHtml(branchName)} | الفترة: ${periodText}</p>
    </div>
    <div class="doc-meta">
      <div>تاريخ الطباعة: <span class="num-ltr">${escapeHtml(new Date().toLocaleDateString('en-CA'))}</span></div>
      <div>عدد الموظفين: <span class="num-ltr">${safeRows.length}</span></div>
    </div>
  </div>
  <div class="kpi-grid">
    <div class="kpi-box"><div class="kpi-label">نسبة الالتزام</div><div class="kpi-val num-ltr">${Number(kpis.complianceRate ?? 100)}%</div></div>
    <div class="kpi-box"><div class="kpi-label">إجمالي ساعات العمل</div><div class="kpi-val num-ltr">${formatNum(kpis.totalWorkedHours || 0, 1)} س</div></div>
    <div class="kpi-box"><div class="kpi-label">ساعات الإضافي</div><div class="kpi-val num-ltr">${formatNum(kpis.totalOvertimeHours || 0, 1)} س</div></div>
    <div class="kpi-box"><div class="kpi-label">الغياب / بعذر</div><div class="kpi-val num-ltr">${Number(kpis.totalAbsentDays || 0)} / ${Number(kpis.totalExcusedDays || 0)}</div></div>
    <div class="kpi-box"><div class="kpi-label">إجمالي التأخير</div><div class="kpi-val num-ltr">${Number(kpis.totalLateMinutes || 0)} د</div></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>الموظف</th>
        <th>نظام الشفت</th>
        <th>حضور / غياب / بعذر / إجازة</th>
        <th>أيام بالموعد</th>
        <th>حضور مبكر</th>
        <th>ساعات العمل</th>
        <th>الإضافي</th>
        <th>التأخير</th>
        <th>الالتزام</th>
        <th>البونص / الحالة</th>
      </tr>
    </thead>
    <tbody>${bodyHtml}</tbody>
  </table>
  ${breakdownHtml}
</body>
</html>`;

  return openRtlPrintDocument(`تقرير_HR_${from}_${to}`, html, `تقرير_HR_${from}_${to}.html`);
}

export const printHrAttendanceReport = printHrAttendancePdf;

/**
 * 5) Build Clean Zero-Emoji WhatsApp HR Summary
 */
export function buildHrWhatsAppSummary(summary = {}, meta = {}) {
  const storeName = meta.storeName || 'زايد مارت';
  const branchName = meta.branchName || 'الفرع الرئيسي';
  const from = summary.from || meta.from || '';
  const to = summary.to || meta.to || '';
  const periodLabel = summary.periodLabel || meta.periodLabel || '';
  const kpis = summary.kpis || meta.kpis || {};
  const employees = Array.isArray(summary.employees)
    ? summary.employees
    : Array.isArray(meta.employees)
      ? meta.employees
      : [];

  const bonusList = employees.filter((e) => e.bonusEligible);
  const reviewList = employees.filter((e) => Number(e.pendingReviewCount || 0) > 0);
  const totalAbsentDays = kpis.totalAbsentDays ?? employees.reduce((acc, e) => acc + Number(e.daysAbsent || 0), 0);
  const totalExcusedDays = kpis.totalExcusedDays ?? employees.reduce((acc, e) => acc + Number(e.daysExcusedAbsence || 0), 0);
  const topLate = [...employees]
    .filter((e) => Number(e.totalLateMinutes || 0) > 0)
    .sort((a, b) => Number(b.totalLateMinutes || 0) - Number(a.totalLateMinutes || 0))
    .slice(0, 5);

  const periodStr = periodLabel
    ? `${periodLabel} (${from || '—'} إلى ${to || '—'})`
    : `${from || '—'} إلى ${to || '—'}`;

  const lines = [
    `*ملخص الموارد البشرية (HR) — ${storeName} (${branchName})*`,
    `الفترة: ${periodStr}`,
    `--------------------------------`,
    `*مؤشرات الأداء:*`,
    `- نسبة الالتزام العامة: ${kpis.complianceRate ?? 100}%`,
    `- إجمالي ساعات العمل: ${round2(kpis.totalWorkedHours || 0)} ساعة`,
    `- ساعات الإضافي: ${round2(kpis.totalOvertimeHours || 0)} ساعة`,
    `- الغياب / الإجازات بعذر: ${totalAbsentDays} غياب · ${totalExcusedDays} بعذر`,
    `- مستحقو بونص الانتظام: ${bonusList.length} من أصل ${employees.length} موظف`,
    `- ورديات تحتاج مراجعة الإغلاق التلقائي: ${kpis.pendingAutoClosedCount ?? 0}`,
    `- إجمالي دقائق التأخير: ${kpis.totalLateMinutes ?? 0} دقيقة`,
  ];

  if (bonusList.length > 0) {
    lines.push('');
    lines.push(`*مستحقو البونص (${bonusList.length}):*`);
    lines.push(bonusList.slice(0, 10).map((e) => `- ${e.name} (${e.department || '—'})`).join('\n'));
  }

  if (reviewList.length > 0) {
    lines.push('');
    lines.push(`*ورديات بانتظار مراجعة الإغلاق التلقائي:*`);
    lines.push(
      reviewList
        .slice(0, 8)
        .map((e) => `- ${e.name}: ${e.pendingReviewCount} وردية`)
        .join('\n')
    );
  }

  if (topLate.length > 0) {
    lines.push('');
    lines.push(`*أعلى حالات التأخير:*`);
    lines.push(topLate.map((e) => `- ${e.name}: ${e.totalLateMinutes} دقيقة`).join('\n'));
  }

  return lines.join('\n');
}
