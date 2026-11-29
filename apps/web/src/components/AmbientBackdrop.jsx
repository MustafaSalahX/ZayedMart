import React, { memo } from 'react';
import { useTheme } from '../lib/themeContext.jsx';

const NO_BACKDROP_THEMES = new Set(['zayed-fresh', 'minimal', 'classic']);

/**
 * Lightweight 60fps Backdrop Layer (<AmbientBackdrop />):
 * - Returns `null` (0 DOM nodes, 0 GPU cost) for `zayed-fresh`, `minimal`, `classic`,
 *   `liteMode`, `glassMode === 'off'`, `isKioskLocked`, and any `variant === 'none'`.
 * - For remaining legacy themes (`modern`, `elegant`, `liquid-glass`), renders a static
 *   zero-animation background container without drifting orbs or backdrop-filter blurs.
 */
const AmbientBackdrop = memo(function AmbientBackdrop() {
  const { effectiveTheme, architecture, liteMode, glassMode, isKioskLocked } = useTheme();
  const variant = architecture?.backdrop?.variant || 'none';

  if (
    isKioskLocked ||
    liteMode ||
    glassMode === 'off' ||
    variant === 'none' ||
    NO_BACKDROP_THEMES.has(effectiveTheme)
  ) {
    return null;
  }

  return (
    <div
      data-ambient-backdrop={variant}
      aria-hidden="true"
      className="g-ambient-backdrop"
    />
  );
});

export default AmbientBackdrop;
