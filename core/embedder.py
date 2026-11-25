import requests
from typing import List, Union
import numpy as np

class BgeM3Embedder:
    """Embedding helper using BAAI/bge-m3 running locally on Ollama."""

    def __init__(self, base_url: str = "http://localhost:11434", model_name: str = "bge-m3"):
        self.base_url = base_url.rstrip("/")
        self.model_name = model_name

    def is_available(self) -> bool:
        """Check if bge-m3 is loaded in Ollama."""
        try:
            res = requests.get(f"{self.base_url}/api/tags", timeout=3)
            if res.status_code == 200:
                models = [m.get("name", "").split(":")[0] for m in res.json().get("models", [])]
                return self.model_name in models
            return False
        except Exception:
            return False

    def embed_text(self, text: str) -> List[float]:
        """Generate embedding vector for a single string."""
        payload = {
            "model": self.model_name,
            "input": text
        }
        res = requests.post(f"{self.base_url}/api/embed", json=payload, timeout=60)
        res.raise_for_status()
        data = res.json()
        embeddings = data.get("embeddings", [])
        if embeddings:
            return embeddings[0]
        return []

    def embed_batch(self, texts: List[str]) -> List[List[float]]:
        """Generate embeddings for a list of text chunks."""
        if not texts:
            return []
        payload = {
            "model": self.model_name,
            "input": texts
        }
        res = requests.post(f"{self.base_url}/api/embed", json=payload, timeout=120)
        res.raise_for_status()
        return res.json().get("embeddings", [])

    @staticmethod
    def cosine_similarity(vec_a: List[float], vec_b: List[float]) -> float:
        """Compute cosine similarity between two embedding vectors."""
        a = np.array(vec_a)
        b = np.array(vec_b)
        norm_a = np.linalg.norm(a)
        norm_b = np.linalg.norm(b)
        if norm_a == 0 or norm_b == 0:
            return 0.0
        return float(np.dot(a, b) / (norm_a * norm_b))
