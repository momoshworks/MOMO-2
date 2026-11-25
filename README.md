# 🦀⚛️ MOMO 1 AI - Rust & React Desktop Edition
**المطور والمبرمج الوحيد:** محمد شعبان (Mohamed Shaaban)  
**الواجهة:** React 18 + Vite + Tailwind CSS + Lucide Icons بتصميم Ollama Desktop الفاخر  
**الواجهة الخلفية:** Rust (Tauri Architecture) + محرك GGUF الداخلي المستقل  
**الأيقونة:** أيقونة خاصة مخصصة للنسخة (`icon.ico` / `icon.png`)

---

## 📁 محتويات مجلد MOMO1-Rust-React
```text
D:\AntiyGravity\projects\MOMO1-Rust-React\
│
├── src/                          # كود واجهة React والمكونات (App.tsx)
├── src-tauri/                    # كود Rust الأصلي لـ Tauri
├── dist/                         # النسخة المجمعة الجاهزة للتشغيل الفوري
│
├── core/                         # محركات الاستنتاج ومعالجة الملفات والـ RAG
│   ├── standalone_engine.py      # السيرفر الموحد للواجهة والذكاء الاصطناعي
│   ├── file_processor.py         # قارئ المستندات (PDF, Word, Code, Text)
│   ├── embedder.py               # محرك التضمين الدلالي عبر bge-m3
│   └── rag_engine.py             # البحث الدلالي في المستندات
│
├── models/                       # نماذج الذكاء الاصطناعي (GGUF)
│   ├── momo1-turbo.gguf          # الموديل فائق السرعة (1.5B)
│   ├── momo1-pro.gguf            # الموديل الأعمق (3.1B)
│   └── bge-m3.gguf               # موديل التضمين الدلالي
│
├── icon.ico                      # الأيقونة الرسمية الخاصة بنسخة Rust & React
├── icon.png                      # الأيقونة بجودة عالية PNG 512x512
├── launch_momo1.py               # مشغل الفحص التلقائي وفتح النافذة
└── Run_MOMO1_Rust_React.bat      # مشغل البرنامج بنقرة واحدة
```

---

## 🚀 كيفية التشغيل:
فقط اضغط مرتين على:  
👉 **[Run_MOMO1_Rust_React.bat](file:///D:/AntiyGravity/projects/MOMO1-Rust-React/Run_MOMO1_Rust_React.bat)**
