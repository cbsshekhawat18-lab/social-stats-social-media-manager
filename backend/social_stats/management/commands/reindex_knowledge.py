# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Embed every knowledge document for semantic search (needs VOYAGE_API_KEY).

New and edited documents are indexed automatically on save; run this once
after turning semantic search on, to index the documents that already exist.

    python manage.py reindex_knowledge              # all workspaces, via Celery
    python manage.py reindex_knowledge --client 12  # one workspace
    python manage.py reindex_knowledge --now        # in this process, no worker needed
"""
from __future__ import annotations

from django.core.management.base import BaseCommand, CommandError

from social_stats.bot_engine.embeddings import semantic_search_enabled
from social_stats.bot_engine.tasks import index_knowledge_doc
from social_stats.models import BotKnowledgeDoc


class Command(BaseCommand):
    help = 'Embed knowledge documents for semantic search.'

    def add_arguments(self, parser):
        parser.add_argument('--client', type=int, help='Only this workspace (client id).')
        parser.add_argument('--now', action='store_true', help='Run here instead of queueing Celery tasks.')

    def handle(self, *args, **opts):
        if not semantic_search_enabled():
            raise CommandError('Semantic search is off: set VOYAGE_API_KEY first.')
        docs = BotKnowledgeDoc.objects.all()
        if opts.get('client'):
            docs = docs.filter(client_id=opts['client'])
        count = 0
        for doc_id in docs.values_list('id', flat=True).iterator():
            if opts.get('now'):
                index_knowledge_doc.apply(args=[doc_id])
            else:
                index_knowledge_doc.delay(doc_id)
            count += 1
        self.stdout.write(self.style.SUCCESS(
            f'{"Indexed" if opts.get("now") else "Queued"} {count} document(s).'))
