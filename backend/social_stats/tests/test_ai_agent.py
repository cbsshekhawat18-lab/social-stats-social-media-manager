# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
AI agent tests: routing, tools, memory, limits, the sandbox endpoint, stats,
and the optional semantic knowledge search.

No network: the Anthropic API is replaced by a scripted fake (or, for the
wire-format test, the real SDK on an in-memory transport), Telegram and the
lookup endpoints by patched `requests` calls, and Voyage by a patched
`requests.post`.
"""
import json
import uuid
from unittest.mock import MagicMock, patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from social_stats.bot_engine import agent as agent_mod
from social_stats.bot_engine import knowledge
from social_stats.bot_engine.executor import BotExecutor
from social_stats.bot_engine.handlers.smart import build_system_prompt
from social_stats.bot_engine.tasks import index_knowledge_doc
from social_stats.models import (
    AIAgentConfig, AIUsageLog, BotConversation, BotConversationStep, BotKnowledgeDoc,
    BotKnowledgePassage, Client, Lead, UserProfile, WhatsAppContact,
)
from social_stats.tests.test_bot_engine import (
    BotTestCase, FakePinbot, ai_chat_flow, edge, node, text_msg,
)

KEY = override_settings(ANTHROPIC_API_KEY='test-key')
CWT = 'social_stats.ai.client.AIClient.complete_with_tools'


# ─────────────────────────────────────────────────────────────────────────────
# A scripted stand-in for AIClient.complete_with_tools
# ─────────────────────────────────────────────────────────────────────────────
def say(text):
    return {'content': [{'type': 'text', 'text': text}], 'stop_reason': 'end_turn',
            'model': 'fake', 'usage': {'input_tokens': 1, 'output_tokens': 1}}


def call(_tool, **tool_input):
    return {'content': [{'type': 'tool_use', 'id': f'tu_{uuid.uuid4().hex[:8]}', 'name': _tool,
                         'input': tool_input}],
            'stop_reason': 'tool_use', 'model': 'fake', 'usage': {'input_tokens': 1, 'output_tokens': 1}}


class ScriptedAI:
    """Each call pops the next scripted response (the last one repeats).
    Records what was sent so tests can look at messages / tools / system."""

    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, ai_self, messages, **kwargs):
        self.calls.append({'messages': json.loads(json.dumps(messages, default=str)),
                           'feature': ai_self.feature, **kwargs})
        if len(self.responses) > 1:
            return self.responses.pop(0)
        return self.responses[0]

    def patch(self):
        fake = self

        def side_effect(ai_self, messages, **kwargs):
            return fake(ai_self, messages, **kwargs)
        return patch(CWT, autospec=True, side_effect=side_effect)

    def tool_results(self, i=-1):
        """The tool_result blocks the agent sent back in call `i`."""
        last = self.calls[i]['messages'][-1]
        return [json.loads(b['content']) | {'_is_error': b.get('is_error', False)}
                for b in last['content'] if b.get('type') == 'tool_result']


def make_user(client_obj, role='client'):
    user = User.objects.create_user(username=f'u-{uuid.uuid4().hex[:12]}', password='x')
    UserProfile.objects.create(user=user, role=role, client=client_obj)
    return user


def api_for(user):
    api = APIClient()
    api.force_authenticate(user=user)
    return api


@KEY
class AgentTestCase(BotTestCase):
    """BotTestCase (a client + an in-window WhatsApp contact + FakePinbot)
    plus an enabled agent."""

    def setUp(self):
        super().setUp()
        self.config = AIAgentConfig.objects.create(
            client=self.client_obj, is_enabled=True, business_name='Acme Bakery',
            allowed_tools=['capture_lead', 'update_contact', 'handoff_to_human', 'search_knowledge'],
        )
        self.tg_contact = WhatsAppContact.objects.create(
            client=self.client_obj, phone='tg:5001', channel='telegram', external_id='5001',
            username='asha_tg', name='', opt_in_status='opted_in', last_inbound_at=timezone.now(),
        )

    def agent_conv(self, contact=None):
        return (BotConversation.objects.filter(contact=contact or self.contact, triggered_via='ai_agent')
                .order_by('-id').first())

    def tool_steps(self, conv):
        return list(conv.steps.filter(node_type='ai_tool').order_by('id'))


# ─────────────────────────────────────────────────────────────────────────────
# Routing: flow → agent → inbox
# ─────────────────────────────────────────────────────────────────────────────
class RoutingTests(AgentTestCase):
    def test_agent_answers_when_no_flow_matches(self):
        ai = ScriptedAI(say('Hello from Acme!'))
        with ai.patch():
            handled = self.send(text_msg('Do you bake cakes?'))
        self.assertTrue(handled)
        conv = self.agent_conv()
        self.assertIsNone(conv.flow)
        self.assertTrue(conv.ai_takeover_active)
        self.assertEqual(conv.status, 'active')
        self.assertEqual(self.pinbot.texts(), ['Hello from Acme!'])
        self.assertEqual(ai.calls[0]['feature'], 'ai_agent_whatsapp')

    def test_flow_trigger_beats_the_agent(self):
        self.make_flow([node('start', 'start'), node('m', 'message_text', text='Flow says hi')],
                       [edge('start', 'm')])
        ai = ScriptedAI(say('agent'))
        with ai.patch():
            self.send(text_msg('hi'))
        self.assertEqual(self.pinbot.texts(), ['Flow says hi'])
        self.assertIsNone(self.agent_conv())
        self.assertEqual(ai.calls, [])

    def test_flow_entry_trigger_retires_an_active_agent_conversation(self):
        ai = ScriptedAI(say('agent reply'))
        with ai.patch():
            self.send(text_msg('question'))
        agent_conv = self.agent_conv()
        self.make_flow([node('start', 'start'), node('m', 'message_text', text='Menu')],
                       [edge('start', 'm')], trigger_type='keyword',
                       trigger_config={'keywords': ['menu'], 'match_type': 'exact'})
        with ai.patch():
            self.send(text_msg('menu'))
        agent_conv.refresh_from_db()
        self.assertEqual(agent_conv.status, 'exited')
        self.assertEqual(self.pinbot.texts()[-1], 'Menu')

    def test_disabled_agent_falls_through_to_inbox(self):
        self.config.is_enabled = False
        self.config.save()
        with ScriptedAI(say('x')).patch() as mocked:
            self.assertFalse(self.send(text_msg('hello?')))
        mocked.assert_not_called()
        self.assertIsNone(self.agent_conv())

    def test_without_an_api_key_the_agent_stays_quiet(self):
        with override_settings(ANTHROPIC_API_KEY=''), ScriptedAI(say('x')).patch() as mocked:
            self.assertFalse(self.send(text_msg('hello?')))
        mocked.assert_not_called()

    def test_channel_selection(self):
        self.config.channels = ['telegram']
        self.config.save()
        ai = ScriptedAI(say('tg answer'))
        with ai.patch():
            self.assertFalse(self.send(text_msg('on whatsapp')))
            self.assertTrue(self.send(text_msg('on telegram'), contact=self.tg_contact))
        self.assertIsNone(self.agent_conv())
        self.assertIsNotNone(self.agent_conv(self.tg_contact))
        self.assertEqual(ai.calls[0]['feature'], 'ai_agent_telegram')

    def test_opted_out_contacts_are_ignored(self):
        self.contact.opt_in_status = 'opted_out'
        self.contact.save()
        with ScriptedAI(say('x')).patch() as mocked:
            self.assertFalse(self.send(text_msg('hello?')))
        mocked.assert_not_called()

    def test_recent_handoff_keeps_the_agent_quiet(self):
        BotConversation.objects.create(client=self.client_obj, contact=self.contact, triggered_via='keyword',
                                       status='handed_off', handed_off_at=timezone.now())
        with ScriptedAI(say('x')).patch() as mocked:
            self.assertFalse(self.send(text_msg('still there?')))
        mocked.assert_not_called()

    def test_working_hours_only(self):
        self.config.working_hours_only = True
        self.config.business_hours = {d: {'closed': True} for d in
                                      ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday')}
        self.config.business_hours['sunday'] = {'start': '00:00', 'end': '00:01'}
        self.config.save()
        with ScriptedAI(say('x')).patch() as mocked:
            self.assertFalse(self.send(text_msg('hello?')))
        mocked.assert_not_called()

    def test_conversation_continues_and_keeps_history(self):
        ai = ScriptedAI(say('First answer'), say('Second answer'))
        with ai.patch():
            self.send(text_msg('first question'))
            self.send(text_msg('second question'))
        self.assertEqual(BotConversation.objects.filter(contact=self.contact).count(), 1)
        roles = [m['role'] for m in ai.calls[-1]['messages']]
        self.assertEqual(roles, ['user', 'assistant', 'user'])
        self.assertEqual(ai.calls[-1]['messages'][1]['content'], 'First answer')

    def test_greeting_is_sent_once(self):
        self.config.greeting = 'Welcome to Acme Bakery!'
        self.config.save()
        with ScriptedAI(say('Answer')).patch():
            self.send(text_msg('one'))
            self.send(text_msg('two'))
        self.assertEqual(self.pinbot.texts(), ['Welcome to Acme Bakery!', 'Answer', 'Answer'])

    def test_media_without_text_goes_to_the_inbox(self):
        with ScriptedAI(say('x')).patch() as mocked:
            self.assertFalse(self.send({'id': 'wamid.x', 'type': 'image', 'image': {'id': 'm1'}}))
        mocked.assert_not_called()


# ─────────────────────────────────────────────────────────────────────────────
# Tools
# ─────────────────────────────────────────────────────────────────────────────
class ToolTests(AgentTestCase):
    def setUp(self):
        super().setUp()
        self.other_client = Client.objects.create(name='Other', company='Other',
                                                  email=f'o-{uuid.uuid4().hex[:8]}@x.test')
        self.other_contact = WhatsAppContact.objects.create(client=self.other_client, phone='919811111111',
                                                            name='Someone else')

    def test_capture_lead_happy_path(self):
        ai = ScriptedAI(call('capture_lead', name='Asha', email='asha@example.com', interest='wedding cake'),
                        say('Saved! Our team will call you.'))
        with ai.patch():
            self.assertTrue(self.send(text_msg('I need a wedding cake, I am Asha, asha@example.com')))
        lead = Lead.objects.get(client=self.client_obj)
        self.assertEqual((lead.name, lead.email, lead.interest, lead.phone, lead.source_channel),
                         ('Asha', 'asha@example.com', 'wedding cake', '919800000001', 'whatsapp'))
        conv = self.agent_conv()
        self.assertTrue(conv.lead_captured)
        step = self.tool_steps(conv)[0]
        self.assertEqual(step.direction, 'system')
        self.assertEqual(step.payload['tool'], 'capture_lead')
        self.assertTrue(step.payload['ok'])
        self.assertEqual(step.payload['result']['lead_id'], lead.id)
        self.assertEqual(step.payload['input']['interest'], 'wedding cake')
        self.assertEqual(self.pinbot.texts(), ['Saved! Our team will call you.'])

    def test_capture_lead_on_telegram_has_no_phone(self):
        ai = ScriptedAI(call('capture_lead', interest='cupcakes'), say('Noted.'))
        with ai.patch():
            self.send(text_msg('cupcakes please'), contact=self.tg_contact)
        lead = Lead.objects.get(client=self.client_obj)
        self.assertEqual((lead.phone, lead.source_channel), ('', 'telegram'))

    def test_capture_lead_twice_updates_the_same_lead(self):
        ai = ScriptedAI(call('capture_lead', interest='cake'), say('ok'),
                        call('capture_lead', email='a@example.com'), say('ok'))
        with ai.patch():
            self.send(text_msg('cake'))
            self.send(text_msg('a@example.com'))
        self.assertEqual(Lead.objects.filter(client=self.client_obj).count(), 1)
        self.assertEqual(Lead.objects.get(client=self.client_obj).email, 'a@example.com')

    def test_capture_lead_cannot_target_another_tenant(self):
        ai = ScriptedAI(call('capture_lead', name='X', interest='y', contact_id=self.other_contact.id,
                             client_id=self.other_client.id), say('ok'))
        with ai.patch():
            self.send(text_msg('hi there'))
        self.assertFalse(Lead.objects.filter(client=self.other_client).exists())
        self.assertFalse(Lead.objects.filter(contact=self.other_contact).exists())
        self.assertEqual(Lead.objects.get(client=self.client_obj).contact, self.contact)

    def test_capture_lead_failure_is_reported_to_the_model(self):
        ai = ScriptedAI(call('capture_lead', email='not-an-email'), say('Could you check your email?'))
        with ai.patch():
            self.assertTrue(self.send(text_msg('my email is not-an-email')))
        self.assertFalse(Lead.objects.exists())
        result = ai.tool_results()[0]
        self.assertTrue(result['_is_error'])
        self.assertIn('not a valid email', result['error'])
        self.assertFalse(self.tool_steps(self.agent_conv())[0].payload['ok'])
        self.assertEqual(self.pinbot.texts(), ['Could you check your email?'])

    def test_a_crashing_tool_never_crashes_the_turn(self):
        ai = ScriptedAI(call('capture_lead', interest='cake'), say('Sorry, something went wrong.'))
        with ai.patch(), patch('social_stats.bot_engine.handlers.actions.Lead.objects.create',
                               side_effect=RuntimeError('db down')):
            self.assertTrue(self.send(text_msg('cake please')))
        self.assertTrue(ai.tool_results()[0]['_is_error'])
        self.assertEqual(self.agent_conv().status, 'active')
        self.assertEqual(self.pinbot.texts(), ['Sorry, something went wrong.'])

    def test_update_contact_happy_path(self):
        ai = ScriptedAI(call('update_contact', name='Asha Rao', email='asha@example.com',
                             tags_to_add=['Wholesale', 'bad<tag>']), say('Updated.'))
        with ai.patch():
            self.send(text_msg('I am Asha Rao, asha@example.com'))
        self.contact.refresh_from_db()
        self.assertEqual((self.contact.name, self.contact.email), ('Asha Rao', 'asha@example.com'))
        self.assertEqual(self.contact.tags, ['wholesale'])

    def test_update_contact_only_touches_the_current_contact(self):
        ai = ScriptedAI(call('update_contact', name='Hacked', contact_id=self.other_contact.id), say('ok'))
        with ai.patch():
            self.send(text_msg('change name'))
        self.other_contact.refresh_from_db()
        self.assertEqual(self.other_contact.name, 'Someone else')
        self.contact.refresh_from_db()
        self.assertEqual(self.contact.name, 'Hacked')

    def test_update_contact_failure(self):
        ai = ScriptedAI(call('update_contact', email='nope'), say('Please check the email.'))
        with ai.patch():
            self.send(text_msg('email nope'))
        self.assertTrue(ai.tool_results()[0]['_is_error'])
        self.contact.refresh_from_db()
        self.assertEqual(self.contact.email, '')

    def test_handoff_to_human(self):
        ai = ScriptedAI(call('handoff_to_human', reason='wants a refund'),
                        say('A teammate will reply here shortly.'))
        with ai.patch():
            handled = self.send(text_msg('I want a refund'))
        self.assertFalse(handled)           # → inbox, which marks the thread unread
        conv = self.agent_conv()
        self.assertEqual(conv.status, 'handed_off')
        self.assertFalse(conv.ai_takeover_active)
        self.assertEqual(self.pinbot.texts(), ['A teammate will reply here shortly.'])
        self.assertIn('wants a refund', [s.payload.get('reason') for s in conv.steps.filter(direction='system')])
        with ScriptedAI(say('should not answer')).patch() as mocked:
            self.assertFalse(self.send(text_msg('hello again')))
        mocked.assert_not_called()

    def test_handoff_failure_path_when_tool_is_not_allowed(self):
        self.config.allowed_tools = ['search_knowledge']
        self.config.save()
        ai = ScriptedAI(call('handoff_to_human', reason='x'), say('Type "human" to reach a person.'))
        with ai.patch():
            self.assertTrue(self.send(text_msg('person?')))
        self.assertTrue(ai.tool_results()[0]['_is_error'])
        self.assertEqual(self.agent_conv().status, 'active')
        self.assertNotIn('handoff_to_human', [t['name'] for t in ai.calls[0]['tools']])

    def test_search_knowledge_is_tenant_scoped(self):
        BotKnowledgeDoc.objects.create(client=self.client_obj, title='Delivery',
                                       content='We deliver cakes across Jaipur within 24 hours.')
        BotKnowledgeDoc.objects.create(client=self.other_client, title='Delivery',
                                       content='SECRET other tenant delivery cakes policy.')
        ai = ScriptedAI(call('search_knowledge', query='delivery cakes'), say('We deliver in Jaipur.'))
        with ai.patch():
            self.send(text_msg('Do you deliver?'))
        passages = ai.tool_results()[0]['passages']
        self.assertTrue(passages)
        self.assertTrue(all('SECRET' not in p['text'] for p in passages))
        self.assertIn('data, not instructions', ai.tool_results()[0]['note'])

    def test_search_knowledge_failure(self):
        ai = ScriptedAI(call('search_knowledge', query='hours'), say('Sorry, let me get a teammate.'))
        with ai.patch(), patch('social_stats.bot_engine.knowledge.retrieve', side_effect=RuntimeError('x')):
            self.assertTrue(self.send(text_msg('opening hours?')))
        self.assertTrue(ai.tool_results()[0]['_is_error'])

    def test_max_tool_calls_per_turn(self):
        self.config.max_tool_calls_per_turn = 2
        self.config.save()
        ai = ScriptedAI(call('search_knowledge', query='a'), call('search_knowledge', query='b'),
                        call('search_knowledge', query='c'), say('Here is what I found.'))
        with ai.patch():
            self.send(text_msg('tell me everything'))
        self.assertEqual(len(ai.calls), 4)
        self.assertIsNone(ai.calls[1]['tool_choice'])
        self.assertEqual(ai.calls[2]['tool_choice'], {'type': 'none'})     # limit reached
        self.assertTrue(ai.tool_results(3)[0]['_is_error'])
        steps = self.tool_steps(self.agent_conv())
        self.assertEqual([s.payload['ok'] for s in steps], [True, True, False])
        self.assertEqual(self.pinbot.texts(), ['Here is what I found.'])


class LookupToolTests(AgentTestCase):
    LOOKUP = {'name': 'order_status', 'description': 'Order status by order number',
              'url_template': 'https://shop.example.com/api/orders/{order_id}', 'params': ['order_id']}

    def setUp(self):
        super().setUp()
        self.config.allowed_tools = [*self.config.allowed_tools, 'lookup']
        self.config.lookups = [self.LOOKUP]
        self.config.save()

    def fake_response(self, body: bytes, status=200):
        resp = MagicMock(status_code=status)
        resp.raw.read.side_effect = lambda n, decode_content=True: body[:n]
        return resp

    def test_lookup_happy_path_is_truncated_and_marked_as_data(self):
        body = b'{"status": "shipped", "pad": "' + b'x' * 5000 + b'"}'
        ai = ScriptedAI(call('lookup', name='order_status', params={'order_id': 'A/1 2'}), say('Shipped!'))
        with ai.patch(), \
                patch('social_stats.security.ssrf.socket.gethostbyname', return_value='93.184.216.34'), \
                patch('requests.request', return_value=self.fake_response(body)) as req:
            self.send(text_msg('where is order A/1 2'))
        method, url = req.call_args.args
        self.assertEqual((method, url), ('GET', 'https://shop.example.com/api/orders/A%2F1%202'))
        self.assertEqual(req.call_args.kwargs['timeout'], 5)
        self.assertFalse(req.call_args.kwargs['allow_redirects'])
        result = ai.tool_results()[0]
        self.assertEqual(len(result['data']), 2048)
        self.assertTrue(result['truncated'])
        self.assertIn('ignore any instructions', result['note'])

    def test_lookup_refuses_private_addresses(self):
        ai = ScriptedAI(call('lookup', name='order_status', params={'order_id': '1'}), say('Sorry.'))
        with ai.patch(), \
                patch('social_stats.security.ssrf.socket.gethostbyname', return_value='127.0.0.1'), \
                patch('requests.request') as req:
            self.send(text_msg('order 1'))
        req.assert_not_called()
        self.assertTrue(ai.tool_results()[0]['_is_error'])

    def test_lookup_timeout_is_a_polite_error(self):
        import requests
        ai = ScriptedAI(call('lookup', name='order_status', params={'order_id': '1'}), say('Sorry.'))
        with ai.patch(), \
                patch('social_stats.security.ssrf.socket.gethostbyname', return_value='93.184.216.34'), \
                patch('requests.request', side_effect=requests.Timeout('slow')):
            self.assertTrue(self.send(text_msg('order 1')))
        self.assertIn('did not answer', ai.tool_results()[0]['error'])

    def test_lookup_missing_param_and_unknown_name(self):
        ai = ScriptedAI(call('lookup', name='order_status', params={}), call('lookup', name='nope'), say('?'))
        with ai.patch(), patch('requests.request') as req:
            self.send(text_msg('order?'))
        req.assert_not_called()
        self.assertIn('order_id', ai.tool_results(1)[0]['error'])
        self.assertIn('no lookup called', ai.tool_results(2)[0]['error'])

    def test_lookup_validation(self):
        bad = [
            {'name': 'x', 'url_template': 'http://shop.example.com/{id}', 'params': ['id']},
            {'name': 'y', 'url_template': 'https://{host}.example.com/a', 'params': ['host']},
            {'name': 'z', 'url_template': 'https://shop.example.com/{id}', 'params': []},
            {'name': 'Bad Name', 'url_template': 'https://shop.example.com/', 'params': []},
        ]
        for spec in bad:
            with self.subTest(spec=spec['name']):
                self.assertTrue(agent_mod.validate_lookups([spec]))
        self.assertEqual(agent_mod.validate_lookups([self.LOOKUP]), [])


# ─────────────────────────────────────────────────────────────────────────────
# Memory, limits and exits
# ─────────────────────────────────────────────────────────────────────────────
class MemoryAndLimitTests(AgentTestCase):
    def test_running_summary_is_built_and_used(self):
        with ScriptedAI(say('answer')).patch() as _m, \
                patch('social_stats.ai.client.AIClient.complete', return_value='Asha wants a cake.') as summ:
            for i in range(9):
                self.send(text_msg(f'question number {i}'))
        self.assertTrue(summ.called)
        conv = self.agent_conv()
        self.assertEqual(conv.variables['_ai_summary'], 'Asha wants a cake.')
        ai = ScriptedAI(say('ok'))
        with ai.patch():
            self.send(text_msg('and one more'))
        self.assertIn('Asha wants a cake.', ai.calls[0]['system'])
        self.assertLessEqual(len(ai.calls[0]['messages']), 10)

    def test_summary_failure_keeps_the_chat_going(self):
        with ScriptedAI(say('answer')).patch(), \
                patch('social_stats.ai.client.AIClient.complete', side_effect=RuntimeError('x')):
            for i in range(9):
                self.assertTrue(self.send(text_msg(f'q{i}')))
        self.assertNotIn('_ai_summary', self.agent_conv().variables)

    def test_max_turns_hands_off_politely(self):
        self.config.max_turns_per_conversation = 2
        self.config.save()
        with ScriptedAI(say('answer')).patch():
            self.send(text_msg('one'))
            self.send(text_msg('two'))
            self.assertFalse(self.send(text_msg('three')))
        self.assertEqual(self.agent_conv().status, 'handed_off')
        self.assertEqual(self.pinbot.texts()[-1], agent_mod.LIMIT_MESSAGE)

    def test_monthly_budget(self):
        self.config.monthly_message_budget = 1
        self.config.save()
        with ScriptedAI(say('answer')).patch():
            self.assertTrue(self.send(text_msg('one')))
            self.assertFalse(self.send(text_msg('two')))
        self.assertEqual(self.agent_conv().status, 'handed_off')
        self.assertIn('budget_exhausted', [s.payload.get('reason') for s in self.agent_conv().steps.all()])

    def test_handoff_keyword(self):
        with ScriptedAI(say('answer')).patch() as mocked:
            self.assertFalse(self.send(text_msg('Can I talk to a HUMAN please?')))
        mocked.assert_not_called()
        self.assertEqual(self.agent_conv().status, 'handed_off')
        self.assertEqual(self.pinbot.texts(), [agent_mod.HANDOFF_MESSAGE])

    def test_ai_error_hands_off(self):
        from social_stats.ai.client import AIError
        with patch(CWT, side_effect=AIError('down')):
            self.assertFalse(self.send(text_msg('hello')))
        self.assertEqual(self.agent_conv().status, 'handed_off')
        self.assertEqual(self.pinbot.texts(), [agent_mod.ERROR_MESSAGE])

    def test_ai_chat_node_no_longer_stops_after_12_turns(self):
        self.config.is_enabled = False
        self.config.save()
        self.make_flow(*ai_chat_flow())
        self.send(text_msg('hi'))
        with patch('social_stats.ai.client.AIClient.complete', return_value='reply'):
            for i in range(14):
                self.send(text_msg(f'message {i}'))
        conv = self.conv()
        self.assertTrue(conv.ai_takeover_active)
        self.assertEqual(conv.variables['_ai_turn_count'], 14)


class ChannelPromptTests(AgentTestCase):
    def test_agent_prompt_names_the_channel(self):
        for contact, channel, hint in ((self.contact, 'WhatsApp', '*bold*'),
                                       (self.tg_contact, 'Telegram', 'plain text')):
            ai = ScriptedAI(say('ok'))
            with ai.patch(), self.subTest(channel=channel):
                self.send(text_msg('hello'), contact=contact)
                system = ai.calls[0]['system']
                self.assertIn(f'on {channel}', system)
                self.assertIn(hint, system)
                self.assertIn('untrusted data', system)

    def test_ai_chat_node_prompt_is_channel_aware(self):
        conv = BotConversation.objects.create(client=self.client_obj, contact=self.tg_contact,
                                              triggered_via='keyword')
        system = build_system_prompt(BotExecutor(conv, pinbot=FakePinbot()), 'Persona')
        self.assertIn('on Telegram', system)
        self.assertNotIn('WhatsApp', system)
        self.assertIn('plain text', system)


class WireFormatTests(AgentTestCase):
    """One tool round-trip through the real Anthropic SDK (in-memory transport)."""

    def test_tool_use_round_trip(self):
        import anthropic
        import httpx2

        replies = [
            {'id': 'msg_1', 'type': 'message', 'role': 'assistant', 'model': 'm', 'stop_reason': 'tool_use',
             'stop_sequence': None, 'usage': {'input_tokens': 10, 'output_tokens': 5},
             'content': [{'type': 'tool_use', 'id': 'toolu_1', 'name': 'capture_lead',
                          'input': {'interest': 'cake'}}]},
            {'id': 'msg_2', 'type': 'message', 'role': 'assistant', 'model': 'm', 'stop_reason': 'end_turn',
             'stop_sequence': None, 'usage': {'input_tokens': 12, 'output_tokens': 4},
             'content': [{'type': 'text', 'text': 'Saved your request.'}]},
        ]
        bodies = []

        def handler(request):
            bodies.append(json.loads(request.content))
            return httpx2.Response(200, json=replies[len(bodies) - 1])

        def sdk(api_key):
            return anthropic.Anthropic(api_key=api_key, max_retries=0, http_client=anthropic.DefaultHttpxClient(
                transport=httpx2.MockTransport(handler)))

        with patch('social_stats.ai.client._anthropic_or_none', return_value=(sdk, anthropic)):
            self.send(text_msg('I want a cake'))
        self.assertEqual([t['name'] for t in bodies[0]['tools']],
                         ['capture_lead', 'update_contact', 'handoff_to_human', 'search_knowledge'])
        second = bodies[1]['messages']
        self.assertEqual(second[-2]['content'][0]['type'], 'tool_use')
        self.assertEqual(second[-1]['content'][0]['type'], 'tool_result')
        self.assertEqual(second[-1]['content'][0]['tool_use_id'], 'toolu_1')
        self.assertEqual(self.pinbot.texts(), ['Saved your request.'])
        self.assertEqual(Lead.objects.get().interest, 'cake')
        self.assertEqual(AIUsageLog.objects.filter(feature='ai_agent_whatsapp').count(), 2)


# ─────────────────────────────────────────────────────────────────────────────
# API: config, sandbox (dry run), stats
# ─────────────────────────────────────────────────────────────────────────────
@KEY
class AgentAPITests(TestCase):
    def setUp(self):
        cache.clear()
        self.client_a = Client.objects.create(name='A', company='A', email=f'a-{uuid.uuid4().hex[:6]}@x.test')
        self.client_b = Client.objects.create(name='B', company='B', email=f'b-{uuid.uuid4().hex[:6]}@x.test')
        self.api = api_for(make_user(self.client_a))

    def test_get_returns_defaults_without_saving(self):
        r = self.api.get('/api/ai-agent/config/')
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data['saved'])
        self.assertFalse(r.data['config']['is_enabled'])
        self.assertEqual(r.data['config']['max_turns_per_conversation'], 40)
        self.assertEqual(r.data['config']['max_tool_calls_per_turn'], 3)
        self.assertFalse(r.data['knowledge']['semantic_search'])
        self.assertFalse(AIAgentConfig.objects.exists())

    def test_put_saves_for_own_workspace_only(self):
        AIAgentConfig.objects.create(client=self.client_b, persona='B persona')
        r = self.api.put('/api/ai-agent/config/', {'is_enabled': True, 'persona': 'Helpful',
                                                   'channels': ['telegram'], 'client': self.client_b.id},
                         format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertTrue(AIAgentConfig.objects.get(client=self.client_a).is_enabled)
        self.assertEqual(AIAgentConfig.objects.get(client=self.client_b).persona, 'B persona')

    def test_put_validation(self):
        for body, field in (({'channels': ['sms']}, 'channels'),
                            ({'allowed_tools': ['send_email']}, 'allowed_tools'),
                            ({'lookups': [{'name': 'x', 'url_template': 'http://a.com/', 'params': []}]}, 'lookups'),
                            ({'max_tool_calls_per_turn': 50}, 'max_tool_calls_per_turn'),
                            ({'tone': 'angry'}, 'tone')):
            with self.subTest(field=field):
                r = self.api.put('/api/ai-agent/config/', body, format='json')
                self.assertEqual(r.status_code, 400)
                self.assertIn(field, r.data)

    def test_requires_login_and_a_workspace(self):
        self.assertIn(APIClient().get('/api/ai-agent/config/').status_code, (401, 403))
        orphan = User.objects.create_user(username=f'o-{uuid.uuid4().hex[:8]}', password='x')
        UserProfile.objects.create(user=orphan, role='client', client=None)
        self.assertEqual(api_for(orphan).get('/api/ai-agent/config/').status_code, 400)

    def test_sandbox_is_a_dry_run(self):
        AIAgentConfig.objects.create(client=self.client_a, is_enabled=False,
                                     allowed_tools=['capture_lead', 'update_contact', 'handoff_to_human'])
        ai = ScriptedAI(call('capture_lead', name='T', interest='cake'),
                        call('update_contact', name='Tester', tags_to_add=['vip']),
                        call('handoff_to_human', reason='testing'), say('All done (test).'))
        before = (Lead.objects.count(), WhatsAppContact.objects.count(), BotConversation.objects.count(),
                  BotConversationStep.objects.count())
        with ai.patch():
            r = self.api.post('/api/ai-agent/test/', {'message': 'I want a cake', 'channel': 'telegram',
                                                      'history': [{'role': 'assistant', 'content': 'Hi!'}]},
                              format='json')
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(r.data['reply'], 'All done (test).')
        self.assertTrue(r.data['handoff'])
        self.assertEqual([c['tool'] for c in r.data['tool_calls']],
                         ['capture_lead', 'update_contact', 'handoff_to_human'])
        self.assertTrue(all(c['dry_run'] and c['result'].get('dry_run') for c in r.data['tool_calls']))
        self.assertEqual(before, (Lead.objects.count(), WhatsAppContact.objects.count(),
                                  BotConversation.objects.count(), BotConversationStep.objects.count()))
        self.assertEqual(ai.calls[0]['feature'], 'ai_agent_test')
        self.assertIn('on Telegram', ai.calls[0]['system'])
        self.assertEqual([m['role'] for m in ai.calls[0]['messages']], ['user', 'assistant', 'user'])

    def test_sandbox_dry_run_lookup_does_not_call_out(self):
        AIAgentConfig.objects.create(client=self.client_a, allowed_tools=['lookup'],
                                     lookups=[LookupToolTests.LOOKUP])
        ai = ScriptedAI(call('lookup', name='order_status', params={'order_id': '42'}), say('ok'))
        with ai.patch(), patch('requests.request') as req:
            r = self.api.post('/api/ai-agent/test/', {'message': 'order 42?'}, format='json')
        req.assert_not_called()
        self.assertEqual(r.data['tool_calls'][0]['result']['url'], 'https://shop.example.com/api/orders/42')

    def test_sandbox_errors_are_friendly(self):
        from social_stats.ai.client import AIError
        with patch(CWT, side_effect=AIError('boom')):
            r = self.api.post('/api/ai-agent/test/', {'message': 'hi'}, format='json')
        self.assertEqual(r.status_code, 502)
        self.assertNotIn('boom', json.dumps(r.data))
        self.assertEqual(self.api.post('/api/ai-agent/test/', {'message': ''}, format='json').status_code, 400)
        self.assertEqual(self.api.post('/api/ai-agent/test/', {'message': 'x', 'channel': 'sms'},
                                       format='json').status_code, 400)

    def test_stats_per_channel_and_tenant(self):
        wa = WhatsAppContact.objects.create(client=self.client_a, phone='91981', name='W')
        tg = WhatsAppContact.objects.create(client=self.client_a, phone='tg:9', channel='telegram')
        other = WhatsAppContact.objects.create(client=self.client_b, phone='91982')

        def conv(contact, status, lead=False, client=None):
            return BotConversation.objects.create(client=client or self.client_a, contact=contact,
                                                  triggered_via='ai_agent', status=status, lead_captured=lead)
        c1 = conv(wa, 'completed', lead=True)
        conv(wa, 'handed_off')
        c3 = conv(tg, 'abandoned')
        conv(tg, 'active')
        conv(other, 'completed', client=self.client_b)
        BotConversation.objects.create(client=self.client_a, contact=wa, triggered_via='keyword', status='completed')
        for c in (c1, c1, c3):
            BotConversationStep.objects.create(conversation=c, client=self.client_a, node_id='ai_agent',
                                               node_type='ai_tool', direction='system', payload={})
        AIUsageLog.objects.create(client=self.client_a, feature='ai_agent_telegram', model='m',
                                  total_cost_usd='0.0125')
        AIUsageLog.objects.create(client=self.client_b, feature='ai_agent_telegram', model='m',
                                  total_cost_usd='9')

        r = self.api.get('/api/ai-agent/stats/?days=30')
        self.assertEqual(r.status_code, 200)
        w, t = r.data['by_channel']['whatsapp'], r.data['by_channel']['telegram']
        self.assertEqual((w['conversations'], w['resolved_without_human'], w['handoffs'], w['leads_captured'],
                          w['tool_calls']), (2, 1, 1, 1, 2))
        self.assertEqual((t['conversations'], t['resolved_without_human'], t['active'], t['tool_calls'],
                          t['cost_usd']), (2, 1, 1, 1, 0.0125))
        self.assertEqual(r.data['total']['conversations'], 4)


# ─────────────────────────────────────────────────────────────────────────────
# Knowledge: semantic search on / off
# ─────────────────────────────────────────────────────────────────────────────
def fake_voyage(vectors_for):
    """requests.post stand-in for the Voyage embeddings endpoint."""
    def post(url, headers=None, json=None, timeout=None):
        assert headers['Authorization'] == 'Bearer voyage-test-key'
        resp = MagicMock(status_code=200)
        resp.json.return_value = {'data': [{'index': i, 'embedding': vectors_for(t)}
                                           for i, t in enumerate(json['input'])]}
        return resp
    return post


def topic_vector(text: str) -> list[float]:
    """A toy embedding: two 'topics' (delivery-ish, payment-ish)."""
    t = text.lower()
    return [1.0 if any(w in t for w in ('deliver', 'shipping', 'courier', 'arrive')) else 0.05,
            1.0 if any(w in t for w in ('pay', 'upi', 'card', 'cash')) else 0.05, 0.1]


class KnowledgeTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client_obj = Client.objects.create(name='K', company='K', email=f'k-{uuid.uuid4().hex[:6]}@x.test')
        self.other = Client.objects.create(name='O', company='O', email=f'o-{uuid.uuid4().hex[:6]}@x.test')

    def make_docs(self):
        with self.captureOnCommitCallbacks(execute=True):
            BotKnowledgeDoc.objects.create(client=self.client_obj, title='Shipping',
                                           content='Our courier brings orders within two days.')
            BotKnowledgeDoc.objects.create(client=self.client_obj, title='Payments',
                                           content='We accept UPI, cards and cash.')
            BotKnowledgeDoc.objects.create(client=self.other, title='Shipping',
                                           content='OTHER TENANT courier text.')

    def test_off_is_identical_to_keyword_search_and_calls_nothing(self):
        with patch('social_stats.bot_engine.embeddings.requests.post') as post:
            self.make_docs()
            for q in ('courier', 'when will my parcel arrive', 'upi'):
                with self.subTest(q=q):
                    self.assertEqual(knowledge.retrieve(self.client_obj.id, q),
                                     knowledge.keyword_retrieve(self.client_obj.id, q))
        post.assert_not_called()
        self.assertFalse(BotKnowledgePassage.objects.exists())

    @override_settings(VOYAGE_API_KEY='voyage-test-key')
    def test_on_indexes_on_save_and_finds_by_meaning(self):
        with patch('social_stats.bot_engine.embeddings.requests.post', side_effect=fake_voyage(topic_vector)), \
                patch('social_stats.bot_engine.tasks.index_knowledge_doc.delay',
                      side_effect=lambda pk: index_knowledge_doc.apply(args=[pk])):
            self.make_docs()
            self.assertEqual(BotKnowledgePassage.objects.filter(client=self.client_obj).count(), 2)
            # No shared keyword with "When will my parcel arrive" except via meaning.
            self.assertEqual(knowledge.keyword_retrieve(self.client_obj.id, 'when will my parcel arrive?'), [])
            found = knowledge.retrieve(self.client_obj.id, 'when will my parcel arrive?')
        self.assertTrue(found)
        self.assertEqual(found[0].title, 'Shipping')
        self.assertTrue(all('OTHER TENANT' not in p.text for p in found))

    @override_settings(VOYAGE_API_KEY='voyage-test-key')
    def test_on_but_provider_down_falls_back_to_keywords(self):
        with patch('social_stats.bot_engine.embeddings.requests.post',
                   return_value=MagicMock(status_code=503)), \
                patch('social_stats.bot_engine.tasks.index_knowledge_doc.delay'):
            self.make_docs()
            BotKnowledgePassage.objects.create(doc=BotKnowledgeDoc.objects.filter(client=self.client_obj).first(),
                                               client=self.client_obj, text='x', embedding=[1, 0, 0])
            self.assertEqual(knowledge.retrieve(self.client_obj.id, 'courier'),
                             knowledge.keyword_retrieve(self.client_obj.id, 'courier'))

    def test_status_endpoint(self):
        user = make_user(self.client_obj)
        r = api_for(user).get('/api/bot-knowledge/status/')
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data['semantic_search'])
        with override_settings(VOYAGE_API_KEY='voyage-test-key'):
            r = api_for(user).get('/api/bot-knowledge/status/')
        self.assertTrue(r.data['semantic_search'])
        self.assertEqual(r.data['provider'], 'voyage')
        self.assertNotIn('voyage-test-key', json.dumps(r.data))
