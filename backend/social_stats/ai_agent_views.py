# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
AI agent API (tenant-scoped like the Telegram views).

    GET  /api/ai-agent/config/   the workspace's agent settings (defaults if never saved)
    PUT  /api/ai-agent/config/   save them
    POST /api/ai-agent/test/     {message, channel, history} — a sandbox turn; tools run
                                 in dry-run mode and write nothing
    GET  /api/ai-agent/stats/    ?days=30 — conversations, resolved without a human,
                                 handoffs, leads, tool calls and cost, per channel
"""
from __future__ import annotations

import logging

from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from .ai.client import AIError
from .ai.rate_limiter import RateLimited
from .bot_engine import agent as ai_agent
from .bot_engine.knowledge import knowledge_status
from .bot_models import AI_AGENT_TOOLS, AIAgentConfig
from .tenant_mixins import TenantScopedMixin

logger = logging.getLogger(__name__)

CHANNELS = ('whatsapp', 'telegram')


class AIAgentConfigSerializer(serializers.ModelSerializer):
    class Meta:
        model = AIAgentConfig
        fields = [
            'is_enabled', 'persona', 'business_name', 'tone', 'greeting', 'channels',
            'use_knowledge', 'allowed_tools', 'lookups',
            'max_turns_per_conversation', 'max_tool_calls_per_turn', 'monthly_message_budget',
            'handoff_keywords', 'working_hours_only', 'business_hours', 'model_tier',
            'created_at', 'updated_at',
        ]
        read_only_fields = ['created_at', 'updated_at']
        extra_kwargs = {
            'persona':  {'max_length': 4000},
            'greeting': {'max_length': 1000},
        }

    def validate_channels(self, value):
        if not isinstance(value, list) or any(v not in CHANNELS for v in value):
            raise serializers.ValidationError('Pick from: whatsapp, telegram.')
        return sorted(set(value))

    def validate_allowed_tools(self, value):
        if not isinstance(value, list) or any(v not in AI_AGENT_TOOLS for v in value):
            raise serializers.ValidationError(f'Unknown tool. Choose from: {", ".join(AI_AGENT_TOOLS)}.')
        return [t for t in AI_AGENT_TOOLS if t in value]

    def validate_lookups(self, value):
        errors = ai_agent.validate_lookups(value)
        if errors:
            raise serializers.ValidationError(errors)
        return [{'name': x['name'], 'description': str(x.get('description') or '').strip(),
                 'url_template': x['url_template'].strip(), 'params': list(x.get('params') or [])}
                for x in value]

    def validate_handoff_keywords(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError('Give a list of words or phrases.')
        words = []
        for v in value[:20]:
            v = ' '.join(str(v).split())[:40]
            if v and v.lower() not in [w.lower() for w in words]:
                words.append(v)
        return words

    def validate_business_hours(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('Business hours must be an object.')
        return value

    def validate_max_turns_per_conversation(self, value):
        if not 1 <= value <= 500:
            raise serializers.ValidationError('Between 1 and 500.')
        return value

    def validate_max_tool_calls_per_turn(self, value):
        if not 0 <= value <= 10:
            raise serializers.ValidationError('Between 0 and 10.')
        return value


class _AgentBase(TenantScopedMixin, APIView):
    def _client_id(self):
        return self.resolved_client_id()

    def _config(self, client_id, *, create=False):
        if create:
            return AIAgentConfig.objects.get_or_create(client_id=client_id)[0]
        return AIAgentConfig.objects.filter(client_id=client_id).first() or AIAgentConfig(client_id=client_id)


def _no_workspace():
    return Response({'detail': 'No workspace selected.'}, status=400)


class AIAgentConfigView(_AgentBase):
    def get(self, request):
        client_id = self._client_id()
        if not client_id:
            return _no_workspace()
        config = self._config(client_id)
        return Response({
            'config': AIAgentConfigSerializer(config).data,
            'saved': config.pk is not None,
            'ai_configured': ai_agent.ai_configured(),
            'knowledge': knowledge_status(client_id),
            'tools': list(AI_AGENT_TOOLS),
        })

    def put(self, request):
        client_id = self._client_id()
        if not client_id:
            return _no_workspace()
        config = self._config(client_id, create=True)
        ser = AIAgentConfigSerializer(config, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response({'config': ser.data, 'saved': True, 'ai_configured': ai_agent.ai_configured(),
                         'knowledge': knowledge_status(client_id), 'tools': list(AI_AGENT_TOOLS)})


class AIAgentTestView(_AgentBase):
    def post(self, request):
        client_id = self._client_id()
        if not client_id:
            return _no_workspace()
        if not ai_agent.ai_configured():
            return Response({'detail': 'AI is not configured on this server (ANTHROPIC_API_KEY).'}, status=400)
        message = str(request.data.get('message') or '').strip()
        if not message:
            return Response({'message': ['Type a message to test with.']}, status=400)
        channel = request.data.get('channel') or 'whatsapp'
        if channel not in CHANNELS:
            return Response({'channel': ['Pick whatsapp or telegram.']}, status=400)
        history = request.data.get('history') or []
        if not isinstance(history, list):
            history = []
        config = self._config(client_id)
        from .models import Client
        client = Client.objects.get(pk=client_id)
        try:
            result = ai_agent.sandbox_turn(client, config, channel=channel, message=message, history=history)
        except RateLimited as e:
            return Response({'detail': str(e), 'code': 'rate_limited'}, status=429)
        except (AIError, Exception) as e:  # noqa: BLE001 — never a 500 for an AI hiccup
            logger.warning('AI agent test failed for client=%s: %s', client_id, type(e).__name__)
            return Response({'detail': 'The AI service did not answer. Try again in a moment.',
                             'code': 'ai_error'}, status=502)
        return Response(result)


class AIAgentStatsView(_AgentBase):
    def get(self, request):
        client_id = self._client_id()
        if not client_id:
            return _no_workspace()
        try:
            days = max(1, min(365, int(request.query_params.get('days') or 30)))
        except (TypeError, ValueError):
            days = 30
        return Response(ai_agent.agent_stats(client_id, days))
