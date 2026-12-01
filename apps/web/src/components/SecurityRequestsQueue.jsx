import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_TIMEZONE, getZonedParts } from '@zayed-mart/shared';
import { apiRequest } from '../lib/api.js';
import { playSuccessChime } from '../lib/audio.js';
import { formatTimeArabic } from '../lib/exportUtils.js';
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  Icon,
  RoleAvatar,
} from './ui/index.js';

const REQUEST_TYPE_LABELS = {
  check_in: 'طلب حضور',
  break_start: 'طلب بريك',
  break_end: 'عودة من البريك',
  check_out: 'طلب انصراف',
};

const REJECT_PRESETS = [
  'لم يتواجد بالبوابة',
  'الوقت غير مطابق للكاميرا',
  'بريك غير مصرح به حالياً',
  'سبب آخر',
];

function extractCairoHHMM(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return getZonedParts(d, DEFAULT_TIMEZONE).hhmm;
}

const PendingRequestCard = React.memo(function PendingRequestCard({
  req,
  busyId,
  onApprove,
  onOpenReject,
  onOpenEditTime,
}) {
  const isBusy = busyId === req.id;
  const anyBusy = Boolean(busyId);
  const typeLabel = REQUEST_TYPE_LABELS[req.request_type] || req.request_type;
  const submitHHMM = req.requested_at ? formatTimeArabic(req.requested_at) : '—';

  return (
    <div className="p-3.5 sm:p-4 rounded-[var(--g-radius-card)] bg-surface border border-line flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <RoleAvatar
            src={req.avatar_url || ''}
            name={req.employee_name || 'موظف'}
            color={req.avatar_color || '#22A05B'}
            preset="initials_gradient"
            size="md"
            shape="circle"
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm sm:text-base font-bold text-ink truncate">
                {req.employee_name}
              </span>
              <Badge
                tone={
                  req.request_type === 'check_in'
                    ? 'success'
                    : req.request_type === 'check_out'
                    ? 'danger'
                    : 'warning'
                }
              >
                {typeLabel}
              </Badge>
              {req.request_type === 'check_in' &&
                String(req.employee_note || '').includes('[إعادة فتح - شفت جديد]') && (
                  <Badge tone="primary">إعادة فتح · شفت جديد</Badge>
                )}
              {req.request_type === 'check_in' &&
                (String(req.employee_note || '').includes('[شفت إضافي]') ||
                  String(req.employee_note || '').includes('[شفت ثاني]')) && (
                  <Badge tone="accent">شفت إضافي</Badge>
                )}
            </div>

            <div className="text-xs text-ink-muted mt-0.5 flex items-center gap-2 flex-wrap">
              <span>{req.department || '—'}</span>
              {req.request_type === 'break_start' && req.requested_break_minutes > 0 && (
                <span className="font-semibold text-warning num-ltr">
                  · {req.requested_break_minutes} د
                  {req.break_reason ? ` (${req.break_reason})` : ''}
                </span>
              )}
            </div>

            {req.employee_note && (
              <p className="text-xs text-ink mt-1 m-0 bg-surface-2 px-2.5 py-1.5 rounded-[var(--g-radius-sm)]">
                {req.employee_note}
              </p>
            )}
          </div>
        </div>

        <div className="text-end shrink-0">
          <div className="text-[11px] text-ink-muted">وقت الطلب</div>
          <div dir="ltr" className="num-ltr text-base font-extrabold text-ink">
            {submitHHMM}
          </div>
        </div>
      </div>

      {/* 3 Thumb-Friendly Actions */}
      <div className="flex items-center gap-2 pt-1 border-t border-line-subtle">
        <Button
          variant="primary"
          size="lg"
          icon="check"
          iconFilled
          loading={isBusy}
          disabled={anyBusy && !isBusy}
          onClick={() => onApprove(req)}
          className="flex-1 min-h-[48px] bg-[#22A05B] hover:bg-[#1B874B] text-white"
        >
          تأكيد
        </Button>

        <Button
          variant="dangerTonal"
          size="lg"
          icon="close"
          disabled={anyBusy}
          onClick={() => onOpenReject(req)}
          className="flex-1 min-h-[48px]"
        >
          رفض
        </Button>

        <Button
          variant="secondary"
          size="icon"
          icon="edit"
          disabled={anyBusy}
          aria-label={`تعديل الدقيقة لطلب ${req.employee_name}`}
          title="تعديل الدقيقة"
          onClick={() => onOpenEditTime(req)}
          className="min-h-[48px] min-w-[48px] shrink-0"
        />
      </div>
    </div>
  );
});

/**
 * Live Security & CCTV Self-Request Approval Queue (`SecurityRequestsQueue`).
 * Displays pending check-in / break / check-out requests with 1-tap approve,
 * mandatory-reason reject sheet, and HH:MM minute adjustment sheet.
 */
