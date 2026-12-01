import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { getThemeArchitecture } from './themeArchitecture.js';
import {
  DEFAULT_DISPLAY_PREFS,
  THEME_MAP,
  getThemeMetaColor,
  normalizeDensity,
  normalizeFontFamily,
  normalizeFontScale,
  normalizeGlassMode,
  normalizeModePref,
  normalizeThemeId,
} from './themeRegistry.js';

const STORAGE_KEYS = {
  theme: 'zayed_theme_v1',
  themeExplicitV2: 'zayed_theme_explicit_v2',
  migratedV5: 'zayed_fresh_light_migrated_v5_1',
  modePref: 'zayed_color_mode_v1',
  legacyDark: 'zayed_dark_mode',
  fontFamily: 'zayed_font_family_v2',
  fontScale: 'zayed_font_scale',
  density: 'zayed_density_v1',
  glassMode: 'zayed_glass_mode_v1',
  liteMode: 'zayed_mart_lite_mode_v1',
  voiceConfirm: 'zayed_voice_confirm',
  uiSounds: 'zayed_ui_sounds_v1',
  walkieChimes: 'zayed_walkie_chimes_v1',
  brandPrimaryColor: 'zayed_brand_primary_color_v1',
};

const BRAND_OVERRIDE_PROPS = [
  '--g-primary',
  '--g-primary-solid',
  '--g-primary-hover',
  '--g-primary-solid-hover',
  '--g-primary-container',
  '--g-primary-subtle',
  '--g-on-primary',
  '--g-on-primary-container',
  '--g-secondary-container',
  '--g-on-secondary-container',
  '--g-ring-focus',
];

const WHITE_RGB = { r: 255, g: 255, b: 255 };
const BLACK_RGB = { r: 0, g: 0, b: 0 };

export function normalizeHexColor(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;
  const withHash = raw.startsWith('#') ? raw : `#${raw}`;
  if (/^#[0-9A-Fa-f]{6}$/.test(withHash)) {
    return withHash.toUpperCase();
  }
  if (/^#[0-9A-Fa-f]{3}$/.test(withHash)) {
    const r = withHash[1];
    const g = withHash[2];
    const b = withHash[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return null;
}

function hexToRgb(hex) {
  const clean = hex.slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function mixRgb(a, b, ratio) {
  return {
    r: a.r + (b.r - a.r) * ratio,
    g: a.g + (b.g - a.g) * ratio,
    b: a.b + (b.b - a.b) * ratio,
  };
}

function relativeLuminance({ r, g, b }) {
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * White-Label branch primary color override helper.
 * Sets `--g-primary`, `--g-primary-solid`, hover/container/focus tokens cleanly
 * on `rootEl` (defaults to `<html>`), or clears them when `hexColor` is null/empty.
 */
export function applyBrandPrimaryColor(
  hexColor,
  mode = 'light',
  rootEl = typeof document !== 'undefined' ? document.documentElement : null
) {
  if (!rootEl) return null;
  const normalized = normalizeHexColor(hexColor);
  if (!normalized) {
    BRAND_OVERRIDE_PROPS.forEach((prop) => rootEl.style.removeProperty(prop));
    delete rootEl.dataset.brandCustom;
    return null;
  }

  const isDark = mode === 'dark';
  const baseRgb = hexToRgb(normalized);
  const lum = relativeLuminance(baseRgb);

  let primary;
  const primarySolid = normalized;
  let primaryHover;
  let container;
  let onContainer;
  const onPrimary = lum > 0.42 ? '#111827' : '#FFFFFF';

  if (normalized === '#22A05B' && !isDark) {
    primary = '#22A05B';
    primaryHover = '#1B874B';
    container = '#E8F7EE';
    onContainer = '#11442B';
  } else if (isDark) {
    primary = lum < 0.28 ? rgbToHex(mixRgb(baseRgb, WHITE_RGB, 0.34)) : normalized;
    primaryHover = rgbToHex(mixRgb(baseRgb, BLACK_RGB, 0.16));
    container = rgbToHex(mixRgb(baseRgb, BLACK_RGB, 0.72));
    onContainer = rgbToHex(mixRgb(baseRgb, WHITE_RGB, 0.78));
  } else {
    primary = lum > 0.48 ? rgbToHex(mixRgb(baseRgb, BLACK_RGB, 0.22)) : normalized;
    primaryHover = rgbToHex(mixRgb(baseRgb, BLACK_RGB, 0.16));
    container = rgbToHex(mixRgb(baseRgb, WHITE_RGB, 0.88));
    onContainer = rgbToHex(mixRgb(baseRgb, BLACK_RGB, 0.56));
  }

  rootEl.style.setProperty('--g-primary', primary);
  rootEl.style.setProperty('--g-primary-solid', primarySolid);
  rootEl.style.setProperty('--g-primary-hover', primaryHover);
  rootEl.style.setProperty('--g-primary-solid-hover', primaryHover);
  rootEl.style.setProperty('--g-primary-container', container);
  rootEl.style.setProperty('--g-primary-subtle', container);
  rootEl.style.setProperty('--g-on-primary', onPrimary);
  rootEl.style.setProperty('--g-on-primary-container', onContainer);
  rootEl.style.setProperty('--g-secondary-container', container);
  rootEl.style.setProperty('--g-on-secondary-container', onContainer);
  rootEl.style.setProperty('--g-ring-focus', primary);
  rootEl.dataset.brandCustom = 'true';
  return normalized;
}

function detectLowEndDevice() {
  if (typeof navigator === 'undefined') return false;
  try {
    const mem = Number(navigator.deviceMemory || 0);
    const cores = Number(navigator.hardwareConcurrency || 0);
    if (mem > 0 && mem <= 2) return true;
    if (cores > 0 && cores <= 4 && /Android/i.test(navigator.userAgent || '')) return true;
  } catch {
    // ignore
  }
  return false;
}

function readInitialBool(key, fallback) {
  if (typeof window === 'undefined') return fallback;
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // ignore
  }
  return fallback;
}

function markExplicitThemeV2() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEYS.themeExplicitV2, '1');
  } catch {
    // ignore storage quota errors
  }
}

