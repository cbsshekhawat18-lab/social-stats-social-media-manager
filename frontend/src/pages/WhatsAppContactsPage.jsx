/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * Contacts — everyone who has messaged you, one tab per channel
 * (`?channel=whatsapp` | `?channel=telegram`).
 *
 * The WhatsApp tab also carries the campaign tooling: CSV import/export,
 * lists, bulk "add to list" and the 24-hour window. Telegram contacts can't
 * be imported (a Telegram bot can only talk to people who messaged it first)
 * and campaigns are WhatsApp-only, so that tab is a plain directory.
 */
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus, Upload, Trash2, CheckSquare, XSquare, ListPlus, Download, Users,
} from 'lucide-react';

import PageHeader from '../components/layout/PageHeader';
import PageContainer from '../components/layout/PageContainer';
import SplitLayout from '../components/layout/SplitLayout';
import Alert from '../components/ui/Alert';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import ChannelBadge, { contactDisplayName } from '../components/ui/ChannelBadge';
import EmptyState from '../components/ui/EmptyState';
import Input from '../components/ui/Input';
import Modal from '../components/ui/Modal';
import Select from '../components/ui/Select';
import Tabs from '../components/ui/Tabs';
import { useWhatsAppContacts, useWhatsAppLists } from '../hooks/useWhatsApp';
import { whatsappAPI } from '../services/api';

const OPT_IN = {
  pending:   { variant: 'warning', label: 'Pending' },
  opted_in:  { variant: 'success', label: 'Opted in' },
  opted_out: { variant: 'danger',  label: 'Opted out' },
};
const OPT_IN_OPTIONS = [
  { value: '', label: 'All statuses' },
  ...Object.entries(OPT_IN).map(([value, o]) => ({ value, label: o.label })),
];
const CHANNEL_TABS = [
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'telegram', label: 'Telegram' },
];

