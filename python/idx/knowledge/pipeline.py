"""The reference RAG pipeline, kept exactly as prescribed (ADR-0008, D15).

Four functions: chunk_text, index_documents, retrieve, rag_answer. Production
retrieval lives in `idx.knowledge.search` (hybrid, floors, MMR); this module
stays as the baseline the evaluation scores against and as the week-8
deliverable under its original names.
"""

from __future__ import annotations

import os

import numpy as np

from idx.embeddings.client import get_embedding


def chunk_text(text: str, chunk_size=600, overlap=100) -> list[str]:
    chunks, start = [], 0
    while start < len(text):
        end = min(start + chunk_size, len(text))
        chunks.append(text[start:end])
        start += chunk_size - overlap
    return chunks


def index_documents(docs: list[dict]) -> list[dict]:
    indexed = []
    for doc in docs:
        for chunk in chunk_text(doc["content"]):
            indexed.append({"source": doc["title"], "chunk": chunk, "embedding": get_embedding(chunk)})
    return indexed


def cosine_similarity(a: list[float], b: list[float]) -> float:
    va, vb = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    na, nb = np.linalg.norm(va), np.linalg.norm(vb)
    if na == 0 or nb == 0:
        return 0.0
    return float(va @ vb / (na * nb))


def retrieve(query: str, index: list[dict], top_k=4) -> list[dict]:
    q_emb = get_embedding(query)
    scored = [(doc, cosine_similarity(q_emb, doc["embedding"])) for doc in index]
    scored.sort(key=lambda x: x[1], reverse=True)
    return [doc for doc, _ in scored[:top_k]]


def rag_answer(query: str, index: list[dict]) -> str:
    from openai import OpenAI

    chunks = retrieve(query, index)
    context = "\n\n".join(c["chunk"] for c in chunks)
    prompt = f"Answer using only the context below:\n\n{context}\n\nQuestion: {query}"
    client = OpenAI()
    resp = client.chat.completions.create(model=os.environ.get("IDX_CHAT_MODEL", "gpt-4o-mini"), messages=[{"role": "user", "content": prompt}])
    return resp.choices[0].message.content or ""
