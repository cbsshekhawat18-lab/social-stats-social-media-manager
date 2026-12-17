/* ============================================================================
 *  Social Stats — Social Media Management & Marketing Platform
 *  Author    : Chandrabhan Shekhawat
 *  Company   : Gigai Kripa Services
 *  Website   : https://gigaikripaservices.com/
 *  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
 *  Released under the MIT License — see LICENSE. Keep this notice.
 * ========================================================================== */
/**
 * ToolCallCard — one AI agent tool call (save a lead, hand off, look up …),
 * shown in the AI Agent test chat (dry run) and in a conversation's timeline.
 *
 * `call` = { tool, input, result, ok, dry_run? } — the payload the backend
 * logs on each `ai_tool` BotConversationStep.
 */
import { Wrench } from 'lucide-react';

import Badge from '../../components/ui/Badge';
import Card from '../../components/ui/Card';

const DRY_RUN_VERB = {
  capture_lead: 'Would save a lead',
  update_contact: 'Would update the contact',
  handoff_to_human: 'Would hand off to your team',
  search_knowledge: 'Searched the knowledge base',
  lookup: 'Would call a lookup',
};
const LIVE_VERB = {
  capture_lead: 'Saved a lead',
  update_contact: 'Updated the contact',
  handoff_to_human: 'Handed off to your team',
  search_knowledge: 'Searched the knowledge base',
  lookup: 'Called a lookup',
};

export default function ToolCallCard({ call }) {
  const ok = call.ok !== false;
  const verbs = call.dry_run ? DRY_RUN_VERB : LIVE_VERB;
  const details = call.result?.fields || call.result?.changes || call.result?.passages || call.result?.url
    || call.result?.error || call.input;
  let status = 'done';
  if (!ok) status = 'failed';
  else if (call.dry_run) status = 'dry run';
  return (
    <Card padding="sm" className="ai-agent-tool">
      <div className="ai-agent-tool__head">
        <Wrench size={14} aria-hidden="true" />
        <strong>{verbs[call.tool] || call.tool}</strong>
        <Badge size="sm" variant={ok ? 'info' : 'danger'}>{status}</Badge>
      </div>
      {details && (
        <pre className="ai-agent-tool__body">
          {typeof details === 'string' ? details : JSON.stringify(details, null, 2)}
        </pre>
      )}
    </Card>
  );
}
