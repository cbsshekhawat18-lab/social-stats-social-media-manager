/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * PageContainer — the one frame every in-app page sits in.
 *
 * It owns the page's outer padding and max width, so a page never sets its
 * own (`<div style={{ padding: '0 24px' }}>` and friends). A <PageHeader>
 * placed inside lines up with the content below it on every screen size,
 * because both get their horizontal inset from this container.
 *
 *   <PageContainer width="md">
 *     <PageHeader title="…" subtitle="…" actions={…} />
 *     …page content…
 *   </PageContainer>
 *
 * Props:
 *   width:  'sm' (760) | 'md' (1200) | 'lg' (1280) | 'wide' (1400) | 'xl' (1480, default)
 *           | 'full' | a number of px for a narrow form page (e.g. 960)
 *   flush:  drop the bottom padding (full-height layouts such as the inbox)
 */
const WIDTH_CLASS = {
  sm: 'app-page--sm',
  md: 'app-page--md',
  lg: 'app-page--lg',
  wide: 'app-page--wide',
  xl: 'app-page--xl',
  full: '',
};

export default function PageContainer({ width = 'xl', flush = false, className = '', style, children }) {
  const numeric = typeof width === 'number';
  const classes = ['app-page', numeric ? '' : (WIDTH_CLASS[width] ?? WIDTH_CLASS.xl), flush ? 'app-page--flush' : '', className]
    .filter(Boolean).join(' ');
  return (
    <div className={classes} style={numeric ? { maxWidth: width, ...style } : style}>
      {children}
    </div>
  );
}
