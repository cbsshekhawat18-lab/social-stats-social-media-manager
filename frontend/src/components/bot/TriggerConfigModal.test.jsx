/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import TriggerConfigModal, { ChannelPicker, selectedChannels } from './TriggerConfigModal';
import { botAPI } from '../../services/api';

jest.mock('../../services/api', () => ({ botAPI: { patch: jest.fn(), publish: jest.fn() } }));
jest.mock('../ui/toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));
jest.mock('./MetaAdsPicker', () => () => <div>ads picker</div>);

function Harness({ initial, onChange }) {
  const [value, setValue] = useState(initial);
  return <ChannelPicker value={value} onChange={(v) => { setValue(v); onChange(v); }} />;
}

describe('selectedChannels', () => {
  it('treats no list as every channel', () => {
    expect(selectedChannels({})).toEqual(['whatsapp', 'telegram']);
    expect(selectedChannels({ channels: [] })).toEqual(['whatsapp', 'telegram']);
    expect(selectedChannels({ channels: ['telegram'] })).toEqual(['telegram']);
    expect(selectedChannels({ channels: ['sms'] })).toEqual(['whatsapp', 'telegram']);
  });
});

describe('ChannelPicker', () => {
  it('limits a flow to one channel and back to all', () => {
    const onChange = jest.fn();
    render(<Harness initial={{ keywords: ['hi'] }} onChange={onChange} />);
    const wa = screen.getByRole('checkbox', { name: 'WhatsApp' });
    const tg = screen.getByRole('checkbox', { name: 'Telegram' });
    expect(wa).toBeChecked();
    expect(tg).toBeChecked();

    fireEvent.click(wa);
    expect(onChange).toHaveBeenLastCalledWith({ keywords: ['hi'], channels: ['telegram'] });
    expect(tg).toBeDisabled();                              // the last channel can't be unticked

    fireEvent.click(wa);
    expect(onChange).toHaveBeenLastCalledWith({ keywords: ['hi'] });
    expect(tg).not.toBeDisabled();
  });
});

describe('TriggerConfigModal', () => {
  const flow = { id: 9, name: 'Welcome', trigger_type: 'keyword', trigger_config: { keywords: ['hi'], match_type: 'exact' } };

  beforeEach(() => jest.clearAllMocks());

  it('saves the chosen channels as trigger_config.channels', async () => {
    botAPI.patch.mockResolvedValue({});
    botAPI.publish.mockResolvedValue({ data: { is_active: true } });
    const onPublished = jest.fn();
    render(<TriggerConfigModal flow={flow} onClose={jest.fn()} onPublished={onPublished} />);

    fireEvent.click(screen.getByRole('checkbox', { name: 'WhatsApp' }));
    fireEvent.click(screen.getByRole('button', { name: /Publish/ }));

    await waitFor(() => expect(onPublished).toHaveBeenCalled());
    expect(botAPI.patch).toHaveBeenCalledWith(9, {
      trigger_type: 'keyword',
      trigger_config: { keywords: ['hi'], match_type: 'exact', channels: ['telegram'] },
    });
  });

  it('shows saved channels and explains CTWA is WhatsApp only', () => {
    render(<TriggerConfigModal flow={{ ...flow, trigger_config: { ...flow.trigger_config, channels: ['whatsapp'] } }} onClose={jest.fn()} />);
    expect(screen.getByRole('checkbox', { name: 'WhatsApp' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Telegram' })).not.toBeChecked();

    fireEvent.click(screen.getByText('Click-to-WhatsApp ad'));
    expect(screen.queryByRole('group', { name: 'Runs on' })).not.toBeInTheDocument();
    expect(screen.getByText(/only reach WhatsApp/)).toBeInTheDocument();
  });
});
