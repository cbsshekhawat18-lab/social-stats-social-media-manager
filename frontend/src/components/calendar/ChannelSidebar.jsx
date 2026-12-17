/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { Eye, EyeOff, PanelRightClose, PanelRightOpen } from 'lucide-react';

import Button from '../ui/Button';
import Select from '../ui/Select';
import Switch from '../ui/Switch';
import ChannelAvatar from './ChannelAvatar';
import { STATUS_KEYS, STATUS_META } from './calendarUtils';

/**
 * ChannelSidebar — customer picker, channels (show / hide each one),
 * filters, the ideas panel and the AI switches.
 */
export default function ChannelSidebar({
  workspaces = [], clientId, onClient, showCustomer, channels = [], hidden = [], onToggleChannel,
  filters, onFilters, creators = [], children, ai, onAISettings, canChangeWorkspaceAI,
  collapsed = false, onCollapse,
}) {
  if (collapsed) {
    return (
      <aside className="cal-side" aria-label="Calendar filters">
        <button type="button" className="cal-iconbtn" onClick={() => onCollapse?.(false)} aria-label="Show filters and channels"
          title="Show filters"><PanelRightOpen size={16} /></button>
      </aside>
    );
  }
  const byClient = {};
  channels.forEach((c) => { (byClient[c.client_id] = byClient[c.client_id] || []).push(c); });
  const names = Object.fromEntries(workspaces.map((w) => [w.id, w.name]));
  const toggleIn = (key, value) => {
    const list = filters[key] || [];
    onFilters({ ...filters, [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value] });
  };
  const platforms = [...new Set(channels.map((c) => c.platform))];
  const active = (filters.statuses?.length || 0) + (filters.platforms?.length || 0) + (filters.tags?.length || 0)
    + (filters.createdBy ? 1 : 0);

  return (
    <aside className="cal-side" aria-label="Calendar filters">
      {onCollapse && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="cal-iconbtn cal-iconbtn--ghost" onClick={() => onCollapse(true)}
            aria-label="Hide filters and channels" title="Hide"><PanelRightClose size={16} /></button>
        </div>
      )}
      {showCustomer && (
        <section className="cal-side__section">
          <h3>Customer</h3>
          <Select
            aria-label="Customer"
            value={clientId ? String(clientId) : ''}
            onChange={(v) => onClient(v ? Number(v) : null)}
            options={[{ value: '', label: 'All customers' }, ...workspaces.map((w) => ({ value: String(w.id), label: w.name }))]}
            size="sm"
          />
        </section>
      )}

      <section className="cal-side__section" aria-label="Channels">
        <h3>Channels</h3>
        {channels.length === 0 && <p style={{ fontSize: 12, color: 'var(--text-tertiary)', margin: 0 }}>No channels connected yet.</p>}
        {Object.entries(byClient).map(([cid, list]) => (
          <div key={cid} style={{ marginBottom: 6 }}>
            {Object.keys(byClient).length > 1 && (
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', margin: '4px 0' }}>{names[cid] || `Customer ${cid}`}</div>
            )}
            {list.map((c) => {
              const off = hidden.includes(c.key);
              return (
                <div key={c.key} className={`cal-chan${off ? ' cal-chan--hidden' : ''}`}>
                  <ChannelAvatar name={c.name} src={c.avatar} platform={c.platform} size={26} />
                  <span className="cal-chan__name" title={`${c.name} · ${c.platform_label}`}>{c.name}</span>
                  <button type="button" className="cal-iconbtn cal-iconbtn--ghost" onClick={() => onToggleChannel(c.key)}
                    aria-pressed={!off} aria-label={`${off ? 'Show' : 'Hide'} ${c.name} (${c.platform_label})`}>
                    {off ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </section>

      <section className="cal-side__section" aria-label="Filters">
        <h3>Status</h3>
        <div className="cal-chips">
          {STATUS_KEYS.map((s) => {
            const M = STATUS_META[s];
            const Icon = M.icon;
            return (
              <button key={s} type="button" className="cal-chip" aria-pressed={(filters.statuses || []).includes(s)}
                onClick={() => toggleIn('statuses', s)}>
                <Icon size={12} style={{ color: M.color }} aria-hidden="true" />{M.label}
              </button>
            );
          })}
        </div>
      </section>
      {platforms.length > 1 && (
        <section className="cal-side__section">
          <h3>Platform</h3>
          <div className="cal-chips">
            {platforms.map((p) => {
              const label = channels.find((c) => c.platform === p)?.platform_label || p;
              return (
                <button key={p} type="button" className="cal-chip" aria-pressed={(filters.platforms || []).includes(p)}
                  onClick={() => toggleIn('platforms', p)}>{label}</button>
              );
            })}
          </div>
        </section>
      )}
      <section className="cal-side__section">
        <h3>Tag or campaign</h3>
        <input className="cal-date-input" style={{ maxWidth: '100%', width: '100%' }} placeholder="e.g. launch, summer"
          aria-label="Filter by tag" defaultValue={(filters.tags || []).join(', ')}
          onBlur={(e) => onFilters({ ...filters, tags: e.target.value.split(',').map((t) => t.trim()).filter(Boolean) })}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </section>
      {creators.length > 1 && (
        <section className="cal-side__section">
          <h3>Created by</h3>
          <Select aria-label="Created by" size="sm" value={filters.createdBy ? String(filters.createdBy) : ''}
            onChange={(v) => onFilters({ ...filters, createdBy: v || null })}
            options={[{ value: '', label: 'Anyone' }, ...creators.map((c) => ({ value: String(c.id), label: c.name }))]} />
        </section>
      )}
      {active > 0 && (
        <Button size="sm" variant="ghost" onClick={() => onFilters({ statuses: [], platforms: [], tags: [], createdBy: null })}>
          Clear {active} filter{active === 1 ? '' : 's'}
        </Button>
      )}

      {children}

      {ai?.configured && (
        <section className="cal-side__section" aria-label="AI settings">
          <h3>AI assistance</h3>
          {canChangeWorkspaceAI && (
            <Switch size="sm" label="On for this workspace" checked={!!ai.workspace_enabled}
              onChange={(e) => onAISettings({ workspace_enabled: e.target.checked })} />
          )}
          <div style={{ height: 6 }} />
          <Switch size="sm" label="Show AI suggestions" checked={!!ai.show_ai_suggestions}
            disabled={!ai.workspace_enabled} onChange={(e) => onAISettings({ show_ai_suggestions: e.target.checked })} />
          <div style={{ height: 6 }} />
          <Switch size="sm" label="Autocomplete while typing" checked={!!ai.ai_autocomplete}
            disabled={!ai.enabled} onChange={(e) => onAISettings({ ai_autocomplete: e.target.checked })} />
          {ai.enabled && ai.quota && (
            <p style={{ fontSize: 11, color: 'var(--text-tertiary)', margin: '6px 0 0' }}>
              {ai.quota.remaining} of {ai.quota.limit} AI requests left today
            </p>
          )}
        </section>
      )}
    </aside>
  );
}
