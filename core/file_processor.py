import os
from pathlib import Path
from typing import Dict, Any, Optional

class FileProcessor:
    """Extracts clean text and metadata from files (PDF, Word, Code, CSV, Text)."""

    SUPPORTED_EXTENSIONS = {
        ".pdf", ".docx", ".doc", ".txt", ".md", ".json", 
        ".csv", ".py", ".js", ".ts", ".html", ".css", 
        ".cpp", ".c", ".java", ".sql", ".xml", ".yaml", ".yml"
    }

    @staticmethod
    def is_supported(file_path: str) -> bool:
        ext = Path(file_path).suffix.lower()
        return ext in FileProcessor.SUPPORTED_EXTENSIONS

    @staticmethod
    def read_file(file_path: str, max_chars: int = 40000) -> Dict[str, Any]:
        path = Path(file_path)
        if not path.exists():
            return {"success": False, "error": f"الملف غير موجود: {file_path}", "text": ""}

        ext = path.suffix.lower()
        content = ""
        meta = {
            "filename": path.name,
            "extension": ext,
            "size_bytes": path.stat().st_size
        }

        try:
            # 1. PDF Documents
            if ext == ".pdf":
                import pypdf
                reader = pypdf.PdfReader(str(path))
                pages = []
                for i, page in enumerate(reader.pages):
                    text = page.extract_text() or ""
                    if text.strip():
                        pages.append(f"--- [صفحة {i + 1}] ---\n{text.strip()}")
                content = "\n\n".join(pages)

            # 2. Word Documents (.docx)
            elif ext == ".docx":
                import docx
                doc = docx.Document(str(path))
                paragraphs = [p.text for p in doc.paragraphs if p.text.strip()]
                content = "\n\n".join(paragraphs)

            # 3. CSV / Tabular Files
            elif ext in [".csv", ".tsv"]:
                import pandas as pd
                df = pd.read_csv(str(path), nrows=500)
                content = f"--- [بيانات جدولية ({len(df)} صف) ] ---\n" + df.to_string(index=False)

            # 4. Text, Code, JSON, Markdown, YAML, etc.
            else:
                encodings = ["utf-8", "utf-8-sig", "cp1256", "latin-1"]
                for enc in encodings:
                    try:
                        content = path.read_text(encoding=enc)
                        break
                    except Exception:
                        continue
                if not content:
                    content = path.read_text(errors="replace")

            # Check length & truncate if necessary
            truncated = False
            if len(content) > max_chars:
                content = content[:max_chars] + f"\n\n... [تم اختصار النص لتجاوزه {max_chars} حرفاً]"
                truncated = True

            meta["char_count"] = len(content)
            meta["truncated"] = truncated

            return {
                "success": True,
                "text": content.strip(),
                "metadata": meta
            }

        except Exception as e:
            return {
                "success": False,
                "error": f"خطأ أثناء قراءة الملف: {str(e)}",
                "text": "",
                "metadata": meta
            }