export default function WhatsAppContactsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const channel = searchParams.get('channel') === 'telegram' ? 'telegram' : 'whatsapp';
  const isWhatsApp = channel === 'whatsapp';

  const [search, setSearch] = useState('');
  const [optIn, setOptIn] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [showCreate, setShowCreate] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef(null);

  const params = { channel };
  if (search) params.search = search;
  if (optIn) params.opt_in_status = optIn;
  const { data: contacts, refetch, loading } = useWhatsAppContacts(params);
  const { data: lists, refetch: refetchLists } = useWhatsAppLists();

  function switchChannel(next) {
    setSelected(new Set());
    const sp = new URLSearchParams(searchParams);
    sp.set('channel', next);
    setSearchParams(sp, { replace: true });
  }

  function toggle(id) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  }
  function toggleAll() {
    if (selected.size === contacts.length) setSelected(new Set());
    else setSelected(new Set(contacts.map((c) => c.id)));
  }

  async function importCSV(file) {
    setImporting(true);
    setImportResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await whatsappAPI.contacts.importCSV(fd);
      setImportResult(res.data);
      await refetch();
    } catch (e) {
      setImportResult({ error: e.response?.data?.error || e.message });
    } finally {
      setImporting(false);
    }
  }

  async function bulkOptIn() {
    await whatsappAPI.contacts.bulkOptIn(Array.from(selected));
    setSelected(new Set());
    refetch();
  }
  async function bulkOptOut() {
    await whatsappAPI.contacts.bulkOptOut(Array.from(selected));
    setSelected(new Set());
    refetch();
  }
  async function exportCSV() {
    const res = await whatsappAPI.contacts.exportCSV();
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'whatsapp_contacts.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
  async function deleteContact(id) {
    if (!window.confirm('Delete this contact?')) return;
    await whatsappAPI.contacts.delete(id);
    refetch();
  }

  const table = (
    <div style={{ display: 'grid', gap: 12 }}>
      <Card padding="sm">
        <div className="filter-row">
          <div className="filter-row__grow">
            <Input type="search" aria-label="Search contacts"
              placeholder={isWhatsApp ? 'Search phone, name, email…' : 'Search name, @username, email…'}
              value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select aria-label="Opt-in status" options={OPT_IN_OPTIONS} value={optIn} onChange={setOptIn}
            fullWidth={false} className="filter-row__select" />
          {isWhatsApp && <Button variant="secondary" icon={Download} onClick={exportCSV}>Export</Button>}
        </div>
      </Card>

      {importResult && <ImportResult result={importResult} onDismiss={() => setImportResult(null)} />}
      {importing && <Alert variant="info">Importing…</Alert>}

      {selected.size > 0 && (
        <Card padding="sm">
          <div className="table-badges">
            <span className="table-muted">{selected.size} selected</span>
            <Button variant="secondary" size="sm" icon={CheckSquare} onClick={bulkOptIn}>Opt in</Button>
            <Button variant="secondary" size="sm" icon={XSquare} onClick={bulkOptOut}>Opt out</Button>
            {isWhatsApp && (
              <BulkAddToList lists={lists} ids={Array.from(selected)}
                onDone={() => { setSelected(new Set()); refetch(); refetchLists(); }} />
            )}
          </div>
        </Card>
      )}

      {!loading && contacts.length === 0 ? (
        <EmptyState
          icon={Users}
          title={isWhatsApp ? 'No WhatsApp contacts' : 'No Telegram contacts yet'}
          description={isWhatsApp
            ? 'Import a CSV or add one by hand. People who message your number are added automatically.'
            : 'People appear here after they message your Telegram bot. Telegram bots can only talk to people who wrote to them first, so there is no import.'}
        />
      ) : (
        <Card padding="none" className="data-grid-wrap">
          <table className="data-grid">
            <thead>
              <tr>
                <th className="data-grid__check">
                  <input type="checkbox" aria-label="Select all"
                    checked={contacts.length > 0 && selected.size === contacts.length} onChange={toggleAll} />
                </th>
                <th>Name</th>
                <th>{isWhatsApp ? 'Phone' : 'Username'}</th>
                <th>Email</th>
                <th>Tags</th>
                <th>Status</th>
                {isWhatsApp && <th>24h window</th>}
                <th className="data-grid__check"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr><td colSpan={8} className="table-muted">Loading…</td></tr>
              )}
              {!loading && contacts.map((c) => {
                const opt = OPT_IN[c.opt_in_status] || OPT_IN.pending;
                const name = contactDisplayName(c);
                return (
                  <tr key={c.id}>
                    <td className="data-grid__check">
                      <input type="checkbox" aria-label={`Select ${name}`}
                        checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                    </td>
                    <td>
                      <div className="contact-cell">
                        <ChannelBadge channel={c.channel || channel} showLabel={false} size="sm" />
                        <span className="contact-cell__name">{name}</span>
                      </div>
                    </td>
                    <td>
                      {isWhatsApp
                        ? <code>{c.phone}</code>
                        : (c.username ? `@${c.username}` : <span className="table-muted">—</span>)}
                    </td>
                    <td>{c.email || <span className="table-muted">—</span>}</td>
                    <td>
                      <span className="table-badges">{(c.tags || []).map((t) => <Badge key={t} size="sm">{t}</Badge>)}</span>
                    </td>
                    <td><Badge size="sm" variant={opt.variant}>{opt.label}</Badge></td>
                    {isWhatsApp && (
                      <td>
                        <Badge size="sm" variant={c.within_24h_window ? 'success' : 'default'}>
                          {c.within_24h_window ? 'open' : 'closed'}
                        </Badge>
                      </td>
                    )}
                    <td className="data-grid__check">
                      <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Delete ${name}`}
                        onClick={() => deleteContact(c.id)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );

  return (
    <PageContainer>
      <PageHeader
        title="Contacts"
        subtitle={`${contacts?.length || 0} ${isWhatsApp ? 'WhatsApp' : 'Telegram'} contacts`}
        actions={isWhatsApp ? (
          <>
            <Button variant="secondary" icon={Upload} onClick={() => fileInput.current?.click()}>Import CSV</Button>
            <input ref={fileInput} type="file" accept=".csv,text/csv" hidden aria-hidden="true" tabIndex={-1}
              onChange={(e) => e.target.files?.[0] && importCSV(e.target.files[0])} />
            <Button icon={Plus} onClick={() => setShowCreate(true)}>New contact</Button>
          </>
        ) : null}
      />

      <div style={{ display: 'grid', gap: 16 }}>
        <Tabs
          tabs={CHANNEL_TABS.map((t) => ({ ...t, label: <ChannelBadge channel={t.value} /> }))}
          value={channel}
          onChange={switchChannel}
          variant="underline"
          ariaLabel="Contact channel"
        />
        <div role="tabpanel" aria-label={isWhatsApp ? 'WhatsApp contacts' : 'Telegram contacts'}>
          {isWhatsApp ? (
            <SplitLayout asideWidth={280} aside={<ListsPanel lists={lists} refetch={refetchLists} />}>
              {table}
            </SplitLayout>
          ) : table}
        </div>
      </div>

      <CreateContactModal open={showCreate} onClose={() => setShowCreate(false)}
        onCreated={() => { setShowCreate(false); refetch(); }} />
    </PageContainer>
  );
}

function ImportResult({ result, onDismiss }) {
  if (result.error) {
    return (
      <Alert variant="danger" title="Import failed" onClose={onDismiss}>{result.error}</Alert>
    );
  }
  return (
    <Alert variant="success" onClose={onDismiss}>
      Imported {result.created} created · {result.updated} updated · {result.skipped} skipped
      {result.errors?.length ? ` · ${result.errors.length} errors` : ''}
    </Alert>
  );
}

function ListsPanel({ lists, refetch }) {
  const [name, setName] = useState('');
  async function create() {
    if (!name.trim()) return;
    await whatsappAPI.lists.create({ name });
    setName('');
    refetch();
  }
  return (
    <Card padding="sm">
      <Card.Header title="Lists" action={<Badge size="sm" variant="info">WhatsApp only</Badge>} />
      <div className="filter-row">
        <div className="filter-row__grow">
          <Input aria-label="New list name" placeholder="New list name" value={name}
            onChange={(e) => setName(e.target.value)} />
        </div>
        <Button icon={Plus} aria-label="Create list" onClick={create} />
      </div>
      {(lists || []).length === 0 && <p className="table-muted">No lists yet.</p>}
      <ul className="handoff-list contacts-lists">
        {(lists || []).map((l) => (
          <li key={l.id} className="contacts-lists__row">
            <strong>{l.name}</strong>
            <span className="table-muted">{l.contact_count} contacts</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function BulkAddToList({ lists, ids, onDone }) {
  const options = (lists || []).map((l) => ({ value: String(l.id), label: `${l.name} (${l.contact_count})` }));
  if (options.length === 0) {
    return <Button variant="secondary" size="sm" icon={ListPlus} disabled>Add to list (create one first)</Button>;
  }
  return (
    <Select
      aria-label="Add to list"
      placeholder="Add to list…"
      size="sm"
      options={options}
      value=""
      fullWidth={false}
      className="filter-row__select"
      onChange={async (v) => {
        await whatsappAPI.contacts.addToList(ids, Number(v));
        onDone?.();
      }}
    />
  );
}

function CreateContactModal({ open, onClose, onCreated }) {
  const [form, setForm] = useState({ phone: '', name: '', email: '', opt_in_status: 'pending' });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await whatsappAPI.contacts.create(form);
      setForm({ phone: '', name: '', email: '', opt_in_status: 'pending' });
      setError(null);
      onCreated();
    } catch (e) {
      setError(e.response?.data?.detail || JSON.stringify(e.response?.data) || e.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New WhatsApp contact"
      size="sm"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={saving} onClick={save}>Create</Button>
        </>
      )}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        <Input label="Phone (E.164)" value={form.phone} placeholder="+91XXXXXXXXXX"
          onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <Input label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <Select label="Opt-in" options={OPT_IN_OPTIONS.slice(1)} value={form.opt_in_status}
          onChange={(v) => setForm({ ...form, opt_in_status: v })} />
        {error && <Alert variant="danger">{String(error)}</Alert>}
      </div>
    </Modal>
  );
}
