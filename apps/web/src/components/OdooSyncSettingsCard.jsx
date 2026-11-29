import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api.js';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  SkeletonList,
  ToggleSwitch,
} from './ui/index.js';

const SYNC_MODE_OPTIONS = [
  { value: 'manual', label: 'يدوي (Manual)' },
  { value: 'auto', label: 'دفع تلقائي (Auto Push)' },
  { value: 'hourly', label: 'كل ساعة (Hourly)' },
  { value: 'realtime', label: 'فوري عند الإغلاق (Realtime)' },
];

const DIRECTION_LABELS = {
  test: 'اختبار الاتصال',
  pull_employees: 'سحب الموظفين',
  push_attendance: 'مزامنة الحضور',
};

const LOG_STATUS_META = {
  success: { label: 'نجاح', tone: 'success' },
  partial: { label: 'جزئي', tone: 'warning' },
  error: { label: 'خطأ', tone: 'danger' },
};

function formatSyncTimestamp(isoStr) {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return String(isoStr);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export default function OdooSyncSettingsCard({
  onToast,
  onRefresh,
  branchId = 'main',
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncingEmployees, setSyncingEmployees] = useState(false);
  const [syncingAttendance, setSyncingAttendance] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);

  const [form, setForm] = useState({
    enabled: false,
    base_url: '',
    db_name: '',
    username: '',
    api_key: '',
    sync_mode: 'manual',
  });
  const [hasSavedApiKey, setHasSavedApiKey] = useState(false);
  const [clearSavedKey, setClearSavedKey] = useState(false);
  const [lastSyncInfo, setLastSyncInfo] = useState({
    at: '',
    status: '',
    message: '',
  });
  const [actionBanner, setActionBanner] = useState(null);
  const [logs, setLogs] = useState([]);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest(
        `/api/odoo/config?branch_id=${encodeURIComponent(branchId)}`,
        'GET'
      );
      const cfg = res?.config || {};
      setForm({
        enabled: Boolean(cfg.enabled),
        base_url: cfg.base_url || '',
        db_name: cfg.db_name || '',
        username: cfg.username || '',
        api_key: '',
        sync_mode: cfg.sync_mode || 'manual',
      });
      setHasSavedApiKey(Boolean(cfg.has_api_key));
      setClearSavedKey(false);
      setLastSyncInfo({
        at: cfg.last_sync_at || '',
        status: cfg.last_sync_status || '',
        message: cfg.last_sync_message || '',
      });
      setLogs(Array.isArray(res?.logs) ? res.logs : []);
    } catch (err) {
      setActionBanner({
        tone: 'error',
        message: err?.message || 'تعذر تحميل إعدادات Odoo',
      });
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  async function handleSaveConfig(e) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setActionBanner(null);
    try {
      const payload = {
        branch_id: branchId,
        enabled: Boolean(form.enabled),
        base_url: form.base_url.trim(),
        db_name: form.db_name.trim(),
        username: form.username.trim(),
        sync_mode: form.sync_mode || 'manual',
      };
      if (clearSavedKey) {
        payload.clear_api_key = true;
      } else if (form.api_key.trim()) {
        payload.api_key = form.api_key.trim();
      }

      const res = await apiRequest('/api/odoo/config', 'PUT', payload);
      const cfg = res?.config || {};
      setHasSavedApiKey(Boolean(cfg.has_api_key));
      setClearSavedKey(false);
      setForm((prev) => ({
        ...prev,
        enabled: Boolean(cfg.enabled),
        base_url: cfg.base_url ?? prev.base_url,
        db_name: cfg.db_name ?? prev.db_name,
        username: cfg.username ?? prev.username,
        sync_mode: cfg.sync_mode ?? prev.sync_mode,
        api_key: '',
      }));
      setActionBanner({
        tone: 'success',
        message: 'تم حفظ إعدادات تكامل Odoo بنجاح',
      });
      onToast?.('تم حفظ إعدادات Odoo بنجاح');
      onRefresh?.();
    } catch (err) {
      const msg = err?.message || 'تعذر حفظ إعدادات Odoo';
      setActionBanner({ tone: 'error', message: msg });
      onToast?.(msg, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestConnection() {
    if (testing) return;
    setTesting(true);
    setActionBanner(null);
    try {
      const payload = {
        branch_id: branchId,
        base_url: form.base_url.trim(),
        db_name: form.db_name.trim(),
        username: form.username.trim(),
      };
      if (form.api_key.trim()) {
        payload.api_key = form.api_key.trim();
      }
      const res = await apiRequest('/api/odoo/test-connection', 'POST', payload);
      const msg = res?.message || 'تم الاتصال بخادم Odoo بنجاح';
      setActionBanner({ tone: 'success', message: msg });
      onToast?.(msg);
      await loadConfig();
    } catch (err) {
      const msg = err?.message || 'فشل اختبار الاتصال بخادم Odoo';
      setActionBanner({ tone: 'error', message: msg });
      onToast?.(msg, 'error');
    } finally {
      setTesting(false);
    }
  }

  async function handleSyncEmployees() {
    if (syncingEmployees) return;
    setSyncingEmployees(true);
    setActionBanner(null);
    try {
      const res = await apiRequest('/api/odoo/sync-employees', 'POST', {
        branch_id: branchId,
      });
      const msg = res?.message || 'تمت مزامنة الموظفين مع Odoo';
      setActionBanner({ tone: 'success', message: msg });
      onToast?.(msg);
      await loadConfig();
      onRefresh?.();
    } catch (err) {
      const msg = err?.message || 'فشلت مزامنة الموظفين';
      setActionBanner({ tone: 'error', message: msg });
      onToast?.(msg, 'error');
    } finally {
      setSyncingEmployees(false);
    }
  }

  async function handleSyncAttendance() {
    if (syncingAttendance) return;
    setSyncingAttendance(true);
    setActionBanner(null);
    try {
      const res = await apiRequest('/api/odoo/sync-attendance', 'POST', {
        branch_id: branchId,
      });
      const msg = res?.message || 'تمت مزامنة الحضور إلى Odoo';
      const hasErrors = Array.isArray(res?.errors) && res.errors.length > 0;
      setActionBanner({
        tone: hasErrors ? 'warning' : 'success',
        message: msg,
      });
      onToast?.(msg, hasErrors ? 'warning' : 'success');
      await loadConfig();
      onRefresh?.();
    } catch (err) {
      const msg = err?.message || 'فشلت مزامنة الحضور';
      setActionBanner({ tone: 'error', message: msg });
      onToast?.(msg, 'error');
    } finally {
      setSyncingAttendance(false);
    }
  }

  const anyBusy = saving || testing || syncingEmployees || syncingAttendance;

  return (
    <Card padding="lg" className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 flex-wrap pb-3 border-b border-line-subtle">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[var(--g-radius-md)] bg-primary-container text-on-primary-container flex items-center justify-center shrink-0">
            <Icon name="dns" size={20} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-bold text-ink m-0">
                تكامل ومزامنة Odoo HR
              </h3>
              <Badge tone={form.enabled ? 'success' : 'neutral'}>
                {form.enabled ? 'مفعّل' : 'معطّل'}
              </Badge>
            </div>
            <p className="text-xs text-ink-muted m-0 mt-0.5">
              ربط الموظفين ورفع سجلات الورديات المعتمدة عبر JSON-RPC بشكل آمن
            </p>
          </div>
        </div>

        <Button
          variant="ghost"
          size="icon"
          icon="refresh"
          aria-label="تحديث سجل Odoo"
          onClick={loadConfig}
          disabled={loading || anyBusy}
        />
      </div>

      {loading ? (
        <SkeletonList count={4} />
      ) : (
        <>
          {/* Enable Toggle */}
          <ToggleSwitch
            id="odoo-enabled-toggle"
            checked={form.enabled}
            onChange={(next) => setForm((p) => ({ ...p, enabled: next }))}
            label="تفعيل التكامل مع خادم Odoo"
            description="السماح بمزامنة الموظفين ورفع سجلات الحضور إلى وحدة hr.attendance"
            icon="sync"
            grouped={false}
          />

          {/* Connection Form */}
          <form onSubmit={handleSaveConfig} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2 space-y-1.5">
                <label htmlFor="odoo-base-url" className="block text-xs font-semibold text-ink">
                  رابط خادم Odoo (Base URL)
                </label>
                <input
                  id="odoo-base-url"
                  type="url"
                  value={form.base_url}
                  onChange={(e) => setForm((p) => ({ ...p, base_url: e.target.value }))}
                  placeholder="https://erp.example.com"
                  className="g-input num-ltr placeholder:text-right"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="odoo-db-name" className="block text-xs font-semibold text-ink">
                  اسم قاعدة البيانات (Database Name)
                </label>
                <input
                  id="odoo-db-name"
                  type="text"
                  value={form.db_name}
                  onChange={(e) => setForm((p) => ({ ...p, db_name: e.target.value }))}
                  placeholder="zayed_prod"
                  className="g-input num-ltr placeholder:text-right"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="odoo-username" className="block text-xs font-semibold text-ink">
                  اسم المستخدم / البريد الإلكتروني
                </label>
                <input
                  id="odoo-username"
                  type="text"
                  value={form.username}
                  onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))}
                  placeholder="admin@zayedmart.com"
                  className="g-input num-ltr placeholder:text-right"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="odoo-api-key" className="block text-xs font-semibold text-ink">
                    مفتاح API / كلمة المرور
                  </label>
                  {hasSavedApiKey && !clearSavedKey && (
                    <Badge tone="success" icon="check_circle">
                      محفوظ ومشفّر
                    </Badge>
                  )}
                  {clearSavedKey && (
                    <Badge tone="warning">سيتم مسح المفتاح عند الحفظ</Badge>
                  )}
                </div>

                <div className="relative flex items-center gap-1.5">
                  <input
                    id="odoo-api-key"
                    type={showApiKey ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={form.api_key}
                    onChange={(e) => {
                      setClearSavedKey(false);
                      setForm((p) => ({ ...p, api_key: e.target.value }));
                    }}
                    placeholder={
                      hasSavedApiKey && !clearSavedKey
                        ? '•••••••• (اتركه فارغاً للإبقاء على المفتاح المحفوظ)'
                        : 'أدخل مفتاح API الخاص بـ Odoo'
                    }
                    className="g-input num-ltr pe-12 placeholder:text-right"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((v) => !v)}
                    aria-label={showApiKey ? 'إخفاء المفتاح' : 'إظهار المفتاح'}
                    className="absolute end-0.5 w-11 h-11 rounded-full hover:bg-surface-2 text-ink-muted hover:text-ink flex items-center justify-center transition-colors"
                  >
                    <Icon name={showApiKey ? 'visibility_off' : 'visibility'} size={17} />
                  </button>
                </div>

                {hasSavedApiKey && !clearSavedKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearSavedKey(true);
                      setForm((p) => ({ ...p, api_key: '' }));
                    }}
                    className="text-[11px] font-medium text-danger hover:underline cursor-pointer bg-transparent border-0 p-0"
                  >
                    مسح المفتاح المحفوظ
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="odoo-sync-mode" className="block text-xs font-semibold text-ink">
                  نمط المزامنة (Sync Mode)
                </label>
                <select
                  id="odoo-sync-mode"
                  value={form.sync_mode}
                  onChange={(e) => setForm((p) => ({ ...p, sync_mode: e.target.value }))}
                  className="g-input"
                >
                  {SYNC_MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                  {!SYNC_MODE_OPTIONS.some((o) => o.value === form.sync_mode) && (
                    <option value={form.sync_mode}>{form.sync_mode}</option>
                  )}
                </select>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-line-subtle">
              <Button
                type="submit"
                variant="primary"
                size="md"
                icon="check_circle"
                loading={saving}
                disabled={anyBusy}
              >
                حفظ الإعدادات
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="md"
                icon="network_check"
                loading={testing}
                disabled={anyBusy}
                onClick={handleTestConnection}
              >
                اختبار الاتصال بـ Odoo
              </Button>
              <Button
                type="button"
                variant="tonal"
                size="md"
                icon="group_add"
                loading={syncingEmployees}
                disabled={anyBusy}
                onClick={handleSyncEmployees}
              >
                مزامنة الموظفين
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="md"
                icon="sync"
                loading={syncingAttendance}
                disabled={anyBusy}
                onClick={handleSyncAttendance}
              >
                مزامنة الحضور الآن
              </Button>
            </div>
          </form>

          {/* Status Feedback Banner */}
          {actionBanner && (
            <div
              role={actionBanner.tone === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-[var(--g-radius-md)] border text-xs sm:text-sm font-medium flex items-start gap-2 ${
                actionBanner.tone === 'error'
                  ? 'bg-danger-bg border-[var(--g-red-border)] text-danger'
                  : actionBanner.tone === 'warning'
                    ? 'bg-warning-bg border-[var(--g-amber-border)] text-warning'
                    : 'bg-success-bg border-[var(--g-green-border)] text-success'
              }`}
            >
              <Icon
                name={
                  actionBanner.tone === 'error'
                    ? 'error'
                    : actionBanner.tone === 'warning'
                      ? 'warning'
                      : 'check_circle'
                }
                size={18}
                className="mt-0.5"
              />
              <span className="leading-relaxed">{actionBanner.message}</span>
            </div>
          )}

          {lastSyncInfo.at && (
            <div className="px-3 py-2 rounded-[var(--g-radius-md)] bg-surface-2 text-xs text-ink-muted flex items-center justify-between gap-2 flex-wrap">
              <span>
                آخر مزامنة:{' '}
                <strong className="num-ltr text-ink">
                  {formatSyncTimestamp(lastSyncInfo.at)}
                </strong>
              </span>
              {lastSyncInfo.message && (
                <span className="truncate max-w-full">{lastSyncInfo.message}</span>
              )}
            </div>
          )}

          {/* Recent Sync Logs */}
          <div className="space-y-2 pt-2 border-t border-line-subtle">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <Icon name="history" size={16} className="text-ink-muted" />
                <span>سجل عمليات مزامنة Odoo</span>
              </div>
              <span className="num-ltr text-xs text-ink-muted">{logs.length}</span>
            </div>

            {logs.length === 0 ? (
              <EmptyState
                compact
                icon="history"
                title="لا توجد عمليات مزامنة مسجلة حتى الآن"
              />
            ) : (
              <div className="border border-line rounded-[var(--g-radius-md)] divide-y divide-line-subtle overflow-hidden">
                {logs.map((log) => {
                  const statusMeta = LOG_STATUS_META[log.status] || {
                    label: log.status || '—',
                    tone: 'neutral',
                  };
                  const dirLabel = DIRECTION_LABELS[log.direction] || log.direction || 'مزامنة';
                  return (
                    <div
                      key={log.id}
                      className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-ink">{dirLabel}</span>
                          <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
                          {(Number(log.records_pulled || 0) > 0 ||
                            Number(log.records_pushed || 0) > 0) && (
                            <span className="num-ltr text-[11px] font-semibold text-ink-muted">
                              {Number(log.records_pulled || 0) > 0
                                ? `سحب: ${log.records_pulled}`
                                : ''}
                              {Number(log.records_pulled || 0) > 0 &&
                              Number(log.records_pushed || 0) > 0
                                ? ' · '
                                : ''}
                              {Number(log.records_pushed || 0) > 0
                                ? `رفع: ${log.records_pushed}`
                                : ''}
                            </span>
                          )}
                        </div>
                        {log.message && (
                          <div className="text-ink-muted leading-snug">{log.message}</div>
                        )}
                      </div>

                      <div className="text-end shrink-0 space-y-0.5 text-[11px] text-ink-muted">
                        <div className="num-ltr">{formatSyncTimestamp(log.created_at)}</div>
                        {log.triggered_by && <div>{log.triggered_by}</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
