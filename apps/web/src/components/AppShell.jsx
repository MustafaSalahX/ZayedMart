import React from 'react';
import { useThemeArchitecture } from '../lib/themeContext.jsx';
import AmbientBackdrop from './AmbientBackdrop.jsx';

/**
 * Adaptive Architectural Shell Container (<AppShell />):
 * - Crisp, airy light canvas (`bg-canvas` -> `#F6FAF7` in ZayedMart Fresh Light).
 * - Mounts <AmbientBackdrop /> cleanly as a fixed sibling (returns null in zayed-fresh/liteMode).
 * - Keeps sticky headers and fixed BottomNav docks un-trapped for 60fps Android scrolling.
 */
export default function AppShell({
  hasBottomNav = false,
  sidebar = null,
  header = null,
  footer = null,
  mainClassName = '',
  children,
}) {
  const arch = useThemeArchitecture();
  const maxWidthCls = arch.shell.maxContentWidth || 'max-w-7xl';
  const paddingCls = arch.shell.mainPaddingClass || 'px-3.5 sm:px-6 py-4 sm:py-5';
  const bottomPadCls = hasBottomNav
    ? 'pb-[calc(var(--bottom-nav-h)+5.25rem)] md:pb-20'
    : 'pb-[calc(5.25rem+var(--safe-bottom))] md:pb-20';

  if (arch.shell.sidebarLayout === 'shadcn-collapsible-rail' && sidebar) {
    return (
      <>
        <AmbientBackdrop />
        <div
          data-shell-header={arch.shell.headerLayout}
          data-shell-sidebar={arch.shell.sidebarLayout}
          data-shell-dock={arch.shell.bottomNavLayout}
          className="min-h-[100dvh] w-full bg-canvas flex flex-col md:flex-row overflow-x-clip"
        >
          {sidebar}

          <div className={`flex-1 min-w-0 flex flex-col ${bottomPadCls}`}>
            {header}

            <main
              className={`relative flex-1 w-full mx-auto ${maxWidthCls} ${paddingCls} ${mainClassName}`}
            >
              {children}
            </main>
          </div>

          {footer}
        </div>
      </>
    );
  }

  return (
    <>
      <AmbientBackdrop />
      <div
        data-shell-header={arch.shell.headerLayout}
        data-shell-dock={arch.shell.bottomNavLayout}
        className={`min-h-[100dvh] w-full bg-canvas flex flex-col overflow-x-hidden ${bottomPadCls}`}
      >
        {header}

        <main
          className={`relative flex-1 w-full mx-auto ${maxWidthCls} ${paddingCls} ${mainClassName}`}
        >
          {children}
        </main>

        {footer}
      </div>
    </>
  );
}
