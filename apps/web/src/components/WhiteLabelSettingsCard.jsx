import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, uploadProofImage } from '../lib/api.js';
import { compressImageFile } from '../lib/imageUtils.js';
import { normalizeHexColor, useTheme } from '../lib/themeContext.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChipRail,
  GroupedList,
  Icon,
  SectionHeader,
  SkeletonList,
} from './ui/index.js';

const BRAND_COLOR_PRESETS = [
  { hex: '#22A05B', label: 'ZayedMart Fresh' },
  { hex: '#16A34A', label: 'أخضر زمردي' },
  { hex: '#0EA5E9', label: 'أزرق سماوي' },
  { hex: '#0F766E', label: 'تيل داكن' },
  { hex: '#7C3AED', label: 'بنفسجي عصري' },
  { hex: '#EA580C', label: 'برتقالي نشط' },
];

const TIMEZONE_OPTIONS = [
  { value: 'Africa/Cairo', label: 'القاهرة (Africa/Cairo)' },
  { value: 'Asia/Riyadh', label: 'الرياض (Asia/Riyadh)' },
  { value: 'Asia/Dubai', label: 'دبي (Asia/Dubai)' },
  { value: 'Asia/Kuwait', label: 'الكويت (Asia/Kuwait)' },
  { value: 'Asia/Amman', label: 'عمّان (Asia/Amman)' },
  { value: 'UTC', label: 'التوقيت العالمي (UTC)' },
];

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

/**
 * Commercial White-Label & Multi-Branch Identity Card.
 * Loads & saves branches via GET /api/hr/branches & PUT /api/hr/branches/:id,
 * applying --g-primary / --g-primary-solid live on save.
 */
