/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { BarChart2, Copy, Eye, MessageSquare, PenSquare, RotateCcw, Share2, Trash2 } from 'lucide-react';

import Drawer from '../ui/Drawer';
import Modal from '../ui/Modal';
import { useIsMobile } from './ComposerDrawer';

/** The post actions as a bottom sheet (phones) or a small dialog. */
export default function PostActionsSheet({ item, open, onClose, onAction }) {
  const mobile = useIsMobile();
  if (!item) return null;
  const actions = [
    item.can_retry && { key: 'retry', label: 'Retry publishing', icon: RotateCcw },
    { key: 'preview', label: 'Preview', icon: Eye },
    item.kind !== 'occurrence' && { key: 'duplicate', label: 'Duplicate', icon: Copy },
    item.status === 'published' && { key: 'stats', label: 'Statistics', icon: BarChart2 },
    item.kind !== 'occurrence' && { key: 'comments', label: 'Comments', icon: MessageSquare },
    { key: 'share', label: 'Share for approval', icon: Share2 },
    item.can_edit && { key: 'edit', label: 'Open in editor', icon: PenSquare },
    item.can_edit && { key: 'delete', label: 'Delete', icon: Trash2, danger: true },
  ].filter(Boolean);
  const list = (
    <div style={{ display: 'flex', flexDirection: 'column' }} role="menu">
      {actions.map(({ key, label, icon: Icon, danger }) => (
        <button key={key} type="button" role="menuitem" onClick={() => { onClose(); onAction(key, item); }}
          style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 8px', border: 0, background: 'transparent',
            borderBottom: '1px solid var(--border-subtle)', color: danger ? 'var(--danger)' : 'var(--text-primary)', fontSize: 14,
            cursor: 'pointer', textAlign: 'left' }}>
          <Icon size={16} aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  );
  const title = item.text_preview?.slice(0, 60) || 'Post';
  return mobile ? (
    <Drawer open={open} onClose={onClose} side="bottom" height={Math.min(480, 60 + actions.length * 48)} title={title}>{list}</Drawer>
  ) : (
    <Modal open={open} onClose={onClose} size="sm" title={title}>{list}</Modal>
  );
}
