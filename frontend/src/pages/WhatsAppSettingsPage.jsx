/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useEffect, useState } from 'react';
import { Copy, RefreshCw, Trash2 } from 'lucide-react';

import PageHeader from '../components/layout/PageHeader';
import PageContainer from '../components/layout/PageContainer';
import Alert from '../components/ui/Alert';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import Input from '../components/ui/Input';
import { useWhatsAppAccount } from '../hooks/useWhatsApp';
import { whatsappAPI } from '../services/api';

// Shown until /whatsapp/providers/ answers (and if it can't be reached).
const FALLBACK_PROVIDERS = [
  {
    key: 'meta_cloud', label: 'Meta WhatsApp Cloud API',
    description: 'Connect directly to Meta with your own WhatsApp Business app. No third-party provider.',
    credential_label: 'Access token',
    credential_help: 'A permanent System User access token with whatsapp_business_messaging and whatsapp_business_management permissions.',
    needs_app_secret: true, needs_base_url: false, auth_header: 'Authorization', auth_scheme: 'Bearer',
  },
  {
    key: 'pinbot', label: 'Pinbot', description: 'Pinbot Partners API v3.',
    credential_label: 'API key', credential_help: 'The WABA API key from your Pinbot dashboard.',
    needs_app_secret: false, needs_base_url: false, auth_header: 'apikey', auth_scheme: '',
  },
  {
    key: 'custom', label: 'Other provider (Cloud API compatible)',
    description: 'Any provider that exposes the WhatsApp Cloud API format. You provide its base URL and how the API key is sent.',
    credential_label: 'API key / token', credential_help: 'The key your provider gave you. Set the header it expects below.',
    needs_app_secret: false, needs_base_url: true, auth_header: 'Authorization', auth_scheme: 'Bearer',
  },
];

const EMPTY_FORM = {
  provider: 'meta_cloud',
  waba_id: '', phone_number_id: '', phone_number: '', display_name: '',
  api_key: '', app_secret: '',
  api_base_url: '', auth_header: 'Authorization', auth_scheme: 'Bearer',
};

const FIELD_LABELS = {
  provider: 'Provider', api_key: 'API key', app_secret: 'App Secret', api_base_url: 'API base URL',
  auth_header: 'Auth header', auth_scheme: 'Auth scheme', waba_id: 'WABA ID',
  phone_number_id: 'Phone Number ID', phone_number: 'Phone Number', display_name: 'Display Name',
};

// DRF answers {field: [messages]} — turn it into readable lines.
export function describeError(e) {
  const data = e?.response?.data;
  if (!data) return e?.message || 'Something went wrong.';
  if (typeof data === 'string') return data;
  if (data.detail) return String(data.detail);
  const lines = Object.entries(data).map(([field, msgs]) => {
    const text = Array.isArray(msgs) ? msgs.join(' ') : String(msgs);
    return FIELD_LABELS[field] ? `${FIELD_LABELS[field]}: ${text}` : text;
  });
  return lines.join('\n') || 'Something went wrong.';
}

