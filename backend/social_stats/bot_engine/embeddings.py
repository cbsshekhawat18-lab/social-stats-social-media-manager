# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
"""
Optional text embeddings for semantic knowledge search.

Off unless VOYAGE_API_KEY is set (provider: Voyage AI, the embeddings
provider Anthropic recommends). When off, nothing here is called and
knowledge retrieval is keyword + trigram only, exactly as before.

    semantic_search_enabled()             → bool
    embed_texts(texts, input_type=...)    → list of float vectors
    cosine(a, b)                          → similarity in [-1, 1]

The API key travels only in the Authorization header and is never logged;
errors carry the HTTP status, not the request.
"""
from __future__ import annotations

import logging
import math

import requests
from django.conf import settings

logger = logging.getLogger(__name__)

BATCH_SIZE = 64
TIMEOUT = (5, 30)


class EmbeddingError(Exception):
    """The embeddings provider could not be reached or refused the request."""


def provider() -> str:
    return (getattr(settings, 'KNOWLEDGE_EMBEDDINGS_PROVIDER', '') or 'voyage').strip().lower()


def model_name() -> str:
    return getattr(settings, 'KNOWLEDGE_EMBEDDINGS_MODEL', '') or 'voyage-3.5-lite'


def semantic_search_enabled() -> bool:
    """True when an embeddings provider is configured."""
    return provider() == 'voyage' and bool(getattr(settings, 'VOYAGE_API_KEY', ''))


def embed_texts(texts: list[str], *, input_type: str = 'document') -> list[list[float]]:
    """Embed `texts` (input_type 'document' for passages, 'query' for a
    customer question). Raises EmbeddingError on any failure."""
    if not semantic_search_enabled():
        raise EmbeddingError('semantic search is not configured')
    texts = [str(t or '')[:8000] for t in texts]
    if not texts:
        return []
    base = (getattr(settings, 'VOYAGE_API_BASE_URL', '') or 'https://api.voyageai.com/v1').rstrip('/')
    out: list[list[float]] = []
    for i in range(0, len(texts), BATCH_SIZE):
        batch = texts[i:i + BATCH_SIZE]
        try:
            resp = requests.post(
                f'{base}/embeddings',
                headers={'Authorization': f'Bearer {settings.VOYAGE_API_KEY}',
                         'Content-Type': 'application/json'},
                json={'input': batch, 'model': model_name(), 'input_type': input_type},
                timeout=TIMEOUT,
            )
        except requests.RequestException as e:
            raise EmbeddingError(f'embeddings request failed ({type(e).__name__})') from None
        if resp.status_code != 200:
            raise EmbeddingError(f'embeddings provider returned HTTP {resp.status_code}')
        try:
            data = sorted(resp.json()['data'], key=lambda d: d.get('index', 0))
            vectors = [[float(x) for x in d['embedding']] for d in data]
        except (ValueError, KeyError, TypeError):
            raise EmbeddingError('embeddings provider returned an unexpected body') from None
        if len(vectors) != len(batch):
            raise EmbeddingError('embeddings provider returned the wrong number of vectors')
        out.extend(vectors)
    return out


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0