function readInitialPrefs() {
  if (typeof window === 'undefined') {
    return { prefs: { ...DEFAULT_DISPLAY_PREFS }, brandPrimaryColor: null, migratedThisBoot: false };
  }
  try {
    const migratedV5 = localStorage.getItem(STORAGE_KEYS.migratedV5);
    let migratedThisBoot = Boolean(window.__ZAYED_V5_MIGRATED_THIS_BOOT__);
    let theme;
    let modePref;

    if (migratedV5 !== '1') {
      theme = 'zayed-fresh';
      modePref = 'light';
      migratedThisBoot = true;
      window.__ZAYED_V5_MIGRATED_THIS_BOOT__ = true;
      try {
        localStorage.setItem(STORAGE_KEYS.theme, 'zayed-fresh');
        localStorage.setItem(STORAGE_KEYS.modePref, 'light');
        localStorage.setItem(STORAGE_KEYS.legacyDark, 'false');
        localStorage.setItem(STORAGE_KEYS.themeExplicitV2, '1');
        localStorage.setItem(STORAGE_KEYS.migratedV5, '1');
      } catch {
        // ignore storage quota errors
      }
    } else {
      const rawTheme = localStorage.getItem(STORAGE_KEYS.theme);
      theme = normalizeThemeId(rawTheme);
      const rawMode = localStorage.getItem(STORAGE_KEYS.modePref);
      modePref = rawMode
        ? normalizeModePref(rawMode)
        : localStorage.getItem(STORAGE_KEYS.legacyDark) === 'true'
        ? 'dark'
        : 'light';
    }

    const fontFamily = normalizeFontFamily(localStorage.getItem(STORAGE_KEYS.fontFamily) || 'auto');
    const fontScale = normalizeFontScale(localStorage.getItem(STORAGE_KEYS.fontScale));
    const density = normalizeDensity(localStorage.getItem(STORAGE_KEYS.density));
    const glassMode = normalizeGlassMode(localStorage.getItem(STORAGE_KEYS.glassMode));
    const liteSaved = localStorage.getItem(STORAGE_KEYS.liteMode);
    const liteMode =
      liteSaved === 'true'
        ? true
        : liteSaved === 'false'
        ? false
        : detectLowEndDevice();
    const brandPrimaryColor = normalizeHexColor(
      localStorage.getItem(STORAGE_KEYS.brandPrimaryColor)
    );

    return {
      prefs: {
        theme,
        modePref,
        fontFamily,
        fontScale,
        density,
        glassMode,
        liteMode,
        voiceConfirm: readInitialBool(STORAGE_KEYS.voiceConfirm, true),
        uiSounds: readInitialBool(STORAGE_KEYS.uiSounds, true),
        walkieChimes: readInitialBool(STORAGE_KEYS.walkieChimes, true),
      },
      brandPrimaryColor,
      migratedThisBoot,
    };
  } catch {
    return { prefs: { ...DEFAULT_DISPLAY_PREFS }, brandPrimaryColor: null, migratedThisBoot: false };
  }
}

