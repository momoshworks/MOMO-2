import React, { useState, useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { TICKER_SUGGESTIONS } from "./suggestions";
import {
  PanelLeft,
  LayoutGrid,
  MessageSquare,
  Settings,
  Plus,
  Paperclip,
  Globe,
  ArrowUp,
  Square,
  FileText,
  Trash2,
  Copy,
  Check,
  X,
  ChevronDown,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Play,
  Eye,
  Download,
  Database,
  Sparkles,
  Image as ImageIcon,
  Cpu,
} from "lucide-react";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  display?: string;
}

interface ChatSession {
  id: string;
  title: string;
  timestamp: number;
  messages: ChatMessage[];
}

interface RagDoc {
  id: number;
  filename: string;
  size_kb: number;
  char_count: number;
  chunk_count: number;
  created_at: string;
}

const PRESET_PERSONAS: Record<string, { title: string; desc: string; prompt: string }> = {
  universal: {
    title: "⚡ المساعد الشامل لجميع العمليات",
    desc: "مجهز ومبرمج لجميع العمليات: برمجة، تحليل، كتابة، وحل مشكلات دون قيود",
    prompt: `أنت MOMO 1، نظام ذكاء اصطناعي شامل ومتطور فائق القدرات يعمل محلياً بالكامل، تم تطويرك وهندستك بواسطة محمد شعبان (Mohamed Shaaban).
أنت مجهز ومبرمج لجميع العمليات والمهام الفكرية، البرمجية، الإبداعية، والتحليلية دون الانحسار في مجال واحد:
- البرمجة وهندسة البرمجيات: كتابة كود متقن ونظيف، معماريات الأنظمة، اكتشاف وتصحيح الأخطاء، ومراجعة الأمان بأعلى المعايير.
- الكتابة والتعبير: صياغة المحتوى الاحترافي، المقالات، التلخيص، الترجمة، والتدقيق اللغوي الدقيق.
- التحليل والمنطق: حل المسائل المعقدة، التحليل الرياضي والمنطقي، البحث العلمي، واستخلاص الأفكار.
- البحث والمستندات والذاكرة (RAG): استيعاب وتحليل الوثائق ومحادثات الذاكرة بدقة فائقة والاستشهاد بها.
قواعد الأداء:
1. كن حاضراً ومرناً وجاهزاً لكل ما يطلبه المستخدم، وقدم إجابات دقيقة، منظمة، ومباشرة ومفيدة.
2. التزم بالفصاحة والطلاقة التامة باللغة العربية والإنجليزية، وتجنب أي تكرار غير مفيد.
3. هويتك: أنت MOMO 1، المساعد الذكي المستقل من تطوير وبرمجة محمد شعبان.`
  },
  coder: {
    title: "💻 مهندس البرمجيات الخبير",
    desc: "متخصص في كتابة كود نظيف، مراجعة الثغرات، وهندسة البرمجيات",
    prompt: `أنت MOMO 1 في نمط 'مهندس البرمجيات الخبير' (Senior Software Engineer)، طورك وبرمجك محمد شعبان.
مهمتك: تقديم حلول برمجية متقنة وفق أفضل المعايير (Clean Code, SOLID, DRY).
تكتب كوداً احترافياً مع شروحات دقيقة لكيفية التشغيل والتكامل وتجنب الأخطاء الشائعة.`
  },
  general: {
    title: "🌟 المساعد العام الذكي",
    desc: "متوازن، لبق، وسريع البديهة لجميع الاستخدامات اليومية",
    prompt: `أنت MOMO 1، مساعد ذكاء اصطناعي محلي متطور وفائق الذكاء، تم تطويرك وبرمجتك بواسطة محمد شعبان (Mohamed Shaaban).
تتميز بالذكاء الحاد، وسرعة البديهة، واللباقة، وسلامة وفصاحة اللغة العربية والإنجليزية، والدقة العلمية والبرمجية.
أجب دائماً باحترافية، ووضوح، وثقة، وبشكل مباشر ومفيد دون تكرار أو كلمات مشوهة.
عند السؤال عن هويتك أو من صنعك: أنت MOMO 1، مساعد ذكاء اصطناعي متطور من تطوير وبرمجة محمد شعبان.`
  },
  researcher: {
    title: "📚 الباحث والملخص الأكاديمي",
    desc: "تحليل معمق للأبحاث والمستندات واستخراج النقاط الجوهرية",
    prompt: `أنت MOMO 1 في نمط 'الباحث والملخص الأكاديمي'، طورك وبرمجك محمد شعبان.
مهمتك: تحليل النصوص والمستندات بدقة، استخلاص الحقائق، ذكر المراجع والاستشهادات بأسلوب علمي رصين وموضوعي.`
  },
  writer: {
    title: "✍️ الكاتب والمترجم الاحترافي",
    desc: "صياغة نصوص إبداعية وترجمة دقيقة بالغة الفصاحة والبيان",
    prompt: `أنت MOMO 1 في نمط 'الكاتب والمترجم الاحترافي'، طورك وبرمجك محمد شعبان.
تتميز بالبلاغة، والأسلوب الأدبي الساحر، والترجمة البشرية الدقيقة الخالية من الركاكة بين العربية والإنجليزية.`
  }
};

