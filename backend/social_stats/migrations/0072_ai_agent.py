# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
AI agent: AIAgentConfig (one per workspace) and BotKnowledgePassage
(knowledge passages with optional embeddings for semantic search).
"""

import django.db.models.deletion
import social_stats.bot_models
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('social_stats', '0071_telegram_bot'),
    ]

    operations = [
        migrations.CreateModel(
            name='AIAgentConfig',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('is_enabled', models.BooleanField(default=False)),
                ('persona', models.TextField(blank=True)),
                ('business_name', models.CharField(blank=True, max_length=200)),
                ('tone', models.CharField(choices=[('friendly', 'Friendly'), ('professional', 'Professional'), ('casual', 'Casual'), ('concise', 'Short and to the point')], default='friendly', max_length=20)),
                ('greeting', models.TextField(blank=True)),
                ('channels', models.JSONField(blank=True, default=list)),
                ('use_knowledge', models.BooleanField(default=True)),
                ('allowed_tools', models.JSONField(blank=True, default=social_stats.bot_models._default_agent_tools)),
                ('lookups', models.JSONField(blank=True, default=list)),
                ('max_turns_per_conversation', models.PositiveIntegerField(default=40)),
                ('max_tool_calls_per_turn', models.PositiveIntegerField(default=3)),
                ('monthly_message_budget', models.PositiveIntegerField(blank=True, null=True)),
                ('handoff_keywords', models.JSONField(blank=True, default=social_stats.bot_models._default_handoff_keywords)),
                ('working_hours_only', models.BooleanField(default=False)),
                ('business_hours', models.JSONField(blank=True, default=dict)),
                ('model_tier', models.CharField(choices=[('fast', 'Fast (cheaper)'), ('smart', 'Smart (better answers, costs more)')], default='fast', max_length=10)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('client', models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name='ai_agent_config', to='social_stats.client')),
            ],
            options={
                'verbose_name': 'AI agent config',
            },
        ),
        migrations.CreateModel(
            name='BotKnowledgePassage',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('position', models.PositiveIntegerField(default=0)),
                ('text', models.TextField()),
                ('embedding', models.JSONField(blank=True, null=True)),
                ('embedding_model', models.CharField(blank=True, max_length=80)),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('client', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='bot_knowledge_passages', to='social_stats.client')),
                ('doc', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='passages', to='social_stats.botknowledgedoc')),
            ],
            options={
                'ordering': ['doc_id', 'position'],
                'indexes': [models.Index(fields=['client', 'doc'], name='social_stat_client__88f4e4_idx')],
            },
        ),
    ]
