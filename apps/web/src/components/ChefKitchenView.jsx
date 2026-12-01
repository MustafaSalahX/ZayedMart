import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { getCairoDateKey } from '@zayed-mart/shared';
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
  SkeletonKpiStrip,
  SkeletonList,
  StatusDot,
} from './ui/index.js';

const CHEF_TABS = [
  { id: 'prep', label: 'لوحة التحضير', icon: 'kitchen' },
  { id: 'orders', label: 'طلبات العملاء', icon: 'receipt_long' },
  { id: 'ingredients', label: 'خامات المطبخ', icon: 'inventory_2' },
  { id: 'logs', label: 'الصلاحية والهالك والنظافة', icon: 'cleaning_services' },
];

const STATIONS = [
  { id: 'all', label: 'الكل' },
  { id: 'hot', label: 'سخن' },
  { id: 'cold', label: 'بارد' },
  { id: 'bakery', label: 'مخبوزات' },
  { id: 'butchery', label: 'جزارة' },
  { id: 'cheese', label: 'أجبان' },
  { id: 'general', label: 'عام' },
];

const STATION_LABEL_MAP = {
  hot: 'سخن',
  cold: 'بارد',
  bakery: 'مخبوزات',
  butchery: 'جزارة',
  cheese: 'أجبان',
  general: 'عام',
  سخن: 'سخن',
  بارد: 'بارد',
  مخبوزات: 'مخبوزات',
  جزارة: 'جزارة',
  أجبان: 'أجبان',
  عام: 'عام',
};

const UNIT_OPTIONS = ['كجم', 'قطعة', 'صينية', 'علبة', 'لتر', 'كيس', 'كرتونة', 'باكت'];

const PRIORITY_META = {
  urgent: { label: 'عاجل', tone: 'danger' },
  high: { label: 'مهم', tone: 'warning' },
  normal: { label: 'عادي', tone: 'neutral' },
};

const TASK_STATUS_META = {
  pending: { label: 'قيد الانتظار', tone: 'warning' },
  in_progress: { label: 'جاري التحضير', tone: 'primary' },
  done: { label: 'جاهز للتسليم', tone: 'success' },
};

const QUICK_INGREDIENTS = [
  { name: 'زيت قلي', unit: 'لتر' },
  { name: 'دقيق فاخر', unit: 'كجم' },
  { name: 'زبدة / سمن', unit: 'كجم' },
  { name: 'جبنة موزاريلا', unit: 'كجم' },
  { name: 'صلصة طماطم', unit: 'علبة' },
  { name: 'ملح وتوابل', unit: 'كيس' },
  { name: 'علب تغليف حراري', unit: 'باكت' },
  { name: 'رول فويل واسترتش', unit: 'علبة' },
  { name: 'أكياس مطبخ', unit: 'باكت' },
];

const LOG_TYPES = [
  { id: 'expiry', label: 'صلاحية منتج', icon: 'warning', tone: 'warning' },
  { id: 'waste', label: 'هالك يومي', icon: 'delete', tone: 'danger' },
  { id: 'hygiene', label: 'فحص نظافة HACCP', icon: 'cleaning_services', tone: 'success' },
  { id: 'temp', label: 'درجة حرارة ثلاجة', icon: 'ac_unit', tone: 'primary' },
];

const LOG_TYPE_META = {
  expiry: { label: 'صلاحية منتج', icon: 'warning', tone: 'warning' },
  waste: { label: 'هالك يومي', icon: 'delete', tone: 'danger' },
  hygiene: { label: 'فحص نظافة HACCP', icon: 'cleaning_services', tone: 'success' },
  temp: { label: 'درجة حرارة ثلاجة', icon: 'ac_unit', tone: 'primary' },
};

const LOG_STATUS_META = {
  ok: { label: 'سليم', tone: 'success' },
  warning: { label: 'تنبيه', tone: 'warning' },
  critical: { label: 'حرج', tone: 'danger' },
};

const LOG_TITLE_PRESETS = {
  expiry: ['فحص صلاحية الأجبان', 'فحص صلاحية اللحوم', 'منتج قريب الانتهاء'],
  waste: ['هالك تحضير', 'تالف مطبخ', 'بواقي نهاية اليوم'],
  hygiene: ['نظافة الصباح HACCP', 'تعقيم أسطح التقطيع', 'نظافة نهاية الوردية'],
  temp: ['ثلاجة اللحوم', 'ثلاجة الأجبان', 'فريزر التجميد', 'ثلاجة العرض'],
};

function normalizeStationId(raw) {
  const s = String(raw || 'general').trim();
  const reverse = {
    سخن: 'hot',
    بارد: 'cold',
    مخبوزات: 'bakery',
    جزارة: 'butchery',
    أجبان: 'cheese',
    عام: 'general',
  };
  return reverse[s] || s || 'general';
}

function parsePositiveNumber(raw, fallback = 1) {
  const cleaned = normalizeDigitsClient(String(raw ?? '')).trim();
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 100) / 100;
}

