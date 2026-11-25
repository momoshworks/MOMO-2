import os
import sys
import sqlite3
import json
import time
from pathlib import Path
from typing import List, Dict, Any, Optional
import numpy as np

BASE_DIR = Path(__file__).parent.parent
DB_PATH = BASE_DIR / "core" / "rag_storage.db"

class LocalRAGEngine:
    """Production local RAG engine backed by SQLite and bge-m3 embeddings."""

    def __init__(self, embedder_func):
        self.embedder_func = embedder_func
        self._init_db()

    def _init_db(self):
        with sqlite3.connect(str(DB_PATH)) as conn:
            cur = conn.cursor()
            cur.execute("""
                CREATE TABLE IF NOT EXISTS documents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    filename TEXT UNIQUE,
                    file_size INTEGER,
                    char_count INTEGER,
                    chunk_count INTEGER,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """)
            cur.execute("""
                CREATE TABLE IF NOT EXISTS chunks (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    doc_id INTEGER,
                    chunk_index INTEGER,
                    chunk_text TEXT,
                    embedding BLOB,
                    FOREIGN KEY(doc_id) REFERENCES documents(id) ON DELETE CASCADE
                )
            """)
            conn.commit()

    def add_document(self, filename: str, content: str) -> Dict[str, Any]:
        """Chunks, embeds, and stores a document in SQLite."""
        if not content.strip():
            return {"success": False, "error": "المستند فارغ"}

        # Chunking: 500 characters with 100 character overlap
        chunk_size = 500
        overlap = 100
        step = max(50, chunk_size - overlap)
        chunks = []

        for i in range(0, len(content), step):
            segment = content[i:i + chunk_size].strip()
            if len(segment) > 25:
                chunks.append(segment)

        if not chunks:
            return {"success": False, "error": "تعذر استخراج مقاطع نصية كافية"}

        # Generate embeddings
        chunk_data = []
        for idx, ch in enumerate(chunks):
            try:
                vec = self.embedder_func(ch)
                if vec:
                    vec_blob = np.array(vec, dtype=np.float32).tobytes()
                    chunk_data.append((idx, ch, vec_blob))
            except Exception as e:
                continue

        if not chunk_data:
            return {"success": False, "error": "تعذر توليد التضمينات (Embeddings)"}

        # Store in database
        with sqlite3.connect(str(DB_PATH)) as conn:
            cur = conn.cursor()
            # Remove old document with same name if exists
            cur.execute("SELECT id FROM documents WHERE filename = ?", (filename,))
            existing = cur.fetchone()
            if existing:
                cur.execute("DELETE FROM chunks WHERE doc_id = ?", (existing[0],))
                cur.execute("DELETE FROM documents WHERE id = ?", (existing[0],))

            # Insert document record
            cur.execute("""
                INSERT INTO documents (filename, file_size, char_count, chunk_count)
                VALUES (?, ?, ?, ?)
            """, (filename, len(content.encode("utf-8")), len(content), len(chunk_data)))
            doc_id = cur.lastrowid

            # Insert chunks
            cur.executemany("""
                INSERT INTO chunks (doc_id, chunk_index, chunk_text, embedding)
                VALUES (?, ?, ?, ?)
            """, [(doc_id, idx, ch, blob) for idx, ch, blob in chunk_data])
            conn.commit()

        return {
            "success": True,
            "doc_id": doc_id,
            "filename": filename,
            "chunk_count": len(chunk_data),
            "char_count": len(content)
        }

    def search(self, query: str, top_k: int = 4, threshold: float = 0.35) -> List[Dict[str, Any]]:
        """Finds top-K most semantically similar chunks for a query."""
        if not query.strip():
            return []

        try:
            q_vec = self.embedder_func(query)
            if not q_vec:
                return []
            q_arr = np.array(q_vec, dtype=np.float32)
            q_norm = np.linalg.norm(q_arr)
            if q_norm == 0:
                return []
        except Exception:
            return []

        with sqlite3.connect(str(DB_PATH)) as conn:
            cur = conn.cursor()
            cur.execute("""
                SELECT c.chunk_text, c.embedding, d.filename, c.chunk_index
                FROM chunks c
                JOIN documents d ON c.doc_id = d.id
            """)
            rows = cur.fetchall()

        if not rows:
            return []

        scored = []
        for text, blob, filename, chunk_idx in rows:
            vec_arr = np.frombuffer(blob, dtype=np.float32)
            v_norm = np.linalg.norm(vec_arr)
            if v_norm > 0:
                score = float(np.dot(q_arr, vec_arr) / (q_norm * v_norm))
                if score >= threshold:
                    scored.append({
                        "filename": filename,
                        "chunk_index": chunk_idx,
                        "text": text,
                        "score": round(score, 3)
                    })

        scored.sort(key=lambda x: x["score"], reverse=True)
        return scored[:top_k]

    def list_documents(self) -> List[Dict[str, Any]]:
        with sqlite3.connect(str(DB_PATH)) as conn:
            cur = conn.cursor()
            cur.execute("""
                SELECT id, filename, file_size, char_count, chunk_count, created_at
                FROM documents
                ORDER BY id DESC
            """)
            rows = cur.fetchall()

        docs = []
        for r in rows:
            size_kb = round(r[2] / 1024, 1)
            docs.append({
                "id": r[0],
                "filename": r[1],
                "size_kb": size_kb,
                "char_count": r[3],
                "chunk_count": r[4],
                "created_at": r[5]
            })
        return docs

    def delete_document(self, doc_id: int) -> bool:
        with sqlite3.connect(str(DB_PATH)) as conn:
            cur = conn.cursor()
            cur.execute("DELETE FROM chunks WHERE doc_id = ?", (doc_id,))
            cur.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
            conn.commit()
            return cur.rowcount > 0
