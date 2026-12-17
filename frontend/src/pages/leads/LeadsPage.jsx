/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * LeadsPage — pipeline of every captured lead (bot flows, the AI agent and
 * CSV imports; WhatsApp and Telegram).
 *
 * Two views toggleable in the filter bar:
 *   - Table   : dense, filterable, multi-select for bulk actions
 *   - Kanban  : 5 status columns (New / Contacted / Qualified / Converted / Lost),
 *               drag-and-drop to change status
 *
 * Filters: search, status, source channel. Import CSV / Export CSV in the header.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users2, Layers, Table as TableIcon, Download, Upload, ChevronRight, Star, RefreshCw, X,
} from 'lucide-react';

import PageContainer from '../../components/layout/PageContainer';
import PageHeader from '../../components/layout/PageHeader';
import Badge from '../../components/ui/Badge';
import Button from '../../components/ui/Button';
import Card from '../../components/ui/Card';
import ChannelBadge, { CHANNEL_FILTER_OPTIONS, contactDisplayName } from '../../components/ui/ChannelBadge';
import EmptyState from '../../components/ui/EmptyState';
import Input from '../../components/ui/Input';
import Modal from '../../components/ui/Modal';
import SegmentedTabs from '../../components/ui/SegmentedTabs';
import Select from '../../components/ui/Select';
import { leadAPI } from '../../services/api';
import toast from '../../components/ui/toast';

export const STATUSES = [
  { key: 'new',       label: 'New',       variant: 'brand' },
  { key: 'contacted', label: 'Contacted', variant: 'info' },
  { key: 'qualified', label: 'Qualified', variant: 'warning' },
  { key: 'converted', label: 'Converted', variant: 'success' },
  { key: 'lost',      label: 'Lost',      variant: 'default' },
];
const STATUS_OPTIONS = [{ value: '', label: 'All statuses' }, ...STATUSES.map((s) => ({ value: s.key, label: s.label }))];

/** A lead's name, else the contact's safe display name (never "tg:<id>"). */
export function leadName(l) {
  if (l.name) return l.name;
  if (l.contact_display) return l.contact_display;
  return l.phone || '(no name)';
}

export function SourceCell({ lead }) {
  return (
    <div className="lead-source">
      <ChannelBadge channel={lead.source_channel || 'whatsapp'} size="sm" />
      {lead.source_flow_name && <span className="table-muted">{lead.source_flow_name}</span>}
      {lead.source_ad_name && <span className="table-muted">📣 {lead.source_ad_name}</span>}
    </div>
  );
}

