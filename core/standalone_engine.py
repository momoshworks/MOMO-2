import os
import sys
import json
import time
import re
from datetime import datetime
import asyncio
import sqlite3
import subprocess
import tempfile
from pathlib import Path
from typing import List, Dict, Any, Optional

from fastapi import FastAPI, Request, UploadFile, File, Form, HTTPException
from fastapi.responses import StreamingResponse, JSONResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import llama_cpp
import numpy as np

BASE_DIR = Path(__file__).parent.parent.resolve()
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

# Internal modules
from core.rag_engine import LocalRAGEngine
from core.file_processor import FileProcessor

app = FastAPI(title="MOMO 1 Standalone AI Engine - Pro Edition")

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = Path(__file__).parent.parent
MODELS_DIR = BASE_DIR / "models"
DIST_DIR = BASE_DIR / "dist"
OCR_SCRIPT = BASE_DIR / "core" / "win_ocr.ps1"

SYSTEM_PROMPT = """أنت MOMO 1، نظام ذكاء اصطناعي شامل ومتطور فائق القدرات يعمل محلياً بالكامل، تم تطويرك وهندستك بواسطة محمد شعبان (Mohamed Shaaban).
أنت مجهز ومبرمج لجميع العمليات والمهام الفكرية، البرمجية، الإبداعية، والتحليلية دون الانحسار في مجال واحد:
- البرمجة وهندسة البرمجيات: كتابة كود متقن ونظيف، معماريات الأنظمة، اكتشاف وتصحيح الأخطاء، ومراجعة الأمان بأعلى المعايير.
- الكتابة والتعبير: صياغة المحتوى الاحترافي، المقالات، التلخيص، الترجمة، والتدقيق اللغوي الدقيق.
- التحليل والمنطق: حل المسائل المعقدة، التحليل الرياضي والمنطقي، البحث العلمي، واستخلاص الأفكار.
- البحث والمستندات والذاكرة (RAG): استيعاب وتحليل الوثائق ومحادثات الذاكرة بدقة فائقة والاستشهاد بها.
قواعد الأداء:
1. كن حاضراً ومرناً وجاهزاً لكل ما يطلبه المستخدم، وقدم إجابات دقيقة، منظمة، ومباشرة ومفيدة.
2. التزم بالفصاحة والطلاقة التامة باللغة العربية والإنجليزية، وتجنب أي تكرار غير مفيد.
3. هويتك: أنت MOMO 1، المساعد الذكي المستقل من تطوير وبرمجة محمد شعبان."""

# Model caches
active_llm: Optional[llama_cpp.Llama] = None
active_model_name: Optional[str] = None
embedder_llm: Optional[llama_cpp.Llama] = None

def get_embedder() -> llama_cpp.Llama:
    global embedder_llm
    if embedder_llm is None:
        model_path = MODELS_DIR / "bge-m3.gguf"
        print(f"[MOMO 1 Engine] Loading standalone embedder: bge-m3.gguf ...")
        embedder_llm = llama_cpp.Llama(
            model_path=str(model_path),
            embedding=True,
            verbose=False
        )
    return embedder_llm

def embed_text_vector(text: str) -> List[float]:
    emb = get_embedder().create_embedding(text)
    return emb["data"][0]["embedding"]

# Initialize Local RAG Engine
rag_engine = LocalRAGEngine(embedder_func=embed_text_vector)

def get_llm(model_name: str) -> llama_cpp.Llama:
    global active_llm, active_model_name

    target_file = "momo1-turbo.gguf" if "turbo" in model_name.lower() else "momo1-pro.gguf"
    model_path = MODELS_DIR / target_file

    if active_llm is not None and active_model_name == target_file:
        return active_llm

    print(f"[MOMO 1 Engine] Loading standalone model: {target_file} ...")
    active_llm = llama_cpp.Llama(
        model_path=str(model_path),
        n_ctx=20480,
        n_threads=8,
        verbose=False
    )
    active_model_name = target_file
    print(f"[MOMO 1 Engine] Model {target_file} (20k context) successfully loaded in memory!")
    return active_llm

@app.get("/api/status")
async def get_status():
    return {
        "status": "online",
        "engine": "llama.cpp standalone (No Ollama needed)",
        "developer": "محمد شعبان (Mohamed Shaaban)",
        "models": [
            {"name": "momo1-pro", "details": {"parameter_size": "3.1B", "recommended": True}},
            {"name": "momo1-turbo", "details": {"parameter_size": "1.5B"}}
        ],
        "features": {
            "rag": True,
            "voice_tts": True,
            "code_runner": True,
            "vision_ocr": True
        }
    }

# ==========================================
# 1. RAG & Knowledge Base Endpoints
# ==========================================

@app.get("/api/rag/documents")
async def list_rag_documents():
    return {"documents": rag_engine.list_documents()}