export default function SecurityRequestsQueue({
  canApprove = false,
  onResolved,
  onToast,
}) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState('');

  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectPreset, setRejectPreset] = useState(REJECT_PRESETS[0]);
  const [rejectCustom, setRejectCustom] = useState('');
  const [rejectSubmitting, setRejectSubmitting] = useState(false);

  const [editTarget, setEditTarget] = useState(null);
  const [adjustedHHMM, setAdjustedHHMM] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editSubmitting, setEditSubmitting] = useState(false);

  const mountedRef = useRef(true);
  const hasLoadedOnceRef = useRef(false);
  const seenIdsRef = useRef(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchPending = useCallback(
    async ({ silent = false } = {}) => {
      if (!canApprove) return;
      if (!silent) setLoading(true);
      try {
        const res = await apiRequest('/api/attendance-requests/pending?status=pending', 'GET');
        if (!mountedRef.current) return;
        const rows = Array.isArray(res?.requests) ? res.requests : [];
        const nextIds = new Set(rows.map((r) => r.id));

        if (hasLoadedOnceRef.current) {
          const hasNew = rows.some((r) => !seenIdsRef.current.has(r.id));
          if (hasNew) {
            playSuccessChime('alert');
          }
        }
        hasLoadedOnceRef.current = true;
        seenIdsRef.current = nextIds;
        setRequests(rows);
      } catch {
        // Keep current queue state gracefully if offline/transient
      } finally {
        if (mountedRef.current && !silent) setLoading(false);
      }
    },
    [canApprove]
  );

  useEffect(() => {
    if (!canApprove) return undefined;
    fetchPending();
    const pollId = setInterval(() => fetchPending({ silent: true }), 15000);
    const handleStoreChanged = () => fetchPending({ silent: true });
    if (typeof window !== 'undefined') {
      window.addEventListener('zayed:attendance-requests-updated', handleStoreChanged);
      window.addEventListener('zayed:store-changed', handleStoreChanged);
    }
    return () => {
      clearInterval(pollId);
      if (typeof window !== 'undefined') {
        window.removeEventListener('zayed:attendance-requests-updated', handleStoreChanged);
        window.removeEventListener('zayed:store-changed', handleStoreChanged);
      }
    };
  }, [canApprove, fetchPending]);

  if (!canApprove) return null;
  if (!loading && requests.length === 0) return null;
  if (loading && requests.length === 0) return null;

  async function handleQuickApprove(req) {
    if (!req?.id || busyId) return;
    setBusyId(req.id);
    try {
      const res = await apiRequest(
        `/api/attendance-requests/${encodeURIComponent(req.id)}/approve`,
        'POST',
        {}
      );
      playSuccessChime('in');
      onToast?.(`تم تأكيد ${REQUEST_TYPE_LABELS[req.request_type] || 'الطلب'} — ${req.employee_name}`);
      setRequests((prev) => prev.filter((item) => item.id !== req.id));
      onResolved?.(res);
    } catch (err) {
      onToast?.(err?.message || 'تعذر تأكيد الطلب', 'error');
    } finally {
      setBusyId('');
    }
  }

  function openRejectSheet(req) {
    setRejectTarget(req);
    setRejectPreset(REJECT_PRESETS[0]);
    setRejectCustom('');
  }

  async function handleConfirmReject(e) {
    e?.preventDefault?.();
    if (!rejectTarget?.id || rejectSubmitting) return;
    const finalReason =
      rejectPreset === 'سبب آخر'
        ? rejectCustom.trim()
        : rejectCustom.trim() || rejectPreset;
    if (!finalReason) {
      onToast?.('يرجى كتابة سبب الرفض', 'error');
      return;
    }
    setRejectSubmitting(true);
    try {
      const res = await apiRequest(
        `/api/attendance-requests/${encodeURIComponent(rejectTarget.id)}/reject`,
        'POST',
        { rejection_reason: finalReason }
      );
      playSuccessChime('out');
      onToast?.(`تم رفض طلب ${rejectTarget.employee_name}`);
      const resolvedId = rejectTarget.id;
      setRejectTarget(null);
      setRequests((prev) => prev.filter((item) => item.id !== resolvedId));
      onResolved?.(res);
    } catch (err) {
      onToast?.(err?.message || 'تعذر رفض الطلب', 'error');
    } finally {
      setRejectSubmitting(false);
    }
  }

  function openEditTimeSheet(req) {
    setEditTarget(req);
    setAdjustedHHMM(extractCairoHHMM(req.requested_at) || '08:00');
    setEditNote('');
  }

  async function handleConfirmAdjustedApprove(e) {
    e?.preventDefault?.();
    if (!editTarget?.id || editSubmitting) return;
    const cleanTime = String(adjustedHHMM || '').trim();
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(cleanTime)) {
      onToast?.('يرجى تحديد وقت صالح بصيغة HH:MM', 'error');
      return;
    }
    setEditSubmitting(true);
    try {
      const res = await apiRequest(
        `/api/attendance-requests/${encodeURIComponent(editTarget.id)}/approve`,
        'POST',
        {
          adjusted_time_hhmm: cleanTime,
          ...(editNote.trim() ? { review_note: editNote.trim() } : {}),
        }
      );
      playSuccessChime('in');
      onToast?.(`تم تأكيد طلب ${editTarget.employee_name} بتوقيت ${cleanTime}`);
      const resolvedId = editTarget.id;
      setEditTarget(null);
      setRequests((prev) => prev.filter((item) => item.id !== resolvedId));
      onResolved?.(res);
    } catch (err) {
      onToast?.(err?.message || 'تعذر اعتماد التعديل', 'error');
    } finally {
      setEditSubmitting(false);
    }
  }

  return (
    <>
      <Card
        padding="md"
        className="space-y-3 bg-[var(--g-urgent-bg)]/45 border-[var(--g-urgent-border)]"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-full bg-[var(--g-urgent)] text-white inline-flex items-center justify-center shrink-0">
              <Icon name="notifications_active" size={17} filled />
            </span>
            <h2 className="text-sm sm:text-base font-extrabold text-ink m-0">
              طلبات بانتظار تأكيد الأمن
            </h2>
            <Badge tone="orange" solid numeric>
              {requests.length}
            </Badge>
          </div>

          <Button
            variant="ghost"
            size="sm"
            icon="refresh"
            onClick={() => fetchPending()}
            aria-label="تحديث الطلبات المعلقة"
            className="min-h-[44px]"
          >
            تحديث
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          {requests.map((req) => (
            <PendingRequestCard
              key={req.id}
              req={req}
              busyId={busyId}
              onApprove={handleQuickApprove}
              onOpenReject={openRejectSheet}
              onOpenEditTime={openEditTimeSheet}
            />
          ))}
        </div>
      </Card>

      {/* Reject Reason BottomSheet */}
      <BottomSheet
        open={Boolean(rejectTarget)}
        onClose={() => !rejectSubmitting && setRejectTarget(null)}
        title="رفض طلب الحضور"
        subtitle={
          rejectTarget
            ? `${rejectTarget.employee_name} · ${
                REQUEST_TYPE_LABELS[rejectTarget.request_type] || rejectTarget.request_type
              }`
            : ''
        }
        maxWidth="max-w-md"
        footer={
          <div className="flex items-center gap-2">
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
              icon="close"
              loading={rejectSubmitting}
              onClick={handleConfirmReject}
              className="min-h-[48px]"
            >
              تأكيد الرفض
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
                {REJECT_PRESETS.map((preset) => {
                  const active = rejectPreset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRejectPreset(preset)}
                      className={`min-h-[48px] px-3.5 py-2 rounded-[var(--g-radius-btn)] border text-xs sm:text-sm font-semibold text-start transition-[background-color,border-color,color] duration-150 cursor-pointer ${
                        active
                          ? 'bg-danger-bg border-[var(--g-red-border)] text-danger'
                          : 'bg-surface border-line text-ink hover:border-line-strong'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                {rejectPreset === 'سبب آخر' ? 'اكتب السبب (إلزامي)' : 'تفاصيل إضافية (اختياري)'}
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

      {/* Edit Minute & Approve BottomSheet */}
      <BottomSheet
        open={Boolean(editTarget)}
        onClose={() => !editSubmitting && setEditTarget(null)}
        title="تعديل الدقيقة وتأكيد الطلب"
        subtitle={
          editTarget
            ? `${editTarget.employee_name} · وقت التقديم ${extractCairoHHMM(editTarget.requested_at)}`
            : ''
        }
        maxWidth="max-w-md"
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              disabled={editSubmitting}
              onClick={() => setEditTarget(null)}
              className="min-h-[48px]"
            >
              إلغاء
            </Button>
            <Button
              variant="primary"
              size="lg"
              fullWidth
              icon="check"
              iconFilled
              loading={editSubmitting}
              onClick={handleConfirmAdjustedApprove}
              className="min-h-[48px] bg-[#22A05B] hover:bg-[#1B874B] text-white"
            >
              تأكيد بالوقت المعدل
            </Button>
          </div>
        }
      >
        {editTarget && (
          <form onSubmit={handleConfirmAdjustedApprove} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                الوقت الفعلي بتوقيت القاهرة (HH:MM)
              </label>
              <input
                type="time"
                value={adjustedHHMM}
                onChange={(e) => setAdjustedHHMM(e.target.value)}
                className="g-input num-ltr min-h-[48px] text-lg font-bold"
                dir="ltr"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink-muted mb-1">
                ملاحظة المراجعة (اختياري)
              </label>
              <input
                type="text"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="مثلاً: تم تعديل الدقيقة حسب كاميرا البوابة"
                maxLength={280}
                className="g-input min-h-[48px]"
              />
            </div>
          </form>
        )}
      </BottomSheet>
    </>
  );
}