export default function LeadsPage() {
  const [leads,    setLeads]    = useState([]);
  const [loading,  setLoading]  = useState(true);
  const [view,     setView]     = useState(localStorage.getItem('leads_view') || 'table');
  const [filters,  setFilters]  = useState({ status: '', q: '', source_flow: '', channel: '' });
  const [selected, setSelected] = useState(new Set());
  const [importOpen, setImportOpen] = useState(false);

  function params() {
    const p = {};
    if (filters.status) p.status = filters.status;
    if (filters.q)      p.q      = filters.q;
    if (filters.source_flow) p.source_flow = filters.source_flow;
    if (filters.channel) p.channel = filters.channel;
    return p;
  }

  function load() {
    setLoading(true);
    leadAPI.list(params())
      .then((r) => setLeads(r.data?.results || r.data || []))
      .catch(() => toast.error('Could not load leads'))
      .finally(() => setLoading(false));
  }
  useEffect(load, [filters.status, filters.source_flow, filters.channel]); // eslint-disable-line

  // Search debounce
  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [filters.q]); // eslint-disable-line

  function setView2(v) { setView(v); localStorage.setItem('leads_view', v); }
  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));

  function toggleRow(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    if (selected.size === leads.length) setSelected(new Set());
    else setSelected(new Set(leads.map((l) => l.id)));
  }

  async function bulkStatus(status) {
    if (selected.size === 0) return;
    try {
      await Promise.all(Array.from(selected).map((id) => leadAPI.status(id, { status })));
      toast.success(`Updated ${selected.size} leads`);
      setSelected(new Set());
      load();
    } catch { toast.error('Could not update leads'); }
  }

  async function changeStatus(leadId, newStatus) {
    // optimistic
    setLeads((ls) => ls.map((l) => (l.id === leadId ? { ...l, status: newStatus } : l)));
    try { await leadAPI.status(leadId, { status: newStatus }); } catch { toast.error('Could not change status'); load(); }
  }

  function downloadCsv() {
    const tok = localStorage.getItem('access_token');
    fetch(leadAPI.exportCsvUrl(params()), {
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    })
      .then((r) => r.blob())
      .then((blob) => {
        const a = document.createElement('a');
        const url = URL.createObjectURL(blob);
        a.href = url; a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(url);
      })
      .catch(() => toast.error('Could not download CSV'));
  }

  const byStatus = useMemo(() => {
    const out = Object.fromEntries(STATUSES.map((s) => [s.key, []]));
    leads.forEach((l) => { (out[l.status] ||= []).push(l); });
    return out;
  }, [leads]);

  let body;
  if (loading) body = <Card><p className="table-muted">Loading…</p></Card>;
  else if (leads.length === 0) {
    body = (
      <EmptyState
        icon={Users2}
        title="No leads yet"
        description="When a bot flow or the AI agent saves someone as a lead — on WhatsApp or Telegram — they show up here."
      />
    );
  } else if (view === 'kanban') body = <KanbanBoard byStatus={byStatus} onChangeStatus={changeStatus} />;
  else body = <LeadTable leads={leads} selected={selected} onToggleRow={toggleRow} onToggleAll={toggleAll} />;

  return (
    <PageContainer width="lg">
      <PageHeader
        title="Leads"
        subtitle="Every lead captured by your bot flows and the AI agent."
        meta={[`${leads.length} shown`]}
        actions={(
          <>
            <Button variant="secondary" icon={Upload} onClick={() => setImportOpen(true)}>Import CSV</Button>
            <Button variant="secondary" icon={Download} onClick={downloadCsv}>Export CSV</Button>
          </>
        )}
      />

      <div style={{ display: 'grid', gap: 16 }}>
        <Card padding="sm">
          <div className="filter-row">
            <div className="filter-row__grow">
              <Input type="search" aria-label="Search leads" placeholder="Search name, phone, email, interest…"
                value={filters.q} onChange={(e) => set({ q: e.target.value })} />
            </div>
            <Select aria-label="Status" options={STATUS_OPTIONS} value={filters.status}
              onChange={(v) => set({ status: v })} fullWidth={false} className="filter-row__select" />
            <Select aria-label="Channel" options={CHANNEL_FILTER_OPTIONS} value={filters.channel}
              onChange={(v) => set({ channel: v })} fullWidth={false} className="filter-row__select" />
            <Button variant="ghost" size="sm" icon={RefreshCw} aria-label="Refresh" onClick={load} />
            <SegmentedTabs
              compact
              active={view}
              onChange={setView2}
              items={[
                { id: 'table', label: <><TableIcon size={13} aria-hidden="true" /> Table</> },
                { id: 'kanban', label: <><Layers size={13} aria-hidden="true" /> Board</> },
              ]}
            />
          </div>
        </Card>

        {selected.size > 0 && (
          <Card padding="sm">
            <div className="table-badges">
              <strong>{selected.size} selected</strong>
              <span className="table-muted">· Set status:</span>
              {STATUSES.map((s) => (
                <Button key={s.key} variant="secondary" size="sm" onClick={() => bulkStatus(s.key)}>{s.label}</Button>
              ))}
              <Button variant="ghost" size="sm" icon={X} onClick={() => setSelected(new Set())}>Clear</Button>
            </div>
          </Card>
        )}

        {body}
      </div>

      <ImportModal open={importOpen} onClose={() => setImportOpen(false)}
        onImported={() => { setImportOpen(false); load(); }} />
    </PageContainer>
  );
}