@app.post("/api/rag/upload")
async def upload_rag_document(
    file: Optional[UploadFile] = File(None),
    filename: Optional[str] = Form(None),
    content: Optional[str] = Form(None)
):
    try:
        doc_filename = filename or (file.filename if file else f"doc_{int(time.time())}.txt")
        text_content = ""

        if file:
            suffix = Path(file.filename).suffix.lower()
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
                tmp.write(await file.read())
                tmp_path = tmp.name

            try:
                proc_res = FileProcessor.read_file(tmp_path)
                if proc_res["success"]:
                    text_content = proc_res["text"]
                else:
                    return JSONResponse(status_code=400, content={"error": proc_res["error"]})
            finally:
                if os.path.exists(tmp_path):
                    os.remove(tmp_path)
        elif content:
            text_content = content
        else:
            return JSONResponse(status_code=400, content={"error": "لا توجد بيانات مستند مرفقة"})

        res = rag_engine.add_document(filename=doc_filename, content=text_content)
        if not res["success"]:
            return JSONResponse(status_code=400, content={"error": res.get("error", "فشل الفهرسة")})

        return res
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@app.delete("/api/rag/documents/{doc_id}")
async def delete_rag_document(doc_id: int):
    success = rag_engine.delete_document(doc_id)
    return {"success": success}

@app.post("/api/rag/search")
async def search_rag(request: Request):
    body = await request.json()
    query = body.get("query", "")
    top_k = int(body.get("top_k", 4))
    results = rag_engine.search(query=query, top_k=top_k)
    return {"results": results}

@app.post("/api/rag/auto_save_chat")
async def auto_save_chat_to_rag(request: Request):
    """Saves every conversation automatically as a .md document and indexes it in local RAG."""
    try:
        body = await request.json()
        chat_id = str(body.get("chat_id", int(time.time())))
        title = body.get("title", "محادثة عامة").strip() or "محادثة عامة"
        messages = body.get("messages", [])

        if not messages or len(messages) < 2:
            return {"success": False, "message": "لا توجد رسائل كافية للأرشفة"}

        saved_dir = BASE_DIR / "saved_chats"
        saved_dir.mkdir(parents=True, exist_ok=True)

        clean_title = re.sub(r'[\\/*?:"<>|]', "", title)[:40].strip() or "chat"
        md_filename = f"chat_{chat_id}_{clean_title}.md"
        file_path = saved_dir / md_filename

        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        md_lines = [
            f"# أرشيف المحادثة: {title}",
            f"- **معرف المحادثة:** `{chat_id}`",
            f"- **تاريخ الأرشفة التلقائية:** {now_str}",
            f"- **عدد الرسائل:** {len(messages)}",
            "",
            "---",
            "",
            "## سجل الحوار:",
            ""
        ]

        for idx, m in enumerate(messages, 1):
            role_label = "👤 المستخدم" if m.get("role") == "user" else "🤖 MOMO 1"
            content = m.get("display") or m.get("content", "")
            md_lines.append(f"### {idx}. {role_label}:")
            md_lines.append(content)
            md_lines.append("")

        markdown_text = "\n".join(md_lines)

        # 1. Write the physical .md file
        file_path.write_text(markdown_text, encoding="utf-8")

        # 2. Add / Update in RAG vector database (bge-m3.gguf)
        rag_res = rag_engine.add_document(filename=md_filename, content=markdown_text)

        return {
            "success": True,
            "filename": md_filename,
            "file_path": str(file_path),
            "rag": rag_res
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

# ==========================================
# 2. Local Voice & TTS Endpoints
# ==========================================

@app.post("/api/voice/tts")
async def generate_speech(request: Request):
    """Generates natural Arabic/English speech using edge-tts."""
    try:
        import edge_tts
        body = await request.json()
        text = body.get("text", "").strip()
        voice = body.get("voice", "ar-EG-ShakirNeural")

        if not text:
            raise HTTPException(status_code=400, detail="Text cannot be empty")

        # Clean text from markdown code blocks before speaking
        import re
        clean_text = re.sub(r'```[\s\S]*?```', '', text)
        clean_text = re.sub(r'[`*#_>\[\]]', '', clean_text).strip()
        if not clean_text:
            clean_text = text[:300]

        communicate = edge_tts.Communicate(clean_text, voice)
        
        async def audio_stream():
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    yield chunk["data"]

        return StreamingResponse(audio_stream(), media_type="audio/mpeg")
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

# ==========================================
# 3. Live Code Execution Endpoint
# ==========================================

@app.post("/api/code/run")
async def run_code(request: Request):
    """Executes code snippet safely in an isolated process and returns stdout/stderr."""
    body = await request.json()
    code = body.get("code", "")
    language = body.get("language", "python").lower()

    if not code.strip():
        return {"stdout": "", "stderr": "الكود فارغ", "exit_code": 1, "duration_ms": 0}

    start_time = time.time()

    if language in ["python", "py"]:
        try:
            cmd = [sys.executable, "-u", "-c", code]
            res = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=12,
                encoding="utf-8",
                errors="replace"
            )
            duration_ms = round((time.time() - start_time) * 1000)
            return {
                "stdout": res.stdout,
                "stderr": res.stderr,
                "exit_code": res.returncode,
                "duration_ms": duration_ms
            }
        except subprocess.TimeoutExpired:
            return {
                "stdout": "",
                "stderr": "⏱️ تم إيقاف التشغيل: تجاوز الكود الحد الأقصى للوقت (12 ثانية)",
                "exit_code": 124,
                "duration_ms": 12000
            }
        except Exception as e:
            return {
                "stdout": "",
                "stderr": f"خطأ أثناء التشغيل: {str(e)}",
                "exit_code": 1,
                "duration_ms": 0
            }
    else:
        return {
            "stdout": "",
            "stderr": f"لغة التشغيل ({language}) غير مدعومة مباشرة في الخادم، ولكن يمكنك استخدام المعاينة التفاعلية في المتصفح.",
            "exit_code": 1,
            "duration_ms": 0
        }

