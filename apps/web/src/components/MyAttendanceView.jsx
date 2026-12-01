import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeShiftDurationHours,
  DEFAULT_TIMEZONE,
  formatShiftDurationArabic,
  getCairoDateKey,
  getZonedParts,
} from '@zayed-mart/shared';
import { apiRequest } from '../lib/api.js';
import { playSuccessChime } from '../lib/audio.js';
import { formatShiftRangeArabic, formatTimeArabic } from '../lib/exportUtils.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  GroupedList,
  Icon,
  RoleAvatar,
  StatusDot,
} from './ui/index.js';

const BREAK_DURATIONS = [15, 30, 45, 60];
const BREAK_REASONS = ['غداء', 'صلاة', 'استراحة', 'ظرف طارئ'];
const REOPEN_SHIFT_REASONS = [
  'شفت عادي جديد',
  'بداية يوم عمل جديد',
  'بعد شفت ليلي',
  'تبديل مواعيد',
];
const EXTRA_SHIFT_REASONS = [
  'عمل إضافي / أوفر تايم',
  'شفت ثاني / مسائي',
  'تغطية زميل',
  'عودة للعمل',
];

const REQUEST_TYPE_META = {
  check_in: { label: 'طلب حضور', icon: 'how_to_reg', tone: 'success' },
  break_start: { label: 'طلب بريك', icon: 'free_breakfast', tone: 'warning' },
  break_end: { label: 'عودة من البريك', icon: 'play_arrow', tone: 'primary' },
  check_out: { label: 'طلب انصراف', icon: 'logout', tone: 'danger' },
};

const SHIFT_MODE_LABELS = {
  standard: 'شفت عادي',
  night_cross_day: 'شفت ليلي',
  shift_24h: '24 ساعة',
  flexible: 'مرن',
  reopen_new_shift: 'شفت جديد',
  extra_shift: 'شفت إضافي',
};

function getCheckInBadgeFromNote(note) {
  const s = String(note || '');
  if (s.includes('[إعادة فتح - شفت جديد]')) {
    return { label: 'إعادة فتح · شفت جديد', tone: 'primary' };
  }
  if (s.includes('[شفت إضافي]') || s.includes('[شفت ثاني]')) {
    return { label: 'حضور إضافي', tone: 'accent' };
  }
  return null;
}

function formatCairoHHMM(isoOrDate) {
  if (!isoOrDate) return '—';
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '—';
  return getZonedParts(d, DEFAULT_TIMEZONE).hhmm;
}

function formatCairoTodayArabic() {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: DEFAULT_TIMEZONE,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date());
  } catch {
    return getCairoDateKey();
  }
}