// ─────────────────────────────────────────────────────────
// Table view
// ─────────────────────────────────────────────────────────
function LeadTable({ leads, selected, onToggleRow, onToggleAll }) {
  const allSelected = selected.size === leads.length && leads.length > 0;
  return (
    <Card padding="none" className="data-grid-wrap">
      <table className="data-grid">
        <thead>
          <tr>
            <th className="data-grid__check">
              <input type="checkbox" checked={allSelected} onChange={onToggleAll} aria-label="Select all" />
            </th>
            <th>Name</th>
            <th>Phone</th>
            <th>Status</th>
            <th className="data-grid__num">Score</th>
            <th>Source</th>
            <th>Assigned</th>
            <th>Created</th>
            <th className="data-grid__check"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          {leads.map((l) => {
            const status = STATUSES.find((s) => s.key === l.status) || STATUSES[0];
            return (
              <tr key={l.id}>
                <td className="data-grid__check">
                  <input type="checkbox" checked={selected.has(l.id)} onChange={() => onToggleRow(l.id)}
                    aria-label={`Select ${leadName(l)}`} />
                </td>
                <td>
                  <Link to={`/admin/leads/${l.id}`} className="contact-cell__name">{leadName(l)}</Link>
                  {l.email && <div className="table-muted">{l.email}</div>}
                </td>
                <td>{l.phone ? <code>{l.phone}</code> : <span className="table-muted">—</span>}</td>
                <td><Badge size="sm" variant={status.variant}>{status.label}</Badge></td>
                <td className="data-grid__num"><ScoreBadge score={l.quality_score} /></td>
                <td><SourceCell lead={l} /></td>
                <td>{l.assigned_email || <span className="table-muted">—</span>}</td>
                <td className="table-muted">{l.created_at ? new Date(l.created_at).toLocaleDateString() : '—'}</td>
                <td className="data-grid__check">
                  <Button as={Link} to={`/admin/leads/${l.id}`} variant="ghost" size="sm" icon={ChevronRight}
                    aria-label={`Open ${leadName(l)}`} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────
// Kanban view
// ─────────────────────────────────────────────────────────
function KanbanBoard({ byStatus, onChangeStatus }) {
  const [draggingId, setDraggingId] = useState(null);
  function onDragStart(e, id) {
    e.dataTransfer.setData('text/plain', String(id));
    e.dataTransfer.effectAllowed = 'move';
    setDraggingId(id);
  }
  function onDrop(e, status) {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData('text/plain'));
    if (id) onChangeStatus(id, status);
    setDraggingId(null);
  }
  function onDragOver(e) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }

  return (
    <div className="lead-board">
      {STATUSES.map((s) => {
        const items = byStatus[s.key] || [];
        return (
          <section key={s.key} className="lead-board__col" onDragOver={onDragOver} onDrop={(e) => onDrop(e, s.key)}
            aria-label={`${s.label} (${items.length})`}>
            <header className="lead-board__head">
              <Badge size="sm" variant={s.variant} dot>{s.label}</Badge>
              <span className="table-muted">{items.length}</span>
            </header>
            {items.map((l) => (
              <article key={l.id} draggable onDragStart={(e) => onDragStart(e, l.id)}
                className={`lead-card${draggingId === l.id ? ' is-dragging' : ''}`}>
                <div className="contact-cell">
                  <ChannelBadge channel={l.source_channel || 'whatsapp'} showLabel={false} size="sm" />
                  <Link to={`/admin/leads/${l.id}`} className="contact-cell__name">{leadName(l)}</Link>
                </div>
                {l.phone && <div className="table-muted">{l.phone}</div>}
                {l.interest && <div className="lead-card__interest">{l.interest}</div>}
                <div className="table-badges">
                  <ScoreBadge score={l.quality_score} />
                  {l.source_ad_name && <span className="table-muted">📣 {l.source_ad_name}</span>}
                </div>
              </article>
            ))}
            {items.length === 0 && <div className="lead-board__empty">Drop here</div>}
          </section>
        );
      })}
    </div>
  );
}

function scoreVariant(score) {
  if (score >= 80) return 'success';
  if (score >= 60) return 'warning';
  return 'default';
}

function ScoreBadge({ score }) {
  if (score == null) return null;
  return (
    <Badge size="sm" variant={scoreVariant(score)}>
      <Star size={10} fill="currentColor" aria-hidden="true" /> {score}
    </Badge>
  );
}

function ImportModal({ open, onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!file) { toast.error('Pick a CSV file'); return; }
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', file);
      const r = await leadAPI.importCsv(fd);
      toast.success(`Imported ${r.data?.created || 0} leads (${r.data?.skipped || 0} skipped)`);
      onImported();
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Import failed');
    } finally { setBusy(false); }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import leads (CSV)"
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button icon={Upload} loading={busy} disabled={!file} onClick={go}>Import</Button>
        </>
      )}
    >
      <p className="table-muted">
        Required column: <code>phone</code>. Optional: <code>name, email, interest, budget, location, notes, tags</code> (tags comma-separated).
      </p>
      <Input type="file" label="CSV file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] || null)} />
    </Modal>
  );
}
