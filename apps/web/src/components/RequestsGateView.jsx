import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_TIMEZONE, getZonedParts } from '@zayed-mart/shared';
import { apiRequest, hasAnyPermission, hasPermission } from '../lib/api.js';
import { playSuccessChime } from '../lib/audio.js';
import { formatTimeArabic } from '../lib/exportUtils.js';
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  EmptyState,
  Icon,
  RoleAvatar,
  SearchFilterBar,
  SectionHeader,
  SegmentedControl,
  SkeletonList,
} from './ui/index.js';

const STATUS_OPTIONS = [
  { id: 'pending', label: 'معلق', icon: 'notifications_active' },
  { id: 'approved', label: 'مقبول', icon: 'check_circle' },
  { id: 'rejected', label: 'مرفوض', icon: 'close' },
];

const REQUEST_TYPE_META = {
  check_in: { label: 'إذن حضور', tone: 'success' },
  check_out: { label: 'إذن انصراف', tone: 'danger' },
  break_start: { label: 'إذن بريك', tone: 'warning' },
  break_end: { label: 'عودة من بريك', tone: 'primary' },
};

const BREAK_PRESETS = [15, 30, 45, 60];

const REJECT_CHIPS = [
  'الموظف غير متواجد',
  'الوقت غير مطابق',
  'بريك غير مصرح به حالياً',
  'سبب آخر',
];

function extractCairoHHMM(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return getZonedParts(d, DEFAULT_TIMEZONE).hhmm;
}

function getSpecialCheckInMode(note) {
  const s = String(note || '');
  if (s.includes('[إعادة فتح - شفت جديد]')) return 'reopen_new_shift';
  if (s.includes('[شفت إضافي]') || s.includes('[شفت ثاني]')) return 'extra_shift';
  return '';
}

function clampBreakMinutes(val, fallback = 15) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(1, Math.min(240, Math.round(num)));
}

/**
 * Standalone ultra-simple Requests Gate tab (`بوابة طلبات الحضور`)
 * for Security, CCTV, HR, Supervisor, Manager, and Owner.
 * Supports 1-tap approval with inline break-duration editing, rejection sheet,
 * and clean approved/rejected audit history.
 */
