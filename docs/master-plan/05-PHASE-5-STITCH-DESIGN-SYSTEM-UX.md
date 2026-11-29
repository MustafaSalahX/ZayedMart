# Phase 5 — Google Stitch White & Soft-Green Design System & Mobile UX

- **Google Stitch Reference**: `projects/15099591999232071019`, design system `assets/13456424530045191691` (`ZayedMart Fresh Light`).
- **Mandatory Default Light Theme (`zayed-fresh`)**:
  - Canvas: `#F6FAF7` | Cards: `#FFFFFF` | Surface Variant: `#F0F6F2` | Border: `1px solid #E5ECE7`
  - Primary Brand Soft Green: `#22A05B` (hover `#1B874B`, container `#E8F7EE`, on-container `#11442B`)
  - Heritage Deep Green (titles): `#11442B` | Logo Urgent Orange (pending/alert badges only): `#E85D26` (`#FFF1EB` bg)
  - Neutral Text: `#111827` primary, `#526058` muted (WCAG 4.5:1+ contrast)
  - Status: Present `#16A34A` (`#ECFDF3`), Break `#D97706` (`#FFFBEB`), Late/Reject `#DC2626` (`#FEF2F2`), Auto-Closed `#2563EB` (`#EFF6FF`)
- **Automatic v5 Light Migration**: `zayed_fresh_light_migrated_v5` upgrades all previously-dark/legacy sessions to `zayed-fresh` + `light` (while keeping optional manual Dark mode toggle in Settings).
- **Talabat / WhatsApp / Uber UX Simplicity**:
  - Max 5 crisp white bottom-nav tabs on mobile with `#22A05B` active pill, `>= 48px` touch targets, 1–2 taps to any core workflow.
  - White-Label Settings (`WhiteLabelSettingsCard.jsx`) dynamically override store name, logo, and `--g-primary` brand color.
