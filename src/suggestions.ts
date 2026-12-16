export interface TickerItem {
  tag: string;
  text: string;
  color?: string;
}

export const TICKER_TAGGED_ITEMS: TickerItem[] = [
  { tag: "CODE", text: "كيف أطبق مبادئ Clean Architecture في بايثون؟", color: "sky" },
  { tag: "RAG", text: "ما أفضل تقنيات Chunking و Embedding لمحركات RAG؟", color: "emerald" },
  { tag: "UI", text: "How to design ultra-minimalist & aesthetic UI systems?", color: "amber" },
  { tag: "AI", text: "ما هي أحدث نماذج التفكير والاستدلال في الذكاء الاصطناعي؟", color: "purple" },
  { tag: "PROTOTYPE", text: "كيف أحول فكرة مجردة إلى نموذج أولي شغال في يومين؟", color: "rose" },
  { tag: "LLM", text: "ما استراتيجيات تقليل الـ Hallucinations في LLMs؟", color: "blue" },
  { tag: "LUXURY", text: "ما هو سر التباين الهادئ والمريح للعين في الوضع الليلي؟", color: "teal" },
  { tag: "CODE", text: "ما الفرق الجوهري بين Rust و C++ في إدارة الذاكرة والأمان؟", color: "sky" },
  { tag: "AGENT", text: "كيف أبني وكيل ذكاء اصطناعي (AI Agent) محلياً؟", color: "indigo" },
  { tag: "VECTOR", text: "كيف تبني قاعدة بيانات شعاعية (Vector DB) بخوارزمية HNSW؟", color: "emerald" },
  { tag: "DEV", text: "كيف أكتشف وأعالج تسريب الذاكرة (Memory Leak) في Node.js؟", color: "sky" },
  { tag: "SECURITY", text: "ما هي أفضل الممارسات لتأمين واجهات برمجة التطبيقات API؟", color: "rose" },
  { tag: "KAFKA", text: "اشرح لي مفهوم Event-Driven Architecture واستخدامات Kafka", color: "amber" },
  { tag: "SOLID", text: "كيف أطبق مبادئ SOLID الخمسة في مشروع React متكامل؟", color: "sky" },
  { tag: "CACHE", text: "ما هي استراتيجيات التخزين المؤقت (Caching) مع Redis؟", color: "rose" },
  { tag: "DB", text: "كيف تعمل شجرة B-Tree في محركات قواعد البيانات مثل PostgreSQL؟", color: "blue" },
  { tag: "API", text: "قارن بين REST APIs و GraphQL و gRPC ومتى أختار كلاً منها؟", color: "teal" },
  { tag: "AUTH", text: "كيف أصمم نظام مصادقة آمن باستخدام JWT و Refresh Tokens؟", color: "emerald" },
  { tag: "WASM", text: "ما هي تقنية WebAssembly وكيف تسرع تطبيقات الويب المعقدة؟", color: "purple" },
  { tag: "DOCKER", text: "كيف تعمل Docker Containers من الداخل وعلاقتها بـ Linux Cgroups؟", color: "blue" },
  { tag: "TDD", text: "كيف أكتب Unit Tests فعالة باستخدام التفكير الموجه بالاختبار؟", color: "sky" },
  { tag: "TRANSFORMER", text: "كيف تعمل آلية الانتباه الذاتي (Self-Attention) في Transformers؟", color: "indigo" },
  { tag: "QUANT", text: "ما هي تقنيات تقليل حجم النماذج (Quantization) مثل GGUF و AWQ؟", color: "amber" },
  { tag: "VISION", text: "ما هو مستقبل نماذج الرؤية واللغة متعددة الوسائط (Multimodal AI)؟", color: "teal" },
  { tag: "QUANTUM", text: "كيف تعمل الحوسبة الكمومية (Quantum Computing) ومفهوم الـ Qubit؟", color: "purple" },
  { tag: "RELATIVITY", text: "اشرح لي نظرية النسبية العامة لأينشتاين وتأثير الجاذبية على الزمن", color: "blue" },
  { tag: "ASTRO", text: "كيف يتكون الثقب الأسود وماذا يحدث في أفق الحدث (Event Horizon)؟", color: "rose" },
  { tag: "CRISPR", text: "كيف تعمل تقنية كريسبر (CRISPR) للتعديل الجيني في الخلايا الحية؟", color: "emerald" },
];

export const TICKER_SUGGESTIONS: string[] = TICKER_TAGGED_ITEMS.map(i => i.text);