function readSystemDark() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function persistLocalPrefs(prefs, brandPrimaryColor) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEYS.theme, prefs.theme);
    localStorage.setItem(STORAGE_KEYS.modePref, prefs.modePref);
    localStorage.setItem(STORAGE_KEYS.legacyDark, String(prefs.modePref === 'dark'));
    localStorage.setItem(STORAGE_KEYS.fontFamily, prefs.fontFamily);
    localStorage.setItem(STORAGE_KEYS.fontScale, prefs.fontScale);
    localStorage.setItem(STORAGE_KEYS.density, prefs.density);
    localStorage.setItem(STORAGE_KEYS.glassMode, prefs.glassMode);
    localStorage.setItem(STORAGE_KEYS.liteMode, String(Boolean(prefs.liteMode)));
    localStorage.setItem(STORAGE_KEYS.voiceConfirm, String(Boolean(prefs.voiceConfirm)));
    localStorage.setItem(STORAGE_KEYS.uiSounds, String(Boolean(prefs.uiSounds)));
    localStorage.setItem(STORAGE_KEYS.walkieChimes, String(Boolean(prefs.walkieChimes)));
    if (brandPrimaryColor) {
      localStorage.setItem(STORAGE_KEYS.brandPrimaryColor, brandPrimaryColor);
    } else {
      localStorage.removeItem(STORAGE_KEYS.brandPrimaryColor);
    }
  } catch {
    // ignore storage quota errors
  }
}

function syncDomAttributes({
  effectiveTheme,
  resolvedMode,
  darkMode,
  isKioskLocked,
  prefs,
  brandPrimaryColor,
}) {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  const body = document.body;

  html.dataset.theme = effectiveTheme;
  html.dataset.mode = resolvedMode;
  html.dataset.font = prefs.fontFamily;
  html.dataset.density = prefs.density;
  html.dataset.glass = prefs.glassMode;
  if (isKioskLocked) {
    html.dataset.kiosk = 'true';
  } else {
    delete html.dataset.kiosk;
  }

  html.classList.toggle('dark', darkMode);
  html.classList.toggle('dark-theme', darkMode);
  html.classList.remove('scale-normal', 'scale-large', 'scale-xlarge');
  html.classList.add(prefs.fontScale);
  html.classList.toggle('lite-mode', Boolean(prefs.liteMode));
  html.style.colorScheme = resolvedMode;

  applyBrandPrimaryColor(brandPrimaryColor, resolvedMode, html);

  if (body) {
    body.classList.toggle('dark-theme', darkMode);
    body.classList.remove('font-cairo', 'font-ibm', 'font-tajawal', 'font-readex');
    if (prefs.fontFamily !== 'auto') {
      body.classList.add(`font-${prefs.fontFamily}`);
    }
  }

  const { color, isLightAppearance } = getThemeMetaColor(effectiveTheme, resolvedMode);
  const metaEl = document.querySelector('meta[name="theme-color"]');
  if (metaEl) {
    metaEl.setAttribute('content', color);
  }
  try {
    window.ZayedAndroidBridge?.setSystemBars?.(color, isLightAppearance);
  } catch {
    // ignore if native bridge unavailable
  }
}

const ThemeContext = createContext(null);