export default function WhatsAppSettingsPage() {
  const { account, refetch } = useWhatsAppAccount();

  const [providers, setProviders] = useState(FALLBACK_PROVIDERS);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState('');
  const [rotating, setRotating] = useState(false);

  useEffect(() => {
    let alive = true;
    whatsappAPI.providers()
      .then((res) => { if (alive && res.data?.providers?.length) setProviders(res.data.providers); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  // Fill the form from the saved account (secrets are never sent back).
  const accountId = account?.id;
  useEffect(() => {
    if (!account) return;
    setForm({
      provider: account.provider || 'pinbot',
      waba_id: account.waba_id || '',
      phone_number_id: account.phone_number_id || '',
      phone_number: account.phone_number || '',
      display_name: account.display_name || '',
      api_key: '', app_secret: '',
      api_base_url: account.api_base_url || '',
      auth_header: account.auth_header || 'Authorization',
      auth_scheme: account.provider === 'custom' ? (account.auth_scheme || '') : 'Bearer',
    });
    // Re-run only when a different or re-saved account arrives, not on every render.
  }, [accountId, account?.updated_at]);   // eslint-disable-line

  const provider = providers.find((p) => p.key === form.provider) || providers[0];
  const isCustom = form.provider === 'custom';
  const providerChanged = !!account && account.provider !== form.provider;
  const urlChanged = !!account && !providerChanged && isCustom
    && form.api_base_url.trim().replace(/\/+$/, '') !== (account.api_base_url || '');
  const mustReenterKey = providerChanged || urlChanged;
  const keepsKey = !!account && account.has_api_key && !mustReenterKey;
  const keepsAppSecret = !!account && account.has_app_secret && !providerChanged;

  const onChange = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  function pickProvider(key) {
    const next = providers.find((p) => p.key === key);
    setForm({
      ...form, provider: key, api_key: '', app_secret: '',
      auth_header: next?.auth_header || 'Authorization',
      auth_scheme: next?.auth_scheme ?? 'Bearer',
    });
    setError(null);
    setTestResult(null);
  }

  async function save() {
    setSaving(true);
    setError(null);
    setTestResult(null);
    try {
      const payload = {
        provider: form.provider,
        waba_id: form.waba_id.trim(),
        phone_number_id: form.phone_number_id.trim(),
        phone_number: form.phone_number.trim(),
        display_name: form.display_name.trim(),
      };
      if (form.api_key) payload.api_key = form.api_key.trim();
      if (form.app_secret) payload.app_secret = form.app_secret.trim();
      if (isCustom) {
        payload.api_base_url = form.api_base_url.trim();
        payload.auth_header = form.auth_header.trim();
        payload.auth_scheme = form.auth_scheme.trim();
      }
      if (account) {
        await whatsappAPI.account.update(account.id, payload);
      } else {
        await whatsappAPI.account.create(payload);
      }
      await refetch();
      setForm((f) => ({ ...f, api_key: '', app_secret: '' }));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    if (!account) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await whatsappAPI.account.testConnection(account.id);
      setTestResult({ ok: res.data.ok, detail: res.data.detail || '' });
    } catch (e) {
      setTestResult({ ok: false, detail: e.response?.data?.detail || e.message });
    } finally {
      setTesting(false);
    }
  }

  async function copy(what, value) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(what);
      setTimeout(() => setCopied(''), 1500);
    } catch {}
  }

  async function rotateToken() {
    if (!account) return;
    if (!window.confirm('Create a new verify token? The current one stops working immediately, so you must update it in your provider\'s webhook settings.')) return;
    setRotating(true);
    try {
      await whatsappAPI.account.rotateWebhookToken(account.id);
      await refetch();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setRotating(false);
    }
  }

  async function disconnect() {
    if (!account) return;
    if (!window.confirm('Disconnect WhatsApp? Your contacts and templates will remain, but no messages can be sent or received until reconnected.')) return;
    await whatsappAPI.account.delete(account.id);
    await refetch();
    setForm(EMPTY_FORM);
    setTestResult(null);
  }

  return (
    <PageContainer width="sm">
      <PageHeader
        title="WhatsApp Settings"
        subtitle="Connect the WhatsApp Business provider you use, with your own credentials"
      />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

        {/* Provider + credentials */}
        <Card>
          <Card.Header
            title="WhatsApp provider"
            action={account ? (
              <Badge variant="success" dot>Connected{account.provider_label ? ` · ${account.provider_label}` : ''}</Badge>
            ) : null}
          />
          <Card.Body style={stack}>
            <div role="radiogroup" aria-label="WhatsApp provider" style={{ display: 'grid', gap: 8 }}>
              {providers.map((p) => {
                const active = p.key === form.provider;
                return (
                  <label key={p.key} style={{ ...providerCard, ...(active ? providerCardActive : null) }}>
                    <input
                      type="radio" name="wa-provider" value={p.key} checked={active}
                      onChange={() => pickProvider(p.key)} style={{ marginTop: 3, accentColor: 'var(--brand-primary)' }}
                    />
                    <span>
                      <span style={{ display: 'block', fontWeight: 600, fontSize: 14, color: 'var(--text-primary)' }}>{p.label}</span>
                      <span style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>{p.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>

            {mustReenterKey && (
              <Alert variant="warning">
                {providerChanged
                  ? `Switching provider: enter the ${provider.credential_label.toLowerCase()} for ${provider.label}. The saved key is never sent to a different provider.`
                  : 'The base URL changed: enter the API key again. The saved key is never sent to a different address.'}
              </Alert>
            )}

            {isCustom && (
              <>
                <Input
                  label="API base URL" value={form.api_base_url} onChange={onChange('api_base_url')}
                  placeholder="https://api.your-provider.com/v1"
                  hint="Must be https. Messages are sent to {base URL}/{phone number ID}/messages."
                />
                <div style={twoCols}>
                  <Input
                    label="Auth header" value={form.auth_header} onChange={onChange('auth_header')}
                    placeholder="Authorization" hint="The header your provider reads the key from."
                  />
                  <Input
                    label="Auth scheme" value={form.auth_scheme} onChange={onChange('auth_scheme')}
                    placeholder="Bearer" hint="Word sent before the key. Leave blank to send the key alone."
                  />
                </div>
              </>
            )}

            <div style={twoCols}>
              <Input label="WABA ID" value={form.waba_id} onChange={onChange('waba_id')} placeholder="e.g. 123456789012345" />
              <Input label="Phone Number ID" value={form.phone_number_id} onChange={onChange('phone_number_id')} placeholder="e.g. 987654321098765" />
              <Input label="Phone Number" value={form.phone_number} onChange={onChange('phone_number')} placeholder="+91XXXXXXXXXX" />
              <Input label="Display Name" value={form.display_name} onChange={onChange('display_name')} placeholder="My Brand" />
            </div>
            <Input
              label={provider.credential_label}
              value={form.api_key}
              onChange={onChange('api_key')}
              placeholder={keepsKey ? 'Leave blank to keep the saved one' : provider.credential_label}
              type="password"
              autoComplete="new-password"
              hint={keepsKey ? 'Saved and encrypted. For security it is never shown again.' : provider.credential_help}
            />
            {(provider.needs_app_secret || isCustom) && (
              <Input
                label={provider.needs_app_secret ? 'App Secret' : 'Webhook signing secret (optional)'}
                value={form.app_secret}
                onChange={onChange('app_secret')}
                placeholder={keepsAppSecret ? 'Leave blank to keep the saved one' : (provider.needs_app_secret ? 'Meta app → App settings → Basic' : 'Only if your provider signs webhooks')}
                type="password"
                autoComplete="new-password"
                hint={provider.needs_app_secret
                  ? 'Used to check the signature on every incoming webhook, so only Meta can deliver messages to this workspace.'
                  : 'If set, incoming webhooks must carry a valid X-Hub-Signature-256 made with this secret.'}
              />
            )}

            {error && <Alert variant="danger">{String(error)}</Alert>}

            <div style={row}>
              <Button onClick={save} loading={saving}>
                {account ? 'Update' : 'Connect'}
              </Button>
              {account && (
                <>
                  <Button
                    variant="secondary" onClick={test} loading={testing} disabled={mustReenterKey}
                    title={mustReenterKey ? 'Save your changes first' : undefined}
                  >
                    Test Connection
                  </Button>
                  <Button variant="danger" icon={Trash2} onClick={disconnect}>Disconnect</Button>
                </>
              )}
            </div>

            {testResult && (
              <Alert variant={testResult.ok ? 'success' : 'danger'}>
                {testResult.ok ? 'Connection OK' : `Failed: ${testResult.detail}`}
              </Alert>
            )}
          </Card.Body>
        </Card>

        {/* Webhook */}
        <Card>
          <Card.Header title="Webhook" />
          <Card.Body style={stack}>
            {!account ? (
              <p style={muted}>
                Connect an account first. You will then get a webhook URL and verify token that belong to this workspace only.
              </p>
            ) : (
              <>
                <p style={muted}>
                  {account.provider === 'meta_cloud'
                    ? 'In your Meta app, open WhatsApp → Configuration, paste the Callback URL and Verify token below, then subscribe to the "messages" field.'
                    : 'Set this URL as the webhook in your provider\'s dashboard.'}
                  {' '}
                  {account.webhook_auth === 'signature'
                    ? 'Each delivery is checked against your App Secret signature.'
                    : (<>Add the header <code style={code}>X-Webhook-Secret</code> with the verify token as its value — deliveries without it are rejected.</>)}
                </p>

                <div style={row}>
                  <Input
                    label="Callback URL" value={account.webhook_url || ''} readOnly
                    style={{ flex: '1 1 260px' }}
                  />
                  <Button variant="secondary" icon={Copy} onClick={() => copy('url', account.webhook_url || '')}>
                    {copied === 'url' ? 'Copied' : 'Copy'}
                  </Button>
                </div>

                <div style={row}>
                  <Input
                    label="Verify token" value={account.webhook_verify_token || ''} readOnly type="password"
                    style={{ flex: '1 1 260px' }}
                  />
                  <Button variant="secondary" icon={Copy} onClick={() => copy('token', account.webhook_verify_token || '')}>
                    {copied === 'token' ? 'Copied' : 'Copy'}
                  </Button>
                  <Button variant="secondary" icon={RefreshCw} onClick={rotateToken} loading={rotating}>
                    New token
                  </Button>
                </div>
              </>
            )}
          </Card.Body>
        </Card>

        {/* Account status */}
        {account && (
          <Card>
            <Card.Header title="Account status" />
            <Card.Body style={stack}>
              <dl style={kvList}>
                <dt style={kvLabel}>Provider</dt><dd style={kvValue}>{account.provider_label || account.provider}</dd>
                <dt style={kvLabel}>Quality rating</dt><dd style={kvValue}>{account.quality_rating}</dd>
                <dt style={kvLabel}>Messaging tier</dt><dd style={kvValue}>{account.messaging_tier}</dd>
                <dt style={kvLabel}>Last synced</dt>
                <dd style={kvValue}>{account.last_synced_at ? new Date(account.last_synced_at).toLocaleString() : 'never'}</dd>
              </dl>
              <div>
                <Button
                  variant="secondary"
                  onClick={async () => { await whatsappAPI.account.syncStatus(account.id); refetch(); }}
                >
                  Sync status
                </Button>
              </div>
            </Card.Body>
          </Card>
        )}
      </div>
    </PageContainer>
  );
}

const stack = { display: 'flex', flexDirection: 'column', gap: 12 };
const row = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' };
const twoCols = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 };
const muted = { margin: 0, color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.55 };
const providerCard = {
  display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px',
  borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)', cursor: 'pointer',
};
const providerCardActive = { borderColor: 'var(--brand-primary)', background: 'var(--brand-primary-soft)' };
const kvList = { display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: 0, fontSize: 13 };
const kvLabel = { color: 'var(--text-secondary)' };
const kvValue = { margin: 0, fontWeight: 600, color: 'var(--text-primary)', textAlign: 'right' };
const code = {
  background: 'var(--surface-sunken)', padding: '1px 6px', borderRadius: 4,
  fontSize: 12, fontFamily: 'var(--font-mono, monospace)',
};