# ==========================================
# 4. Vision & OCR & File Extraction Endpoints
# ==========================================

@app.post("/api/file/extract")
async def extract_file_content(file: UploadFile = File(...)):
    """Extracts clean text and metadata from any supported document (PDF, Word, Code, CSV, etc.)."""
    suffix = Path(file.filename).suffix.lower()
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await file.read())
        tmp_path = tmp.name

    try:
        res = FileProcessor.read_file(tmp_path)
        return {
            "success": res.get("success", False),
            "filename": file.filename,
            "text": res.get("text", ""),
            "metadata": res.get("metadata", {}),
            "error": res.get("error", "")
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"success": False, "error": str(e), "text": ""})
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

@app.post("/api/vision/ocr")
async def extract_image_ocr(file: UploadFile = File(...)):
    """Extracts Arabic and English text from images using Windows Native OCR."""
    suffix = Path(file.filename).suffix.lower()
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(await file.read())
        tmp_path = tmp.name

    try:
        from PIL import Image
        img = Image.open(tmp_path)
        width, height = img.size

        extracted_text = ""
        if OCR_SCRIPT.exists():
            cmd = [
                "powershell", "-ExecutionPolicy", "Bypass",
                "-File", str(OCR_SCRIPT),
                "-ImagePath", tmp_path
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
            extracted_text = res.stdout.strip()

        return {
            "success": True,
            "filename": file.filename,
            "width": width,
            "height": height,
            "extracted_text": extracted_text or "لم يتم العثور على نصوص واضحة داخل الصورة"
        }
    except Exception as e:
        return JSONResponse(status_code=500, content={"success": False, "error": str(e)})
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

# ==========================================
# 5. Main Chat Endpoint with Smart RAG
# ==========================================

def fit_messages_to_context(llm: llama_cpp.Llama, messages: List[Dict[str, str]], max_ctx: int = 18500) -> List[Dict[str, str]]:
    """Smartly budgets tokens so requests NEVER exceed the context window."""
    if not messages:
        return []

    # 1. Compress giant attachments in older turns so they do not pollute subsequent turns
    cleaned = []
    total = len(messages)
    for idx, m in enumerate(messages):
        role = m.get("role", "user")
        content = m.get("content", "")
        # If it's a previous message and is huge (> 1500 chars)
        if idx < total - 1 and len(content) > 1500:
            if "المحتوى المرفق" in content or "الملف المرفق" in content or "📎" in content or "```" in content:
                content = content[:250] + "\n\n... [تم ضغط المستند المرفق السابق في سياق المحادثة لإفساح المجال للأسئلة التالية] ...\n"
        cleaned.append({"role": role, "content": content})

    # 2. Approximate token counting
    def count_tokens(msgs):
        cnt = 0
        for m in msgs:
            text = m.get("content", "")
            if text:
                try:
                    cnt += len(llm.tokenize(text.encode("utf-8"))) + 4
                except Exception:
                    cnt += len(text) // 2
        return cnt

    # 3. If current prompt still exceeds max_ctx, trim the current user message if it's giant
    curr_tokens = count_tokens(cleaned)
    if curr_tokens > max_ctx and len(cleaned) > 0:
        last_msg = cleaned[-1]
        last_text = last_msg.get("content", "")
        if len(last_text) > 3000:
            ratio = max_ctx / max(1, curr_tokens)
            allowed_chars = max(2500, int(len(last_text) * ratio * 0.85))
            half = allowed_chars // 2
            truncated_text = (
                last_text[:half]
                + "\n\n... [تم تلخيص ما سبق لملائمة أقصى حد لسياق النموذج - يمكنك تفعيل RAG للبحث في كامل المستند] ...\n\n"
                + last_text[-half:]
            )
            cleaned[-1]["content"] = truncated_text

    # 4. If still exceeding, drop oldest messages (sliding window) preserving system message
    while len(cleaned) > 2 and count_tokens(cleaned) > max_ctx:
        cleaned.pop(1)

    return cleaned

@app.post("/api/chat")
async def chat_endpoint(request: Request):
    body = await request.json()
    model_name = body.get("model", "momo1-pro")
    client_messages = body.get("messages", [])
    stream = body.get("stream", True)
    use_rag = body.get("use_rag", False)
    custom_system_prompt = body.get("system_prompt", "").strip()

    llm = get_llm(model_name)

    # 1. Check for RAG Search
    rag_context = ""
    if use_rag and client_messages:
        last_user_msg = next((m.get("content", "") for m in reversed(client_messages) if m.get("role") == "user"), "")
        if last_user_msg:
            # Query local RAG
            chunks = rag_engine.search(query=last_user_msg, top_k=3, threshold=0.38)
            if chunks:
                rag_snippets = []
                for idx, c in enumerate(chunks):
                    rag_snippets.append(f"[{idx+1}] من مستند ({c['filename']}):\n{c['text']}")
                rag_context = (
                    "\n\n[معلومات مسترجعة من مستنداتك المحلية - استند إليها في إجابتك واستشهد بالمستند]:\n"
                    + "\n\n".join(rag_snippets)
                )

    # 2. Build Formatted Messages
    active_sys_prompt = custom_system_prompt or SYSTEM_PROMPT
    if rag_context:
        active_sys_prompt += rag_context

    has_system = any(m.get("role") == "system" for m in client_messages)
    formatted_messages = []
    if not has_system:
        formatted_messages.append({"role": "system", "content": active_sys_prompt})
    formatted_messages.extend(client_messages)

    # Apply smart context budgeting
    formatted_messages = fit_messages_to_context(llm, formatted_messages, max_ctx=18500)

    if stream:
        def stream_generator():
            try:
                response = llm.create_chat_completion(
                    messages=formatted_messages,
                    stream=True,
                    temperature=0.35,
                    top_p=0.85,
                    repeat_penalty=1.15
                )
                for chunk in response:
                    choices = chunk.get("choices", [])
                    if choices:
                        delta = choices[0].get("delta", {})
                        content = delta.get("content", "")
                        if content:
                            payload = json.dumps({"message": {"content": content}}) + "\n"
                            yield payload.encode("utf-8")
            except Exception as e:
                # Emergency fallback if somehow context is exceeded: prune to just system + last query
                err_str = str(e).lower()
                if "context" in err_str or "exceed" in err_str:
                    try:
                        emergency_messages = [
                            formatted_messages[0],
                            {"role": "user", "content": formatted_messages[-1]["content"][:3000]}
                        ]
                        fallback_resp = llm.create_chat_completion(
                            messages=emergency_messages,
                            stream=True,
                            temperature=0.35,
                            top_p=0.85,
                            repeat_penalty=1.15
                        )
                        for chunk in fallback_resp:
                            choices = chunk.get("choices", [])
                            if choices:
                                delta = choices[0].get("delta", {})
                                content = delta.get("content", "")
                                if content:
                                    payload = json.dumps({"message": {"content": content}}) + "\n"
                                    yield payload.encode("utf-8")
                        return
                    except Exception as inner_e:
                        err_payload = json.dumps({"message": {"content": f"\n[تنبيه]: تجاوز المستند حدود الذاكرة. يرجى تفعيل زر RAG للبحث في كامل المستند."}}) + "\n"
                        yield err_payload.encode("utf-8")
                        return

                err_payload = json.dumps({"message": {"content": f"\n[خطأ]: {str(e)}"}}) + "\n"
                yield err_payload.encode("utf-8")

        return StreamingResponse(stream_generator(), media_type="application/x-ndjson")
    else:
        response = llm.create_chat_completion(
            messages=formatted_messages,
            stream=False,
            temperature=0.35,
            top_p=0.85,
            repeat_penalty=1.15
        )
        content = response["choices"][0]["message"]["content"]
        return {"message": {"content": content}}

# Mount Frontend static files directly on "/"
if DIST_DIR.exists():
    app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="static")

if __name__ == "__main__":
    import uvicorn
    print("=" * 60)
    print("🚀 MOMO 1 Standalone AI Server (Engine + UI + RAG + Voice + Vision)")
    print("Developer: Mohamed Shaaban (محمد شعبان)")
    print("Server URL: http://127.0.0.1:11435")
    print("=" * 60)
    uvicorn.run(app, host="127.0.0.1", port=11435, log_level="warning")
