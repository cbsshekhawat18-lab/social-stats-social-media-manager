/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * SplitLayout — main content with a side panel (filters, lists, templates…).
 *
 * Side by side on wide screens; stacked (main first, then the panel) below
 * `stackBelow` px, so the main column is never squeezed into a sliver. The
 * panel can stay in view while the main column scrolls (`stickyAside`) —
 * only when side by side, never on phones where it would slide under the
 * bottom tab bar.
 *
 *   <SplitLayout aside={<ListsPanel />} asideWidth={280}>
 *     …main content…
 *   </SplitLayout>
 */
export default function SplitLayout({
  aside,
  asideWidth = 300,
  gap = 16,
  stickyAside = false,
  stackBelow = 1024,
  children,
}) {
  return (
    <div
      className={`split-layout split-layout--below-${stackBelow}${stickyAside ? ' split-layout--sticky' : ''}`}
      style={{ '--split-aside': `${asideWidth}px`, '--split-gap': `${gap}px` }}
    >
      <div className="split-layout__main">{children}</div>
      {aside && <aside className="split-layout__aside">{aside}</aside>}
    </div>
  );
}