export function ThemeProvider({
  isKioskLocked: isKioskLockedProp = false,
  onPrefsChange = null,
  children,
}) {
  const initialBootRef = useRef(null);
  if (!initialBootRef.current) {
    initialBootRef.current = readInitialPrefs();
  }

  const [prefs, setPrefs] = useState(() => initialBootRef.current.prefs);
  const [brandPrimaryColor, setBrandPrimaryColorState] = useState(
    () => initialBootRef.current.brandPrimaryColor
  );
  const [systemDark, setSystemDark] = useState(readSystemDark);
  const [kioskLockedState, setKioskLockedState] = useState(false);

  const migratedThisBootRef = useRef(initialBootRef.current.migratedThisBoot);
  const onPrefsChangeRef = useRef(onPrefsChange);
  onPrefsChangeRef.current = onPrefsChange;

  const activeTransitionRef = useRef(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const effectiveKioskLocked = Boolean(isKioskLockedProp || kioskLockedState);
  const kioskRef = useRef(effectiveKioskLocked);
  kioskRef.current = effectiveKioskLocked;

  const setKioskLocked = useCallback((locked) => {
    setKioskLockedState(Boolean(locked));
  }, []);

  // Track OS dark mode changes when modePref === 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (ev) => setSystemDark(Boolean(ev.matches));
    setSystemDark(Boolean(mq.matches));
    if (mq.addEventListener) {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    mq.addListener?.(handleChange);
    return () => mq.removeListener?.(handleChange);
  }, []);

  // Kiosk Mode ALWAYS stays in bright glare-resistant ZayedMart Fresh Light mode
  const resolvedMode = effectiveKioskLocked
    ? 'light'
    : prefs.modePref === 'system'
    ? systemDark
      ? 'dark'
      : 'light'
    : prefs.modePref;

  const effectiveTheme = effectiveKioskLocked ? 'zayed-fresh' : prefs.theme;
  const darkMode = resolvedMode === 'dark';

  const architecture = useMemo(
    () => getThemeArchitecture(effectiveTheme),
    [effectiveTheme]
  );

  // Sync DOM attributes, legacy classes, brand override, theme-color meta, and Capacitor bar
  useEffect(() => {
    syncDomAttributes({
      effectiveTheme,
      resolvedMode,
      darkMode,
      isKioskLocked: effectiveKioskLocked,
      prefs,
      brandPrimaryColor,
    });
    persistLocalPrefs(prefs, brandPrimaryColor);
  }, [effectiveTheme, resolvedMode, darkMode, effectiveKioskLocked, prefs, brandPrimaryColor]);

  const updatePrefs = useCallback((updater, { notifyServer = true } = {}) => {
    setPrefs((prev) => {
      const patch = typeof updater === 'function' ? updater(prev) : updater;
      const next = { ...prev, ...patch };
      if (notifyServer && onPrefsChangeRef.current) {
        try {
          onPrefsChangeRef.current(next);
        } catch {
          // ignore
        }
      }
      return next;
    });
  }, []);

  const applyThemeTransition = useCallback(
    (updater, { notifyServer = true } = {}) => {
      if (typeof document === 'undefined') {
        updatePrefs(updater, { notifyServer });
        return;
      }

      const currentPrefs = prefsRef.current;
      const canUseViewTransition =
        typeof document.startViewTransition === 'function' &&
        !currentPrefs.liteMode &&
        !kioskRef.current &&
        !prefersReducedMotion() &&
        !activeTransitionRef.current;

      if (canUseViewTransition) {
        activeTransitionRef.current = true;
        try {
          const transition = document.startViewTransition(() => {
            flushSync(() => {
              updatePrefs(updater, { notifyServer });
            });
          });
          Promise.resolve(transition?.finished)
            .catch(() => {})
            .finally(() => {
              activeTransitionRef.current = false;
            });
          return;
        } catch {
          activeTransitionRef.current = false;
        }
      }

      const html = document.documentElement;
      html.classList.add('theme-switching');
      updatePrefs(updater, { notifyServer });
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            html.classList.remove('theme-switching');
          });
        });
      } else {
        html.classList.remove('theme-switching');
      }
    },
    [updatePrefs]
  );

  const setTheme = useCallback(
    (id) => {
      migratedThisBootRef.current = false;
      markExplicitThemeV2();
      applyThemeTransition({ theme: normalizeThemeId(id) });
    },
    [applyThemeTransition]
  );

  const setModePref = useCallback(
    (mode) => {
      migratedThisBootRef.current = false;
      applyThemeTransition({ modePref: normalizeModePref(mode) });
    },
    [applyThemeTransition]
  );

  const toggleDarkMode = useCallback(() => {
    migratedThisBootRef.current = false;
    applyThemeTransition((prev) => {
      const currentlyDark =
        prev.modePref === 'system' ? readSystemDark() : prev.modePref === 'dark';
      return { modePref: currentlyDark ? 'light' : 'dark' };
    });
  }, [applyThemeTransition]);

  const setBrandPrimaryColor = useCallback((hexColor) => {
    const normalized = normalizeHexColor(hexColor);
    setBrandPrimaryColorState(normalized);
    if (typeof document !== 'undefined') {
      const currentMode = document.documentElement.dataset.mode || 'light';
      applyBrandPrimaryColor(normalized, currentMode, document.documentElement);
    }
    return normalized;
  }, []);

  const resetBrandPrimaryColor = useCallback(() => {
    setBrandPrimaryColor(null);
  }, [setBrandPrimaryColor]);

  const setFontFamily = useCallback(
    (font) => updatePrefs({ fontFamily: normalizeFontFamily(font) }),
    [updatePrefs]
  );

  const cycleFontFamily = useCallback(() => {
    const order = ['auto', 'cairo', 'ibm', 'tajawal', 'readex'];
    updatePrefs((prev) => {
      const idx = order.indexOf(prev.fontFamily);
      return { fontFamily: order[(idx + 1) % order.length] };
    });
  }, [updatePrefs]);

  const setFontScale = useCallback(
    (scale) => updatePrefs({ fontScale: normalizeFontScale(scale) }),
    [updatePrefs]
  );

  const cycleFontScale = useCallback(() => {
    updatePrefs((prev) => ({
      fontScale:
        prev.fontScale === 'scale-normal'
          ? 'scale-large'
          : prev.fontScale === 'scale-large'
          ? 'scale-xlarge'
          : 'scale-normal',
    }));
  }, [updatePrefs]);

  const setDensity = useCallback(
    (density) => updatePrefs({ density: normalizeDensity(density) }),
    [updatePrefs]
  );

  const setGlassMode = useCallback(
    (glass) => updatePrefs({ glassMode: normalizeGlassMode(glass) }),
    [updatePrefs]
  );

  const setLiteMode = useCallback(
    (enabled) =>
      updatePrefs((prev) => ({
        liteMode: typeof enabled === 'function' ? Boolean(enabled(prev.liteMode)) : Boolean(enabled),
      })),
    [updatePrefs]
  );

  const setVoiceConfirm = useCallback(
    (enabled) =>
      updatePrefs((prev) => ({
        voiceConfirm:
          typeof enabled === 'function' ? Boolean(enabled(prev.voiceConfirm)) : Boolean(enabled),
      })),
    [updatePrefs]
  );

  const setUiSounds = useCallback(
    (enabled) =>
      updatePrefs((prev) => ({
        uiSounds: typeof enabled === 'function' ? Boolean(enabled(prev.uiSounds)) : Boolean(enabled),
      })),
    [updatePrefs]
  );

  const setWalkieChimes = useCallback(
    (enabled) =>
      updatePrefs((prev) => ({
        walkieChimes:
          typeof enabled === 'function' ? Boolean(enabled(prev.walkieChimes)) : Boolean(enabled),
      })),
    [updatePrefs]
  );

  // Hydrate server-saved preferences while protecting ZayedMart Fresh Light as default for legacy v4 accounts
  const applyServerPrefs = useCallback(
    (serverPrefs) => {
      if (!serverPrefs || typeof serverPrefs !== 'object') return;
      const patch = {};
      const hasV5Prefs = Number(serverPrefs.themeSchemaVersion || 0) >= 5;
      if (!migratedThisBootRef.current && hasV5Prefs) {
        if (typeof serverPrefs.theme === 'string' && serverPrefs.theme.trim()) {
          patch.theme = normalizeThemeId(serverPrefs.theme.trim());
          markExplicitThemeV2();
        }
        if (serverPrefs.modePref !== undefined || serverPrefs.mode !== undefined) {
          patch.modePref = normalizeModePref(serverPrefs.modePref ?? serverPrefs.mode);
        }
      } else if (!hasV5Prefs) {
        patch.theme = 'zayed-fresh';
        patch.modePref = 'light';
      }
      if (serverPrefs.fontFamily !== undefined) {
        patch.fontFamily = normalizeFontFamily(serverPrefs.fontFamily);
      }
      if (serverPrefs.fontScale !== undefined) {
        patch.fontScale = normalizeFontScale(serverPrefs.fontScale);
      }
      if (serverPrefs.density !== undefined) {
        patch.density = normalizeDensity(serverPrefs.density);
      }
      if (serverPrefs.glassMode !== undefined || serverPrefs.reducedBlur !== undefined) {
        patch.glassMode = normalizeGlassMode(serverPrefs.glassMode, serverPrefs.reducedBlur);
      }
      if (serverPrefs.liteMode !== undefined) patch.liteMode = Boolean(serverPrefs.liteMode);
      if (serverPrefs.voiceConfirm !== undefined) {
        patch.voiceConfirm = Boolean(serverPrefs.voiceConfirm);
      }
      if (serverPrefs.uiSounds !== undefined) patch.uiSounds = Boolean(serverPrefs.uiSounds);
      if (serverPrefs.walkieChimes !== undefined) {
        patch.walkieChimes = Boolean(serverPrefs.walkieChimes);
      }
      if (
        serverPrefs.brandPrimaryColor !== undefined ||
        serverPrefs.brand_primary_color !== undefined
      ) {
        setBrandPrimaryColor(
          serverPrefs.brandPrimaryColor ?? serverPrefs.brand_primary_color
        );
      }
      if (Object.keys(patch).length > 0) {
        updatePrefs(patch, { notifyServer: false });
      }
    },
    [setBrandPrimaryColor, updatePrefs]
  );

  const resetDisplayDefaults = useCallback(() => {
    migratedThisBootRef.current = false;
    applyThemeTransition({
      ...DEFAULT_DISPLAY_PREFS,
      liteMode: detectLowEndDevice(),
    });
  }, [applyThemeTransition]);

  const value = useMemo(
    () => ({
      theme: prefs.theme,
      effectiveTheme,
      themeMeta: THEME_MAP[effectiveTheme] || THEME_MAP['zayed-fresh'],
      architecture,
      setTheme,
      modePref: prefs.modePref,
      setModePref,
      resolvedMode,
      darkMode,
      toggleDarkMode,
      brandPrimaryColor,
      setBrandPrimaryColor,
      resetBrandPrimaryColor,
      fontFamily: prefs.fontFamily,
      setFontFamily,
      cycleFontFamily,
      fontScale: prefs.fontScale,
      setFontScale,
      cycleFontScale,
      density: prefs.density,
      setDensity,
      glassMode: prefs.glassMode,
      setGlassMode,
      liteMode: prefs.liteMode,
      setLiteMode,
      voiceConfirm: prefs.voiceConfirm,
      setVoiceConfirm,
      uiSounds: prefs.uiSounds,
      setUiSounds,
      walkieChimes: prefs.walkieChimes,
      setWalkieChimes,
      isKioskLocked: effectiveKioskLocked,
      setKioskLocked,
      preferences: prefs,
      applyServerPrefs,
      resetDisplayDefaults,
    }),
    [
      prefs,
      effectiveTheme,
      architecture,
      setTheme,
      setModePref,
      resolvedMode,
      darkMode,
      toggleDarkMode,
      brandPrimaryColor,
      setBrandPrimaryColor,
      resetBrandPrimaryColor,
      setFontFamily,
      cycleFontFamily,
      setFontScale,
      cycleFontScale,
      setDensity,
      setGlassMode,
      setLiteMode,
      setVoiceConfirm,
      setUiSounds,
      setWalkieChimes,
      effectiveKioskLocked,
      setKioskLocked,
      applyServerPrefs,
      resetDisplayDefaults,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

const FALLBACK_THEME_CTX = Object.freeze({
  ...DEFAULT_DISPLAY_PREFS,
  effectiveTheme: 'zayed-fresh',
  themeMeta: THEME_MAP['zayed-fresh'],
  architecture: getThemeArchitecture('zayed-fresh'),
  resolvedMode: 'light',
  darkMode: false,
  brandPrimaryColor: null,
  setBrandPrimaryColor: () => null,
  resetBrandPrimaryColor: () => {},
  isKioskLocked: false,
  preferences: DEFAULT_DISPLAY_PREFS,
  setTheme: () => {},
  setModePref: () => {},
  toggleDarkMode: () => {},
  setFontFamily: () => {},
  cycleFontFamily: () => {},
  setFontScale: () => {},
  cycleFontScale: () => {},
  setDensity: () => {},
  setGlassMode: () => {},
  setLiteMode: () => {},
  setVoiceConfirm: () => {},
  setUiSounds: () => {},
  setWalkieChimes: () => {},
  setKioskLocked: () => {},
  applyServerPrefs: () => {},
  resetDisplayDefaults: () => {},
});

export function useTheme() {
  const ctx = useContext(ThemeContext);
  return ctx || FALLBACK_THEME_CTX;
}

export function useThemeArchitecture() {
  const { architecture } = useTheme();
  return architecture || getThemeArchitecture('zayed-fresh');
}
