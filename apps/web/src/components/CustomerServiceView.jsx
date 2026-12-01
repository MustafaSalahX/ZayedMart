import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest, normalizeDigitsClient } from '../lib/api.js';
import { playSuccessChime } from '../lib/audio.js';
import { formatTimeArabic } from '../lib/exportUtils.js';
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  CockpitMetricStrip,
  ConfirmSheet,
  EmptyState,
  FilterChipRail,
  Icon,
  SearchFilterBar,
  SectionHeader,
  SegmentedControl,
  SkeletonKpiStrip,
  SkeletonList,
  StatusDot,
} from './ui/index.js';

const STATUS_FILTER_OPTIONS = [
  { id: 'all', labelAr: 'الكل' },
  { id: 'open', labelAr: 'مفتوحة' },
  { id: 'in_progress', labelAr: 'جاري المتابعة' },
  { id: 'resolved', labelAr: 'تم الحل' },
];

const CATEGORY_OPTIONS = [
  { id: 'all', label: 'الكل', icon: 'apps' },
  { id: 'complaint', label: 'شكوى', icon: 'warning' },
  { id: 'return', label: 'مرتجع', icon: 'restart_alt' },
  { id: 'exchange', label: 'استبدال', icon: 'swap_horiz' },
  { id: 'special_order', label: 'طلب خاص', icon: 'kitchen' },
  { id: 'price_check', label: 'مراجعة سعر', icon: 'receipt_long' },
  { id: 'inquiry', label: 'استفسار', icon: 'help' },
];

const CATEGORY_META = {
  complaint: { label: 'شكوى', tone: 'danger', icon: 'warning' },
  return: { label: 'مرتجع', tone: 'warning', icon: 'restart_alt' },
  exchange: { label: 'استبدال', tone: 'purple', icon: 'swap_horiz' },
  special_order: { label: 'طلب خاص', tone: 'orange', icon: 'kitchen' },
  price_check: { label: 'مراجعة سعر', tone: 'primary', icon: 'receipt_long' },
  inquiry: { label: 'استفسار', tone: 'neutral', icon: 'help' },
};

const PRIORITY_META = {
  urgent: { label: 'عاجل', tone: 'danger' },
  high: { label: 'مرتفع', tone: 'orange' },
  normal: { label: 'عادي', tone: 'neutral' },
  low: { label: 'منخفض', tone: 'neutral' },
};

const TICKET_STATUS_META = {
  open: { label: 'مفتوحة', tone: 'warning' },
  in_progress: { label: 'جاري المتابعة', tone: 'primary' },
  resolved: { label: 'تم الحل', tone: 'success' },
  closed: { label: 'مغلقة', tone: 'neutral' },
};

const DEPARTMENT_PRESETS = [
  'خدمة العملاء',
  'الكاشير',
  'المطبخ والحلواني',
  'الألبان والأجبان',
  'الجزارة',
  'الخضار والفاكهة',
  'البقالة',
];

const ROUTING_OPTIONS = [
  {
    id: '',
    label: 'متابعة خدمة العملاء فقط',
    hint: 'تبقى التذكرة داخل مكتب خدمة العملاء',
    icon: 'forum',
  },
  {
    id: 'chef',
    label: 'تحويل فوري للمطبخ والشيف',
    hint: 'ينشئ طلب عميل داخل لوحة المطبخ تلقائياً',
    icon: 'kitchen',
  },
  {
    id: 'shortages',
    label: 'تسجيل كطلب نقص في الصالة',
    hint: 'يصل فوراً لقسم النواقص والمخزن',
    icon: 'inventory_2',
  },
];

const RESOLVE_NOTE_PRESETS = [
  'تم التواصل مع العميل وحل المشكلة',
  'تم استبدال الصنف للعميل',
  'تم عمل مرتجع ورد المبلغ',
  'تم مراجعة السعر وتعديله',
  'تم تسليم الطلب المخصوص للعميل',
];

function cleanTelHref(phone) {
  const digits = normalizeDigitsClient(String(phone || '')).replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : '';
}