export default function RequestsGateView({
  authUser,
  permissions = [],
  onToast,
  onRequestsUpdated,
  onOpenKiosk,
}) {
  const role = authUser?.role || '';
  const canApprove = hasPermission(permissions, role, 'attendance:requests_approve');
  const canKiosk =
    typeof onOpenKiosk === 'function' &&
    hasAnyPermission(permissions, role, [
      'attendance:kiosk',
      'users:manage',
      'settings:manage',
      'staff:manage',
    ]);

  const [status, setStatus] = useState('pending');
  const [requests, setRequests] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState('');

  // Local map of break_start duration edits and check_in mode toggles keyed by request id
  const [breakDrafts, setBreakDrafts] = useState({});
  const [modeDrafts, setModeDrafts] = useState({});

  // Reject BottomSheet state
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectChip, setRejectChip] = useState(REJECT_CHIPS[0]);
  const [rejectCustom, setRejectCustom] = useState('');
  const [rejectSubmitting, setRejectSubmitting] = useState(false);

  const mountedRef = useRef(true);
  const hasLoadedPendingRef = useRef(false);
  const seenPendingIdsRef = useRef(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const syncBreakDrafts = useCallback((rows) => {
    setBreakDrafts((prev) => {
      const next = { ...prev };
      for (const req of rows) {
        if (req?.request_type === 'break_start' && req?.status === 'pending') {
          if (next[req.id] === undefined) {
            next[req.id] = clampBreakMinutes(req.requested_break_minutes, 15);
          }
        }
      }
      return next;
    });
  }, []);

  const fetchPendingBadgeCount = useCallback(async () => {
    try {
      const res = await apiRequest('/api/attendance-requests/pending?status=pending&limit=80', 'GET');
      if (!mountedRef.current) return;
      const rows = Array.isArray(res) ? res : Array.isArray(res?.requests) ? res.requests : [];
      setPendingCount(rows.length);
    } catch {
      // Ignore silent badge sync error
    }
  }, []);

  const fetchRequests = useCallback(
    async ({ silent = false, targetStatus = status } = {}) => {
      if (!silent) {
        if (requests.length === 0) setLoading(true);
        setRefreshing(true);
      }
      try {
        const res = await apiRequest(
          `/api/attendance-requests/pending?status=${encodeURIComponent(targetStatus)}&limit=80`,
          'GET'
        );
        if (!mountedRef.current) return;
        const rows = Array.isArray(res) ? res : Array.isArray(res?.requests) ? res.requests : [];
        setRequests(rows);

        if (targetStatus === 'pending') {
          setPendingCount(rows.length);
          syncBreakDrafts(rows);
          const nextIds = new Set(rows.map((r) => r.id));
          if (hasLoadedPendingRef.current) {
            const hasNew = rows.some((r) => !seenPendingIdsRef.current.has(r.id));
            if (hasNew) {
              playSuccessChime('alert');
            }
          }
          hasLoadedPendingRef.current = true;
          seenPendingIdsRef.current = nextIds;
        } else if (!silent) {
          fetchPendingBadgeCount();
        }
      } catch (err) {
        if (!silent) {
          onToast?.(err?.message || 'تعذر تحميل طلبات الحضور', 'error');
        }
      } finally {
        if (mountedRef.current && !silent) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [status, requests.length, syncBreakDrafts, fetchPendingBadgeCount, onToast]
  );

  useEffect(() => {
    fetchRequests({ targetStatus: status });
  }, [status, fetchRequests]);

  useEffect(() => {
    const pollId = setInterval(() => {
      fetchRequests({ silent: true, targetStatus: status });
      if (status !== 'pending') {
        fetchPendingBadgeCount();
      }
    }, 15000);

    const handleLiveRefresh = () => {
      fetchRequests({ silent: true, targetStatus: status });
      if (status !== 'pending') {
        fetchPendingBadgeCount();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('zayed:attendance-requests-updated', handleLiveRefresh);
      window.addEventListener('zayed:store-changed', handleLiveRefresh);
    }
    return () => {
      clearInterval(pollId);
      if (typeof window !== 'undefined') {
        window.removeEventListener('zayed:attendance-requests-updated', handleLiveRefresh);
        window.removeEventListener('zayed:store-changed', handleLiveRefresh);
      }
    };
  }, [status, fetchRequests, fetchPendingBadgeCount]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((r) => {
      const hay = `${r.employee_name || ''} ${r.department || ''} ${r.employee_note || ''} ${r.break_reason || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [requests, searchQuery]);

  async function handleApprove(req) {
    if (!req?.id || busyId || !canApprove) return;
    const isBreak = req.request_type === 'break_start';
    let payload = {};
    if (isBreak) {
      const rawDraft = breakDrafts[req.id] ?? req.requested_break_minutes ?? 15;
      const mins = Number(rawDraft);
      if (!Number.isFinite(mins) || mins < 1 || mins > 240) {
        onToast?.('مدة البريك يجب أن تكون بين 1 و 240 دقيقة', 'error');
        return;
      }
      payload = { approved_break_minutes: Math.round(mins) };
    } else if (req.request_type === 'check_in') {
      const noteMode = getSpecialCheckInMode(req.employee_note);
      const effectiveMode = modeDrafts[req.id] || noteMode;
      if (effectiveMode === 'reopen_new_shift' || effectiveMode === 'extra_shift') {
        payload = { check_in_mode: effectiveMode };
      }
    }

    setBusyId(req.id);
    try {
      await apiRequest(
        `/api/attendance-requests/${encodeURIComponent(req.id)}/approve`,
        'POST',
        payload
      );
      playSuccessChime();
      onToast?.('تم الاعتماد وتسجيل الحضور الرسمي ✓');
      setRequests((prev) => prev.filter((item) => item.id !== req.id));
      setPendingCount((c) => Math.max(0, c - 1));
      await fetchRequests({ silent: true, targetStatus: status });
      onRequestsUpdated?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر اعتماد الطلب', 'error');
    } finally {
      setBusyId('');
    }
  }

  function openRejectSheet(req) {
    setRejectTarget(req);
    setRejectChip(REJECT_CHIPS[0]);
    setRejectCustom('');
  }

  async function handleConfirmReject(e) {
    e?.preventDefault?.();
    if (!rejectTarget?.id || rejectSubmitting || !canApprove) return;
    const finalReason =
      rejectChip === 'سبب آخر'
        ? rejectCustom.trim()
        : rejectCustom.trim() || rejectChip;
    if (!finalReason) {
      onToast?.('يرجى كتابة سبب الرفض', 'error');
      return;
    }

    setRejectSubmitting(true);
    try {
      await apiRequest(
        `/api/attendance-requests/${encodeURIComponent(rejectTarget.id)}/reject`,
        'POST',
        { rejection_reason: finalReason }
      );
      playSuccessChime('out');
      onToast?.(`تم رفض طلب ${rejectTarget.employee_name}`);
      const resolvedId = rejectTarget.id;
      setRejectTarget(null);
      setRequests((prev) => prev.filter((item) => item.id !== resolvedId));
      setPendingCount((c) => Math.max(0, c - 1));
      await fetchRequests({ silent: true, targetStatus: status });
      onRequestsUpdated?.();
    } catch (err) {
      onToast?.(err?.message || 'تعذر رفض الطلب', 'error');
    } finally {
      setRejectSubmitting(false);
    }
  }

  function updateBreakDraft(reqId, value) {
    setBreakDrafts((prev) => ({
      ...prev,
      [reqId]: value,
    }));
  }

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <SectionHeader
        title="بوابة طلبات الحضور"
        badge={
          <Badge tone={pendingCount > 0 ? 'orange' : 'neutral'} solid={pendingCount > 0} numeric>
            {pendingCount > 0 ? `${pendingCount} معلق` : '0 معلق'}
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {canKiosk && (
              <Button
                variant="secondary"
                size="sm"
                icon="touch_app"
                onClick={onOpenKiosk}
                className="min-h-[44px] bg-[#FFFFFF] border-[#E5ECE7]"
              >
                وضع الكشك
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              icon="refresh"
              loading={refreshing}
              onClick={() => fetchRequests({ targetStatus: status })}
              aria-label="تحديث طلبات الحضور"
              className="min-h-[44px] bg-[#FFFFFF] border-[#E5ECE7]"
            >
              تحديث
            </Button>
          </div>
        }
      />

      {/* 3 Simple Segmented Status Pills */}
      <SegmentedControl
        fullWidth
        value={status}
        onChange={(nextStatus) => {
          setStatus(nextStatus);
          setSearchQuery('');
        }}
        ariaLabel="تصفية حالة الطلبات"
        options={STATUS_OPTIONS}
      />

      {requests.length > 5 && (
        <SearchFilterBar
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="بحث باسم الموظف أو القسم..."
        />
      )}

      {/* List Body */}
      {loading && requests.length === 0 ? (
        <SkeletonList rows={4} />
      ) : filteredRequests.length === 0 ? (
        <Card padding="md" className="bg-[#FFFFFF] border border-[#E5ECE7]">
          <EmptyState
            icon={status === 'pending' ? 'task_alt' : 'history'}
            title={
              searchQuery.trim()
                ? 'لا توجد نتائج مطابقة للبحث'
                : status === 'pending'
                ? 'لا توجد طلبات معلقة حالياً'
                : status === 'approved'
                ? 'لا توجد طلبات مقبولة'
                : 'لا توجد طلبات مرفوضة'
            }
            description={
              status === 'pending' && !searchQuery.trim()
                ? 'أي طلب حضور أو انصراف أو بريك يقدمه الموظفون سيظهر هنا فوراً للاعتماد.'
                : ''
            }
            actionLabel={searchQuery.trim() ? 'مسح البحث' : ''}
            onAction={searchQuery.trim() ? () => setSearchQuery('') : undefined}
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filteredRequests.map((req) => {
            const typeMeta = REQUEST_TYPE_META[req.request_type] || {
              label: req.request_type,
              tone: 'neutral',
            };
            const requestedHHMM = req.requested_at ? formatTimeArabic(req.requested_at) : '—';
            const approvedHHMM =
              req.approved_effective_at || req.reviewed_at
                ? formatTimeArabic(req.approved_effective_at || req.reviewed_at)
                : requestedHHMM;
            const isPending = status === 'pending' && req.status === 'pending';
            const isBreakStart = req.request_type === 'break_start';
            const originalBreakMins = Number(req.requested_break_minutes || 15);
            const draftValue =
              breakDrafts[req.id] !== undefined ? breakDrafts[req.id] : originalBreakMins;
            const parsedDraft = Number(draftValue);
            const breakModified =
              isBreakStart &&
              isPending &&
              Number.isFinite(parsedDraft) &&
              parsedDraft > 0 &&
              Math.round(parsedDraft) !== originalBreakMins;
            const noteShiftMode =
              req.request_type === 'check_in' ? getSpecialCheckInMode(req.employee_note) : '';
            const selectedShiftMode = modeDrafts[req.id] || noteShiftMode;
            const isBusy = busyId === req.id;
            const anyBusy = Boolean(busyId);

            return (
              <Card
                key={req.id}
                padding="md"
                className="bg-[#FFFFFF] border border-[#E5ECE7] flex flex-col gap-3 shadow-none"
              >
                {/* Top Identity + Time */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <RoleAvatar
                      src={req.avatar_url || ''}
                      name={req.employee_name || 'موظف'}
                      color={req.avatar_color || '#22A05B'}
                      preset={req.avatar_preset || 'initials_gradient'}
                      size="md"
                      shape="circle"
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm sm:text-base font-bold text-ink truncate">
                          {req.employee_name || 'موظف'}
                        </span>
                        <Badge tone={typeMeta.tone}>{typeMeta.label}</Badge>
                        {noteShiftMode === 'reopen_new_shift' && (
                          <Badge tone="primary">إعادة فتح · شفت جديد</Badge>
                        )}
                        {noteShiftMode === 'extra_shift' && (
                          <Badge tone="accent">شفت إضافي · أوفر تايم</Badge>
                        )}
                      </div>

                      <div className="text-xs text-ink-muted mt-0.5 flex items-center gap-2 flex-wrap">
                        <span>{req.department || '—'}</span>
                        {req.date_key && (
                          <span dir="ltr" className="num-ltr">
                            · {req.date_key}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-end shrink-0">
                    <div className="text-[11px] text-ink-muted">
                      {isPending ? 'وقت الطلب' : status === 'approved' ? 'وقت الاعتماد' : 'وقت التقديم'}
                    </div>
                    <div dir="ltr" className="num-ltr text-base font-extrabold text-ink">
                      {status === 'approved' ? approvedHHMM : requestedHHMM}
                    </div>
                  </div>
                </div>

                {/* Employee Note / Break Reason */}
                {(req.employee_note || req.break_reason) && (
                  <div className="text-xs text-ink bg-[#F6FAF7] border border-[#E5ECE7] px-3 py-2 rounded-[var(--g-radius-sm)] space-y-1">
                    {req.break_reason && (
                      <div className="font-semibold text-ink">
                        سبب البريك: <span className="font-normal">{req.break_reason}</span>
                      </div>
                    )}
                    {req.employee_note && <div>{req.employee_note}</div>}
                  </div>
                )}

                {/* Inline Break Duration Editor (pending break_start only) */}
                {isPending && isBreakStart && (
                  <div className="bg-[#E8F7EE] border border-[#22A05B]/25 rounded-[var(--g-radius-md)] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs font-bold text-[#166534] flex items-center gap-1.5">
                        <Icon name="free_breakfast" size={16} className="text-[#22A05B]" />
                        <span>تعديل مدة البريك قبل القبول</span>
                      </span>
                      {breakModified && (
                        <span className="num-ltr text-[11px] font-bold text-[#166534] bg-[#FFFFFF] px-2 py-0.5 rounded-full border border-[#22A05B]/30">
                          المطلوب: {originalBreakMins} د ← المعتمد: {Math.round(parsedDraft)} د
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {BREAK_PRESETS.map((mins) => {
                        const active = Number(draftValue) === mins;
                        return (
                          <button
                            key={mins}
                            type="button"
                            disabled={anyBusy}
                            onClick={() => updateBreakDraft(req.id, mins)}
                            className={`min-h-[44px] px-3 rounded-[var(--g-radius-btn)] text-xs font-bold border num-ltr transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#22A05B] text-white border-[#22A05B]'
                                : 'bg-[#FFFFFF] text-ink border-[#E5ECE7] hover:border-[#22A05B]/50'
                            }`}
                          >
                            {mins} د
                          </button>
                        );
                      })}

                      <div className="flex items-center gap-1.5 ms-auto">
                        <input
                          type="number"
                          min={1}
                          max={240}
                          value={draftValue}
                          disabled={anyBusy}
                          aria-label={`مدة البريك بالدقائق لطلب ${req.employee_name}`}
                          onChange={(e) => updateBreakDraft(req.id, e.target.value)}
                          dir="ltr"
                          className="g-input num-ltr w-20 min-h-[44px] text-center font-bold bg-[#FFFFFF] border-[#E5ECE7]"
                        />
                        <span className="text-xs font-semibold text-ink-muted">د</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Inline Accounting Mode Toggle for Post-Checkout Check-In */}
                {isPending && req.request_type === 'check_in' && Boolean(noteShiftMode) && (
                  <div className="bg-[#F6FAF7] border border-[#E5ECE7] rounded-[var(--g-radius-md)] p-2.5 flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-bold text-ink-muted">نوع الاحتساب:</span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        disabled={anyBusy}
                        onClick={() =>
                          setModeDrafts((prev) => ({ ...prev, [req.id]: 'reopen_new_shift' }))
                        }
                        className={`min-h-[38px] px-3 rounded-[var(--g-radius-btn)] text-xs font-bold border transition-colors cursor-pointer ${
                          selectedShiftMode === 'reopen_new_shift'
                            ? 'bg-[#22A05B] text-white border-[#22A05B]'
                            : 'bg-[#FFFFFF] text-ink border-[#E5ECE7]'
                        }`}
                      >
                        شفت / يوم جديد
                      </button>
                      <button
                        type="button"
                        disabled={anyBusy}
                        onClick={() =>
                          setModeDrafts((prev) => ({ ...prev, [req.id]: 'extra_shift' }))
                        }
                        className={`min-h-[38px] px-3 rounded-[var(--g-radius-btn)] text-xs font-bold border transition-colors cursor-pointer ${
                          selectedShiftMode === 'extra_shift'
                            ? 'bg-[var(--g-urgent)] text-white border-[var(--g-urgent)]'
                            : 'bg-[#FFFFFF] text-ink border-[#E5ECE7]'
                        }`}
                      >
                        أوفر تايم إضافي
                      </button>
                    </div>
                  </div>
                )}

                {/* Pending Actions */}
                {isPending && canApprove && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-[#E5ECE7]">
                    <Button
                      variant="primary"
                      size="lg"
                      loading={isBusy}
                      disabled={anyBusy && !isBusy}
                      onClick={() => handleApprove(req)}
                      className="w-full min-h-[48px] bg-[#22A05B] hover:bg-[#1B874B] text-white border-transparent font-bold"
                    >
                      قبول ✓
                    </Button>

                    <Button
                      variant="outline"
                      size="lg"
                      disabled={anyBusy}
                      onClick={() => openRejectSheet(req)}
                      className="w-full min-h-[48px] bg-[#FFFFFF] border border-danger text-danger hover:bg-danger-bg font-bold"
                    >
                      رفض ✗
                    </Button>
                  </div>
                )}

                {/* Read-only Summary for Approved / Rejected */}
                {!isPending && (
                  <div className="pt-2 border-t border-[#E5ECE7] space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <Badge tone={status === 'approved' ? 'success' : 'danger'}>
                        {status === 'approved' ? 'تم الاعتماد' : 'مرفوض'}
                      </Badge>
                      <span className="text-ink-muted">
                        المراجع:{' '}
                        <strong className="text-ink font-semibold">
                          {req.reviewed_by_name || 'الإدارة'}
                        </strong>
                      </span>
                    </div>

                    {status === 'approved' && isBreakStart && Number(req.requested_break_minutes) > 0 && (
                      <div className="flex items-center gap-1.5 text-[#166534] bg-[#E8F7EE] px-2.5 py-1.5 rounded-[var(--g-radius-sm)]">
                        <Icon name="free_breakfast" size={14} className="text-[#22A05B]" />
                        <span className="num-ltr font-semibold">
                          المدة المعتمدة: {req.requested_break_minutes} د
                        </span>
                        {req.break_reason && (
                          <span className="text-ink-muted">· {req.break_reason}</span>
                        )}
                      </div>
                    )}

                    {status === 'rejected' && req.rejection_reason && (
                      <div className="text-danger bg-danger-bg px-2.5 py-1.5 rounded-[var(--g-radius-sm)] font-medium">
                        سبب الرفض: {req.rejection_reason}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Simple Rejection BottomSheet */}
      <BottomSheet
        open={Boolean(rejectTarget)}
        onClose={() => !rejectSubmitting && setRejectTarget(null)}
        title="رفض الطلب"
        subtitle={
          rejectTarget
            ? `${rejectTarget.employee_name} · ${
                REQUEST_TYPE_META[rejectTarget.request_type]?.label || rejectTarget.request_type
              }`
            : ''
        }
        maxWidth="max-w-md"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              disabled={rejectSubmitting}
              onClick={() => setRejectTarget(null)}
              className="min-h-[48px]"
            >
              إلغاء
            </Button>
            <Button
              variant="danger"
              size="lg"
              fullWidth
              loading={rejectSubmitting}
              onClick={handleConfirmReject}
              className="min-h-[48px]"
            >
              تأكيد الرفض ✗
            </Button>
          </div>
        }
      >
        {rejectTarget && (
          <form onSubmit={handleConfirmReject} className="space-y-3.5">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-ink-muted">
                اختر سبب الرفض
              </label>
              <div className="grid grid-cols-1 gap-2">
                {REJECT_CHIPS.map((chip) => {
                  const active = rejectChip === chip;
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setRejectChip(chip)}
                      className={`min-h-[48px] px-3.5 py-2 rounded-[var(--g-radius-btn)] border text-xs sm:text-sm font-semibold text-start transition-colors cursor-pointer ${
                        active
                          ? 'bg-danger-bg border-[var(--g-red-border)] text-danger'
                          : 'bg-[#FFFFFF] border-[#E5ECE7] text-ink hover:border-line-strong'
                      }`}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                {rejectChip === 'سبب آخر' ? 'اكتب السبب (إلزامي)' : 'ملاحظة إضافية (اختياري)'}
              </label>
              <input
                type="text"
                value={rejectCustom}
                onChange={(e) => setRejectCustom(e.target.value)}
                placeholder="اكتب سبب الرفض بوضوح..."
                maxLength={280}
                className="g-input min-h-[48px]"
              />
            </div>
          </form>
        )}
      </BottomSheet>
    </div>
  );
}