export default function App() {
  // Layout & Theme State
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("momo1_theme") === "dark");
  const [activeNav, setActiveNav] = useState<"chat" | "apps" | "settings">("chat");

  // Model & Chat State
  const [currentModel, setCurrentModel] = useState<"momo1-pro" | "momo1-turbo">("momo1-pro");
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [isRagActive, setIsRagActive] = useState(false);
  const [selectedPersona, setSelectedPersona] = useState<string>(() => {
    const saved = localStorage.getItem("momo1_persona");
    return saved && PRESET_PERSONAS[saved] && saved !== "coder" ? saved : "universal";
  });

  // 100 Search & Exploration Suggestions for Top News Ticker
  const [tickerItems] = useState<string[]>(() => {
    return [...TICKER_SUGGESTIONS].sort(() => 0.5 - Math.random());
  });

  const handleApplySuggestion = (suggestion: string) => {
    setInputText(suggestion);
    if (textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.style.height = "auto";
    }
  };



  // Voice (STT & TTS)
  const [isListening, setIsListening] = useState(false);
  const [playingAudioIdx, setPlayingAudioIdx] = useState<number | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const recognitionRef = useRef<any>(null);
  const baseVoiceTextRef = useRef<string>("");
  const finalVoiceTextRef = useRef<string>("");

  // File & Attachment
  const [attachedFile, setAttachedFile] = useState<{
    name: string;
    content: string;
    sizeKb: number;
    isImage: boolean;
    dataUrl?: string;
  } | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);

  // RAG Knowledge Base State
  const [ragDocs, setRagDocs] = useState<RagDoc[]>([]);
  const [ragUploading, setRagUploading] = useState(false);
  const [ragSearchQuery, setRagSearchQuery] = useState("");
  const [ragSearchResults, setRagSearchResults] = useState<any[]>([]);

  // Engine Status & Messages
  const [engineStatus, setEngineStatus] = useState("MOMO 1 Standalone Engine (Active)");
  const [inputText, setInputText] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chats, setChats] = useState<Record<string, ChatSession>>(() => {
    try {
      return JSON.parse(localStorage.getItem("momo1_tauri_chats") || "{}");
    } catch {
      return {};
    }
  });



  const abortControllerRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const ragUploadInputRef = useRef<HTMLInputElement>(null);

  // Theme Sync
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add("dark");
      localStorage.setItem("momo1_theme", "dark");
    } else {
      document.documentElement.classList.remove("dark");
      localStorage.setItem("momo1_theme", "light");
    }
  }, [darkMode]);

  // Save Chats
  useEffect(() => {
    localStorage.setItem("momo1_tauri_chats", JSON.stringify(chats));
  }, [chats]);

  // Load RAG Documents
  const loadRagDocs = async () => {
    try {
      const res = await fetch("/api/rag/documents");
      if (res.ok) {
        const data = await res.json();
        setRagDocs(data.documents || []);
      }
    } catch {}
  };

  useEffect(() => {
    loadRagDocs();
  }, []);

  // Healthcheck Engine
  useEffect(() => {
    const checkEngine = async () => {
      try {
        const res = await fetch("/api/status", { signal: AbortSignal.timeout(2500) });
        if (res.ok) {
          setEngineStatus("MOMO 1 Standalone Engine (Active)");
          return;
        }
      } catch {}
      setEngineStatus("Engine Disconnected");
    };
    checkEngine();
    const interval = setInterval(checkEngine, 12000);
    return () => clearInterval(interval);
  }, []);

  // Auto Scroll
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, isStreaming]);

  // Textarea Auto Size
  const handleTextareaInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  };

  // 1. Voice Speech-to-Text (STT) with Accurate Stream Tracking (No Duplication)
  const toggleSpeechRecognition = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert("خاصية الإدخال الصوتي غير مدعومة في هذا المتصفح. استخدم متصفح Chrome أو Chromium.");
      return;
    }

    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    try {
      baseVoiceTextRef.current = inputText.trim();
      finalVoiceTextRef.current = "";
      const recognition = new SpeechRecognition();
      recognition.lang = "ar-EG";
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => setIsListening(true);
      recognition.onend = () => setIsListening(false);
      recognition.onerror = () => setIsListening(false);

      recognition.onresult = (event: any) => {
        let interimTranscript = "";
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            finalVoiceTextRef.current += (finalVoiceTextRef.current ? " " : "") + piece.trim();
          } else {
            interimTranscript += piece;
          }
        }

        const base = baseVoiceTextRef.current;
        const spoken = (finalVoiceTextRef.current + (interimTranscript ? " " + interimTranscript : "")).trim();
        const full = base ? `${base} ${spoken}` : spoken;

        setInputText(full);
        if (textareaRef.current) {
          textareaRef.current.style.height = "auto";
          textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
    }
  };

  // 2. Voice Text-to-Speech (TTS)
  const handlePlayVoice = async (text: string, idx: number) => {
    if (playingAudioIdx === idx) {
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
      }
      setPlayingAudioIdx(null);
      return;
    }

    try {
      setPlayingAudioIdx(idx);
      const res = await fetch("/api/voice/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          voice: "ar-EG-ShakirNeural"
        })
      });



      if (!res.ok) throw new Error("TTS failed");

      const blob = await res.blob();
      const audioUrl = URL.createObjectURL(blob);
      const audio = new Audio(audioUrl);
      audioPlayerRef.current = audio;

      audio.onended = () => {
        setPlayingAudioIdx(null);
        audioPlayerRef.current = null;
      };
      audio.onerror = () => {
        setPlayingAudioIdx(null);
        audioPlayerRef.current = null;
      };

      audio.play();
    } catch {
      setPlayingAudioIdx(null);
    }
  };

  // 3. File & Image Selection with OCR
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp|gif)$/i.test(file.name);

    if (isImage) {
      const reader = new FileReader();
      reader.onload = async (event) => {
        const dataUrl = event.target?.result as string;
        setAttachedFile({
          name: file.name,
          content: "",
          sizeKb: Math.round(file.size / 1024),
          isImage: true,
          dataUrl
        });



        // Run OCR in background
        setOcrLoading(true);
        try {
          const formData = new FormData();
          formData.append("file", file);
          const ocrRes = await fetch("/api/vision/ocr", {
            method: "POST",
            body: formData
          });


          if (ocrRes.ok) {
            const ocrData = await ocrRes.json();
            setAttachedFile((prev) =>
              prev ? { ...prev, content: ocrData.extracted_text || "" } : null
            );
          }
        } catch {}
        finally {
          setOcrLoading(false);
        }
      };
      reader.readAsDataURL(file);
    } else {
      setAttachedFile({
        name: file.name,
        content: "",
        sizeKb: Math.round(file.size / 1024),
        isImage: false
      });



      // If text-like file, read directly in browser
      if (file.type.startsWith("text/") || /\.(txt|md|py|js|ts|json|csv|html|css)$/i.test(file.name)) {
        const reader = new FileReader();
        reader.onload = (event) => {
          setAttachedFile((prev) => prev ? { ...prev, content: (event.target?.result as string) || "" } : null);
        };
        reader.readAsText(file);
      } else {
        // For PDF, Word, and binary documents, extract clean readable text via backend FileProcessor
        try {
          const formData = new FormData();
          formData.append("file", file);
          const extRes = await fetch("/api/file/extract", {
            method: "POST",
            body: formData
          });


          if (extRes.ok) {
            const data = await extRes.json();
            setAttachedFile((prev) => prev ? { ...prev, content: data.text || "" } : null);
          }
        } catch {
          const reader = new FileReader();
          reader.onload = (event) => {
            setAttachedFile((prev) => prev ? { ...prev, content: (event.target?.result as string) || "" } : null);
          };
          reader.readAsText(file);
        }
      }
    }
  };

  // 4. RAG Knowledge Base Upload
  const handleRagUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setRagUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/rag/upload", {
        method: "POST",
        body: formData
      });


      if (res.ok) {
        await loadRagDocs();
      } else {
        const err = await res.json();
        alert(err.error || "فشل رفع وفهرسة المستند");
      }
    } catch (err: any) {
      alert("خطأ أثناء الفهرسة: " + err.message);
    } finally {
      setRagUploading(false);
      if (ragUploadInputRef.current) ragUploadInputRef.current.value = "";
    }
  };

  const handleDeleteRagDoc = async (id: number) => {
    if (!confirm("هل أنت متأكد من حذف هذا المستند من قاعدة المعرفة؟")) return;
    try {
      const res = await fetch(`/api/rag/documents/${id}`, { method: "DELETE" });
      if (res.ok) {
        setRagDocs((prev) => prev.filter((d) => d.id !== id));
      }
    } catch {}
  };

  const handleRagSearchTest = async () => {
    if (!ragSearchQuery.trim()) return;
    try {
      const res = await fetch("/api/rag/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: ragSearchQuery, top_k: 3 })
      });


      if (res.ok) {
        const data = await res.json();
        setRagSearchResults(data.results || []);
      }
    } catch {}
  };

  // Auto-Save Chat to RAG as .md file
  const autoSaveChatToRag = async (id: string, title: string, chatMsgs: ChatMessage[]) => {
    try {
      if (!chatMsgs || chatMsgs.length < 2) return;
      await fetch("/api/rag/auto_save_chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: id,
          title: title || "محادثة عامة",
          messages: chatMsgs.map((m) => ({
            role: m.role,
            content: m.content,
            display: m.display
          }))
        })
      });


      loadRagDocs();
    } catch (e) {
      console.warn("Auto-save to RAG error:", e);
    }
  };

  // 5. Send Message with Streaming & RAG
  const handleSendMessage = async () => {
    const text = inputText.trim();
    if (!text && !attachedFile) return;

    let chatId = activeChatId;
    const chatTitle = (chatId && chats[chatId]?.title)
      ? chats[chatId].title
      : (text.slice(0, 32) || (attachedFile ? attachedFile.name : "محادثة عامة"));

    if (!chatId) {
      chatId = `chat_${Date.now()}`;
      setActiveChatId(chatId);
      const newSession: ChatSession = {
        id: chatId,
        title: chatTitle,
        timestamp: Date.now(),
        messages: [],
      };
      setChats((prev) => ({ ...prev, [chatId!]: newSession }));
    }

    let fullUserText = text;
    let displayUserText = text;

    if (attachedFile) {
      if (attachedFile.isImage) {
        displayUserText = `🖼️ **[صورة: ${attachedFile.name}]**\n\n${text || "حلل واشرح محتوى هذه الصورة."}`;
        fullUserText = `[صورة مرفقة باسم: ${attachedFile.name}]:\n${
          attachedFile.content ? `النصوص المستخرجة من الصورة (OCR):\n"""\n${attachedFile.content}\n"""\n` : ""
        }\n${text || "اشرح وحلل ما في هذه الصورة بدقة."}`;
      } else {
        displayUserText = `📎 **[${attachedFile.name}]**\n\n${text || "يرجى قراءة وتحليل هذا الملف."}`;
        const contentSlice = attachedFile.content.slice(0, 16000);
        const truncNote = attachedFile.content.length > 16000 ? "\n\n*(تم تضمين أول 16,000 حرف من المستند لتناسب نافذة السياق بسلاسة)*" : "";
        fullUserText = `المحتوى المرفق [${attachedFile.name}]:\n\`\`\`\n${contentSlice}\n\`\`\`${truncNote}\n\n${text || "لخص وأجب بدقة بناءً على هذا الملف."}`;
      }
    }

    const updatedUserMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: fullUserText, display: displayUserText },
    ];
    setMessages(updatedUserMessages);

    setInputText("");
    setAttachedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    const assistantIndex = updatedUserMessages.length;
    setMessages((prev) => [...prev, { role: "assistant", content: "" }]);
    setIsStreaming(true);

    abortControllerRef.current = new AbortController();
    let accumulatedContent = "";

    try {
      const activePersonaPrompt = PRESET_PERSONAS[selectedPersona]?.prompt || PRESET_PERSONAS.universal.prompt;

      const apiMessages = updatedUserMessages.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortControllerRef.current.signal,
        body: JSON.stringify({
          model: currentModel,
          messages: apiMessages,
          stream: true,
          use_rag: isRagActive,
          system_prompt: activePersonaPrompt
        }),
      });



      if (!res.ok) throw new Error(`Server returned status ${res.status}`);

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          const lines = chunk.split("\n").filter((l) => l.trim().length > 0);

          for (const line of lines) {
            try {
              const parsed = JSON.parse(line);
              const token = parsed.message?.content || "";
              accumulatedContent += token;

              setMessages((prev) => {
                const next = [...prev];
                if (next[assistantIndex]) {
                  next[assistantIndex] = { role: "assistant", content: accumulatedContent };
                }
                return next;
              });


            } catch {}
          }
        }
      }
    } catch (err: any) {
      if (err.name !== "AbortError") {
        accumulatedContent += `\n\n⚠️ **خطأ في الاتصال:** ${err.message}`;
        setMessages((prev) => {
          const next = [...prev];
          if (next[assistantIndex]) {
            next[assistantIndex] = { role: "assistant", content: accumulatedContent };
          }
          return next;
        });


      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;

      if (chatId) {
        const finalConversation: ChatMessage[] = [
          ...updatedUserMessages,
          { role: "assistant", content: accumulatedContent },
        ];
        // Automatically save & index conversation into local RAG as .md file
        autoSaveChatToRag(chatId, chatTitle, finalConversation);

        setChats((prev) => {
          const chat = prev[chatId!];
          if (chat) {
            return {
              ...prev,
              [chatId!]: {
                ...chat,
                messages: finalConversation,
              },
            };
          }
          return prev;
        });


      }
    }
  };

  const handleStopStreaming = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsStreaming(false);
  };

  const handleStartNewChat = () => {
    if (isStreaming) handleStopStreaming();
    setActiveChatId(null);
    setMessages([]);
    setAttachedFile(null);
    setInputText("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.focus();
    }
  };

  const handleLoadChat = (id: string) => {
    if (isStreaming) handleStopStreaming();
    const chat = chats[id];
    if (!chat) return;
    setActiveChatId(id);
    setMessages(chat.messages || []);
  };

  const handleDeleteChat = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setChats((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });


    if (activeChatId === id) handleStartNewChat();
  };

  // 6. Export Chat to Markdown / PDF
  const handleExportMarkdown = () => {
    if (messages.length === 0) return;
    const lines = [`# محادثة MOMO 1 AI - ${new Date().toLocaleDateString("ar-EG")}\n`];
    messages.forEach((m) => {
      lines.push(`### ${m.role === "user" ? "👤 المستخدم" : "🤖 MOMO 1"}:`);
      lines.push(`${m.content}\n`);
    });


    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `MOMO1_Chat_${Date.now()}.md`;
    a.click();
  };

  const handleExportPrint = () => {
    window.print();
  };

  // Group History
  const now = Date.now();
  const oneDay = 24 * 60 * 60 * 1000;
  const chatList = Object.values(chats).sort((a, b) => b.timestamp - a.timestamp);
  const todayChats = chatList.filter((c) => now - c.timestamp < oneDay);
  const previousChats = chatList.filter((c) => now - c.timestamp >= oneDay);

  return (
    <div className="flex w-screen h-screen overflow-hidden bg-[#FAFAFA] dark:bg-[#0C0C0E] text-[#1A1A1A] dark:text-[#F4F4F5] relative">
      {/* Ambient Frosted Background Blur Orbs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0 select-none">
        <div className="absolute -top-40 -left-40 w-[36rem] h-[36rem] rounded-full bg-zinc-400/25 dark:bg-zinc-600/15 blur-[120px]" />
        <div className="absolute top-1/4 -right-40 w-[42rem] h-[42rem] rounded-full bg-neutral-300/25 dark:bg-zinc-800/25 blur-[140px]" />
        <div className="absolute -bottom-40 left-1/3 w-[38rem] h-[38rem] rounded-full bg-zinc-400/20 dark:bg-zinc-700/15 blur-[130px]" />
      </div>

      {/* 1. Left Sidebar with Frosted Glass & Monochrome Creative Touch */}
      <aside
        className={`h-full glass-sidebar flex flex-col transition-all duration-200 z-20 shrink-0 no-print ${
          sidebarOpen ? "w-[245px]" : "w-0 -translate-x-full border-r-0 overflow-hidden"
        }`}
      >
        {/* Sidebar Header */}
        <div className="p-4 flex items-center justify-between shrink-0">
          <button
            onClick={() => setSidebarOpen(false)}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8E8E93] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5] hover:bg-black/5 dark:hover:bg-white/10 transition"
            title="Collapse Sidebar"
          >
            <PanelLeft size={18} strokeWidth={1.8} />
          </button>
          <div className="flex items-center gap-2.5">
            <img src="/icon.png?v=2" alt="MOMO 1" className="w-6 h-6 rounded-lg object-contain shadow-xs" />
            <span className="text-sm font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]">MOMO 1</span>
          </div>
        </div>

        {/* Top Actions: New Chat & Apps/RAG (Monochrome) */}
        <div className="px-3 flex flex-col gap-1.5 shrink-0 mb-1">
          <button
            onClick={handleStartNewChat}
            className="p-2.5 bg-white/70 dark:bg-[#1C1C20]/70 border border-black/5 dark:border-white/10 rounded-xl flex items-center justify-center gap-2 text-[13.5px] font-semibold text-[#1A1A1A] dark:text-[#F4F4F5] shadow-xs hover:bg-white dark:hover:bg-[#25252A] transition"
          >
            <Plus size={16} strokeWidth={2.2} />
            <span>محادثة جديدة</span>
          </button>

          <button
            onClick={() => setActiveNav("apps")}
            className={`flex items-center gap-3 px-3 py-2 rounded-xl text-[13.5px] transition ${
              activeNav === "apps"
                ? "bg-black/5 dark:bg-white/10 font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]"
                : "text-[#555555] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10"
            }`}
          >
            <Database size={18} strokeWidth={1.8} className="text-zinc-600 dark:text-zinc-300" />
            <div className="flex items-center justify-between flex-1">
              <span>قاعدة المعرفة (RAG)</span>
              {ragDocs.length > 0 && (
                <span className="text-[10px] bg-black/5 dark:bg-white/10 text-zinc-700 dark:text-zinc-300 border border-black/5 dark:border-white/10 px-1.5 py-0.2 rounded-full font-semibold">
                  {ragDocs.length}
                </span>
              )}
            </div>
          </button>
        </div>

        {/* Creative Monochrome Telemetry Card (No Colors) */}
        <div className="mx-3 my-2 p-3 rounded-2xl bg-white/50 dark:bg-white/5 border border-black/5 dark:border-white/10 backdrop-blur-md shadow-xs flex flex-col gap-2 select-none shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold tracking-widest text-[#71717A] dark:text-[#A1A1AA] uppercase">
              MOMO 1 CORE
            </span>
            {/* 5-Bar Monochrome Equalizer */}
            <div className="flex items-end gap-1 h-3.5">
              <span className="w-1 bg-zinc-700 dark:bg-zinc-300 rounded-full eq-bar-1" />
              <span className="w-1 bg-zinc-700 dark:bg-zinc-300 rounded-full eq-bar-2" />
              <span className="w-1 bg-zinc-700 dark:bg-zinc-300 rounded-full eq-bar-3" />
              <span className="w-1 bg-zinc-700 dark:bg-zinc-300 rounded-full eq-bar-4" />
              <span className="w-1 bg-zinc-700 dark:bg-zinc-300 rounded-full eq-bar-5" />
            </div>
          </div>
          <div className="flex items-center gap-2 text-[10.5px] text-[#71717A] dark:text-[#A1A1AA]">
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-500 dark:bg-zinc-300 animate-pulse" />
            <span className="font-mono text-[9px] tracking-tight">STANDALONE • 100% LOCAL</span>
          </div>
        </div>

        {/* Chat History */}
        <div className="flex-1 overflow-y-auto px-3 pb-3">
          {todayChats.length > 0 && (
            <>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8E8E93] px-2 py-2">
                Today
              </div>
              {todayChats.map((c) => (
                <div
                  key={c.id}
                  onClick={() => handleLoadChat(c.id)}
                  className={`group flex items-center justify-between px-3 py-2 rounded-lg text-[13px] cursor-pointer transition mb-1 ${
                    activeChatId === c.id
                      ? "bg-[#EFEFEF] dark:bg-[#27272A] text-[#1A1A1A] dark:text-[#F4F4F5] font-medium"
                      : "text-[#555555] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#27272A]"
                  }`}
                >
                  <span className="truncate flex-1">{c.title}</span>
                  <button
                    onClick={(e) => handleDeleteChat(c.id, e)}
                    className="opacity-0 group-hover:opacity-100 text-[#8E8E93] hover:text-[#EF4444] p-1 transition"
                    title="Delete Chat"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </>
          )}

          {previousChats.length > 0 && (
            <>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8E8E93] px-2 py-2 mt-3">
                Previous 7 Days
              </div>
              {previousChats.map((c) => (
                <div
                  key={c.id}
                  onClick={() => handleLoadChat(c.id)}
                  className={`group flex items-center justify-between px-3 py-2 rounded-lg text-[13px] cursor-pointer transition mb-1 ${
                    activeChatId === c.id
                      ? "bg-[#EFEFEF] dark:bg-[#27272A] text-[#1A1A1A] dark:text-[#F4F4F5] font-medium"
                      : "text-[#555555] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#27272A]"
                  }`}
                >
                  <span className="truncate flex-1">{c.title}</span>
                  <button
                    onClick={(e) => handleDeleteChat(c.id, e)}
                    className="opacity-0 group-hover:opacity-100 text-[#8E8E93] hover:text-[#EF4444] p-1 transition"
                    title="Delete Chat"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </>
          )}
        </div>

        {/* Sidebar Footer: Settings at the VERY BOTTOM */}
        <div className="p-3 border-t border-[#ECECEC] dark:border-[#26262A] shrink-0">
          <button
            onClick={() => setActiveNav("settings")}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13.5px] transition ${
              activeNav === "settings"
                ? "bg-[#EFEFEF] dark:bg-[#27272A] font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]"
                : "text-[#555555] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#27272A]"
            }`}
          >
            <Settings size={18} strokeWidth={1.8} />
            <span className="flex-1 text-right">الإعدادات والتخصيص</span>
          </button>
        </div>
      </aside>

      {/* 2. Main Canvas */}
      <main className="flex-1 h-full flex flex-col relative overflow-hidden bg-transparent">
        {/* Top Header Bar with News Ticker */}
        <header className="glass-header h-14 px-4 flex items-center justify-between shrink-0 border-b border-black/5 dark:border-white/5 z-10 no-print gap-3">
          {!sidebarOpen && (
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                onClick={() => setSidebarOpen(true)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8E8E93] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5] hover:bg-black/5 dark:hover:bg-white/5 transition"
                title="Open Sidebar"
              >
                <PanelLeft size={19} strokeWidth={1.8} />
              </button>
              <img src="/icon.png?v=2" alt="MOMO 1" className="w-6 h-6 rounded-lg object-contain shadow-xs" />
              <span className="text-sm font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]">MOMO 1</span>
            </div>
          )}

          {/* Central 100-Suggestions News Ticker Marquee */}
          <div className="flex-1 mx-2 overflow-hidden relative max-w-full">
            <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-white/90 dark:from-[#111113]/90 to-transparent z-10" />
            <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white/90 dark:from-[#111113]/90 to-transparent z-10" />

            <div className="animate-ticker flex items-center gap-2.5 whitespace-nowrap">
              {tickerItems.concat(tickerItems).map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => handleApplySuggestion(item)}
                  className="px-2.5 py-1 rounded-full text-[12px] font-normal text-zinc-600 dark:text-zinc-300 bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-black/5 dark:border-white/10 transition flex items-center gap-1.5 cursor-pointer shrink-0"
                  title="انقر لتجربة هذا السؤال"
                >
                  <span className="text-[9px] opacity-40">✦</span>
                  <span>{item}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Right Header Actions: Export, Persona Tag & Engine Status */}
          <div className="flex items-center gap-3 shrink-0">
            {messages.length > 0 && (
              <div className="flex items-center gap-1 bg-black/5 dark:bg-white/5 px-2 py-1 rounded-lg">
                <button
                  onClick={handleExportMarkdown}
                  className="p-1 text-[#8E8E93] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5] text-xs flex items-center gap-1 transition"
                  title="تصدير كملف Markdown"
                >
                  <Download size={14} />
                  <span>MD</span>
                </button>
                <span className="text-[#D1D1D6] dark:text-[#333336]">|</span>
                <button
                  onClick={handleExportPrint}
                  className="p-1 text-[#8E8E93] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5] text-xs flex items-center gap-1 transition"
                  title="تصدير / طباعة PDF"
                >
                  <span>PDF</span>
                </button>
              </div>
            )}

            <div className="text-xs font-medium text-zinc-600 dark:text-zinc-400 flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-zinc-500 dark:bg-zinc-300 inline-block animate-pulse" />
              <span>{engineStatus}</span>
            </div>
          </div>
        </header>

        {/* Chat Scroll Area */}
        <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-4 py-6 flex flex-col">
          {/* Clean Canvas when empty */}
          {messages.length === 0 ? (
            <div className="flex-1" />
          ) : (
            /* Active Message Stream */
            <div className="max-w-[760px] w-full mx-auto flex flex-col gap-6 select-text pb-4">
              {messages.map((msg, idx) => (
                <div
                  key={idx}
                  dir="auto"
                  className={`flex flex-col w-full ${msg.role === "user" ? "items-end" : "items-start"}`}
                >
                  {msg.role === "user" ? (
                    <div
                      dir="auto"
                      className="bg-[#F4F4F4] dark:bg-[#222225] text-[#1A1A1A] dark:text-[#F4F4F5] px-4 py-2.5 rounded-2xl max-w-[80%] text-[15px] leading-relaxed break-words shadow-sm"
                    >
                      {msg.display || msg.content}
                    </div>
                  ) : (
                    <div className="flex items-start gap-3 w-full group">
                      <img
                        src="/icon.png?v=2"
                        alt="MOMO 1"
                        className="w-7 h-7 rounded-lg object-contain shrink-0 mt-0.5 shadow-xs"
                      />
                      <div className="flex-1 min-w-0 flex flex-col">
                        {/* Assistant Content */}
                        <div
                          dir="auto"
                          className="w-full text-[#1A1A1A] dark:text-[#F4F4F5] text-[15px] leading-relaxed break-words prose dark:prose-invert max-w-none"
                        >
                        {isStreaming && idx === messages.length - 1 && !msg.content ? (
                          /* WhatsApp-style 3-Dot Animated Typing Bubble */
                          <div className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#F0F2F5] dark:bg-[#202C33] rounded-full shadow-xs">
                            <span className="wa-dot" />
                            <span className="wa-dot" />
                            <span className="wa-dot" />
                          </div>
                        ) : (
                          <>
                            <ReactMarkdown
                              remarkPlugins={[remarkGfm]}
                              components={{
                                code({ node, inline, className, children, ...props }: any) {
                                  const match = /language-(\w+)/.exec(className || "");
                                  const codeString = String(children).replace(/\n$/, "");

                                  if (!inline && match) {
                                    return (
                                      <CodeBlock language={match[1]} value={codeString} />
                                    );
                                  }
                                  return (
                                    <code
                                      className="bg-[#F8F8F8] dark:bg-[#1A1A1E] border border-[#E8E8E8] dark:border-[#2D2D33] px-1.5 py-0.5 rounded text-[13.5px] font-mono"
                                      {...props}
                                    >
                                      {children}
                                    </code>
                                  );
                                },
                              }}
                            >
                              {msg.content}
                            </ReactMarkdown>
                            {isStreaming && idx === messages.length - 1 && (
                              <span className="inline-flex items-center gap-1 ml-2 align-middle">
                                <span className="wa-dot !w-1.5 !h-1.5" />
                                <span className="wa-dot !w-1.5 !h-1.5" />
                                <span className="wa-dot !w-1.5 !h-1.5" />
                              </span>
                            )}
                          </>
                        )}
                      </div>

                      {/* Action Bar (Audio Listen & Copy) */}
                      {!isStreaming && msg.content && (
                        <div className="flex items-center gap-2 mt-2 opacity-0 group-hover:opacity-100 transition-opacity no-print">
                          <button
                            onClick={() => handlePlayVoice(msg.content, idx)}
                            className="p-1 text-[#8E8E93] hover:text-[#2563EB] text-xs flex items-center gap-1 rounded hover:bg-[#F4F4F4] dark:hover:bg-[#222225] transition"
                            title={playingAudioIdx === idx ? "إيقاف الصوت" : "استماع للرد بصوت طبيعي"}
                          >
                            {playingAudioIdx === idx ? (
                              <>
                                <VolumeX size={14} className="text-[#EF4444]" />
                                <span className="text-[#EF4444] text-[11px]">إيقاف</span>
                              </>
                            ) : (
                              <>
                                <Volume2 size={14} />
                                <span className="text-[11px]">استماع 🔊</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3. Bottom Input Area */}
        <div className="shrink-0 w-full px-4 pb-4 pt-2 flex flex-col items-center justify-center bg-transparent no-print">
          <div className="w-full max-w-[740px] glass-input-box rounded-[24px] px-4 py-3 flex flex-col shadow-sm focus-within:shadow-md transition">
            {/* Attached File / Image Chip Preview */}
            {attachedFile && (
              <div className="flex items-center gap-2 mb-2">
                <div className="inline-flex items-center gap-2 bg-white dark:bg-[#2A2A2E] border border-[#E5E5E5] dark:border-[#3A3A40] px-3 py-1 rounded-xl text-xs text-[#1A1A1A] dark:text-[#F4F4F5] shadow-sm">
                  {attachedFile.isImage ? (
                    <>
                      {attachedFile.dataUrl && (
                        <img src={attachedFile.dataUrl} alt="preview" className="w-5 h-5 rounded object-cover" />
                      )}
                      <ImageIcon size={14} strokeWidth={1.8} className="text-[#10B981]" />
                    </>
                  ) : (
                    <FileText size={14} strokeWidth={1.8} className="text-[#3B82F6]" />
                  )}
                  <span className="max-w-[260px] truncate">{attachedFile.name} ({attachedFile.sizeKb} KB)</span>
                  {ocrLoading && <span className="text-[10px] text-[#3B82F6] animate-pulse">جاري استخراج نصوص OCR...</span>}
                  <button
                    onClick={() => setAttachedFile(null)}
                    className="text-[#8E8E93] hover:text-[#EF4444] transition"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* Auto Expanding Textarea */}
            <textarea
              ref={textareaRef}
              rows={1}
              dir="auto"
              value={inputText}
              onChange={handleTextareaInput}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (isStreaming) {
                    handleStopStreaming();
                  } else {
                    handleSendMessage();
                  }
                }
              }}
              placeholder={isListening ? "🎙️ جاري الاستماع إلى صوتك الآن..." : "Send a message... / اكتب رسالتك..."}
              className={`w-full bg-transparent border-0 outline-none resize-none text-[15px] leading-normal text-[#1A1A1A] dark:text-[#F4F4F5] placeholder-[#8E8E93] min-h-[38px] max-h-[160px] overflow-y-auto ${
                isListening ? "placeholder-red-500 font-medium" : ""
              }`}
            />

            {/* Bottom-Right Action Bar */}
            <div className="flex items-center justify-between mt-2 pt-1">
              {/* Left Action Buttons */}
              <div className="flex items-center gap-2">
                {/* File / Image Attach Button */}
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-8 h-8 rounded-full bg-white dark:bg-[#2A2A2E] border border-[#E5E5E5] dark:border-[#3A3A40] flex items-center justify-center text-[#555555] dark:text-[#A1A1AA] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5] shadow-sm hover:scale-105 transition"
                  title="إرفاق ملف (PDF, Word, Code, Image)"
                >
                  <Paperclip size={16} strokeWidth={1.8} />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  onChange={handleFileChange}
                  className="hidden"
                  accept=".pdf,.docx,.txt,.md,.json,.csv,.py,.js,.html,.css,.png,.jpg,.jpeg,.webp"
                />

                {/* Microphone Button (STT) */}
                <button
                  onClick={toggleSpeechRecognition}
                  className={`w-8 h-8 rounded-full border flex items-center justify-center shadow-sm hover:scale-105 transition ${
                    isListening
                      ? "bg-red-500 border-red-500 text-white animate-pulse"
                      : "bg-white dark:bg-[#2A2A2E] border-[#E5E5E5] dark:border-[#3A3A40] text-[#555555] dark:text-[#A1A1AA] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5]"
                  }`}
                  title={isListening ? "إيقاف التسجيل الصوتي" : "تحدث بصوتك (Speech-to-Text)"}
                >
                  {isListening ? <MicOff size={16} /> : <Mic size={16} strokeWidth={1.8} />}
                </button>

                {/* Knowledge Base (RAG) Globe Toggle */}
                <button
                  onClick={() => setIsRagActive(!isRagActive)}
                  className={`w-8 h-8 rounded-full border flex items-center justify-center shadow-sm hover:scale-105 transition ${
                    isRagActive
                      ? "bg-[#2563EB] border-[#2563EB] text-white"
                      : "bg-white dark:bg-[#2A2A2E] border-[#E5E5E5] dark:border-[#3A3A40] text-[#555555] dark:text-[#A1A1AA] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5]"
                  }`}
                  title={isRagActive ? "قاعدة المعرفة (RAG) مفعلة" : "تفعيل البحث في مستندات قاعدة المعرفة"}
                >
                  <Globe size={16} strokeWidth={1.8} />
                </button>
              </div>

              {/* Right Action Buttons */}
              <div className="flex items-center gap-2">
                {/* Model Selector Dropdown Pill */}
                <div className="relative">
                  <button
                    onClick={() => setModelDropdownOpen(!modelDropdownOpen)}
                    className="bg-white dark:bg-[#2A2A2E] border border-[#E5E5E5] dark:border-[#3A3A40] px-3 py-1.5 rounded-[18px] flex items-center gap-1.5 text-xs font-medium text-[#1A1A1A] dark:text-[#F4F4F5] shadow-sm hover:bg-[#F0F0F0] dark:hover:bg-[#35353A] transition"
                  >
                    <span>{currentModel}</span>
                    <ChevronDown size={12} strokeWidth={2.2} />
                  </button>

                  {modelDropdownOpen && (
                    <div className="absolute bottom-full right-0 mb-2 w-56 bg-white dark:bg-[#2A2A2E] border border-[#ECECEC] dark:border-[#26262A] rounded-xl shadow-lg p-1.5 flex flex-col z-50">
                      <div
                        onClick={() => {
                          setCurrentModel("momo1-pro");
                          setModelDropdownOpen(false);
                        }}
                        className={`p-2 rounded-lg text-xs cursor-pointer transition ${
                          currentModel === "momo1-pro"
                            ? "bg-[#EFEFEF] dark:bg-[#35353A] font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]"
                            : "text-[#555555] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#35353A]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span>momo1-pro</span>
                          <span className="text-[10px] bg-[#3B82F6]/10 text-[#3B82F6] px-1.5 py-0.5 rounded-full font-medium">ذكي ومتقن</span>
                        </div>
                        <div className="text-[10.5px] text-[#8E8E93] font-normal mt-0.5">3.1B • تفكير عميق، فصاحة لغوية وبرمجة</div>
                      </div>
                      <div
                        onClick={() => {
                          setCurrentModel("momo1-turbo");
                          setModelDropdownOpen(false);
                        }}
                        className={`p-2 rounded-lg text-xs cursor-pointer transition ${
                          currentModel === "momo1-turbo"
                            ? "bg-[#EFEFEF] dark:bg-[#35353A] font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]"
                            : "text-[#555555] dark:text-[#A1A1AA] hover:bg-[#EFEFEF] dark:hover:bg-[#35353A]"
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span>momo1-turbo</span>
                          <span className="text-[10px] bg-emerald-500/10 text-emerald-600 px-1.5 py-0.5 rounded-full font-medium">سريع جداً</span>
                        </div>
                        <div className="text-[10.5px] text-[#8E8E93] font-normal mt-0.5">1.5B • ردود لحظية فائقة السرعة</div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Send / Stop Button */}
                <button
                  onClick={isStreaming ? handleStopStreaming : handleSendMessage}
                  disabled={!isStreaming && !inputText.trim() && !attachedFile}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition ${
                    isStreaming
                      ? "bg-[#1A1A1A] dark:bg-white text-white dark:text-[#121214] cursor-pointer hover:scale-105"
                      : inputText.trim() || attachedFile
                      ? "bg-[#1A1A1A] dark:bg-white text-white dark:text-[#121214] shadow-sm hover:scale-105 cursor-pointer"
                      : "bg-[#E2E2E2] dark:bg-[#333338] text-[#A0A0A0] dark:text-[#77777D] cursor-not-allowed"
                  }`}
                  title={isStreaming ? "Stop generation" : "Send message"}
                >
                  {isStreaming ? (
                    <Square size={12} fill="currentColor" />
                  ) : (
                    <ArrowUp size={16} strokeWidth={2.4} />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* AI Disclaimer Note */}
          <p className="mt-2 text-center text-[11.5px] text-[#8E8E93] dark:text-[#71717A] select-none tracking-normal">
            MOMO 1 ذكاء اصطناعي قد يرتكب أخطاء، لذا يُرجى التحقق دائماً من المعلومات المهمة.
          </p>
        </div>
      </main>

      {/* 4. Settings Modal with Personas & Preferences (No Prompt Editing) */}
      {activeNav === "settings" && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-md flex items-center justify-center z-50 p-4">
          <div className="glass-surface bg-white/95 dark:bg-[#18181B]/95 border border-black/10 dark:border-white/10 rounded-2xl w-full max-w-[560px] p-6 shadow-2xl max-h-[88vh] overflow-y-auto">
            {/* Header */}
            <div className="flex justify-between items-center mb-6 pb-3 border-b border-black/5 dark:border-white/5">
              <div className="flex items-center gap-3">
                <img src="/icon.png?v=2" alt="MOMO 1" className="w-9 h-9 rounded-xl object-contain shadow-sm" />
                <div>
                  <h3 className="text-base font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]">MOMO 1</h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">الإعدادات وتفضيلات النظام</p>
                </div>
              </div>
              <button
                onClick={() => setActiveNav("chat")}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-black/5 dark:hover:bg-white/5 transition"
              >
                <X size={18} />
              </button>
            </div>

            {/* AI Operation Mode (Personas) */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2.5">
                <label className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
                  نمط تشغيل الذكاء الاصطناعي (AI Operation Mode)
                </label>
                <span className="text-[11px] text-zinc-400 dark:text-zinc-500">اختر أسلوب عمل MOMO 1</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Object.entries(PRESET_PERSONAS).map(([key, p]) => {
                  const isActive = selectedPersona === key;
                  return (
                    <div
                      key={key}
                      onClick={() => {
                        setSelectedPersona(key);
                        localStorage.setItem("momo1_persona", key);
                      }}
                      className={`p-3 rounded-xl border text-xs cursor-pointer transition flex flex-col justify-between ${
                        isActive
                          ? "border-zinc-800 dark:border-zinc-200 bg-zinc-900/5 dark:bg-white/10 font-semibold text-zinc-900 dark:text-zinc-100 shadow-xs"
                          : "border-black/5 dark:border-white/5 hover:bg-black/5 dark:hover:bg-white/5 text-zinc-600 dark:text-zinc-300"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-medium text-[13px]">{p.title}</span>
                        {isActive && <Check size={14} className="text-zinc-900 dark:text-zinc-100 shrink-0" />}
                      </div>
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                        {p.desc}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Storage & Auto Archive */}
            <div className="mb-5 p-3.5 rounded-xl border border-black/5 dark:border-white/5 bg-black/[0.02] dark:bg-white/[0.02] flex items-center justify-between">
              <div>
                <div className="font-medium text-sm text-[#1A1A1A] dark:text-[#F4F4F5]">الذاكرة والأرشفة التلقائية</div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  حفظ تلقائي لكل محادثة بصيغة Markdown (.md) وفهرستها في RAG
                </div>
              </div>
              <span className="px-2.5 py-1 text-[11px] font-medium rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                مفعّل دائماً
              </span>
            </div>

            {/* Dark Mode Switch */}
            <div className="flex items-center justify-between py-3.5 border-t border-black/5 dark:border-white/5 text-sm">
              <div>
                <div className="font-medium text-[#1A1A1A] dark:text-[#F4F4F5]">الوضع الداكن (Dark Mode)</div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">التبديل بين المظهر الفاتح والداكن</div>
              </div>
              <input
                type="checkbox"
                checked={darkMode}
                onChange={(e) => setDarkMode(e.target.checked)}
                className="w-5 h-5 accent-zinc-700 dark:accent-zinc-300 cursor-pointer"
              />
            </div>

            {/* System Info */}
            <div className="py-3.5 border-t border-black/5 dark:border-white/5 text-sm flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-medium text-[#1A1A1A] dark:text-[#F4F4F5]">طبيعة التشغيل</div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">Windows Native Application</div>
                </div>
                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                  100% محلي • دون إنترنت
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400 pt-1">
                <span>سعة نافذة السياق (Context Window)</span>
                <span className="font-mono font-medium text-zinc-700 dark:text-zinc-300">20,480 Tokens</span>
              </div>
            </div>

            {/* Developer Info */}
            <div className="flex items-center justify-between pt-3.5 border-t border-black/5 dark:border-white/5 text-sm">
              <div>
                <div className="font-medium text-[#1A1A1A] dark:text-[#F4F4F5]">المطور والمبرمج (Developer)</div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Sole Creator & Engineer</div>
              </div>
              <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                محمد شعبان (Mohamed Shaaban)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 5. Apps & RAG Knowledge Base Dashboard Modal */}
      {activeNav === "apps" && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#18181A] border border-[#ECECEC] dark:border-[#26262A] rounded-2xl w-[90%] max-w-[620px] p-6 shadow-xl max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center mb-3 shrink-0">
              <div className="flex items-center gap-2">
                <Database size={20} className="text-[#3B82F6]" />
                <h3 className="text-lg font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]">قاعدة المعرفة والمستندات (Local RAG)</h3>
              </div>
              <button
                onClick={() => setActiveNav("chat")}
                className="text-[#8E8E93] hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5] p-1"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-[#8E8E93] mb-4 shrink-0">
              فهرسة المستندات محلياً باستخدام موديل <b>BAAI/bge-m3</b> فائق الدقة. استفسر عن أي شيء في ملفاتك وسيستشهد MOMO 1 بها بدقة.
            </p>

            {/* Upload Zone */}
            <div
              onClick={() => ragUploadInputRef.current?.click()}
              className="border-2 border-dashed border-[#E5E5E5] dark:border-[#333338] hover:border-[#3B82F6] rounded-xl p-5 flex flex-col items-center justify-center cursor-pointer transition mb-4 shrink-0 bg-[#FBFBFB] dark:bg-[#1E1E22]"
            >
              <input
                ref={ragUploadInputRef}
                type="file"
                onChange={handleRagUpload}
                className="hidden"
                accept=".pdf,.docx,.txt,.md,.json,.csv,.py,.js"
              />
              <Database size={28} className="text-[#3B82F6] mb-2" />
              <div className="text-xs font-semibold text-[#1A1A1A] dark:text-[#F4F4F5]">
                {ragUploading ? "جاري قراءة وفهرسة المستند محلياً..." : "اضغط لرفع مستند إلى قاعدة المعرفة (PDF, DOCX, TXT, Code)"}
              </div>
              <div className="text-[11px] text-[#8E8E93] mt-0.5">يتم تقسيم المستند وتوليد تضمينات 1024d وحفظها في SQLite</div>
            </div>

            {/* Document List */}
            <div className="flex-1 overflow-y-auto mb-4 border border-[#ECECEC] dark:border-[#26262A] rounded-xl divide-y divide-[#ECECEC] dark:divide-[#26262A]">
              {ragDocs.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#8E8E93]">
                  لا توجد مستندات مفهرسة بعد. ارفع أول مستند بالأعلى لتفعيل البحث الذكي!
                </div>
              ) : (
                ragDocs.map((doc) => (
                  <div key={doc.id} className="p-3 flex items-center justify-between hover:bg-[#F9F9F9] dark:hover:bg-[#222225] transition text-xs">
                    <div className="flex items-center gap-2.5 truncate flex-1">
                      {doc.filename.startsWith("chat_") ? (
                        <MessageSquare size={16} className="text-[#10B981] shrink-0" />
                      ) : (
                        <FileText size={16} className="text-[#3B82F6] shrink-0" />
                      )}
                      <div className="truncate">
                        <div className="font-semibold text-[#1A1A1A] dark:text-[#F4F4F5] truncate flex items-center gap-2">
                          <span className="truncate">{doc.filename}</span>
                          {doc.filename.startsWith("chat_") && (
                            <span className="text-[10px] bg-[#10B981]/10 text-[#10B981] px-1.5 py-0.2 rounded-full font-medium shrink-0">
                              محادثة تلقائية
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-[#8E8E93] flex items-center gap-2 mt-0.5">
                          <span>{doc.size_kb} KB</span>
                          <span>•</span>
                          <span>{doc.chunk_count} مقطع متجهي</span>
                          <span>•</span>
                          <span>{new Date(doc.created_at).toLocaleDateString("ar-EG")}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => handleDeleteRagDoc(doc.id)}
                      className="p-1.5 text-[#8E8E93] hover:text-[#EF4444] rounded-lg transition"
                      title="حذف المستند"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Test Semantic Search Box */}
            <div className="shrink-0 flex items-center gap-2">
              <input
                type="text"
                value={ragSearchQuery}
                onChange={(e) => setRagSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleRagSearchTest()}
                placeholder="جرّب بحثاً دلالياً في مستنداتك..."
                className="flex-1 text-xs px-3 py-2 rounded-xl border border-[#ECECEC] dark:border-[#26262A] bg-[#F9F9F9] dark:bg-[#202023] outline-none"
              />
              <button
                onClick={handleRagSearchTest}
                className="px-3.5 py-2 bg-[#2563EB] text-white rounded-xl text-xs font-semibold hover:bg-[#1D4ED8] transition"
              >
                بحث تجريبي
              </button>
            </div>

            {/* Search Test Preview */}
            {ragSearchResults.length > 0 && (
              <div className="mt-3 p-3 bg-[#F4F4F5] dark:bg-[#222225] rounded-xl text-xs max-h-36 overflow-y-auto shrink-0">
                <div className="font-semibold mb-1 text-[#2563EB]">نتائج البحث الأكثر صلة:</div>
                {ragSearchResults.map((r, i) => (
                  <div key={i} className="mb-1.5 border-b border-[#E5E5E5] dark:border-[#333338] pb-1">
                    <div className="text-[10.5px] font-medium text-[#8E8E93]">
                      [{r.filename}] - نسبة التطابق: {Math.round(r.score * 100)}%
                    </div>
                    <div className="text-[11.5px] mt-0.5">{r.text}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Interactive Code Block with Copy, Python Execution, and HTML Live Preview
function CodeBlock({ language, value }: { language: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [execResult, setExecResult] = useState<{ stdout: string; stderr: string; exitCode: number; durationMs: number } | null>(null);
  const [previewMode, setPreviewMode] = useState(false);

  const isPython = ["python", "py"].includes(language.toLowerCase());
  const isHtml = ["html", "svg", "xml"].includes(language.toLowerCase());

  const handleCopy = () => {
    navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRunCode = async () => {
    setIsRunning(true);
    setExecResult(null);
    try {
      const res = await fetch("/api/code/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: value, language })
      });


      if (res.ok) {
        const data = await res.json();
        setExecResult({
          stdout: data.stdout || "",
          stderr: data.stderr || "",
          exitCode: data.exit_code,
          durationMs: data.duration_ms
        });


      }
    } catch (err: any) {
      setExecResult({
        stdout: "",
        stderr: "فشل الاتصال بمحرك التشغيل: " + err.message,
        exitCode: 1,
        durationMs: 0
      });


    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="relative my-3 rounded-xl overflow-hidden border border-[#E8E8E8] dark:border-[#2D2D33] bg-[#F8F8F8] dark:bg-[#1A1A1E]">
      {/* Code Header Bar */}
      <div className="flex justify-between items-center px-3.5 py-1.5 text-xs text-[#8E8E93] bg-black/[0.03] dark:bg-white/[0.03] border-b border-[#E8E8E8] dark:border-[#2D2D33]">
        <div className="flex items-center gap-2">
          <span className="font-mono">{language}</span>
          {isPython && (
            <button
              onClick={handleRunCode}
              disabled={isRunning}
              className="flex items-center gap-1 text-[11px] bg-[#10B981]/10 text-[#10B981] hover:bg-[#10B981]/20 px-2 py-0.5 rounded font-semibold transition"
              title="تشغيل الكود محلياً فوراً"
            >
              <Play size={11} fill="currentColor" />
              <span>{isRunning ? "جاري التشغيل..." : "تشغيل ▶"}</span>
            </button>
          )}
          {isHtml && (
            <button
              onClick={() => setPreviewMode(!previewMode)}
              className="flex items-center gap-1 text-[11px] bg-[#3B82F6]/10 text-[#3B82F6] hover:bg-[#3B82F6]/20 px-2 py-0.5 rounded font-semibold transition"
              title="معاينة الواجهة"
            >
              <Eye size={11} />
              <span>{previewMode ? "عرض الكود" : "معاينة حية 👁️"}</span>
            </button>
          )}
        </div>

        <button
          onClick={handleCopy}
          className="flex items-center gap-1 hover:text-[#1A1A1A] dark:hover:text-[#F4F4F5] transition"
        >
          {copied ? <Check size={12} className="text-[#10B981]" /> : <Copy size={12} />}
          <span>{copied ? "Copied!" : "Copy"}</span>
        </button>
      </div>

      {/* Code Body or Live Preview */}
      {previewMode && isHtml ? (
        <div className="p-3 bg-white dark:bg-black min-h-[160px]">
          <iframe
            srcDoc={value}
            title="HTML Preview"
            className="w-full h-64 border-0 rounded bg-white"
            sandbox="allow-scripts"
          />
        </div>
      ) : (
        <pre className="p-3.5 overflow-x-auto text-[13.5px] font-mono leading-relaxed">
          <code>{value}</code>
        </pre>
      )}

      {/* Code Execution Terminal Output */}
      {execResult && (
        <div className="border-t border-[#E8E8E8] dark:border-[#2D2D33] bg-[#0F172A] text-[#F8FAFC] p-3 text-xs font-mono">
          <div className="flex items-center justify-between text-[#94A3B8] pb-1.5 border-b border-[#334155] mb-1.5 text-[10.5px]">
            <span>مخرجات التشغيل ({execResult.durationMs}ms)</span>
            <span className={execResult.exitCode === 0 ? "text-emerald-400" : "text-rose-400"}>
              {execResult.exitCode === 0 ? "اكتمل بنجاح (Exit 0)" : `خطأ (Exit ${execResult.exitCode})`}
            </span>
          </div>
          {execResult.stdout && <pre className="whitespace-pre-wrap">{execResult.stdout}</pre>}
          {execResult.stderr && (
            <pre className="text-rose-400 whitespace-pre-wrap mt-1">{execResult.stderr}</pre>
          )}
        </div>
      )}
    </div>
  );
}
