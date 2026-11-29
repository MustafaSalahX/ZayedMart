# ZayedMart Design System — ZayedMart Fresh Light (`zayed-fresh`)

## Aesthetic Direction
**ZayedMart Fresh Light** (Google Stitch Reference: `projects/15099591999232071019` / `assets/13456424530045191691`) is an airy, high-legibility light-mode operational system built for supermarket floor staff, supervisors, HR, and accountants using budget Android devices and wall kiosks in bright retail lighting.

## Mandatory Default Palette (`zayed-fresh`, Light Mode)
- **Surfaces & Borders** (`apps/web/src/styles/themes.css`):
  - `--g-bg`: `#F6FAF7` (airy light mint-gray canvas)
  - `--g-surface`: `#FFFFFF` (crisp white cards)
  - `--g-surface-variant`: `#F0F6F2`
  - `--g-border`: `#E5ECE7` (`1px solid` hairline dividers; never heavy stacked shadows)
- **Brand & Interactive Accents**:
  - `--g-primary`: `#22A05B` | `--g-primary-solid`: `#22A05B` | `--g-primary-hover`: `#1B874B`
  - `--g-primary-container`: `#E8F7EE` | `--g-on-primary`: `#FFFFFF` | `--g-on-primary-container`: `#11442B`
  - `--g-brand-deep`: `#11442B` (heritage deep green brand headings)
  - `--g-urgent`: `#E85D26` | `--g-urgent-bg`: `#FFF1EB` (pending / urgent alert badges only)
- **Typography & Ink** (WCAG 4.5:1+ contrast):
  - `--g-text`: `#111827` | `--g-muted`: `#526058`
  - `.num-ltr` enforces `direction: ltr; unicode-bidi: isolate; font-variant-numeric: tabular-nums;` on all clocks, timers, salaries, and counts.
- **Status Tokens**:
  - Present / Success: `--g-green: #16A34A` (`--g-green-bg: #ECFDF3`)
  - Break / Warning: `--g-yellow: #D97706` (`--g-yellow-bg: #FFFBEB`)
  - Late / Reject / Error: `--g-red: #DC2626` (`--g-red-bg: #FEF2F2`)
  - Auto-Closed / Info: `--g-blue: #2563EB` (`--g-blue-bg: #EFF6FF`)

## v5 Light Migration & White-Label Branch Branding
- **One-Time v5 Migration (`zayed_fresh_light_migrated_v5 === '1'`)**: Executed synchronously in `apps/web/index.html` boot script and mirrored in `apps/web/src/lib/themeContext.jsx` so existing devices previously in Dark Mode or Liquid Glass switch cleanly to `theme='zayed-fresh'`, `modePref='light'` on first load, while preserving manual Settings toggles afterward.
- **White-Label Branch Primary Override**: `applyBrandPrimaryColor(hexColor, mode)` and `useTheme().setBrandPrimaryColor(hexColor)` dynamically override `--g-primary`, `--g-primary-solid`, `--g-primary-hover`, `--g-primary-container`, `--g-on-primary`, `--g-on-primary-container`, and `--g-ring-focus` from the branch's `brand_primary_color`.

## Android 60fps Performance Architecture
- **Zero Heavy Blurs or Animated Orbs**: `backdrop-filter: blur(...)`, `mask-composite` rim shaders, and drifting radial-gradient orb animations are removed across `tokens-base.css`, `themes.css`, `glass.css`, and `components.css`.
- **Zero-Cost Backdrop**: `AmbientBackdrop.jsx` returns `null` (0 DOM nodes) for `zayed-fresh`, `minimal`, `classic`, `liteMode`, `glassMode === 'off'`, and `isKioskLocked`.
- **Themed Browser Surfaces**: `components.css` themes `::selection`, `caret-color`, `:focus-visible` outlines, and thin scrollbars (`scrollbar-color` + `::-webkit-scrollbar*`) directly from palette tokens.
- **Compatibility Themes**: `minimal`, `classic`, `modern`, `elegant`, and `liquid-glass` remain supported via lean, zero-blur palettes in `themes.css`.
- **Economy Mode**: `.lite-mode` auto-activates on `<= 2GB RAM` or `<= 4 core` Android devices to clamp shadows and transitions.

## Mobile Thumb-Zone UX
- **Slim 1-Row `TopBar`** and **Capped `BottomNav`** (max 5 primary tabs, `>= 48px` touch targets) with crisp `#FFFFFF` surface and `#22A05B` active pill.
- **Context-Aware `SmartFab`** opposite `WalkieFloatingDock`, plus snap `BottomSheet` composers on mobile.
- **Component Catalog (`apps/web/src/components/ui/`)**: `Button`, `Badge`, `Card`, `StatCard`, `BottomSheet`, `FilterChipRail`, `SearchFilterBar`, `EmptyState`, `SkeletonKpiStrip`, `SkeletonList`, `SmartFab`, `ThemePreviewCard`.