function formatElapsedHMS(startIso, nowMs) {
  if (!startIso) return '00:00:00';
  const startMs = new Date(startIso).getTime();
  if (Number.isNaN(startMs)) return '00:00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatElapsedMS(startIso, nowMs) {
  if (!startIso) return '00:00';
  const startMs = new Date(startIso).getTime();
  if (Number.isNaN(startMs)) return '00:00';
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildFallbackShiftState({ emp, attendanceLogs = [], maxBreakMinutes = 30 }) {
  const todayKey = getCairoDateKey();
  if (!emp) {
    return {
      isOpen: false,
      isOnBreak: false,
      shiftDateKey: todayKey,
      latestLog: null,
      checkInLog: null,
      activeShift: null,
      scheduled: null,
      nextCheckInAvailability: { canCheckIn: true },
      pendingRequest: null,
    };
  }
  const empLogs = (attendanceLogs || [])
    .filter((l) => l.employee_id === emp.id)
    .sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const latestLog = empLogs[empLogs.length - 1] || null;
  let checkInLog = null;
  for (let i = empLogs.length - 1; i >= 0; i -= 1) {
    if (empLogs[i].action_type === 'check_out') break;
    if (empLogs[i].action_type === 'check_in') {
      checkInLog = empLogs[i];
      break;
    }
  }
  const isOpen =
    emp.currentStatus === 'present' ||
    emp.currentStatus === 'on_break' ||
    Boolean(
      latestLog &&
        (latestLog.action_type === 'check_in' ||
          latestLog.action_type === 'break_start' ||
          latestLog.action_type === 'break_end')
    );
  const isOnBreak =
    emp.currentStatus === 'on_break' ||
    Boolean(latestLog && latestLog.action_type === 'break_start');
  const durationHours =
    emp.shiftDurationHours ||
    computeShiftDurationHours(
      emp.shift_start,
      emp.shift_end,
      emp.shift_mode,
      emp.shift_duration_hours
    );
  return {
    isOpen,
    isOnBreak,
    shiftDateKey: emp.shiftDateKey || todayKey,
    latestLog,
    checkInLog: checkInLog || (emp.checkInTime ? { timestamp: emp.checkInTime, late_minutes: emp.lateMinutes || 0 } : null),
    activeShift: {
      check_in_at: emp.checkInTime || checkInLog?.timestamp || '',
      late_minutes: emp.lateMinutes || checkInLog?.late_minutes || 0,
      early_arrival_minutes: emp.earlyArrivalMinutes || 0,
      total_break_minutes: emp.totalBreakMinutes || 0,
      scheduled_duration_minutes: Math.round(durationHours * 60),
    },
    scheduled: {
      shiftMode: emp.shift_mode || 'standard',
      shiftStart: emp.shift_start || '08:00',
      shiftEnd: emp.shift_end || '20:00',
      durationHours,
      isDayOff: Boolean(emp.isScheduledOff),
    },
    nextCheckInAvailability: emp.nextCheckInAvailability || { canCheckIn: !isOpen },
    pendingRequest: null,
    allowedBreakMinutes: emp.allowedBreakMinutes || maxBreakMinutes || 30,
  };
}

const RequestTimelineRow = React.memo(function RequestTimelineRow({
  req,
  cancellingId,
  onCancel,
}) {
  const meta = REQUEST_TYPE_META[req.request_type] || {
    label: req.request_type,
    icon: 'history',
    tone: 'neutral',
  };
  const submitHHMM = formatTimeArabic(req.requested_at);
  const approvedHHMM = formatTimeArabic(req.approved_effective_at || req.reviewed_at);
  const isPending = req.status === 'pending';
  const isApproved = req.status === 'approved';
  const isRejected = req.status === 'rejected';
  const isCancelling = cancellingId === req.id;
  const checkInModeBadge =
    req.request_type === 'check_in' ? getCheckInBadgeFromNote(req.employee_note) : null;

  return (
    <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div className="flex items-start gap-3 min-w-0 flex-1">
        <div
          className={`w-10 h-10 rounded-[var(--g-radius-md)] flex items-center justify-center shrink-0 ${
            isApproved
              ? 'bg-primary-container text-on-primary-container'
              : isRejected
              ? 'bg-danger-bg text-danger'
              : isPending
              ? 'bg-[var(--g-urgent-bg)] text-[var(--g-urgent)]'
              : 'bg-surface-2 text-ink-muted'
          }`}
        >
          <Icon name={meta.icon} size={18} filled={isApproved} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-bold text-ink">{meta.label}</span>
            {checkInModeBadge && (
              <Badge tone={checkInModeBadge.tone}>{checkInModeBadge.label}</Badge>
            )}
            <span className="num-ltr text-xs font-semibold text-ink-muted" dir="ltr">
              {submitHHMM}
            </span>
            {req.request_type === 'break_start' && req.requested_break_minutes > 0 && (
              <Badge tone="warning" numeric>
                {req.requested_break_minutes} د{req.break_reason ? ` · ${req.break_reason}` : ''}
              </Badge>
            )}
          </div>

          {req.employee_note && (
            <p className="text-xs text-ink-muted m-0 mt-0.5 truncate">{req.employee_note}</p>
          )}

          <div className="mt-1.5 flex items-center gap-2 flex-wrap">
            {isPending && (
              <Badge tone="orange" icon="notifications_active" dot pulse>
                بانتظار تأكيد الأمن
              </Badge>
            )}
            {isApproved && (
              <Badge tone="success" icon="check" iconFilled>
                <span>
                  تم التأكيد بواسطة الأمن —{' '}
                  <span className="num-ltr" dir="ltr">
                    {approvedHHMM}
                  </span>
                </span>
              </Badge>
            )}
            {isRejected && (
              <Badge tone="danger" icon="error_outline">
                مرفوض — {req.rejection_reason || 'لم يذكر السبب'}
              </Badge>
            )}
            {req.status === 'cancelled' && <Badge tone="neutral">ملغي</Badge>}
          </div>
        </div>
      </div>

      {isPending && (
        <div className="flex items-center justify-end shrink-0">
          <Button
            variant="dangerTonal"
            size="md"
            icon="close"
            loading={isCancelling}
            disabled={Boolean(cancellingId && !isCancelling)}
            onClick={() => onCancel(req)}
            className="min-h-[48px] sm:min-h-[40px] w-full sm:w-auto"
          >
            إلغاء
          </Button>
        </div>
      )}
    </div>
  );
});

/**
 * Employee Self-Request Attendance Workspace (`حضوري` / `MyAttendanceView`).
 * Pure bright white + fresh soft green UI (`#F6FAF7` / `#FFFFFF` / `#22A05B` / `#E8F7EE` / `#E85D26`),
 * zero emojis, `.num-ltr` on all clocks & timers, and >=48px thumb-friendly touch targets.
 */
export default function MyAttendanceView({
  authUser = null,
  myProfile = null,
  employees = [],
  attendanceLogs = [],
  maxBreakMinutes = 30,
  onRefresh,
  onToast,
}) {
  const [mineData, setMineData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [offlineError, setOfflineError] = useState('');
  const [submittingType, setSubmittingType] = useState('');
  const [cancellingId, setCancellingId] = useState('');

  const [selectedBreakMinutes, setSelectedBreakMinutes] = useState(
    BREAK_DURATIONS.includes(Number(maxBreakMinutes)) ? Number(maxBreakMinutes) : 30
  );
  const [selectedBreakReason, setSelectedBreakReason] = useState('غداء');
  const [breakNote, setBreakNote] = useState('');
  const [postCheckoutMode, setPostCheckoutMode] = useState('reopen_new_shift');
  const [selectedReopenReason, setSelectedReopenReason] = useState('شفت عادي جديد');
  const [selectedExtraReason, setSelectedExtraReason] = useState('عمل إضافي / أوفر تايم');
  const [extraShiftNote, setExtraShiftNote] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadMine = useCallback(async ({ silent = false } = {}) => {
    if (!silent && !hasLoadedRef.current) setLoading(true);
    try {
      const res = await apiRequest('/api/attendance-requests/mine', 'GET');
      if (!mountedRef.current) return;
      if (res?.ok) {
        hasLoadedRef.current = true;
        setMineData(res);
        setOfflineError('');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setOfflineError(err?.message || 'تعذر مزامنة حالة طلباتك حالياً');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMine();
  }, [loadMine, attendanceLogs, onRefresh]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleSync = () => loadMine({ silent: true });
    window.addEventListener('zayed:attendance-requests-updated', handleSync);
    window.addEventListener('zayed:store-changed', handleSync);
    return () => {
      window.removeEventListener('zayed:attendance-requests-updated', handleSync);
      window.removeEventListener('zayed:store-changed', handleSync);
    };
  }, [loadMine]);

  const fallbackEmp = useMemo(() => {
    const targetId = myProfile?.employee_id || authUser?.employee_id || '';
    if (targetId) {
      const match = (employees || []).find((e) => e.id === targetId);
      if (match) return match;
    }
    if (myProfile?.employee) return myProfile.employee;
    return null;
  }, [employees, myProfile, authUser]);

  const employee = mineData?.employee || fallbackEmp;
  const shiftState = useMemo(() => {
    if (mineData?.shiftState) return mineData.shiftState;
    return buildFallbackShiftState({ emp: fallbackEmp, attendanceLogs, maxBreakMinutes });
  }, [mineData, fallbackEmp, attendanceLogs, maxBreakMinutes]);

  const isOpen = Boolean(shiftState?.isOpen);
  const isOnBreak = Boolean(shiftState?.isOnBreak);

  useEffect(() => {
    const intervalMs = isOpen || isOnBreak ? 1000 : 30000;
    const id = setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [isOpen, isOnBreak]);

  const scheduled = shiftState?.scheduled || null;
  const shiftMode = scheduled?.shiftMode || employee?.shift_mode || 'standard';
  const shiftStart = scheduled?.shiftStart || employee?.shift_start || '08:00';
  const shiftEnd = scheduled?.shiftEnd || employee?.shift_end || '20:00';
  const durationHours =
    Number(scheduled?.durationHours) ||
    computeShiftDurationHours(shiftStart, shiftEnd, shiftMode, employee?.shift_duration_hours);
  const scheduledDurationMinutes =
    Number(shiftState?.activeShift?.scheduled_duration_minutes) ||
    Math.round(durationHours * 60);

  const checkInTimestamp =
    shiftState?.checkInLog?.timestamp ||
    shiftState?.activeShift?.check_in_at ||
    fallbackEmp?.checkInTime ||
    '';

  const elapsedShiftMinutes = useMemo(() => {
    if (!checkInTimestamp || !isOpen) return 0;
    const startMs = new Date(checkInTimestamp).getTime();
    if (Number.isNaN(startMs)) return 0;
    return Math.max(0, Math.floor((nowMs - startMs) / 60000));
  }, [checkInTimestamp, isOpen, nowMs]);

  const progressPct = useMemo(() => {
    if (!isOpen || scheduledDurationMinutes <= 0) {
      return shiftState?.latestLog?.action_type === 'check_out' ? 100 : 0;
    }
    return Math.min(100, Math.max(0, Math.round((elapsedShiftMinutes / scheduledDurationMinutes) * 100)));
  }, [isOpen, elapsedShiftMinutes, scheduledDurationMinutes, shiftState?.latestLog?.action_type]);

  const lateMinutes = Number(
    shiftState?.activeShift?.late_minutes ??
      shiftState?.checkInLog?.late_minutes ??
      fallbackEmp?.lateMinutes ??
      0
  );
  const earlyArrivalMinutes = Number(
    shiftState?.activeShift?.early_arrival_minutes ?? fallbackEmp?.earlyArrivalMinutes ?? 0
  );
  const usedBreakMinutes = Number(
    shiftState?.activeShift?.total_break_minutes ?? fallbackEmp?.totalBreakMinutes ?? 0
  );
  const breakAllowedForCurrent = Number(
    shiftState?.latestLog?.allowed_break_minutes || maxBreakMinutes || 30
  );
  const activeBreakStartIso = isOnBreak ? shiftState?.latestLog?.timestamp : '';
  const activeBreakElapsedMin = useMemo(() => {
    if (!activeBreakStartIso) return 0;
    const ms = new Date(activeBreakStartIso).getTime();
    if (Number.isNaN(ms)) return 0;
    return Math.max(0, Math.floor((nowMs - ms) / 60000));
  }, [activeBreakStartIso, nowMs]);
  const isBreakExceeded = isOnBreak && activeBreakElapsedMin > breakAllowedForCurrent;

  const pendingRequest = shiftState?.pendingRequest || null;
  const nextCheckInAvailability = shiftState?.nextCheckInAvailability || { canCheckIn: true };
  const requests = mineData?.requests || [];
  const todayKey = getCairoDateKey();
  const todayRequests = useMemo(
    () => requests.filter((r) => r.date_key === todayKey || r.status === 'pending'),
    [requests, todayKey]
  );

  const displayName =
    employee?.name || myProfile?.display_name || authUser?.display_name || 'زميلنا';
  const deptOrRole =
    employee?.department ||
    myProfile?.department ||
    myProfile?.role_label ||
    authUser?.role_label ||
    'فريق العمل';
  const todayArabicDate = useMemo(() => formatCairoTodayArabic(), []);

  async function submitSelfRequest(requestType, overrides = null) {
    if (submittingType || !employee || pendingRequest) return;
    setSubmittingType(requestType);
    try {
      const payload = { request_type: requestType, ...(overrides || {}) };
      if (requestType === 'break_start') {
        payload.requested_break_minutes = Number(selectedBreakMinutes) || Number(maxBreakMinutes) || 30;
        payload.break_reason = selectedBreakReason;
        if (breakNote.trim()) payload.employee_note = breakNote.trim();
      } else if (
        requestType === 'check_in' &&
        (payload.check_in_mode === 'reopen_new_shift' || payload.check_in_mode === 'extra_shift' || payload.is_extra_shift) &&
        !payload.employee_note
      ) {
        const chipReason =
          payload.check_in_mode === 'reopen_new_shift' ? selectedReopenReason : selectedExtraReason;
        const composed = [chipReason, extraShiftNote.trim()].filter(Boolean).join(' — ');
        if (composed) payload.employee_note = composed;
      }
      const res = await apiRequest('/api/attendance-requests', 'POST', payload);
      playSuccessChime(requestType === 'check_out' ? 'out' : 'in');
      const label = REQUEST_TYPE_META[requestType]?.label || 'الطلب';
      onToast?.(
        payload.check_in_mode === 'reopen_new_shift'
          ? 'تم إرسال طلب إعادة فتح (شفت جديد) للأمن بنجاح'
          : payload.is_extra_shift || payload.check_in_mode === 'extra_shift'
          ? 'تم إرسال طلب الحضور الإضافي للأمن بنجاح'
          : `تم إرسال ${label} للأمن بنجاح`
      );
      if (requestType === 'break_start') setBreakNote('');
      if (
        requestType === 'check_in' &&
        (payload.check_in_mode === 'reopen_new_shift' || payload.check_in_mode === 'extra_shift' || payload.is_extra_shift)
      ) {
        setExtraShiftNote('');
      }
      if (res?.ok) {
        await loadMine({ silent: true });
      }
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إرسال الطلب للأمن', 'error');
    } finally {
      setSubmittingType('');
    }
  }

  async function handleCancelRequest(req) {
    if (!req?.id || cancellingId) return;
    setCancellingId(req.id);
    try {
      await apiRequest(`/api/attendance-requests/${encodeURIComponent(req.id)}/cancel`, 'POST', {});
      onToast?.('تم إلغاء الطلب المعلق');
      await loadMine({ silent: true });
      onRefresh?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر إلغاء الطلب', 'error');
    } finally {
      setCancellingId('');
    }
  }

  const isPostCheckoutExtraShift = Boolean(
    employee &&
      !isOpen &&
      (shiftState?.canRequestExtraShift ||
        shiftState?.latestLog?.action_type === 'check_out' ||
        nextCheckInAvailability?.canCheckIn === false)
  );
  const canTapCheckIn = Boolean(employee) && !pendingRequest && !isOpen;
  const canTapBreakStart = Boolean(employee) && !pendingRequest && isOpen && !isOnBreak;
  const canTapBreakEnd = Boolean(employee) && !pendingRequest && isOpen && isOnBreak;
  const canTapCheckOut = Boolean(employee) && !pendingRequest && isOpen;

  const shiftScheduleSummary =
    shiftMode === 'shift_24h' || durationHours === 24
      ? `شفت ${formatShiftDurationArabic(durationHours)} · يبدأ ${formatTimeArabic(shiftStart)}`
      : `شفت ${formatShiftDurationArabic(durationHours)} · ${formatShiftRangeArabic(shiftStart, shiftEnd)}`;

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* Greeting Header (no eyebrow above heading) */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <RoleAvatar
            src={employee?.avatar_url || myProfile?.avatar_url || authUser?.avatar_url || ''}
            name={displayName}
            role={employee?.system_role || authUser?.role || ''}
            color={employee?.avatar_color || authUser?.avatar_color || '#22A05B'}
            preset={employee?.avatar_preset || myProfile?.avatar_preset || 'initials_gradient'}
            size="lg"
            shape="squircle"
            online={isOpen}
          />
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-extrabold text-ink tracking-tight m-0 truncate">
              أهلاً، {displayName}
            </h1>
            <div className="flex items-center gap-2 flex-wrap mt-1">
              <Badge tone="primary" icon="badge">
                {deptOrRole}
              </Badge>
              <span className="text-xs font-medium text-ink-muted">{todayArabicDate}</span>
            </div>
          </div>
        </div>

        <Button
          variant="secondary"
          size="icon"
          icon="refresh"
          loading={loading}
          aria-label="تحديث حالة الحضور"
          onClick={() => loadMine()}
          className="min-h-[48px] min-w-[48px] shrink-0"
        />
      </div>

      {offlineError && (
        <div
          role="status"
          className="px-3.5 py-2.5 rounded-[var(--g-radius-md)] bg-warning-bg border border-[var(--g-yellow-border)] text-warning flex items-center justify-between gap-2 text-xs font-medium"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Icon name="cloud_off" size={16} />
            <span className="truncate">{offlineError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadMine()}
            className="text-xs font-bold underline shrink-0 bg-transparent border-0 text-current cursor-pointer min-h-[44px] px-2"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {!employee && !loading && (
        <EmptyState
          icon="badge"
          title="حسابك غير مرتبط بملف موظف نشط"
          description="تواصل مع الإدارة لربط حسابك بملف الموظف حتى تتمكن من تقديم طلبات الحضور والبريك والانصراف."
        />
      )}

      {employee && (
        <>
          {/* Hero Shift Status Card */}
          <Card padding="lg" className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <StatusDot
                    tone={
                      isOnBreak
                        ? isBreakExceeded
                          ? 'danger'
                          : 'warning'
                        : isOpen
                        ? 'success'
                        : shiftState?.latestLog?.action_type === 'check_out'
                        ? 'primary'
                        : 'neutral'
                    }
                    pulse={isOpen}
                    tintedText
                    label={
                      isOnBreak
                        ? 'في استراحة الآن'
                        : isOpen
                        ? 'في العمل الآن'
                        : shiftState?.latestLog?.action_type === 'check_out'
                        ? 'تم الانصراف'
                        : 'لم يبدأ الشفت بعد'
                    }
                  />
                  <Badge tone={shiftMode === 'shift_24h' ? 'purple' : 'neutral'}>
                    {SHIFT_MODE_LABELS[shiftMode] || 'شفت عادي'}
                  </Badge>
                  {scheduled?.isDayOff && <Badge tone="purple">إجازة أسبوعية</Badge>}
                </div>

                <p className="text-xs sm:text-sm font-semibold text-ink-muted m-0 num-ltr" dir="rtl">
                  {shiftScheduleSummary}
                </p>
              </div>

              <div className="text-end shrink-0">
                <div className="text-[11px] font-medium text-ink-muted">الوقت المنقضي</div>
                <div
                  dir="ltr"
                  className="num-ltr text-2xl sm:text-3xl font-extrabold text-[var(--g-brand-deep)] tracking-tight leading-none mt-0.5"
                >
                  {isOpen ? formatElapsedHMS(checkInTimestamp, nowMs) : '00:00:00'}
                </div>
              </div>
            </div>

            {/* Fresh Green Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-ink-muted">
                <span>تقدم الوردية</span>
                <span className="num-ltr font-bold text-ink" dir="ltr">
                  {progressPct}%
                </span>
              </div>
              <div
                role="progressbar"
                aria-valuenow={progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="w-full h-2.5 rounded-full bg-surface-2 overflow-hidden"
              >
                <div
                  style={{ width: `${progressPct}%` }}
                  className="h-full rounded-full bg-[#22A05B] transition-[width] duration-300"
                />
              </div>
            </div>

            {/* Flat 3-Stat Row (hairline separated, zero nested boxes) */}
            <div className="grid grid-cols-3 gap-2 pt-3 border-t border-line">
              <div className="min-w-0">
                <div className="text-[11px] text-ink-muted">وقت الحضور</div>
                <div className="num-ltr text-sm sm:text-base font-bold text-ink mt-0.5">
                  {checkInTimestamp ? formatTimeArabic(checkInTimestamp) : '—'}
                </div>
              </div>

              <div className="min-w-0">
                <div className="text-[11px] text-ink-muted">الالتزام</div>
                <div className="mt-0.5">
                  {!checkInTimestamp ? (
                    <span className="text-xs font-medium text-ink-muted">—</span>
                  ) : earlyArrivalMinutes > 0 ? (
                    <Badge tone="success" numeric>
                      مبكر {earlyArrivalMinutes} د
                    </Badge>
                  ) : lateMinutes > 0 ? (
                    <Badge tone="danger" numeric>
                      تأخير {lateMinutes} د
                    </Badge>
                  ) : (
                    <Badge tone="success">في الموعد</Badge>
                  )}
                </div>
              </div>

              <div className="min-w-0 text-end">
                <div className="text-[11px] text-ink-muted">رصيد البريك</div>
                <div
                  dir="ltr"
                  className={`num-ltr text-sm sm:text-base font-bold mt-0.5 ${
                    usedBreakMinutes > Number(maxBreakMinutes || 30) ? 'text-warning' : 'text-ink'
                  }`}
                >
                  {usedBreakMinutes} / {Number(maxBreakMinutes || 30)} د
                </div>
              </div>
            </div>
          </Card>

          {/* Pending Request Banner */}
          {pendingRequest && (
            <div
              role="status"
              className="p-4 rounded-[var(--g-radius-card)] bg-[var(--g-urgent-bg)] border border-[var(--g-urgent-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full bg-[var(--g-urgent)] text-white flex items-center justify-center shrink-0">
                  <Icon name="notifications_active" size={20} filled />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-ink">
                    طلبك معلق بانتظار تأكيد الأمن
                  </div>
                  <div className="text-xs text-ink-muted mt-0.5">
                    {REQUEST_TYPE_META[pendingRequest.request_type]?.label ||
                      pendingRequest.request_type}{' '}
                    · الساعة{' '}
                    <span className="num-ltr font-semibold">
                      {formatTimeArabic(pendingRequest.requested_at)}
                    </span>
                    {pendingRequest.requested_break_minutes > 0
                      ? ` · ${pendingRequest.requested_break_minutes} د (${pendingRequest.break_reason || 'استراحة'})`
                      : ''}
                  </div>
                </div>
              </div>

              <Button
                variant="dangerTonal"
                size="lg"
                icon="close"
                loading={cancellingId === pendingRequest.id}
                onClick={() => handleCancelRequest(pendingRequest)}
                className="min-h-[48px] shrink-0 w-full sm:w-auto"
              >
                إلغاء الطلب
              </Button>
            </div>
          )}

          {/* 3 State-Aware 1-Tap Action Cards */}
          <div className="grid grid-cols-1 gap-3">
            {/* 1. Check-In Card (supports normal Check-In AND 2nd/Extra Shift Request after Check-Out) */}
            <Card padding="md" className="space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-12 h-12 rounded-[var(--g-radius-md)] flex items-center justify-center shrink-0 ${
                      canTapCheckIn
                        ? 'bg-primary-container text-[#22A05B]'
                        : 'bg-surface-2 text-ink-muted'
                    }`}
                  >
                    <Icon name="how_to_reg" size={24} filled={canTapCheckIn} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-base font-bold text-ink">
                        {isPostCheckoutExtraShift
                          ? postCheckoutMode === 'reopen_new_shift'
                            ? 'طلب إعادة فتح (شفت / يوم جديد)'
                            : 'طلب حضور إضافي (أوفر تايم)'
                          : 'طلب حضور'}
                      </span>
                      {isPostCheckoutExtraShift && (
                        <Badge tone={postCheckoutMode === 'reopen_new_shift' ? 'primary' : 'accent'}>
                          بعد الانصراف
                        </Badge>
                      )}
                    </div>
                    <div className="text-xs text-ink-muted mt-0.5">
                      {isOpen
                        ? 'تم تسجيل حضورك في الوردية الحالية'
                        : pendingRequest
                        ? 'يوجد طلب معلق حالياً بانتظار المراجعة'
                        : isPostCheckoutExtraShift
                        ? postCheckoutMode === 'reopen_new_shift'
                          ? 'الشفت القديم يظل مقفولاً ومأرشفاً — يُفتح شفت جديد كوردية/يوم عمل مستقل بدون تأخير'
                          : 'الشفت القديم يظل مقفولاً — يُحسب الحضور كساعات إضافية (Overtime) بدون تأخير'
                        : 'سجّل لحظة وصولك ليقوم الأمن بتأكيدها مباشرة'}
                    </div>
                  </div>
                </div>

                <Button
                  variant="primary"
                  size="lg"
                  icon="how_to_reg"
                  iconFilled
                  loading={submittingType === 'check_in'}
                  disabled={!canTapCheckIn || Boolean(submittingType && submittingType !== 'check_in')}
                  onClick={() => {
                    if (!isPostCheckoutExtraShift) {
                      submitSelfRequest('check_in', null);
                      return;
                    }
                    const reasonChip =
                      postCheckoutMode === 'reopen_new_shift'
                        ? selectedReopenReason
                        : selectedExtraReason;
                    submitSelfRequest('check_in', {
                      check_in_mode: postCheckoutMode,
                      is_extra_shift: postCheckoutMode === 'extra_shift',
                      employee_note: [reasonChip, extraShiftNote.trim()]
                        .filter(Boolean)
                        .join(' — '),
                    });
                  }}
                  className="min-h-[48px] sm:min-w-[195px] w-full sm:w-auto shrink-0"
                >
                  {isPostCheckoutExtraShift
                    ? postCheckoutMode === 'reopen_new_shift'
                      ? 'طلب إعادة فتح (شفت جديد)'
                      : 'إرسال طلب حضور إضافي'
                    : 'طلب حضور'}
                </Button>
              </div>

              {isPostCheckoutExtraShift && canTapCheckIn && (
                <div className="pt-3 border-t border-line space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPostCheckoutMode('reopen_new_shift')}
                      className={`min-h-[48px] px-3 py-2 rounded-[var(--g-radius-btn)] border text-start transition-[background-color,color,border-color] duration-150 cursor-pointer ${
                        postCheckoutMode === 'reopen_new_shift'
                          ? 'bg-[#E8F7EE] text-[#146C2E] border-[#22A05B]'
                          : 'bg-surface-2 text-ink-muted border-line hover:text-ink'
                      }`}
                    >
                      <div className="text-xs font-extrabold">إعادة فتح (شفت / يوم جديد)</div>
                      <div className="text-[11px] opacity-85 mt-0.5">
                        يبدأ وردية جديدة مستقلة بدون تأخير
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPostCheckoutMode('extra_shift')}
                      className={`min-h-[48px] px-3 py-2 rounded-[var(--g-radius-btn)] border text-start transition-[background-color,color,border-color] duration-150 cursor-pointer ${
                        postCheckoutMode === 'extra_shift'
                          ? 'bg-[var(--g-urgent-bg)] text-[var(--g-urgent)] border-[var(--g-urgent)]'
                          : 'bg-surface-2 text-ink-muted border-line hover:text-ink'
                      }`}
                    >
                      <div className="text-xs font-extrabold">حضور إضافي / أوفر تايم</div>
                      <div className="text-[11px] opacity-85 mt-0.5">
                        يُحسب ساعات إضافية فقط بدون تأخير
                      </div>
                    </button>
                  </div>

                  <div className="text-[11px] font-medium text-ink-muted">
                    {postCheckoutMode === 'reopen_new_shift'
                      ? 'سبب إعادة الفتح وبدء شفت جديد'
                      : 'سبب الحضور الإضافي'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(postCheckoutMode === 'reopen_new_shift'
                      ? REOPEN_SHIFT_REASONS
                      : EXTRA_SHIFT_REASONS
                    ).map((reason) => {
                      const active =
                        (postCheckoutMode === 'reopen_new_shift'
                          ? selectedReopenReason
                          : selectedExtraReason) === reason;
                      return (
                        <button
                          key={reason}
                          type="button"
                          onClick={() =>
                            postCheckoutMode === 'reopen_new_shift'
                              ? setSelectedReopenReason(reason)
                              : setSelectedExtraReason(reason)
                          }
                          className={`min-h-[40px] px-3 py-1.5 rounded-full text-xs font-semibold border transition-[background-color,color,border-color] duration-150 cursor-pointer ${
                            active
                              ? 'bg-[#E8F7EE] text-[#146C2E] border-[#22A05B]'
                              : 'bg-surface-2 text-ink-muted border-line hover:text-ink'
                          }`}
                        >
                          {reason}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={extraShiftNote}
                    onChange={(e) => setExtraShiftNote(e.target.value)}
                    placeholder={
                      postCheckoutMode === 'reopen_new_shift'
                        ? 'ملاحظة لسبب إعادة الفتح / الشفت الجديد (اختياري)...'
                        : 'ملاحظة إضافية للحضور الإضافي (اختياري)...'
                    }
                    className="g-input w-full text-sm min-h-[44px]"
                    maxLength={200}
                  />
                </div>
              )}
            </Card>

            {/* 2. Break Request / Return From Break Card */}
            <Card padding="md" className="space-y-3.5" alert={isBreakExceeded}>
              {isOnBreak ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-12 h-12 rounded-[var(--g-radius-md)] flex items-center justify-center shrink-0 ${
                        isBreakExceeded
                          ? 'bg-danger-bg text-danger'
                          : 'bg-warning-bg text-warning'
                      }`}
                    >
                      <Icon name="free_breakfast" size={24} filled />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-base font-bold text-ink">أنت في استراحة الآن</span>
                        <Badge tone={isBreakExceeded ? 'danger' : 'warning'} numeric>
                          <span dir="ltr" className="num-ltr">
                            {formatElapsedMS(activeBreakStartIso, nowMs)} /{' '}
                            {String(breakAllowedForCurrent).padStart(2, '0')}:00
                          </span>
                        </Badge>
                      </div>
                      <div className="text-xs text-ink-muted mt-0.5">
                        {shiftState?.latestLog?.break_reason
                          ? `السبب: ${shiftState.latestLog.break_reason}`
                          : 'اضغط عند العودة لمقر العمل ليؤكد الأمن عودتك'}
                      </div>
                    </div>
                  </div>

                  <Button
                    variant="primary"
                    size="lg"
                    icon="play_arrow"
                    iconFilled
                    loading={submittingType === 'break_end'}
                    disabled={!canTapBreakEnd || Boolean(submittingType && submittingType !== 'break_end')}
                    onClick={() => submitSelfRequest('break_end')}
                    className="min-h-[48px] sm:min-w-[190px] w-full sm:w-auto shrink-0"
                  >
                    طلب عودة من البريك
                  </Button>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-12 h-12 rounded-[var(--g-radius-md)] flex items-center justify-center shrink-0 ${
                          canTapBreakStart
                            ? 'bg-warning-bg text-warning'
                            : 'bg-surface-2 text-ink-muted'
                        }`}
                      >
                        <Icon name="free_breakfast" size={24} filled={canTapBreakStart} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-base font-bold text-ink">طلب بريك / استراحة</div>
                        <div className="text-xs text-ink-muted mt-0.5">
                          {isOpen
                            ? 'اختر المدة والسبب ثم أرسل الطلب بنقرة واحدة'
                            : 'متاح بعد تسجيل الحضور في الوردية'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Duration Chips */}
                  <div className="grid grid-cols-4 gap-2">
                    {BREAK_DURATIONS.map((mins) => {
                      const active = Number(selectedBreakMinutes) === mins;
                      return (
                        <button
                          key={mins}
                          type="button"
                          disabled={!canTapBreakStart}
                          onClick={() => setSelectedBreakMinutes(mins)}
                          className={`min-h-[48px] rounded-[var(--g-radius-btn)] border text-xs sm:text-sm font-bold num-ltr transition-[background-color,color,border-color] duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                            active
                              ? 'bg-[#22A05B] text-white border-transparent'
                              : 'bg-surface-2 text-ink border-line hover:border-line-strong'
                          }`}
                        >
                          {mins} د
                        </button>
                      );
                    })}
                  </div>

                  {/* Reason Chips */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {BREAK_REASONS.map((reason) => {
                      const active = selectedBreakReason === reason;
                      return (
                        <button
                          key={reason}
                          type="button"
                          disabled={!canTapBreakStart}
                          onClick={() => setSelectedBreakReason(reason)}
                          className={`min-h-[48px] rounded-[var(--g-radius-btn)] border text-xs sm:text-sm font-semibold transition-[background-color,color,border-color] duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                            active
                              ? 'bg-primary-container text-on-primary-container border-[#22A05B]'
                              : 'bg-surface text-ink-muted border-line hover:text-ink'
                          }`}
                        >
                          {reason}
                        </button>
                      );
                    })}
                  </div>

                  {/* Optional Note + Submit */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={breakNote}
                      disabled={!canTapBreakStart}
                      onChange={(e) => setBreakNote(e.target.value)}
                      placeholder="ملاحظة اختيارية..."
                      maxLength={200}
                      className="g-input flex-1 min-h-[48px]"
                    />
                    <Button
                      variant="warning"
                      size="lg"
                      icon="free_breakfast"
                      loading={submittingType === 'break_start'}
                      disabled={
                        !canTapBreakStart || Boolean(submittingType && submittingType !== 'break_start')
                      }
                      onClick={() => submitSelfRequest('break_start')}
                      className="min-h-[48px] sm:min-w-[190px] w-full sm:w-auto shrink-0"
                    >
                      طلب بريك ({selectedBreakMinutes} د)
                    </Button>
                  </div>
                </>
              )}
            </Card>

            {/* 3. Check-Out Card */}
            <Card padding="md" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-12 h-12 rounded-[var(--g-radius-md)] flex items-center justify-center shrink-0 ${
                    canTapCheckOut ? 'bg-danger-bg text-danger' : 'bg-surface-2 text-ink-muted'
                  }`}
                >
                  <Icon name="logout" size={24} />
                </div>
                <div className="min-w-0">
                  <div className="text-base font-bold text-ink">طلب انصراف</div>
                  <div className="text-xs text-ink-muted mt-0.5">
                    {isOpen
                      ? 'إنهاء الوردية وإرسال طلب الانصراف لبوابة الأمن'
                      : 'متاح أثناء وجود وردية مفتوحة فقط'}
                  </div>
                </div>
              </div>

              <Button
                variant="dangerTonal"
                size="lg"
                icon="logout"
                loading={submittingType === 'check_out'}
                disabled={!canTapCheckOut || Boolean(submittingType && submittingType !== 'check_out')}
                onClick={() => submitSelfRequest('check_out')}
                className="min-h-[48px] sm:min-w-[170px] w-full sm:w-auto shrink-0"
              >
                طلب انصراف
              </Button>
            </Card>
          </div>

          {/* Live Timeline: سجل طلباتي اليوم */}
          <section className="space-y-3 pt-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-ink m-0">سجل طلباتي اليوم</h2>
              <span className="num-ltr text-xs font-semibold text-ink-muted">
                {todayRequests.length}
              </span>
            </div>

            {todayRequests.length === 0 ? (
              <EmptyState
                compact
                icon="history"
                title="لا توجد طلبات مسجلة اليوم"
                description="ستظهر هنا كل طلبات الحضور والبريك والانصراف وحالة تأكيد الأمن لحظياً."
              />
            ) : (
              <GroupedList>
                {todayRequests.map((req) => (
                  <RequestTimelineRow
                    key={req.id}
                    req={req}
                    cancellingId={cancellingId}
                    onCancel={handleCancelRequest}
                  />
                ))}
              </GroupedList>
            )}
          </section>
        </>
      )}
    </div>
  );
}