export default function CustomerServiceView({
  authUser,
  permissions = [],
  onToast,
}) {
  const effectivePermissions = useMemo(() => {
    if (Array.isArray(permissions) && permissions.length > 0) return permissions;
    return Array.isArray(authUser?.permissions) ? authUser.permissions : [];
  }, [permissions, authUser]);

  const role = authUser?.role || '';
  const canWrite =
    effectivePermissions.includes('*') ||
    effectivePermissions.includes('cs:write') ||
    role === 'owner' ||
    role === 'customer_service' ||
    role === 'manager' ||
    role === 'supervisor';

  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tickets, setTickets] = useState([]);
  const [stats, setStats] = useState({
    openCount: 0,
    inProgressCount: 0,
    resolvedTodayCount: 0,
    urgentCount: 0,
  });

  const [busyId, setBusyId] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Create Ticket BottomSheet
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    summary: '',
    category: 'complaint',
    priority: 'normal',
    customer_name: '',
    customer_phone: '',
    invoice_ref: '',
    department_target: 'خدمة العملاء',
    details: '',
    route_to: '',
  });

  // Resolve Note BottomSheet
  const [resolveTicket, setResolveTicket] = useState(null);
  const [resolveNote, setResolveNote] = useState('');
  const [resolving, setResolving] = useState(false);

  const fetchTickets = useCallback(
    async ({ silent = false } = {}) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await apiRequest(
          `/api/customer-service/tickets?status=${encodeURIComponent(
            statusFilter
          )}&category=${encodeURIComponent(categoryFilter)}`,
          'GET'
        );
        const list = Array.isArray(res?.tickets) ? res.tickets : [];
        setTickets(list);
        setStats(
          res?.stats || {
            openCount: list.filter((t) => t.status === 'open').length,
            inProgressCount: list.filter((t) => t.status === 'in_progress').length,
            resolvedTodayCount: list.filter(
              (t) => t.status === 'resolved' || t.status === 'closed'
            ).length,
            urgentCount: list.filter(
              (t) =>
                t.priority === 'urgent' &&
                t.status !== 'resolved' &&
                t.status !== 'closed'
            ).length,
          }
        );
      } catch (err) {
        if (!silent) {
          onToast?.(err.message || 'تعذر تحميل تذاكر خدمة العملاء', 'error');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [statusFilter, categoryFilter, onToast]
  );

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleSync = () => fetchTickets({ silent: true });
    window.addEventListener('zayed:store-changed', handleSync);
    return () => window.removeEventListener('zayed:store-changed', handleSync);
  }, [fetchTickets]);

  const metricItems = useMemo(
    () => [
      {
        id: 'open',
        label: 'تذاكر مفتوحة',
        value: Number(stats.openCount || 0),
        tone: Number(stats.openCount || 0) > 0 ? 'warning' : 'neutral',
        active: statusFilter === 'open',
        onClick: () => setStatusFilter('open'),
      },
      {
        id: 'in_progress',
        label: 'جاري المتابعة',
        value: Number(stats.inProgressCount || 0),
        tone: 'primary',
        active: statusFilter === 'in_progress',
        onClick: () => setStatusFilter('in_progress'),
      },
      {
        id: 'urgent',
        label: 'عاجل',
        value: Number(stats.urgentCount || 0),
        tone: Number(stats.urgentCount || 0) > 0 ? 'danger' : 'neutral',
      },
      {
        id: 'resolved_today',
        label: 'تم الحل اليوم',
        value: Number(stats.resolvedTodayCount || 0),
        tone: 'success',
        active: statusFilter === 'resolved',
        onClick: () => setStatusFilter('resolved'),
      },
    ],
    [stats, statusFilter]
  );

  const visibleTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tickets;
    return tickets.filter((t) => {
      const hay = `${t.ticket_no || ''} ${t.summary || ''} ${t.details || ''} ${
        t.customer_name || ''
      } ${t.customer_phone || ''} ${t.invoice_ref || ''} ${
        t.department_target || ''
      }`.toLowerCase();
      return hay.includes(q);
    });
  }, [tickets, searchQuery]);

  const handleCreateTicket = async (e) => {
    e.preventDefault();
    if (!canWrite) {
      onToast?.('صلاحية القراءة فقط', 'error');
      return;
    }
    const summary = form.summary.trim();
    if (!summary) {
      onToast?.('اكتب ملخص المشكلة أو الطلب أولاً', 'error');
      return;
    }

    setCreating(true);
    try {
      const res = await apiRequest('/api/customer-service/tickets', 'POST', {
        summary,
        category: form.category,
        priority: form.priority,
        customer_name: form.customer_name.trim(),
        customer_phone: normalizeDigitsClient(form.customer_phone).trim(),
        invoice_ref: normalizeDigitsClient(form.invoice_ref).trim(),
        department_target: form.department_target.trim(),
        details: form.details.trim(),
        route_to: form.route_to,
      });
      playSuccessChime();
      const ticketNo = res?.ticket?.ticket_no || '';
      onToast?.(
        form.route_to === 'chef'
          ? `تم فتح التذكرة ${ticketNo} وتحويلها للمطبخ`
          : form.route_to === 'shortages'
          ? `تم فتح التذكرة ${ticketNo} وتسجيلها في النواقص`
          : `تم فتح التذكرة ${ticketNo || 'الجديدة'}`
      );
      setCreateOpen(false);
      setForm({
        summary: '',
        category: 'complaint',
        priority: 'normal',
        customer_name: '',
        customer_phone: '',
        invoice_ref: '',
        department_target: 'خدمة العملاء',
        details: '',
        route_to: '',
      });
      await fetchTickets({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر إنشاء التذكرة', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleQuickPatch = async (ticket, payload, successMessage) => {
    if (!canWrite || busyId) return;
    setBusyId(ticket.id);
    try {
      await apiRequest(
        `/api/customer-service/tickets/${encodeURIComponent(ticket.id)}`,
        'PATCH',
        payload
      );
      playSuccessChime();
      if (successMessage) onToast?.(successMessage);
      await fetchTickets({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر تحديث التذكرة', 'error');
    } finally {
      setBusyId('');
    }
  };

  const openResolveModal = (ticket) => {
    setResolveTicket(ticket);
    setResolveNote(ticket.resolution_note || '');
  };

  const handleConfirmResolve = async (e) => {
    e.preventDefault();
    if (!resolveTicket || resolving) return;
    setResolving(true);
    try {
      await apiRequest(
        `/api/customer-service/tickets/${encodeURIComponent(resolveTicket.id)}`,
        'PATCH',
        {
          status: 'resolved',
          resolution_note: resolveNote.trim(),
        }
      );
      playSuccessChime();
      onToast?.(`تم إغلاق وحل التذكرة ${resolveTicket.ticket_no || ''}`);
      setResolveTicket(null);
      setResolveNote('');
      await fetchTickets({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر حفظ الحل', 'error');
    } finally {
      setResolving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete || deleting) return;
    setDeleting(true);
    try {
      await apiRequest(
        `/api/customer-service/tickets/${encodeURIComponent(confirmDelete.id)}`,
        'DELETE'
      );
      onToast?.(`تم حذف التذكرة ${confirmDelete.ticket_no || ''}`);
      setConfirmDelete(null);
      await fetchTickets({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر حذف التذكرة', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <SectionHeader
        title="مكتب خدمة العملاء"
        subtitle="متابعة الشكاوى والمرتجعات والطلبات الخاصة وتحويلها الفوري للمطبخ أو النواقص"
        badge={
          refreshing ? (
            <StatusDot tone="primary" label="جاري التحديث" pulse />
          ) : null
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="secondary"
              size="icon"
              icon="refresh"
              aria-label="تحديث التذاكر"
              loading={refreshing}
              onClick={() => fetchTickets({ silent: true })}
              className="min-h-[44px] min-w-[44px]"
            />
            {canWrite && (
              <Button
                variant="primary"
                size="md"
                icon="add"
                onClick={() => setCreateOpen(true)}
              >
                تذكرة جديدة
              </Button>
            )}
          </div>
        }
      />

      {loading ? (
        <SkeletonKpiStrip count={4} />
      ) : (
        <CockpitMetricStrip items={metricItems} columns={4} />
      )}

      <div className="space-y-2.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <SegmentedControl
            options={STATUS_FILTER_OPTIONS}
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel="تصفية حسب حالة التذكرة"
            fullWidthOnMobile
          />
          <SearchFilterBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="بحث برقم التذكرة، العميل، الهاتف أو الفاتورة..."
            className="md:w-80"
          />
        </div>

        <FilterChipRail
          items={CATEGORY_OPTIONS}
          activeId={categoryFilter}
          onSelect={setCategoryFilter}
          showIcons
        />
      </div>

      {loading ? (
        <SkeletonList count={4} />
      ) : visibleTickets.length === 0 ? (
        <EmptyState
          icon="forum"
          title="لا توجد تذاكر مطابقة"
          description="جرب تغيير الفلتر أو افتح تذكرة خدمة عملاء جديدة."
          actionLabel={canWrite ? 'تذكرة جديدة' : ''}
          onAction={canWrite ? () => setCreateOpen(true) : undefined}
        />
      ) : (
        <div className="space-y-3">
          {visibleTickets.map((ticket) => {
            const catMeta = CATEGORY_META[ticket.category] || CATEGORY_META.inquiry;
            const priMeta = PRIORITY_META[ticket.priority] || PRIORITY_META.normal;
            const stMeta = TICKET_STATUS_META[ticket.status] || TICKET_STATUS_META.open;
            const isClosedOrResolved =
              ticket.status === 'resolved' || ticket.status === 'closed';
            const isBusy = busyId === ticket.id;
            const telHref = cleanTelHref(ticket.customer_phone);

            return (
              <Card
                key={ticket.id}
                className={`space-y-3 border border-line ${
                  isClosedOrResolved ? 'bg-surface-tint' : 'bg-surface'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge tone="neutral" numeric>
                        {ticket.ticket_no || 'CS'}
                      </Badge>
                      <Badge tone={catMeta.tone} icon={catMeta.icon}>
                        {catMeta.label}
                      </Badge>
                      {ticket.priority !== 'normal' && (
                        <Badge tone={priMeta.tone}>{priMeta.label}</Badge>
                      )}
                      <Badge tone={stMeta.tone}>{stMeta.label}</Badge>
                      {ticket.routed_to === 'chef' && (
                        <Badge tone="orange" icon="kitchen">
                          محوّل للمطبخ
                        </Badge>
                      )}
                      {ticket.routed_to === 'shortages' && (
                        <Badge tone="purple" icon="inventory_2">
                          محوّل للنواقص
                        </Badge>
                      )}
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-ink m-0 leading-snug">
                      {ticket.summary}
                    </h3>
                  </div>

                  {canWrite && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDelete(ticket)}
                      aria-label={`حذف التذكرة ${ticket.ticket_no || ''}`}
                      className="w-11 h-11 rounded-[var(--g-radius-btn)] text-ink-muted hover:text-danger hover:bg-danger-bg flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-45"
                    >
                      <Icon name="delete" size={18} />
                    </button>
                  )}
                </div>

                {/* Customer, Phone, Invoice & Department Meta */}
                <div className="flex items-center gap-3 flex-wrap text-xs text-ink-muted">
                  {ticket.customer_name && (
                    <span className="inline-flex items-center gap-1 text-ink font-medium">
                      <Icon name="person" size={15} className="text-ink-muted" />
                      {ticket.customer_name}
                    </span>
                  )}

                  {ticket.customer_phone && telHref && (
                    <a
                      href={telHref}
                      className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-[28px] px-2 rounded-[var(--g-radius-sm)] bg-surface-2 border border-line text-primary font-semibold num-ltr hover:border-line-strong"
                    >
                      <Icon name="call" size={14} />
                      <span>{ticket.customer_phone}</span>
                    </a>
                  )}

                  {ticket.invoice_ref && (
                    <span className="inline-flex items-center gap-1 num-ltr">
                      <Icon name="receipt_long" size={14} />
                      فاتورة: {ticket.invoice_ref}
                    </span>
                  )}

                  {ticket.department_target && (
                    <span className="inline-flex items-center gap-1">
                      <Icon name="storefront" size={14} />
                      {ticket.department_target}
                    </span>
                  )}

                  <span className="inline-flex items-center gap-1 num-ltr">
                    <Icon name="history" size={14} />
                    {formatTimeArabic(ticket.created_at)}
                  </span>
                </div>

                {ticket.details && (
                  <p className="text-xs text-ink bg-surface-2 px-3 py-2 rounded-[var(--g-radius-sm)] m-0 leading-relaxed">
                    {ticket.details}
                  </p>
                )}

                {ticket.resolution_note && (
                  <div className="text-xs bg-success-bg text-success px-3 py-2 rounded-[var(--g-radius-sm)] flex items-start gap-2">
                    <Icon name="check_circle" size={16} className="shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-semibold m-0 leading-relaxed">
                        {ticket.resolution_note}
                      </p>
                      {ticket.resolved_by_name && (
                        <span className="text-[11px] opacity-85 block">
                          بواسطة: {ticket.resolved_by_name}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Quick Action Bar */}
                {canWrite && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-line">
                    {!isClosedOrResolved ? (
                      <>
                        {ticket.status === 'open' && (
                          <Button
                            variant="secondary"
                            size="md"
                            icon="play_arrow"
                            loading={isBusy}
                            onClick={() =>
                              handleQuickPatch(
                                ticket,
                                { status: 'in_progress' },
                                'تم تحويل التذكرة إلى جاري المتابعة'
                              )
                            }
                          >
                            جاري المتابعة
                          </Button>
                        )}

                        <Button
                          variant="primary"
                          size="md"
                          icon="check"
                          disabled={isBusy}
                          onClick={() => openResolveModal(ticket)}
                        >
                          تم الحل
                        </Button>

                        {!ticket.routed_to && (
                          <>
                            <Button
                              variant="secondary"
                              size="md"
                              icon="kitchen"
                              disabled={isBusy}
                              onClick={() =>
                                handleQuickPatch(
                                  ticket,
                                  { route_to: 'chef' },
                                  'تم تحويل التذكرة للمطبخ والشيف'
                                )
                              }
                            >
                              تحويل للمطبخ
                            </Button>
                            <Button
                              variant="secondary"
                              size="md"
                              icon="inventory_2"
                              disabled={isBusy}
                              onClick={() =>
                                handleQuickPatch(
                                  ticket,
                                  { route_to: 'shortages' },
                                  'تم تحويل التذكرة لقسم النواقص'
                                )
                              }
                            >
                              تحويل للنواقص
                            </Button>
                          </>
                        )}
                      </>
                    ) : (
                      <Button
                        variant="secondary"
                        size="md"
                        icon="restart_alt"
                        loading={isBusy}
                        onClick={() =>
                          handleQuickPatch(
                            ticket,
                            { status: 'open' },
                            'تمت إعادة فتح التذكرة'
                          )
                        }
                      >
                        إعادة فتح التذكرة
                      </Button>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* BottomSheet: New Ticket */}
      <BottomSheet
        open={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        title="تذكرة خدمة عملاء جديدة"
        subtitle="سجل شكوى أو طلب خاص أو مرتجع مع خيار التحويل الفوري"
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={creating}
              onClick={() => setCreateOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="cs-new-ticket-form"
              variant="primary"
              fullWidth
              icon="check"
              loading={creating}
            >
              تسجيل التذكرة
            </Button>
          </div>
        }
      >
        <form id="cs-new-ticket-form" onSubmit={handleCreateTicket} className="space-y-3.5">
          <div>
            <label
              htmlFor="cs-summary"
              className="block text-xs font-medium text-ink-muted mb-1"
            >
              ملخص الطلب أو الشكوى
            </label>
            <input
              id="cs-summary"
              type="text"
              required
              value={form.summary}
              onChange={(e) => setForm((prev) => ({ ...prev, summary: e.target.value }))}
              placeholder="مثال: طلب تورتة شوكولاتة / فرق سعر على الكاشير..."
              className="g-input min-h-[44px]"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">التصنيف</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {CATEGORY_OPTIONS.filter((c) => c.id !== 'all').map((cat) => {
                const active = form.category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, category: cat.id }))}
                    className={`min-h-[44px] px-3 rounded-[var(--g-radius-pill)] border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      active
                        ? 'bg-primary-solid text-on-primary border-transparent'
                        : 'bg-surface-2 text-ink border-line'
                    }`}
                  >
                    <Icon name={cat.icon} size={15} />
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">الأولوية</span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'normal', label: 'عادي' },
                { id: 'high', label: 'مرتفع' },
                { id: 'urgent', label: 'عاجل' },
              ].map((p) => {
                const active = form.priority === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, priority: p.id }))}
                    className={`min-h-[44px] rounded-[var(--g-radius-btn)] border text-xs font-semibold cursor-pointer ${
                      active
                        ? p.id === 'urgent'
                          ? 'bg-danger-solid text-on-danger border-transparent'
                          : 'bg-primary-solid text-on-primary border-transparent'
                        : 'bg-surface-2 text-ink border-line'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="cs-customer-name"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                اسم العميل
              </label>
              <input
                id="cs-customer-name"
                type="text"
                value={form.customer_name}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, customer_name: e.target.value }))
                }
                placeholder="اختياري"
                className="g-input min-h-[44px]"
              />
            </div>

            <div>
              <label
                htmlFor="cs-customer-phone"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                رقم الهاتف
              </label>
              <input
                id="cs-customer-phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                value={form.customer_phone}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    customer_phone: normalizeDigitsClient(e.target.value),
                  }))
                }
                placeholder="01xxxxxxxxx"
                className="g-input num-ltr min-h-[44px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="cs-invoice-ref"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                رقم الفاتورة / البون
              </label>
              <input
                id="cs-invoice-ref"
                type="text"
                dir="ltr"
                value={form.invoice_ref}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    invoice_ref: normalizeDigitsClient(e.target.value),
                  }))
                }
                placeholder="اختياري"
                className="g-input num-ltr min-h-[44px]"
              />
            </div>

            <div>
              <label
                htmlFor="cs-dept"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                القسم المعني
              </label>
              <input
                id="cs-dept"
                type="text"
                value={form.department_target}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, department_target: e.target.value }))
                }
                className="g-input min-h-[44px]"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {DEPARTMENT_PRESETS.map((dept) => {
              const active = form.department_target === dept;
              return (
                <button
                  key={dept}
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({ ...prev, department_target: dept }))
                  }
                  className={`min-h-[44px] sm:min-h-[34px] px-2.5 rounded-[var(--g-radius-sm)] border text-xs font-medium cursor-pointer ${
                    active
                      ? 'bg-surface-tint border-line-strong text-ink font-semibold'
                      : 'bg-surface-2 border-line text-ink-muted'
                  }`}
                >
                  {dept}
                </button>
              );
            })}
          </div>

          <div>
            <label
              htmlFor="cs-details"
              className="block text-xs font-medium text-ink-muted mb-1"
            >
              التفاصيل والملاحظات
            </label>
            <textarea
              id="cs-details"
              rows={2}
              value={form.details}
              onChange={(e) => setForm((prev) => ({ ...prev, details: e.target.value }))}
              placeholder="أي تفاصيل إضافية عن الطلب أو الشكوى..."
              className="g-input min-h-[72px] py-2"
            />
          </div>

          {/* Optional Routing Selector */}
          <div className="space-y-1.5 pt-2 border-t border-line">
            <span className="block text-xs font-semibold text-ink">
              التوجيه التلقائي
            </span>
            <div className="space-y-2">
              {ROUTING_OPTIONS.map((opt) => {
                const active = form.route_to === opt.id;
                return (
                  <button
                    key={opt.id || 'none'}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, route_to: opt.id }))}
                    className={`w-full min-h-[48px] px-3 py-2 rounded-[var(--g-radius-btn)] border text-start flex items-center gap-2.5 transition-colors cursor-pointer ${
                      active
                        ? 'bg-primary-container border-[var(--g-primary-solid)] text-on-primary-container'
                        : 'bg-surface-2 border-line text-ink hover:border-line-strong'
                    }`}
                  >
                    <Icon name={opt.icon} size={18} filled={active} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold leading-snug">{opt.label}</div>
                      <div className="text-[11px] opacity-80 leading-snug">{opt.hint}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </form>
      </BottomSheet>

      {/* BottomSheet: Resolve Ticket Note */}
      <BottomSheet
        open={Boolean(resolveTicket)}
        onClose={() => !resolving && setResolveTicket(null)}
        title="إغلاق التذكرة وتسجيل الحل"
        subtitle={
          resolveTicket
            ? `${resolveTicket.ticket_no || ''} — ${resolveTicket.summary || ''}`
            : ''
        }
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={resolving}
              onClick={() => setResolveTicket(null)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="cs-resolve-form"
              variant="success"
              fullWidth
              icon="check"
              loading={resolving}
            >
              تأكيد الحل
            </Button>
          </div>
        }
      >
        <form id="cs-resolve-form" onSubmit={handleConfirmResolve} className="space-y-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {RESOLVE_NOTE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setResolveNote(preset)}
                className="min-h-[44px] px-3 rounded-[var(--g-radius-pill)] bg-surface-2 border border-line text-xs font-medium text-ink hover:border-line-strong cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          <div>
            <label
              htmlFor="cs-resolve-note"
              className="block text-xs font-medium text-ink-muted mb-1"
            >
              ملاحظة الحل والإجراء المتخذ
            </label>
            <textarea
              id="cs-resolve-note"
              rows={3}
              value={resolveNote}
              onChange={(e) => setResolveNote(e.target.value)}
              placeholder="اكتب ما تم مع العميل..."
              className="g-input min-h-[84px] py-2"
            />
          </div>
        </form>
      </BottomSheet>

      <ConfirmSheet
        open={Boolean(confirmDelete)}
        onClose={() => !deleting && setConfirmDelete(null)}
        onConfirm={handleConfirmDelete}
        loading={deleting}
        title="حذف التذكرة"
        description={`هل تريد حذف تذكرة خدمة العملاء "${confirmDelete?.ticket_no || ''} — ${
          confirmDelete?.summary || ''
        }" نهائياً؟`}
        confirmLabel="حذف"
        tone="danger"
      />
    </div>
  );
}