export default function WhiteLabelSettingsCard({
  activeBranch = null,
  onBranchUpdated,
  onToast,
}) {
  const { setBrandPrimaryColor } = useTheme();
  const logoInputRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [branches, setBranches] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState(
    activeBranch?.id || 'main'
  );

  const [name, setName] = useState(activeBranch?.name || 'زايد مارت — الفرع الرئيسي');
  const [code, setCode] = useState(activeBranch?.code || 'MAIN');
  const [logoUrl, setLogoUrl] = useState(activeBranch?.logo_url || '');
  const [primaryColor, setPrimaryColor] = useState(
    activeBranch?.brand_primary_color || '#22A05B'
  );
  const [timezone, setTimezone] = useState(activeBranch?.timezone || 'Africa/Cairo');
  const [address, setAddress] = useState(activeBranch?.address || '');

  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [logoImgError, setLogoImgError] = useState(false);

  const populateFormFromBranch = useCallback((branch) => {
    if (!branch) return;
    setSelectedBranchId(branch.id);
    setName(branch.name || '');
    setCode(branch.code || branch.id?.toUpperCase() || 'MAIN');
    setLogoUrl(branch.logo_url || '');
    setPrimaryColor(normalizeHexColor(branch.brand_primary_color) || '#22A05B');
    setTimezone(branch.timezone || 'Africa/Cairo');
    setAddress(branch.address || '');
    setLogoImgError(false);
  }, []);

  const loadBranches = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiRequest('/api/hr/branches', 'GET');
      const list = Array.isArray(res?.branches) ? res.branches : [];
      setBranches(list);
      if (list.length > 0) {
        const target =
          list.find((b) => b.id === (activeBranch?.id || selectedBranchId)) ||
          list.find((b) => b.id === 'main') ||
          list[0];
        populateFormFromBranch(target);
      }
    } catch (err) {
      if (activeBranch) {
        setBranches([activeBranch]);
        populateFormFromBranch(activeBranch);
      } else {
        setLoadError(err?.message || 'تعذر تحميل بيانات الفروع');
      }
    } finally {
      setLoading(false);
    }
  }, [activeBranch, selectedBranchId, populateFormFromBranch]);

  useEffect(() => {
    loadBranches();
  }, []);

  function handleSelectBranch(branchId) {
    const found = branches.find((b) => b.id === branchId);
    if (found) {
      populateFormFromBranch(found);
    }
  }

  async function handleLogoFileChange(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const compressed = await compressImageFile(file, 256, 0.82);
      const uploadedUrl = await uploadProofImage(compressed, 'brand-logo');
      let finalLogo = String(uploadedUrl || '').trim();

      // Backend hr.module.ts caps logo_url at 1000 chars: if offline/serverless returned a large inline dataUrl,
      // re-compress as a compact 56px badge so it saves cleanly, or prompt user for hosted URL.
      if (finalLogo.startsWith('data:') && finalLogo.length > 980) {
        const microDataUrl = await compressImageFile(file, 56, 0.55);
        if (microDataUrl.length <= 980) {
          finalLogo = microDataUrl;
        } else {
          onToast?.('حجم الشعار المرفوع كبير على الحفظ المباشر — يفضل استخدام رابط صورة قصير', 'error');
          return;
        }
      }

      setLogoUrl(finalLogo);
      setLogoImgError(false);
      onToast?.('تم تجهيز الشعار بنجاح — اضغط حفظ لتثبيت التغييرات');
    } catch (err) {
      onToast?.(err?.message || 'تعذر رفع ملف الشعار', 'error');
    } finally {
      setUploadingLogo(false);
    }
  }

  const normalizedColor = useMemo(
    () => normalizeHexColor(primaryColor) || '#22A05B',
    [primaryColor]
  );

  async function handleSave(e) {
    e?.preventDefault?.();
    if (saving) return;

    const cleanName = name.trim();
    if (!cleanName) {
      onToast?.('يرجى إدخال اسم الفرع أو المتجر', 'error');
      return;
    }

    const cleanHex = normalizeHexColor(primaryColor);
    if (!cleanHex || !HEX_COLOR_REGEX.test(cleanHex)) {
      onToast?.('صيغة اللون الأساسي غير صالحة — مثال #22A05B', 'error');
      return;
    }

    setSaving(true);
    try {
      const targetId = selectedBranchId || 'main';
      const res = await apiRequest(`/api/hr/branches/${encodeURIComponent(targetId)}`, 'PUT', {
        name: cleanName,
        brand_primary_color: cleanHex,
        logo_url: logoUrl.trim(),
        timezone: timezone.trim() || 'Africa/Cairo',
        address: address.trim(),
      });

      const updatedBranch = res?.branch || {
        id: targetId,
        code,
        name: cleanName,
        brand_primary_color: cleanHex,
        logo_url: logoUrl.trim(),
        timezone: timezone.trim() || 'Africa/Cairo',
        address: address.trim(),
      };

      setBranches((prev) =>
        prev.map((b) => (b.id === updatedBranch.id ? updatedBranch : b))
      );

      // Update --g-primary / --g-primary-solid live on save
      setBrandPrimaryColor(cleanHex);
      if (typeof document !== 'undefined') {
        document.documentElement.style.setProperty('--g-primary', cleanHex);
        document.documentElement.style.setProperty('--g-primary-solid', cleanHex);
      }

      onToast?.('تم حفظ إعدادات الهوية التجارية والفرع');
      onBranchUpdated?.(updatedBranch);
    } catch (err) {
      onToast?.(err?.message || 'تعذر حفظ إعدادات الفرع', 'error');
    } finally {
      setSaving(false);
    }
  }

  const hasCustomTimezone =
    timezone && !TIMEZONE_OPTIONS.some((tz) => tz.value === timezone);

  if (loading && branches.length === 0) {
    return <SkeletonList rows={4} />;
  }

  if (loadError && branches.length === 0) {
    return (
      <EmptyState
        icon="cloud_off"
        title={loadError}
        actionLabel="إعادة المحاولة"
        actionIcon="refresh"
        onAction={loadBranches}
      />
    );
  }

  return (
    <Card padding="md" className="space-y-4">
      <input
        ref={logoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleLogoFileChange}
        className="hidden"
      />

      <SectionHeader
        title="الهوية التجارية وإعدادات الفرع (White-Label)"
        subtitle="تخصيص اسم المتجر والشعار واللون الأساسي والمنطقة الزمنية"
        badge={
          <Badge tone="primary" numeric>
            {code}
          </Badge>
        }
      />

      {branches.length > 1 && (
        <FilterChipRail
          activeId={selectedBranchId}
          onSelect={handleSelectBranch}
          items={branches.map((b) => ({
            id: b.id,
            label: b.name || b.code || b.id,
          }))}
        />
      )}

      {/* Live Brand Preview Strip */}
      <div className="p-3.5 rounded-[var(--g-radius-md)] border border-line bg-surface-2 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <div
            style={{ backgroundColor: normalizedColor }}
            className="w-12 h-12 rounded-[var(--g-radius-md)] text-white flex items-center justify-center overflow-hidden shrink-0 border border-line"
          >
            {logoUrl && !logoImgError ? (
              <img
                src={logoUrl}
                alt={name || 'شعار المتجر'}
                onError={() => setLogoImgError(true)}
                className="w-full h-full object-cover bg-white"
              />
            ) : (
              <Icon name="storefront" size={24} />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-[var(--g-brand-deep)] truncate">
              {name || 'اسم المتجر'}
            </div>
            <div className="text-xs text-ink-muted flex items-center gap-2 flex-wrap">
              <span className="num-ltr">{code}</span>
              <span>·</span>
              <span className="num-ltr">{timezone}</span>
            </div>
          </div>
        </div>

        <span
          style={{ backgroundColor: normalizedColor }}
          className="px-3 py-1 rounded-full text-white text-xs font-semibold num-ltr shrink-0"
        >
          {normalizedColor}
        </span>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <GroupedList label="بيانات المتجر والفرع">
          <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label
              htmlFor="wl-branch-name"
              className="text-xs sm:text-sm font-medium text-ink-muted sm:w-36 shrink-0"
            >
              اسم المتجر / الفرع *
            </label>
            <input
              id="wl-branch-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="زايد مارت — الفرع الرئيسي"
              className="g-input flex-1 min-w-0 min-h-[48px]"
            />
          </div>

          <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label
              htmlFor="wl-branch-code"
              className="text-xs sm:text-sm font-medium text-ink-muted sm:w-36 shrink-0"
            >
              كود الفرع
            </label>
            <input
              id="wl-branch-code"
              type="text"
              dir="ltr"
              readOnly
              value={code}
              className="g-input num-ltr flex-1 min-w-0 min-h-[48px] bg-surface-2 opacity-80"
            />
          </div>

          <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label
              htmlFor="wl-branch-timezone"
              className="text-xs sm:text-sm font-medium text-ink-muted sm:w-36 shrink-0"
            >
              المنطقة الزمنية
            </label>
            <select
              id="wl-branch-timezone"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="g-input num-ltr flex-1 min-w-0 min-h-[48px]"
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
              {hasCustomTimezone && <option value={timezone}>{timezone}</option>}
            </select>
          </div>

          <div className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label
              htmlFor="wl-branch-address"
              className="text-xs sm:text-sm font-medium text-ink-muted sm:w-36 shrink-0"
            >
              العنوان
            </label>
            <input
              id="wl-branch-address"
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="الشيخ زايد — الحي الأول"
              className="g-input flex-1 min-w-0 min-h-[48px]"
            />
          </div>
        </GroupedList>

        {/* Logo Upload / URL */}
        <GroupedList label="شعار المتجر (Logo)">
          <div className="px-3.5 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="md"
                icon="upload_file"
                className="min-h-[48px]"
                loading={uploadingLogo}
                onClick={() => logoInputRef.current?.click()}
              >
                رفع صورة الشعار
              </Button>
              {logoUrl && (
                <Button
                  type="button"
                  variant="dangerTonal"
                  size="md"
                  icon="delete"
                  className="min-h-[48px]"
                  onClick={() => {
                    setLogoUrl('');
                    setLogoImgError(false);
                  }}
                >
                  إزالة الشعار
                </Button>
              )}
            </div>

            <div>
              <label
                htmlFor="wl-logo-url"
                className="block text-[11px] font-medium text-ink-muted mb-1"
              >
                أو أدخل رابط الشعار مباشرة
              </label>
              <input
                id="wl-logo-url"
                type="text"
                dir="ltr"
                value={logoUrl}
                onChange={(e) => {
                  setLogoUrl(e.target.value);
                  setLogoImgError(false);
                }}
                placeholder="https://example.com/logo.png"
                className="g-input num-ltr min-h-[48px]"
              />
            </div>
          </div>
        </GroupedList>

        {/* Brand Primary Color Presets + Custom Hex */}
        <GroupedList
          label="اللون الأساسي للعلامة التجارية"
          actions={
            normalizedColor !== '#22A05B' ? (
              <button
                type="button"
                onClick={() => setPrimaryColor('#22A05B')}
                className="text-xs font-semibold text-primary hover:underline cursor-pointer"
              >
                استعادة الافتراضي
              </button>
            ) : null
          }
        >
          <div className="px-3.5 py-3 space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {BRAND_COLOR_PRESETS.map((preset) => {
                const active = normalizedColor === preset.hex;
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    onClick={() => setPrimaryColor(preset.hex)}
                    className={`min-h-[48px] px-3 py-2 rounded-[var(--g-radius-md)] border flex items-center gap-2.5 text-start transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--g-primary-solid)] bg-primary-container/50 text-ink font-semibold'
                        : 'border-line bg-surface hover:border-line-strong text-ink-muted font-medium'
                    }`}
                  >
                    <span
                      style={{ backgroundColor: preset.hex }}
                      className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-white"
                    >
                      {active && <Icon name="check" size={14} weight="bold" />}
                    </span>
                    <span className="text-xs truncate">{preset.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <label
                htmlFor="wl-color-picker"
                className="text-xs font-medium text-ink-muted shrink-0"
              >
                لون مخصص:
              </label>
              <input
                id="wl-color-picker"
                type="color"
                value={normalizedColor}
                onChange={(e) => setPrimaryColor(e.target.value.toUpperCase())}
                className="w-12 h-12 rounded-[var(--g-radius-btn)] border border-line bg-surface p-1 cursor-pointer shrink-0"
              />
              <input
                type="text"
                dir="ltr"
                value={primaryColor}
                onChange={(e) => setPrimaryColor(e.target.value)}
                placeholder="#22A05B"
                maxLength={7}
                className="g-input num-ltr flex-1 min-w-0 min-h-[48px]"
              />
            </div>
          </div>
        </GroupedList>

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            size="md"
            icon="check_circle"
            className="w-full sm:w-auto min-h-[48px]"
            loading={saving}
          >
            حفظ إعدادات الهوية والفرع
          </Button>
        </div>
      </form>
    </Card>
  );
}
