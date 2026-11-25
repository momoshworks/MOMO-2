import json
import requests
from typing import List, Dict, Any, Generator, Optional
from core.file_processor import FileProcessor

class MomoClient:
    """Client for local MOMO1 models running on Ollama."""

    def __init__(self, base_url: str = "http://localhost:11434", model_name: str = "momo1-turbo"):
        self.base_url = base_url.rstrip("/")
        self.model_name = model_name

    def set_model(self, model_name: str):
        self.model_name = model_name

    def is_available(self) -> bool:
        """Check if local Ollama server is up and model is registered."""
        try:
            res = requests.get(f"{self.base_url}/api/tags", timeout=3)
            if res.status_code == 200:
                models = [m.get("name", "").split(":")[0] for m in res.json().get("models", [])]
                return self.model_name in models
            return False
        except Exception:
            return False

    def chat_stream(self, messages: List[Dict[str, str]]) -> Generator[str, None, None]:
        """Stream chat response token by token in real-time."""
        payload = {
            "model": self.model_name,
            "messages": messages,
            "stream": True
        }
        res = requests.post(f"{self.base_url}/api/chat", json=payload, stream=True, timeout=120)
        res.raise_for_status()
        for line in res.iter_lines():
            if line:
                chunk = json.loads(line.decode("utf-8"))
                content = chunk.get("message", {}).get("content", "")
                if content:
                    yield content

    def generate_stream(self, prompt: str, system: Optional[str] = None) -> Generator[str, None, None]:
        """Stream completion token by token."""
        payload = {
            "model": self.model_name,
            "prompt": prompt,
            "stream": True
        }
        if system:
            payload["system"] = system

        res = requests.post(f"{self.base_url}/api/generate", json=payload, stream=True, timeout=120)
        res.raise_for_status()
        for line in res.iter_lines():
            if line:
                chunk = json.loads(line.decode("utf-8"))
                content = chunk.get("response", "")
                if content:
                    yield content

    def analyze_file_stream(self, file_path: str, user_question: str) -> Generator[str, None, None]:
        """Read a file and stream the analysis token by token."""
        file_res = FileProcessor.read_file(file_path)
        if not file_res["success"]:
            yield f"❌ تعذر قراءة الملف: {file_res['error']}"
            return

        file_text = file_res["text"]
        filename = file_res["metadata"]["filename"]

        prompt = (
            f"لديك الملف التالي باسم: [{filename}]:\n\n"
            f"```text\n{file_text}\n```\n\n"
            f"بناءً على محتوى هذا الملف أعلاه، أجب عن طلب المستخدم التالي بدقة:\n{user_question}"
        )
        for token in self.generate_stream(prompt):
            yield token