export default function ChefKitchenView({
  authUser,
  permissions = [],
  onToast,
}) {
  const todayKey = useMemo(() => getCairoDateKey(), []);
  const effectivePermissions = useMemo(() => {
    if (Array.isArray(permissions) && permissions.length > 0) return permissions;
    return Array.isArray(authUser?.permissions) ? authUser.permissions : [];
  }, [permissions, authUser]);

  const role = authUser?.role || '';
  const canWrite =
    effectivePermissions.includes('*') ||
    effectivePermissions.includes('chef:write') ||
    role === 'owner' ||
    role === 'chef' ||
    role === 'manager' ||
    role === 'supervisor';

  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [activeTab, setActiveTab] = useState('prep');
  const [stationFilter, setStationFilter] = useState('all');
  const [logTypeFilter, setLogTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [prepTasks, setPrepTasks] = useState([]);
  const [customOrders, setCustomOrders] = useState([]);
  const [kitchenLogs, setKitchenLogs] = useState([]);
  const [stats, setStats] = useState({
    totalTasks: 0,
    doneTasks: 0,
    inProgressTasks: 0,
    pendingTasks: 0,
    completionPct: 0,
    wasteLogsToday: 0,
    expiryAlertsToday: 0,
    openCustomOrders: 0,
  });

  const [busyId, setBusyId] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Add prep task BottomSheet state
  const [addTaskOpen, setAddTaskOpen] = useState(false);
  const [taskSubmitting, setTaskSubmitting] = useState(false);
  const [taskForm, setTaskForm] = useState({
    item_name: '',
    station: 'hot',
    target_qty: '1',
    unit: 'كجم',
    priority: 'normal',
    due_time: '',
    notes: '',
  });

  // Ingredient request state (Tab 3)
  const [ingSubmitting, setIngSubmitting] = useState(false);
  const [ingForm, setIngForm] = useState({
    item_name: '',
    qty_needed: '1',
    unit: 'كجم',
    urgent: false,
    notes: '',
  });
  const [recentIngredientRequests, setRecentIngredientRequests] = useState([]);

  // Kitchen log BottomSheet state (Tab 4)
  const [addLogOpen, setAddLogOpen] = useState(false);
  const [logSubmitting, setLogSubmitting] = useState(false);
  const [logForm, setLogForm] = useState({
    log_type: 'hygiene',
    title: '',
    item_name: '',
    quantity: '',
    unit: 'كجم',
    temperature_c: '',
    expiry_date: '',
    status: 'ok',
    notes: '',
  });

  const fetchOverview = useCallback(
    async ({ silent = false } = {}) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await apiRequest(
          `/api/chef/overview?date=${encodeURIComponent(selectedDate)}`,
          'GET'
        );
        const tasks = Array.isArray(res?.prepTasks) ? res.prepTasks : [];
        const logs = Array.isArray(res?.kitchenLogs) ? res.kitchenLogs : [];
        const orders = Array.isArray(res?.customOrders)
          ? res.customOrders
          : tasks.filter((t) => Boolean(t.source_ticket_id));

        setPrepTasks(tasks);
        setKitchenLogs(logs);
        setCustomOrders(orders);
        setStats(
          res?.stats || {
            totalTasks: tasks.length,
            doneTasks: tasks.filter((t) => t.status === 'done').length,
            inProgressTasks: tasks.filter((t) => t.status === 'in_progress').length,
            pendingTasks: tasks.filter((t) => t.status === 'pending').length,
            completionPct: tasks.length
              ? Math.round((tasks.filter((t) => t.status === 'done').length / tasks.length) * 100)
              : 0,
            wasteLogsToday: logs.filter((l) => l.log_type === 'waste').length,
            expiryAlertsToday: logs.filter(
              (l) => l.log_type === 'expiry' || l.status === 'critical'
            ).length,
            openCustomOrders: orders.filter((o) => o.status !== 'done').length,
          }
        );
      } catch (err) {
        if (!silent) {
          onToast?.(err.message || 'تعذر تحميل بيانات المطبخ', 'error');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedDate, onToast]
  );

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleSync = () => fetchOverview({ silent: true });
    window.addEventListener('zayed:store-changed', handleSync);
    return () => window.removeEventListener('zayed:store-changed', handleSync);
  }, [fetchOverview]);

  const metricItems = useMemo(() => {
    const remaining = Number(stats.pendingTasks || 0) + Number(stats.inProgressTasks || 0);
    const expiryWaste = Number(stats.expiryAlertsToday || 0) + Number(stats.wasteLogsToday || 0);
    return [
      {
        id: 'completion',
        label: 'نسبة الإنجاز',
        value: `${Number(stats.completionPct || 0)}%`,
        secondary: `${Number(stats.doneTasks || 0)} من ${Number(stats.totalTasks || 0)} مهمة`,
        tone: Number(stats.completionPct || 0) >= 80 ? 'success' : 'primary',
        onClick: () => setActiveTab('prep'),
      },
      {
        id: 'remaining',
        label: 'مهام متبقية',
        value: remaining,
        secondary: `قيد التنفيذ ${Number(stats.inProgressTasks || 0)}`,
        tone: remaining > 0 ? 'warning' : 'neutral',
        onClick: () => setActiveTab('prep'),
      },
      {
        id: 'custom_orders',
        label: 'طلبات عملاء',
        value: Number(stats.openCustomOrders || 0),
        secondary: `الإجمالي ${customOrders.length}`,
        tone: Number(stats.openCustomOrders || 0) > 0 ? 'warning' : 'neutral',
        onClick: () => setActiveTab('orders'),
      },
      {
        id: 'expiry_waste',
        label: 'صلاحية / هالك اليوم',
        value: expiryWaste,
        secondary: `هالك ${Number(stats.wasteLogsToday || 0)} · تنبيه ${Number(
          stats.expiryAlertsToday || 0
        )}`,
        tone: Number(stats.expiryAlertsToday || 0) > 0 ? 'danger' : 'neutral',
        onClick: () => setActiveTab('logs'),
      },
    ];
  }, [stats, customOrders.length]);

  const tabItems = useMemo(
    () =>
      CHEF_TABS.map((t) => {
        if (t.id === 'prep') return { ...t, count: prepTasks.length };
        if (t.id === 'orders') {
          const openCount = customOrders.filter((o) => o.status !== 'done').length;
          return { ...t, count: openCount, alert: openCount > 0 };
        }
        if (t.id === 'logs') return { ...t, count: kitchenLogs.length };
        return t;
      }),
    [prepTasks.length, customOrders, kitchenLogs.length]
  );

  const stationItems = useMemo(() => {
    const counts = new Map();
    for (const task of prepTasks) {
      const st = normalizeStationId(task.station);
      counts.set(st, (counts.get(st) || 0) + 1);
    }
    return STATIONS.map((s) => ({
      id: s.id,
      label: s.label,
      count: s.id === 'all' ? prepTasks.length : counts.get(s.id) || 0,
    }));
  }, [prepTasks]);

  const filteredPrepTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return prepTasks
      .filter((t) => {
        if (stationFilter !== 'all' && normalizeStationId(t.station) !== stationFilter) {
          return false;
        }
        if (q) {
          const hay = `${t.item_name || ''} ${t.notes || ''} ${t.assigned_to_name || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const order = { pending: 0, in_progress: 1, done: 2 };
        const diff = (order[a.status] ?? 1) - (order[b.status] ?? 1);
        if (diff !== 0) return diff;
        const pOrder = { urgent: 0, high: 1, normal: 2 };
        return (pOrder[a.priority] ?? 2) - (pOrder[b.priority] ?? 2);
      });
  }, [prepTasks, stationFilter, searchQuery]);

  const sortedCustomOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...customOrders]
      .filter((o) => {
        if (!q) return true;
        return `${o.item_name || ''} ${o.notes || ''} ${o.source_ticket_id || ''}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const order = { pending: 0, in_progress: 1, done: 2 };
        return (order[a.status] ?? 1) - (order[b.status] ?? 1);
      });
  }, [customOrders, searchQuery]);

  const filteredKitchenLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return kitchenLogs.filter((log) => {
      if (logTypeFilter !== 'all' && log.log_type !== logTypeFilter) return false;
      if (q) {
        const hay = `${log.title || ''} ${log.item_name || ''} ${log.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [kitchenLogs, logTypeFilter, searchQuery]);

  const handleCreateTask = async (e) => {
    e.preventDefault();
    if (!canWrite) {
      onToast?.('صلاحية القراءة فقط', 'error');
      return;
    }
    const itemName = taskForm.item_name.trim();
    if (!itemName) {
      onToast?.('اكتب اسم صنف التحضير أولاً', 'error');
      return;
    }
    const targetQty = Math.max(0.1, parsePositiveNumber(taskForm.target_qty, 1));
    setTaskSubmitting(true);
    try {
      await apiRequest('/api/chef/prep-tasks', 'POST', {
        item_name: itemName,
        station: taskForm.station,
        target_qty: targetQty,
        unit: taskForm.unit.trim() || 'كجم',
        priority: taskForm.priority,
        due_time: taskForm.due_time.trim(),
        notes: taskForm.notes.trim(),
        date_key: selectedDate,
      });
      playSuccessChime();
      onToast?.(`تمت إضافة ${itemName} للتحضير`);
      setAddTaskOpen(false);
      setTaskForm({
        item_name: '',
        station: taskForm.station,
        target_qty: '1',
        unit: taskForm.unit,
        priority: 'normal',
        due_time: '',
        notes: '',
      });
      await fetchOverview({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر إضافة مهمة التحضير', 'error');
    } finally {
      setTaskSubmitting(false);
    }
  };

  const handleIncrementTask = async (task) => {
    if (!canWrite || busyId) return;
    const currentDone = Number(task.done_qty || 0);
    const target = Math.max(1, Number(task.target_qty || 1));
    const nextDone = Math.round((currentDone + 1) * 100) / 100;
    const nextStatus = nextDone >= target ? 'done' : 'in_progress';

    setBusyId(task.id);
    try {
      await apiRequest(`/api/chef/prep-tasks/${encodeURIComponent(task.id)}`, 'PATCH', {
        done_qty: nextDone,
        status: nextStatus,
      });
      if (nextStatus === 'done') playSuccessChime();
      await fetchOverview({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر تحديث الكمية', 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleToggleDoneTask = async (task) => {
    if (!canWrite || busyId) return;
    const isDone = task.status === 'done';
    const target = Math.max(1, Number(task.target_qty || 1));
    const payload = isDone
      ? { status: 'pending', done_qty: Math.min(Number(task.done_qty || 0), target - 1 > 0 ? target - 1 : 0) }
      : { status: 'done', done_qty: Math.max(Number(task.done_qty || 0), target) };

    setBusyId(task.id);
    try {
      await apiRequest(`/api/chef/prep-tasks/${encodeURIComponent(task.id)}`, 'PATCH', payload);
      if (!isDone) {
        playSuccessChime();
        onToast?.(`تم إنجاز ${task.item_name}`);
      } else {
        onToast?.(`تمت إعادة فتح ${task.item_name}`);
      }
      await fetchOverview({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر تحديث حالة المهمة', 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleUpdateOrderStatus = async (order, nextStatus) => {
    if (!canWrite || busyId) return;
    const target = Math.max(1, Number(order.target_qty || 1));
    const payload = {
      status: nextStatus,
      ...(nextStatus === 'done'
        ? { done_qty: Math.max(Number(order.done_qty || 0), target) }
        : {}),
    };
    setBusyId(order.id);
    try {
      await apiRequest(`/api/chef/prep-tasks/${encodeURIComponent(order.id)}`, 'PATCH', payload);
      if (nextStatus === 'done') {
        playSuccessChime();
        onToast?.('تم تجهيز الطلب وإبلاغ خدمة العملاء');
      } else {
        onToast?.('تم تحديث حالة الطلب');
      }
      await fetchOverview({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر تحديث حالة الطلب', 'error');
    } finally {
      setBusyId('');
    }
  };

  const handleRequestIngredient = async (e) => {
    e.preventDefault();
    if (!canWrite) {
      onToast?.('صلاحية القراءة فقط', 'error');
      return;
    }
    const itemName = ingForm.item_name.trim();
    if (!itemName) {
      onToast?.('اكتب اسم الخامة المطلوبة', 'error');
      return;
    }
    const qtyNeeded = parsePositiveNumber(ingForm.qty_needed, 1);
    setIngSubmitting(true);
    try {
      await apiRequest('/api/chef/request-ingredient', 'POST', {
        item_name: itemName,
        qty_needed: qtyNeeded,
        unit: ingForm.unit.trim() || 'كجم',
        urgent: Boolean(ingForm.urgent),
        notes: ingForm.notes.trim(),
      });
      playSuccessChime();
      onToast?.(`تم إرسال طلب ${itemName} لقسم النواقص والمخزن`);
      setRecentIngredientRequests((prev) => [
        {
          id: `${Date.now()}`,
          item_name: itemName,
          qty_needed: qtyNeeded,
          unit: ingForm.unit.trim() || 'كجم',
          urgent: Boolean(ingForm.urgent),
          notes: ingForm.notes.trim(),
          created_at: new Date().toISOString(),
        },
        ...prev.slice(0, 9),
      ]);
      setIngForm((prev) => ({
        ...prev,
        item_name: '',
        qty_needed: '1',
        urgent: false,
        notes: '',
      }));
    } catch (err) {
      onToast?.(err.message || 'تعذر إرسال طلب الخامات', 'error');
    } finally {
      setIngSubmitting(false);
    }
  };

  const openLogModal = (typeId = 'hygiene') => {
    setLogForm({
      log_type: typeId,
      title: '',
      item_name: '',
      quantity: '',
      unit: 'كجم',
      temperature_c: '',
      expiry_date: selectedDate,
      status: typeId === 'waste' ? 'warning' : 'ok',
      notes: '',
    });
    setAddLogOpen(true);
  };

  const handleCreateLog = async (e) => {
    e.preventDefault();
    if (!canWrite) {
      onToast?.('صلاحية القراءة فقط', 'error');
      return;
    }
    const title = logForm.title.trim() || logForm.item_name.trim();
    if (!title) {
      onToast?.('اكتب عنوان السجل أو اسم الصنف', 'error');
      return;
    }
    setLogSubmitting(true);
    try {
      await apiRequest('/api/chef/kitchen-logs', 'POST', {
        log_type: logForm.log_type,
        title,
        item_name: logForm.item_name.trim(),
        quantity: logForm.quantity ? parsePositiveNumber(logForm.quantity, 0) : 0,
        unit: logForm.unit.trim(),
        temperature_c: logForm.temperature_c.trim(),
        expiry_date: logForm.log_type === 'expiry' ? logForm.expiry_date : '',
        status: logForm.status,
        notes: logForm.notes.trim(),
        date_key: selectedDate,
      });
      playSuccessChime();
      onToast?.('تم تسجيل متابعة المطبخ بنجاح');
      setAddLogOpen(false);
      await fetchOverview({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر حفظ السجل', 'error');
    } finally {
      setLogSubmitting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete || deleting) return;
    setDeleting(true);
    try {
      if (confirmDelete.kind === 'task') {
        await apiRequest(
          `/api/chef/prep-tasks/${encodeURIComponent(confirmDelete.item.id)}`,
          'DELETE'
        );
        onToast?.(`تم حذف ${confirmDelete.item.item_name}`);
      } else if (confirmDelete.kind === 'log') {
        await apiRequest(
          `/api/chef/kitchen-logs/${encodeURIComponent(confirmDelete.item.id)}`,
          'DELETE'
        );
        onToast?.('تم حذف السجل');
      }
      setConfirmDelete(null);
      await fetchOverview({ silent: true });
    } catch (err) {
      onToast?.(err.message || 'تعذر الحذف', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <SectionHeader
        title="المطبخ والتحضير"
        subtitle="إدارة مهام التحضير، طلبات العملاء، خامات المطبخ وسجل النظافة والصلاحية"
        badge={
          refreshing ? (
            <StatusDot tone="primary" label="جاري التحديث" pulse />
          ) : null
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <input
              type="date"
              aria-label="تاريخ التحضير"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value || todayKey)}
              className="g-input num-ltr min-h-[44px] w-auto text-sm px-3"
            />
            {selectedDate !== todayKey && (
              <Button
                variant="secondary"
                size="md"
                onClick={() => setSelectedDate(todayKey)}
              >
                اليوم
              </Button>
            )}
            <Button
              variant="secondary"
              size="icon"
              icon="refresh"
              aria-label="تحديث بيانات المطبخ"
              loading={refreshing}
              onClick={() => fetchOverview({ silent: true })}
              className="min-h-[44px] min-w-[44px]"
            />
            {canWrite && (
              <Button
                variant="primary"
                size="md"
                icon="add"
                onClick={() => setAddTaskOpen(true)}
              >
                إضافة مهمة تحضير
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

      <FilterChipRail
        items={tabItems}
        activeId={activeTab}
        onSelect={setActiveTab}
        showIcons
      />

      {/* Tab 1: لوحة التحضير */}
      {activeTab === 'prep' && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <FilterChipRail
              items={stationItems}
              activeId={stationFilter}
              onSelect={setStationFilter}
            />
            <SearchFilterBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="بحث في مهام التحضير..."
              className="sm:w-72"
            />
          </div>

          {loading ? (
            <SkeletonList count={4} />
          ) : filteredPrepTasks.length === 0 ? (
            <EmptyState
              icon="kitchen"
              title="لا توجد مهام تحضير مسجلة"
              description={
                stationFilter !== 'all'
                  ? 'لا توجد مهام في هذا القسم حالياً.'
                  : 'أضف مهمة تحضير جديدة لبدء خطة المطبخ اليومية.'
              }
              actionLabel={canWrite ? 'إضافة مهمة تحضير' : ''}
              onAction={canWrite ? () => setAddTaskOpen(true) : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredPrepTasks.map((task) => {
                const targetQty = Math.max(1, Number(task.target_qty || 1));
                const doneQty = Math.max(0, Number(task.done_qty || 0));
                const pct = Math.min(100, Math.round((doneQty / targetQty) * 100));
                const isDone = task.status === 'done';
                const pMeta = PRIORITY_META[task.priority] || PRIORITY_META.normal;
                const stationLabel =
                  STATION_LABEL_MAP[normalizeStationId(task.station)] || 'عام';
                const isBusy = busyId === task.id;

                return (
                  <Card
                    key={task.id}
                    className={`flex flex-col justify-between gap-3 border border-line ${
                      isDone ? 'bg-surface-tint' : 'bg-surface'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3
                              className={`text-sm sm:text-base font-bold m-0 truncate ${
                                isDone ? 'line-through text-ink-muted' : 'text-ink'
                              }`}
                            >
                              {task.item_name}
                            </h3>
                            <Badge tone="neutral">{stationLabel}</Badge>
                            {task.priority !== 'normal' && (
                              <Badge tone={pMeta.tone}>{pMeta.label}</Badge>
                            )}
                            {task.source_ticket_id && (
                              <Badge tone="orange" icon="receipt_long">
                                طلب عميل
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-3 flex-wrap text-xs text-ink-muted">
                            {task.due_time && (
                              <span className="inline-flex items-center gap-1 num-ltr">
                                <Icon name="history" size={14} />
                                {task.due_time}
                              </span>
                            )}
                            {task.assigned_to_name && (
                              <span className="inline-flex items-center gap-1">
                                <Icon name="person" size={14} />
                                {task.assigned_to_name}
                              </span>
                            )}
                          </div>
                        </div>

                        {canWrite && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDelete({ kind: 'task', item: task })}
                            aria-label={`حذف ${task.item_name}`}
                            className="w-11 h-11 rounded-[var(--g-radius-btn)] text-ink-muted hover:text-danger hover:bg-danger-bg flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-45"
                          >
                            <Icon name="delete" size={18} />
                          </button>
                        )}
                      </div>

                      {task.notes && (
                        <p className="text-xs text-ink bg-surface-2 px-2.5 py-1.5 rounded-[var(--g-radius-sm)] m-0 leading-relaxed">
                          {task.notes}
                        </p>
                      )}

                      {/* Progress Bar */}
                      <div className="space-y-1 pt-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-ink-muted font-medium">التقدم</span>
                          <span className="num-ltr font-semibold text-ink">
                            {doneQty} / {targetQty} {task.unit || 'كجم'} ({pct}%)
                          </span>
                        </div>
                        <div
                          className="w-full h-2.5 rounded-full bg-surface-2 overflow-hidden border border-line"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                        >
                          <div
                            className={`h-full rounded-full transition-[width] duration-200 ${
                              isDone ? 'bg-success-solid' : 'bg-primary-solid'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {canWrite && (
                      <div className="flex items-center gap-2 pt-2 border-t border-line">
                        <Button
                          variant="secondary"
                          size="md"
                          icon="add"
                          disabled={isBusy}
                          onClick={() => handleIncrementTask(task)}
                          className="min-w-[84px] num-ltr"
                        >
                          +1
                        </Button>
                        <Button
                          variant={isDone ? 'secondary' : 'primary'}
                          size="md"
                          icon={isDone ? 'restart_alt' : 'check'}
                          fullWidth
                          loading={isBusy}
                          onClick={() => handleToggleDoneTask(task)}
                        >
                          {isDone ? 'إعادة فتح' : 'تم'}
                        </Button>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: طلبات العملاء */}
      {activeTab === 'orders' && (
        <div className="space-y-3">
          <SearchFilterBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="بحث في طلبات العملاء المخصوصة..."
          />

          {loading ? (
            <SkeletonList count={3} />
          ) : sortedCustomOrders.length === 0 ? (
            <EmptyState
              icon="receipt_long"
              title="لا توجد طلبات عملاء محولة للمطبخ"
              description="الطلبات المحولة من خدمة العملاء تظهر هنا تلقائياً لمتابعة تجهيزها."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {sortedCustomOrders.map((order) => {
                const sMeta = TASK_STATUS_META[order.status] || TASK_STATUS_META.pending;
                const pMeta = PRIORITY_META[order.priority] || PRIORITY_META.normal;
                const isBusy = busyId === order.id;

                return (
                  <Card
                    key={order.id}
                    className={`space-y-3 border border-line ${
                      order.status === 'done' ? 'bg-surface-tint' : 'bg-surface'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm sm:text-base font-bold text-ink m-0">
                            {order.item_name}
                          </h3>
                          <Badge tone={sMeta.tone}>{sMeta.label}</Badge>
                          <Badge tone={pMeta.tone}>{pMeta.label}</Badge>
                        </div>
                        <div className="flex items-center gap-3 flex-wrap text-xs text-ink-muted">
                          <span className="num-ltr font-semibold text-ink">
                            الكمية: {order.target_qty} {order.unit || 'قطعة'}
                          </span>
                          {order.due_time && (
                            <span className="inline-flex items-center gap-1 num-ltr">
                              <Icon name="history" size={14} />
                              {order.due_time}
                            </span>
                          )}
                          <span className="num-ltr">
                            تذكرة #{String(order.source_ticket_id || '').slice(0, 8)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {order.notes && (
                      <p className="text-xs text-ink bg-surface-2 px-2.5 py-2 rounded-[var(--g-radius-sm)] m-0 leading-relaxed">
                        {order.notes}
                      </p>
                    )}

                    {canWrite && (
                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-line">
                        <Button
                          variant={order.status === 'pending' ? 'warning' : 'secondary'}
                          size="sm"
                          disabled={isBusy || order.status === 'pending'}
                          onClick={() => handleUpdateOrderStatus(order, 'pending')}
                          className="min-h-[44px]"
                        >
                          قيد الانتظار
                        </Button>
                        <Button
                          variant={order.status === 'in_progress' ? 'primary' : 'secondary'}
                          size="sm"
                          disabled={isBusy || order.status === 'in_progress'}
                          onClick={() => handleUpdateOrderStatus(order, 'in_progress')}
                          className="min-h-[44px]"
                        >
                          جاري التحضير
                        </Button>
                        <Button
                          variant={order.status === 'done' ? 'success' : 'secondary'}
                          size="sm"
                          icon="check"
                          disabled={isBusy || order.status === 'done'}
                          onClick={() => handleUpdateOrderStatus(order, 'done')}
                          className="min-h-[44px]"
                        >
                          جاهز للتسليم
                        </Button>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: خامات المطبخ */}
      {activeTab === 'ingredients' && (
        <div className="space-y-4">
          <Card className="space-y-4 border border-line bg-surface">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="space-y-0.5">
                <h3 className="text-sm sm:text-base font-bold text-ink m-0">
                  طلب خامات ومستلزمات المطبخ
                </h3>
                <p className="text-xs text-ink-muted m-0">
                  تسجيل سريع للنواقص والمواد الخام المطلوبة من المخزن
                </p>
              </div>
              <Badge tone="success" icon="local_shipping">
                يصل مباشرة لقسم النواقص والمخزن
              </Badge>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-ink-muted block">
                اختيار سريع
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {QUICK_INGREDIENTS.map((preset) => {
                  const selected = ingForm.item_name.trim() === preset.name;
                  return (
                    <button
                      key={preset.name}
                      type="button"
                      disabled={!canWrite}
                      onClick={() =>
                        setIngForm((prev) => ({
                          ...prev,
                          item_name: preset.name,
                          unit: preset.unit,
                        }))
                      }
                      className={`min-h-[44px] px-3 py-1.5 rounded-[var(--g-radius-pill)] border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                        selected
                          ? 'bg-primary-solid text-on-primary border-transparent'
                          : 'bg-surface-2 text-ink border-line hover:border-line-strong'
                      }`}
                    >
                      {preset.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <form onSubmit={handleRequestIngredient} className="space-y-3 pt-2 border-t border-line">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="chef-ing-name"
                    className="block text-xs font-medium text-ink-muted mb-1"
                  >
                    اسم الخامة / المستلزم
                  </label>
                  <input
                    id="chef-ing-name"
                    type="text"
                    value={ingForm.item_name}
                    disabled={!canWrite}
                    onChange={(e) =>
                      setIngForm((prev) => ({ ...prev, item_name: e.target.value }))
                    }
                    placeholder="مثال: زيت قلي / علب تغليف / جبنة..."
                    className="g-input min-h-[44px]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="chef-ing-qty"
                    className="block text-xs font-medium text-ink-muted mb-1"
                  >
                    الكمية المطلوبة
                  </label>
                  <input
                    id="chef-ing-qty"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={ingForm.qty_needed}
                    disabled={!canWrite}
                    onChange={(e) =>
                      setIngForm((prev) => ({
                        ...prev,
                        qty_needed: normalizeDigitsClient(e.target.value),
                      }))
                    }
                    className="g-input num-ltr text-center font-semibold min-h-[44px]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink-muted block">الوحدة</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {UNIT_OPTIONS.map((u) => {
                    const active = ingForm.unit === u;
                    return (
                      <button
                        key={u}
                        type="button"
                        disabled={!canWrite}
                        onClick={() => setIngForm((prev) => ({ ...prev, unit: u }))}
                        className={`min-h-[44px] px-3 rounded-[var(--g-radius-sm)] border text-xs font-semibold cursor-pointer ${
                          active
                            ? 'bg-primary-solid text-on-primary border-transparent'
                            : 'bg-surface-2 text-ink border-line hover:border-line-strong'
                        }`}
                      >
                        {u}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <button
                  type="button"
                  disabled={!canWrite}
                  onClick={() =>
                    setIngForm((prev) => ({ ...prev, urgent: !prev.urgent }))
                  }
                  className={`min-h-[44px] px-3.5 rounded-[var(--g-radius-btn)] border text-xs font-semibold inline-flex items-center gap-2 cursor-pointer shrink-0 ${
                    ingForm.urgent
                      ? 'bg-danger-bg text-danger border-[var(--g-red-border)]'
                      : 'bg-surface-2 text-ink-muted border-line'
                  }`}
                >
                  <Icon name="bolt" size={16} filled={ingForm.urgent} />
                  <span>{ingForm.urgent ? 'طلب عاجل (أولوية قصوى)' : 'عادي — اضغط للتحويل لعاجل'}</span>
                </button>

                <input
                  type="text"
                  value={ingForm.notes}
                  disabled={!canWrite}
                  onChange={(e) =>
                    setIngForm((prev) => ({ ...prev, notes: e.target.value }))
                  }
                  placeholder="ملاحظات للمخزن (اختياري)..."
                  className="g-input flex-1 min-h-[44px]"
                />
              </div>

              {canWrite && (
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  icon="send"
                  fullWidth
                  loading={ingSubmitting}
                >
                  إرسال لقسم النواقص والمخزن
                </Button>
              )}
            </form>
          </Card>

          {recentIngredientRequests.length > 0 && (
            <Card className="space-y-2.5 border border-line bg-surface-tint">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink">
                  طلبات مرسلة في هذه الجلسة
                </span>
                <Badge tone="success" numeric>
                  {recentIngredientRequests.length}
                </Badge>
              </div>
              <div className="divide-y divide-line">
                {recentIngredientRequests.map((req) => (
                  <div
                    key={req.id}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Icon name="check_circle" size={16} className="text-success" />
                      <span className="font-semibold text-ink truncate">{req.item_name}</span>
                      {req.urgent && <Badge tone="danger">عاجل</Badge>}
                    </div>
                    <span className="num-ltr text-ink-muted shrink-0">
                      {req.qty_needed} {req.unit} · {formatTimeArabic(req.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Tab 4: الصلاحية والهالك والنظافة */}
      {activeTab === 'logs' && (
        <div className="space-y-3">
          {canWrite && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {LOG_TYPES.map((lt) => (
                <Button
                  key={lt.id}
                  variant="secondary"
                  size="lg"
                  icon={lt.icon}
                  onClick={() => openLogModal(lt.id)}
                  className="justify-start text-start"
                >
                  {lt.label}
                </Button>
              ))}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <FilterChipRail
              items={[
                { id: 'all', label: 'الكل', count: kitchenLogs.length },
                ...LOG_TYPES.map((lt) => ({
                  id: lt.id,
                  label: lt.label,
                  count: kitchenLogs.filter((l) => l.log_type === lt.id).length,
                })),
              ]}
              activeId={logTypeFilter}
              onSelect={setLogTypeFilter}
            />
            <SearchFilterBar
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="بحث في السجلات..."
              className="sm:w-72"
            />
          </div>

          {loading ? (
            <SkeletonList count={4} />
          ) : filteredKitchenLogs.length === 0 ? (
            <EmptyState
              icon="cleaning_services"
              title="لا توجد سجلات مطبخ لهذا اليوم"
              description="سجل فحوصات النظافة، درجات حرارة الثلاجات، تنبيهات الصلاحية أو الهالك."
              actionLabel={canWrite ? 'تسجيل فحص جديد' : ''}
              onAction={canWrite ? () => openLogModal('hygiene') : undefined}
            />
          ) : (
            <div className="space-y-2.5">
              {filteredKitchenLogs.map((log) => {
                const tMeta = LOG_TYPE_META[log.log_type] || LOG_TYPE_META.hygiene;
                const sMeta = LOG_STATUS_META[log.status] || LOG_STATUS_META.ok;

                return (
                  <Card key={log.id} className="space-y-2 border border-line bg-surface">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Icon name={tMeta.icon} size={18} className="text-ink-muted" />
                          <h3 className="text-sm font-bold text-ink m-0">{log.title}</h3>
                          <Badge tone={tMeta.tone}>{tMeta.label}</Badge>
                          <Badge tone={sMeta.tone}>{sMeta.label}</Badge>
                        </div>

                        <div className="flex items-center gap-3 flex-wrap text-xs text-ink-muted">
                          {log.item_name && <span>الصنف: {log.item_name}</span>}
                          {Number(log.quantity || 0) > 0 && (
                            <span className="num-ltr font-semibold text-ink">
                              الكمية: {log.quantity} {log.unit || ''}
                            </span>
                          )}
                          {log.temperature_c && (
                            <span className="num-ltr font-semibold text-primary">
                              الحرارة: {log.temperature_c}°C
                            </span>
                          )}
                          {log.expiry_date && (
                            <span className="num-ltr font-semibold text-warning">
                              انتهاء الصلاحية: {log.expiry_date}
                            </span>
                          )}
                        </div>
                      </div>

                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => setConfirmDelete({ kind: 'log', item: log })}
                          aria-label="حذف السجل"
                          className="w-11 h-11 rounded-[var(--g-radius-btn)] text-ink-muted hover:text-danger hover:bg-danger-bg flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Icon name="delete" size={18} />
                        </button>
                      )}
                    </div>

                    {log.notes && (
                      <p className="text-xs text-ink bg-surface-2 px-2.5 py-1.5 rounded-[var(--g-radius-sm)] m-0">
                        {log.notes}
                      </p>
                    )}

                    <div className="flex items-center justify-between text-[11px] text-ink-muted pt-1 border-t border-line">
                      <span>بواسطة: {log.recorded_by_name || 'الشيف'}</span>
                      <span className="num-ltr">{formatTimeArabic(log.created_at)}</span>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* BottomSheet: Add Prep Task */}
      <BottomSheet
        open={addTaskOpen}
        onClose={() => !taskSubmitting && setAddTaskOpen(false)}
        title="إضافة مهمة تحضير"
        subtitle={`تاريخ خطة المطبخ: ${selectedDate}`}
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={taskSubmitting}
              onClick={() => setAddTaskOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="chef-prep-task-form"
              variant="primary"
              fullWidth
              icon="check"
              loading={taskSubmitting}
            >
              حفظ المهمة
            </Button>
          </div>
        }
      >
        <form id="chef-prep-task-form" onSubmit={handleCreateTask} className="space-y-3.5">
          <div>
            <label
              htmlFor="prep-item-name"
              className="block text-xs font-medium text-ink-muted mb-1"
            >
              اسم الصنف / المهمة
            </label>
            <input
              id="prep-item-name"
              type="text"
              required
              value={taskForm.item_name}
              onChange={(e) =>
                setTaskForm((prev) => ({ ...prev, item_name: e.target.value }))
              }
              placeholder="مثال: تتبيل شيش طاووق / تحضير عجينة بيتزا"
              className="g-input min-h-[44px]"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">القسم / المحطة</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {STATIONS.filter((s) => s.id !== 'all').map((s) => {
                const active = taskForm.station === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setTaskForm((prev) => ({ ...prev, station: s.id }))}
                    className={`min-h-[44px] px-3 rounded-[var(--g-radius-pill)] border text-xs font-semibold cursor-pointer ${
                      active
                        ? 'bg-primary-solid text-on-primary border-transparent'
                        : 'bg-surface-2 text-ink border-line'
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="prep-target-qty"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                الكمية المستهدفة
              </label>
              <input
                id="prep-target-qty"
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={taskForm.target_qty}
                onChange={(e) =>
                  setTaskForm((prev) => ({
                    ...prev,
                    target_qty: normalizeDigitsClient(e.target.value),
                  }))
                }
                className="g-input num-ltr text-center font-semibold min-h-[44px]"
              />
            </div>

            <div>
              <label
                htmlFor="prep-due-time"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                وقت التسليم
              </label>
              <input
                id="prep-due-time"
                type="time"
                dir="ltr"
                value={taskForm.due_time}
                onChange={(e) =>
                  setTaskForm((prev) => ({ ...prev, due_time: e.target.value }))
                }
                className="g-input num-ltr min-h-[44px]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">الوحدة</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {UNIT_OPTIONS.slice(0, 6).map((u) => {
                const active = taskForm.unit === u;
                return (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setTaskForm((prev) => ({ ...prev, unit: u }))}
                    className={`min-h-[44px] px-3 rounded-[var(--g-radius-sm)] border text-xs font-semibold cursor-pointer ${
                      active
                        ? 'bg-primary-solid text-on-primary border-transparent'
                        : 'bg-surface-2 text-ink border-line'
                    }`}
                  >
                    {u}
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
                { id: 'high', label: 'مهم' },
                { id: 'urgent', label: 'عاجل' },
              ].map((p) => {
                const active = taskForm.priority === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setTaskForm((prev) => ({ ...prev, priority: p.id }))}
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

          <div>
            <label
              htmlFor="prep-notes"
              className="block text-xs font-medium text-ink-muted mb-1"
            >
              ملاحظات التحضير (اختياري)
            </label>
            <textarea
              id="prep-notes"
              rows={2}
              value={taskForm.notes}
              onChange={(e) =>
                setTaskForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              placeholder="تعليمات خاصة بالوصفة أو التعبئة..."
              className="g-input min-h-[72px] py-2"
            />
          </div>
        </form>
      </BottomSheet>

      {/* BottomSheet: Add Kitchen Log */}
      <BottomSheet
        open={addLogOpen}
        onClose={() => !logSubmitting && setAddLogOpen(false)}
        title="تسجيل متابعة المطبخ"
        subtitle={LOG_TYPE_META[logForm.log_type]?.label || ''}
        footer={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              fullWidth
              disabled={logSubmitting}
              onClick={() => setAddLogOpen(false)}
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              form="chef-kitchen-log-form"
              variant="primary"
              fullWidth
              icon="check"
              loading={logSubmitting}
            >
              حفظ السجل
            </Button>
          </div>
        }
      >
        <form id="chef-kitchen-log-form" onSubmit={handleCreateLog} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2">
            {LOG_TYPES.map((lt) => {
              const active = logForm.log_type === lt.id;
              return (
                <button
                  key={lt.id}
                  type="button"
                  onClick={() =>
                    setLogForm((prev) => ({
                      ...prev,
                      log_type: lt.id,
                      status: lt.id === 'waste' ? 'warning' : 'ok',
                    }))
                  }
                  className={`min-h-[44px] px-3 rounded-[var(--g-radius-btn)] border text-xs font-semibold inline-flex items-center gap-2 cursor-pointer ${
                    active
                      ? 'bg-primary-solid text-on-primary border-transparent'
                      : 'bg-surface-2 text-ink border-line'
                  }`}
                >
                  <Icon name={lt.icon} size={16} />
                  <span className="truncate">{lt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(LOG_TITLE_PRESETS[logForm.log_type] || []).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setLogForm((prev) => ({ ...prev, title: preset }))}
                className="min-h-[44px] px-3 rounded-[var(--g-radius-pill)] bg-surface-2 border border-line text-xs font-medium text-ink hover:border-line-strong cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          <div>
            <label
              htmlFor="log-title"
              className="block text-xs font-medium text-ink-muted mb-1"
            >
              العنوان / البيان
            </label>
            <input
              id="log-title"
              type="text"
              required
              value={logForm.title}
              onChange={(e) =>
                setLogForm((prev) => ({ ...prev, title: e.target.value }))
              }
              placeholder="مثال: فحص نظافة طاولة التجهيز"
              className="g-input min-h-[44px]"
            />
          </div>

          {(logForm.log_type === 'expiry' || logForm.log_type === 'waste') && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-1">
                <label
                  htmlFor="log-item-name"
                  className="block text-xs font-medium text-ink-muted mb-1"
                >
                  اسم الصنف
                </label>
                <input
                  id="log-item-name"
                  type="text"
                  value={logForm.item_name}
                  onChange={(e) =>
                    setLogForm((prev) => ({ ...prev, item_name: e.target.value }))
                  }
                  className="g-input min-h-[44px]"
                />
              </div>
              <div>
                <label
                  htmlFor="log-qty"
                  className="block text-xs font-medium text-ink-muted mb-1"
                >
                  الكمية
                </label>
                <input
                  id="log-qty"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={logForm.quantity}
                  onChange={(e) =>
                    setLogForm((prev) => ({
                      ...prev,
                      quantity: normalizeDigitsClient(e.target.value),
                    }))
                  }
                  placeholder="0"
                  className="g-input num-ltr min-h-[44px]"
                />
              </div>
              <div>
                <label
                  htmlFor="log-unit"
                  className="block text-xs font-medium text-ink-muted mb-1"
                >
                  الوحدة
                </label>
                <input
                  id="log-unit"
                  type="text"
                  value={logForm.unit}
                  onChange={(e) =>
                    setLogForm((prev) => ({ ...prev, unit: e.target.value }))
                  }
                  className="g-input min-h-[44px]"
                />
              </div>
            </div>
          )}

          {logForm.log_type === 'temp' && (
            <div>
              <label
                htmlFor="log-temp"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                درجة الحرارة (°C)
              </label>
              <input
                id="log-temp"
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={logForm.temperature_c}
                onChange={(e) =>
                  setLogForm((prev) => ({
                    ...prev,
                    temperature_c: normalizeDigitsClient(e.target.value),
                  }))
                }
                placeholder="مثال: 4"
                className="g-input num-ltr min-h-[44px]"
              />
            </div>
          )}

          {logForm.log_type === 'expiry' && (
            <div>
              <label
                htmlFor="log-expiry-date"
                className="block text-xs font-medium text-ink-muted mb-1"
              >
                تاريخ انتهاء الصلاحية
              </label>
              <input
                id="log-expiry-date"
                type="date"
                dir="ltr"
                value={logForm.expiry_date}
                onChange={(e) =>
                  setLogForm((prev) => ({ ...prev, expiry_date: e.target.value }))
                }
                className="g-input num-ltr min-h-[44px]"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">الحالة</span>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'ok', label: 'سليم' },
                { id: 'warning', label: 'تنبيه' },
                { id: 'critical', label: 'حرج' },
              ].map((st) => {
                const active = logForm.status === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setLogForm((prev) => ({ ...prev, status: st.id }))}
                    className={`min-h-[44px] rounded-[var(--g-radius-btn)] border text-xs font-semibold cursor-pointer ${
                      active
                        ? st.id === 'critical'
                          ? 'bg-danger-solid text-on-danger border-transparent'
                          : st.id === 'warning'
                          ? 'bg-warning-solid text-on-warning border-transparent'
                          : 'bg-success-solid text-on-success border-transparent'
                        : 'bg-surface-2 text-ink border-line'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="log-notes"
              className="block text-xs font-medium text-ink-muted mb-1"
            >
              ملاحظات (اختياري)
            </label>
            <textarea
              id="log-notes"
              rows={2}
              value={logForm.notes}
              onChange={(e) =>
                setLogForm((prev) => ({ ...prev, notes: e.target.value }))
              }
              className="g-input min-h-[72px] py-2"
            />
          </div>
        </form>
      </BottomSheet>

      <ConfirmSheet
        open={Boolean(confirmDelete)}
        onClose={() => !deleting && setConfirmDelete(null)}
        onConfirm={handleConfirmDelete}
        loading={deleting}
        title={
          confirmDelete?.kind === 'task'
            ? 'حذف مهمة التحضير'
            : 'حذف سجل المطبخ'
        }
        description={
          confirmDelete?.kind === 'task'
            ? `هل تريد حذف "${confirmDelete?.item?.item_name || ''}" من قائمة التحضير؟`
            : `هل تريد حذف سجل "${confirmDelete?.item?.title || ''}" نهائياً؟`
        }
        confirmLabel="حذف"
        tone="danger"
      />
    </div>
  );
}
