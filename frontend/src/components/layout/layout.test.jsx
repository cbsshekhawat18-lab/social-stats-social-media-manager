/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import PageContainer from './PageContainer';
import PageHeader from './PageHeader';
import SplitLayout from './SplitLayout';
import Alert from '../ui/Alert';

describe('PageContainer', () => {
  it('puts the header and content in one inset frame', () => {
    const { container } = render(
      <MemoryRouter>
        <PageContainer width="sm">
          <PageHeader title="Hello" actions={<button type="button">Go</button>} />
          <p>Body</p>
        </PageContainer>
      </MemoryRouter>,
    );
    const frame = container.firstChild;
    expect(frame).toHaveClass('app-page', 'app-page--sm');
    // The header sits inside the frame, so it shares the frame's inset.
    expect(frame.querySelector('.page-header-sticky')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Hello' })).toBeInTheDocument();
  });

  it('accepts a pixel width and a flush bottom', () => {
    const { container } = render(<PageContainer width={960} flush>x</PageContainer>);
    expect(container.firstChild).toHaveClass('app-page--flush');
    expect(container.firstChild).toHaveStyle({ maxWidth: '960px' });
  });

  it('maps each named width to its class, and full to no limit', () => {
    for (const [width, cls] of [['md', 'app-page--md'], ['lg', 'app-page--lg'], ['wide', 'app-page--wide'], ['xl', 'app-page--xl']]) {
      const { container, unmount } = render(<PageContainer width={width}>x</PageContainer>);
      expect(container.firstChild).toHaveClass('app-page', cls);
      unmount();
    }
    const { container } = render(<PageContainer width="full">x</PageContainer>);
    expect(container.firstChild.className).toBe('app-page');
  });
});

describe('PageHeader', () => {
  it('lets actions wrap under the title instead of squeezing it', () => {
    const { container } = render(
      <MemoryRouter><PageHeader title="T" actions={<span>A</span>} /></MemoryRouter>,
    );
    const header = container.querySelector('.page-header-sticky');
    expect(header).toHaveStyle({ flexWrap: 'wrap' });
    // Title block keeps at least 260px before the actions wrap below it.
    expect(header.children[0]).toHaveStyle({ flex: '1 1 260px' });
    // Actions can shrink and never get wider than the header.
    expect(header.children[1]).toHaveStyle({ flex: '0 1 auto', maxWidth: '100%' });
  });

  it('has no transparent background, so the pinned header is solid', () => {
    const { container } = render(<MemoryRouter><PageHeader title="T" /></MemoryRouter>);
    expect(container.querySelector('.page-header-sticky').style.background).toBe('');
  });
});

describe('SplitLayout', () => {
  it('renders main then aside, with the aside width as a CSS variable', () => {
    const { container } = render(
      <SplitLayout aside={<div>Side</div>} asideWidth={280} stickyAside>
        <div>Main</div>
      </SplitLayout>,
    );
    const root = container.firstChild;
    expect(root).toHaveClass('split-layout', 'split-layout--sticky', 'split-layout--below-1024');
    expect(root.style.getPropertyValue('--split-aside')).toBe('280px');
    expect(root.children[0]).toHaveTextContent('Main');
    expect(root.children[1].tagName).toBe('ASIDE');
  });

  it('renders no aside when there is none, and can stack at another width', () => {
    const { container } = render(<SplitLayout stackBelow={768}><div>Main</div></SplitLayout>);
    expect(container.firstChild).toHaveClass('split-layout--below-768');
    expect(container.firstChild).not.toHaveClass('split-layout--sticky');
    expect(container.querySelector('aside')).toBeNull();
  });
});

describe('Alert', () => {
  it('announces errors and warnings, and politely reports success', () => {
    const { rerender } = render(<Alert variant="danger">Broken</Alert>);
    expect(screen.getByRole('alert')).toHaveTextContent('Broken');
    rerender(<Alert variant="success" title="Saved">All good</Alert>);
    expect(screen.getByRole('status')).toHaveTextContent('SavedAll good');
  });

  it('uses role=alert for warnings and role=status for info', () => {
    const { rerender } = render(<Alert variant="warning">Careful</Alert>);
    expect(screen.getByRole('alert')).toHaveTextContent('Careful');
    rerender(<Alert>FYI</Alert>);
    expect(screen.getByRole('status')).toHaveTextContent('FYI');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
