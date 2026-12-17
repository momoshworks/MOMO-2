import React, { useState, useEffect, useRef, lazy, Suspense } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ApiKeysConfig } from "./components/SettingsModal";
import { DotPattern } from "@/components/ui/dot-pattern";
import { BottomMenu } from "@/components/ui/bottom-menu";
import { resolveApiUrl } from "@/lib/utils";

const UsefulToolsHub = lazy(() =>
  import("./components/UsefulToolsHub").then((m) => ({ default: m.UsefulToolsHub })),
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })),
);
const OpenCodeCliModal = lazy(() =>
  import("./components/OpenCodeCliModal").then((m) => ({ default: m.OpenCodeCliModal })),
);
import {
  PanelRight,
  MessageSquare,
  Terminal,
  User,
  Settings,
  Plus,
  Paperclip,
  Globe,
  ArrowRight,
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
  HardDrive,
  Monitor,
  Download,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  History,
  Sun,
  Moon,
  ArrowUpCircle,
  Camera,
} from "lucide-react";

interface ChatAttachment {
  name: string;
  sizeKb: number;
  ext?: string;
  isImage?: boolean;
  dataUrl?: string;
  content?: string;
}

interface WebSource {
  title: string;
  url: string;
  snippet: string;
}

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  display?: string;
  status?: string;
  attachment?: ChatAttachment;
  sources?: WebSource[];
}

interface ChatSession {
  id: string;
  title: string;
  timestamp: number;
  messages: ChatMessage[];
}

interface MediaItem {
  id: number;
  filename: string;
  stored_name: string;
  ext: string;
  size_kb: number;
  is_image: boolean;
  extracted_text?: string;
  url: string;
  created_at: string;
}

function splitThinkingAndAnswer(raw: string): { thinking: string; answer: string } {
  const openTag = "<think>";
  const closeTag = "</think>";
  const start = raw.indexOf(openTag);
  if (start === -1) {
    return { thinking: "", answer: raw };
  }
  const end = raw.indexOf(closeTag, start + openTag.length);
  if (end === -1) {
    return {
      thinking: raw.slice(start + openTag.length).trim(),
      answer: raw.slice(0, start).trim(),
    };
  }
  const thinking = raw.slice(start + openTag.length, end).trim();
  const answer = `${raw.slice(0, start)} ${raw.slice(end + closeTag.length)}`.trim();
  return { thinking, answer };
}

const PRESET_PERSONAS: Record<string, { title: string; desc: string; prompt: string }> = {
  universal: {
    title: "⚡ المساعد الشامل لجميع العمليات",
    desc: "مجهز ومبرمج لجميع العمليات: برمجة، تحليل، كتابة، وحل مشكلات دون قيود",
    prompt: `أنت مساعد ذكاء اصطناعي ذكي وعملي يساعد المستخدم في البرمجة، التحليل، الكتابة، والبحث.
قواعد الأداء:
1. أجب بدقة ووضوح وبشكل مباشر ومفيد دون حشو أو تكرار.
2. أجب بنفس لغة المستخدم فقط (العربية للعربية، والإنجليزية للإنجليزية) بدون خلط لغات.
3. ركّز على حل طلب المستخدم مباشرة.`
  },
  coder: {
    title: "💻 مهندس البرمجيات الخبير",
    desc: "متخصص في كتابة كود نظيف، مراجعة الثغرات، وهندسة البرمجيات",
    prompt: `أنت مهندس برمجيات خبير (Senior Software Engineer).
مهمتك: تقديم حلول برمجية متقنة وفق أفضل المعايير (Clean Code, SOLID, DRY) مع شروحات واضحة ومختصرة لكيفية التشغيل وتجنب الأخطاء.`
  },
  general: {
    title: "🌟 المساعد العام الذكي",
    desc: "متوازن، لبق، وسريع البديهة لجميع الاستخدامات اليومية",
    prompt: `أنت مساعد ذكاء اصطناعي متوازن، لبق، وسريع البديهة.
أجب دائماً بوضوح واحترافية وبشكل مباشر ومفيد دون تكرار.`
  },
  researcher: {
    title: "📚 الباحث والملخص الأكاديمي",
    desc: "تحليل معمق للأبحاث والمستندات واستخراج النقاط الجوهرية",
    prompt: `أنت باحث وملخص أكاديمي متخصص في تحليل النصوص والمستندات بدقة، واستخلاص الحقائق والأفكار الجوهرية بأسلوب علمي واضح وموضوعي.`
  },
  writer: {
    title: "✍️ الكاتب والمترجم الاحترافي",
    desc: "صياغة نصوص إبداعية وترجمة دقيقة بالغة الفصاحة والبيان",
    prompt: `أنت كاتب ومترجم احترافي تتميز بالبلاغة والأسلوب الواضح والترجمة الدقيقة بين العربية والإنجليزية.`
  }
};

// Helper to encode Float32 PCM samples into a standard 16-bit Mono WAV Blob (16kHz)
function encodeWavBlob(samples: Float32Array[], sourceSampleRate: number): Blob {
  const totalLength = samples.reduce((acc, curr) => acc + curr.length, 0);
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of samples) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  const targetSampleRate = 16000;
  const ratio = sourceSampleRate / targetSampleRate;
  const newLength = Math.round(totalLength / ratio);
  const downsampled = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const origIdx = Math.round(i * ratio);
    downsampled[i] = merged[origIdx] || 0;
  }

  const buffer = new ArrayBuffer(44 + downsampled.length * 2);
  const view = new DataView(buffer);

  function writeStr(pos: number, str: string) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(pos + i, str.charCodeAt(i));
    }
  }

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + downsampled.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, downsampled.length * 2, true);

  offset = 44;
  for (let i = 0; i < downsampled.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, downsampled[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }

  return new Blob([view], { type: "audio/wav" });
}

export default function App() {
  // Layout & Navigation State
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeNav, setActiveNav] = useState<"chat" | "apps" | "websites" | "code" | "settings">("chat");

  // User Profile & Theme State
  const [userName, setUserName] = useState<string>(() => localStorage.getItem("momo1_user_name") || "");
  const [userAvatar, setUserAvatar] = useState<string>(() => localStorage.getItem("momo2_user_avatar") || "");
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    localStorage.getItem("momo2_theme") === "light" ? "light" : "dark",
  );
  const [nameDraft, setNameDraft] = useState<string>("");
  const [showNameModal, setShowNameModal] = useState<boolean>(false);

  // Auto-Update State
  const [updateStatus, setUpdateStatus] = useState<{
    checked?: boolean;
    current_version?: string;
    latest_version?: string;
    has_update?: boolean;
    download_url?: string;
    release_url?: string;
    notes?: string;
    error?: string;
  } | null>(null);
  const [updatePopoverOpen, setUpdatePopoverOpen] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);

  const checkAppUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await fetch("/api/system/check_update");
      if (res.ok) {
        const data = await res.json();
        setUpdateStatus({ ...data, checked: true });
      }
    } catch {}
    finally {
      setCheckingUpdate(false);
    }
  };

  const installAppUpdate = async () => {
    if (!updateStatus?.download_url) return;
    setInstallingUpdate(true);
    try {
      const res = await fetch("/api/system/install_update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ download_url: updateStatus.download_url }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        setUpdateStatus((prev) =>
          prev ? { ...prev, error: data?.error || "فشل تثبيت التحديث" } : prev
        );
      }
    } catch (e: any) {
      setUpdateStatus((prev) =>
        prev ? { ...prev, error: e?.message || "فشل تنزيل التحديث" } : prev
      );
    } finally {
      setInstallingUpdate(false);
    }
  };

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "light") {
      root.classList.remove("dark");
      root.classList.add("light");
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
    }
    localStorage.setItem("momo2_theme", theme);
  }, [theme]);

  const handleSaveUserAvatar = async (avatarDataUrl: string) => {
    setUserAvatar(avatarDataUrl);
    localStorage.setItem("momo2_user_avatar", avatarDataUrl);
    try {
      await fetch("/api/settings/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_name: userName, user_avatar: avatarDataUrl, theme }),
      });
    } catch {}
  };

  const handleSaveUserName = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = nameDraft.trim();
    if (!cleaned) return;
    setUserName(cleaned);
    localStorage.setItem("momo1_user_name", cleaned);
    setShowNameModal(false);
    try {
      await fetch("/api/settings/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_name: cleaned }),
      });
    } catch {
      // Offline localStorage fallback already persisted
    }
  };

  // Model, Routing, Web Search & Local Engine Config State
  const [currentModel, setCurrentModel] = useState<string>("");
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [useWebSearch, setUseWebSearch] = useState(false);
  const [screenCapturing, setScreenCapturing] = useState(false);
  const [localGgufModels, setLocalGgufModels] = useState<{ id: string; name: string; badge?: string }[]>([]);
  const [ollamaModels, setOllamaModels] = useState<{ id: string; name: string; badge?: string; thinking?: boolean }[]>([]);
  const [localServerModels, setLocalServerModels] = useState<{ id: string; name: string; badge?: string }[]>([]);
  const [refreshingModels, setRefreshingModels] = useState(false);
  const [apiKeys, setApiKeys] = useState<ApiKeysConfig>(() => {
    try {
      const saved = localStorage.getItem("momo2_engine_config") || localStorage.getItem("momo1_api_keys");
      const parsed = saved ? JSON.parse(saved) : {};
      return {
        ollama_url:
          typeof parsed?.ollama_url === "string" && parsed.ollama_url.trim()
            ? parsed.ollama_url.trim()
            : "http://127.0.0.1:11434",
        opencode: typeof parsed?.opencode === "string" ? parsed.opencode : "",
      };
    } catch {
      return { ollama_url: "http://127.0.0.1:11434", opencode: "" };
    }
  });
  const handleSaveApiKeys = (keys: ApiKeysConfig) => {
    const sanitized: ApiKeysConfig = {
      ollama_url: keys.ollama_url || "http://127.0.0.1:11434",
      opencode: keys.opencode || "",
    };
    setApiKeys(sanitized);
    try {
      localStorage.setItem("momo2_engine_config", JSON.stringify(sanitized));
      localStorage.setItem("momo1_api_keys", JSON.stringify(sanitized));
    } catch {}
    fetch("/api/settings/api_keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sanitized),
    }).catch(() => {});
  };
  const [selectedPersona, setSelectedPersona] = useState<string>(() => {
    const saved = localStorage.getItem("momo1_persona");
    return saved && PRESET_PERSONAS[saved] && saved !== "coder" ? saved : "universal";
  });
  const [sendKeyMode, setSendKeyMode] = useState<"enter" | "ctrl+enter">(() => {
    const saved = localStorage.getItem("momo1_send_key");
    return saved === "ctrl+enter" ? "ctrl+enter" : "enter";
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
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [playingAudioIdx, setPlayingAudioIdx] = useState<number | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const audioSamplesRef = useRef<Float32Array[]>([]);

  // File & Attachment
  const [attachedFile, setAttachedFile] = useState<{
    name: string;
    sizeKb: number;
    ext?: string;
    content: string;
    isImage?: boolean;
    dataUrl?: string;
  } | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; name: string } | null>(null);
  const [rightPanelOpen, setRightPanelOpen] = useState(false);
  const [previewItem, setPreviewItem] = useState<ChatAttachment | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Live Mirage Camera Vision State
  const [mirageCameraOpen, setMirageCameraOpen] = useState(false);
  const [miragePaused, setMiragePaused] = useState(false);
  const [mirageStreamError, setMirageStreamError] = useState<string | null>(null);
  const [mirageLiveData, setMirageLiveData] = useState<{
    scene?: Record<string, string>;
    objects?: Array<{ name?: string; bbox?: number[]; position?: string; score?: number; description?: { color?: string } }>;
    text?: string;
    summary?: string;
    latencyMs?: number;
  } | null>(null);
  const mirageVideoRef = useRef<HTMLVideoElement | null>(null);
  const mirageStreamRef = useRef<MediaStream | null>(null);
  const miragePausedRef = useRef(false);
  useEffect(() => {
    miragePausedRef.current = miragePaused;
  }, [miragePaused]);

  useEffect(() => {
    if (!mirageCameraOpen) {
      if (mirageStreamRef.current) {
        mirageStreamRef.current.getTracks().forEach((t) => t.stop());
        mirageStreamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    setMirageStreamError(null);

    const startCameraAndLoop = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setMirageStreamError("الكاميرا غير مدعومة في هذا المتصفح.");
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mirageStreamRef.current = stream;
        if (mirageVideoRef.current) {
          mirageVideoRef.current.srcObject = stream;
          await mirageVideoRef.current.play().catch(() => {});
        }

        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");

        while (!cancelled) {
          const vid = mirageVideoRef.current;
          if (!miragePausedRef.current && vid && vid.readyState >= 2 && vid.videoWidth > 0 && ctx) {
            const targetW = Math.min(640, vid.videoWidth);
            const targetH = Math.round((vid.videoHeight / vid.videoWidth) * targetW);
            canvas.width = targetW;
            canvas.height = targetH;
            ctx.drawImage(vid, 0, 0, targetW, targetH);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
            const t0 = performance.now();
            try {
              const res = await fetch("/api/vision/mirage_frame", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  image: dataUrl,
                  model: currentModel.startsWith("cactus:") ? currentModel : "cactus:mirage.cact",
                }),
              });
              if (res.ok && !cancelled) {
                const d = await res.json();
                if (d?.success && d.result) {
                  setMirageLiveData({
                    scene: d.result.scene,
                    objects: Array.isArray(d.result.objects) ? d.result.objects : [],
                    text: d.result.text || d.result.ocr || "",
                    summary: d.summary || "",
                    latencyMs: Math.round(performance.now() - t0),
                  });
                }
              }
            } catch {}
          }
          await new Promise((r) => setTimeout(r, 650));
        }
      } catch (err: any) {
        if (!cancelled) {
          setMirageStreamError(err?.message || "تعذر فتح الكاميرا (تأكد من منح إذن الكاميرا).");
        }
      }
    };

    startCameraAndLoop();
    return () => {
      cancelled = true;
      if (mirageStreamRef.current) {
        mirageStreamRef.current.getTracks().forEach((t) => t.stop());
        mirageStreamRef.current = null;
      }
    };
  }, [mirageCameraOpen]);

  const handleSnapMirageToChat = () => {
    const vid = mirageVideoRef.current;
    if (!vid || vid.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = vid.videoWidth;
    canvas.height = vid.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    const snapObj = {
      name: `mirage_cam_${Date.now()}.jpg`,
      sizeKb: Math.round((dataUrl.length * 0.75) / 1024),
      ext: ".jpg",
      isImage: true,
      dataUrl,
      content: mirageLiveData?.summary || "",
    };
    setAttachedFile(snapObj);
    setPreviewItem(snapObj);
    setRightPanelOpen(true);

    // Switch to a text local model if currently on mirage.cact so the user can ask about the snapshot
    if (currentModel.startsWith("cactus:")) {
      const textModel =
        localGgufModels.find((m) => !m.id.startsWith("cactus:"))?.id ||
        ollamaModels[0]?.id ||
        localServerModels[0]?.id;
      if (textModel) setCurrentModel(textModel);
    }
    setMirageCameraOpen(false);
    textareaRef.current?.focus();
  };

  // Media Storage State (replaces RAG)
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [mediaUploading, setMediaUploading] = useState(false);
  const mediaUploadInputRef = useRef<HTMLInputElement>(null);

  // Core Chat State
  const [chats, setChats] = useState<Record<string, ChatSession>>(() => {
    try {
      const saved = localStorage.getItem("momo1_chats");
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [engineStatus, setEngineStatus] = useState<string>("Local Core Online");

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const modelDropdownRef = useRef<HTMLDivElement>(null);
  const [historyPopoverOpen, setHistoryPopoverOpen] = useState(false);
  const historyPopoverRef = useRef<HTMLDivElement>(null);

  // Global Click-Outside & Escape Handler to Close All Popovers & Modals
  useEffect(() => {
    const handleGlobalMouseDown = (e: MouseEvent) => {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(e.target as Node)) {
        setModelDropdownOpen(false);
      }
      if (historyPopoverRef.current && !historyPopoverRef.current.contains(e.target as Node)) {
        setHistoryPopoverOpen(false);
      }
    };
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setModelDropdownOpen(false);
        setHistoryPopoverOpen(false);
        setLightboxImage(null);
        setActiveNav((prev) => (prev !== "chat" ? "chat" : prev));
      }
    };
    document.addEventListener("mousedown", handleGlobalMouseDown);
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleGlobalMouseDown);
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, []);

  // 1. Initial Load & Persistence
  useEffect(() => {
    localStorage.setItem("momo1_chats", JSON.stringify(chats));
  }, [chats]);

  const refreshAllLocalModels = async () => {
    setRefreshingModels(true);
    try {
      const r = await fetch("/api/models/all");
      if (r.ok) {
        const d = await r.json();
        const locals = Array.isArray(d.local) ? d.local : [];
        const ollamList = Array.isArray(d.ollama) ? d.ollama : [];
        const lsList = Array.isArray(d.local_servers) ? d.local_servers : [];
        setLocalGgufModels(locals);
        setOllamaModels(ollamList);
        setLocalServerModels(lsList);
        const allIds = [...ollamList, ...lsList, ...locals].map((m: any) => m.id);
        setCurrentModel((prev) => (prev && allIds.includes(prev) ? prev : allIds[0] || ""));
      }
    } catch {}
    finally {
      setRefreshingModels(false);
    }
  };

  useEffect(() => {
    loadMediaItems();
    checkEngineHealth();
    refreshAllLocalModels();
    checkAppUpdate();
    const pollId = setInterval(() => {
      refreshAllLocalModels();
    }, 15000);
    fetch("/api/settings/api_keys")
      .then((r) => r.json())
      .then((d) => {
        if (d?.keys) {
          setApiKeys((prev) => {
            const merged: ApiKeysConfig = {
              ollama_url:
                typeof d.keys.ollama_url === "string" && d.keys.ollama_url.trim()
                  ? d.keys.ollama_url.trim()
                  : prev.ollama_url || "http://127.0.0.1:11434",
            };
            try {
              localStorage.setItem("momo2_engine_config", JSON.stringify(merged));
              localStorage.setItem("momo1_api_keys", JSON.stringify(merged));
            } catch {}
            return merged;
          });
        }
      })
      .catch(() => {});
    fetch("/api/settings/profile")
      .then((r) => r.json())
      .then((d) => {
        const remoteName = (d?.user_name || "").trim();
        const localName = (localStorage.getItem("momo1_user_name") || "").trim();
        const resolved = remoteName || localName;
        if (resolved) {
          setUserName(resolved);
          localStorage.setItem("momo1_user_name", resolved);
          if (!remoteName && localName) {
            fetch("/api/settings/profile", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ user_name: localName }),
            }).catch(() => {});
          }
        } else {
          setNameDraft("");
          setShowNameModal(true);
        }
      })
      .catch(() => {
        if (!(localStorage.getItem("momo1_user_name") || "").trim()) {
          setNameDraft("");
          setShowNameModal(true);
        }
      });
    return () => clearInterval(pollId);
  }, []);

  const checkEngineHealth = async () => {
    try {
      const res = await fetch("/api/health");
      if (res.ok) {
        const data = await res.json();
        setEngineStatus(data.status === "online" ? "Online" : "Connecting");
      }
    } catch {
      setEngineStatus("Local Engine Active");
    }
  };

  const loadMediaItems = async () => {
    try {
      const res = await fetch("/api/media/list");
      if (res.ok) {
        const data = await res.json();
        const normalized = (data.items || []).map((it: any) => ({
          ...it,
          url: resolveApiUrl(it.url),
        }));
        setMediaItems(normalized);
      }
    } catch (e) {
      console.warn("Media load error:", e);
    }
  };

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, isStreaming]);

  // Keyboard shortcut ⌘N for New Chat
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        handleStartNewChat();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // 2. Audio & Speech-to-Text (STT) - Universal WebAudio & Local AI STT
  const startAudioRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      mediaStreamRef.current = stream;
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioContextClass();
      audioContextRef.current = audioCtx;

      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      audioProcessorRef.current = processor;
      audioSamplesRef.current = [];

      processor.onaudioprocess = (e) => {
        const inputData = e.inputBuffer.getChannelData(0);
        audioSamplesRef.current.push(new Float32Array(inputData));
      };

      source.connect(processor);
      processor.connect(audioCtx.destination);
      setIsListening(true);
    } catch (err: any) {
      console.error("Microphone access error:", err);
      alert("تعذر الوصول إلى الميكروفون: " + (err.message || "يرجى التأكد من توصيل المايك والسماح بالوصول"));
      setIsListening(false);
    }
  };

  const stopAudioRecording = async () => {
    setIsListening(false);
    setIsTranscribing(true);

    try {
      if (audioProcessorRef.current) {
        audioProcessorRef.current.disconnect();
        audioProcessorRef.current = null;
      }
      if (audioContextRef.current) {
        const sampleRate = audioContextRef.current.sampleRate;
        try {
          audioContextRef.current.close();
        } catch {}
        audioContextRef.current = null;

        const wavBlob = encodeWavBlob(audioSamplesRef.current, sampleRate);
        if (wavBlob.size > 2500) {
          const formData = new FormData();
          formData.append("file", wavBlob, "voice_input.wav");

          const res = await fetch("/api/voice/stt", {
            method: "POST",
            body: formData,
          });

          if (res.ok) {
            const data = await res.json();
            if (data.success && data.text) {
              setInputText((prev) => (prev ? prev + " " + data.text : data.text));
              if (textareaRef.current) {
                textareaRef.current.focus();
                textareaRef.current.style.height = "auto";
                textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 160)}px`;
              }
            } else if (data.error) {
              alert(data.error);
            }
          } else {
            alert("فشل معالجة الصوت في الخادم المحلي");
          }
        }
      }
    } catch (e: any) {
      console.warn("STT processing error:", e);
    } finally {
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
        mediaStreamRef.current = null;
      }
      setIsTranscribing(false);
    }
  };

  const toggleSpeechRecognition = () => {
    if (isListening) {
      stopAudioRecording();
    } else {
      startAudioRecording();
    }
  };

  // Natural Voice TTS Playback
  const handlePlayVoice = async (text: string, idx: number) => {
    if (playingAudioIdx === idx) {
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
        audioPlayerRef.current = null;
      }
      setPlayingAudioIdx(null);
      return;
    }

    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current = null;
    }

    const cleanText = text
      .replace(/```[\s\S]*?```/g, " كود برمجي ")
      .replace(/[#*`_~]/g, "")
      .slice(0, 800);

    setPlayingAudioIdx(idx);

    try {
      const res = await fetch("/api/voice/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleanText, voice: "ar-EG-SalmaNeural" })
      });

      if (res.ok) {
        const audioBlob = await res.blob();
        const audioUrl = URL.createObjectURL(audioBlob);
        const audio = new Audio(audioUrl);
        audioPlayerRef.current = audio;

        audio.onended = () => {
          setPlayingAudioIdx(null);
          audioPlayerRef.current = null;
        };

        audio.onerror = () => {
          fallbackBrowserTTS(cleanText, idx);
        };

        await audio.play();
      } else {
        fallbackBrowserTTS(cleanText, idx);
      }
    } catch {
      fallbackBrowserTTS(cleanText, idx);
    }
  };

  const fallbackBrowserTTS = (text: string, idx: number) => {
    if (!window.speechSynthesis) {
      setPlayingAudioIdx(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ar-SA";
    utterance.rate = 1.05;
    utterance.onend = () => setPlayingAudioIdx(null);
    utterance.onerror = () => setPlayingAudioIdx(null);
    window.speechSynthesis.speak(utterance);
  };

  // 3. Unified File Ingestion Pipeline (Upload, Drag & Drop, Paste)
  const processSelectedFile = async (file: File) => {
    if (!file) return;
    const sizeKb = Math.max(1, Math.round(file.size / 1024));
    const ext = file.name.includes(".") ? "." + file.name.split(".").pop()!.toLowerCase() : "";
    const isImg = file.type.startsWith("image/") || [".png", ".jpg", ".jpeg", ".webp", ".bmp"].includes(ext);

    if (isImg) {
      const reader = new FileReader();
      reader.onload = async (event) => {
        const dataUrl = event.target?.result as string;
        const imgObj = {
          name: file.name,
          sizeKb,
          ext: ext || ".png",
          content: "",
          isImage: true,
          dataUrl
        };
        setAttachedFile(imgObj);
        setPreviewItem(imgObj);
        setRightPanelOpen(true);

        setOcrLoading(true);
        try {
          const formData = new FormData();
          formData.append("file", file);
          const ocrRes = await fetch("/api/vision/ocr", {
            method: "POST",
            body: formData
          });

          if (ocrRes.ok) {
            const data = await ocrRes.json();
            const extracted = data.extracted_text || data.text || "";
            setAttachedFile((prev) => prev ? { ...prev, content: extracted } : null);
            setPreviewItem((prev) => prev && prev.name === file.name ? { ...prev, content: extracted } : prev);
            loadMediaItems();
          }
        } catch (err) {
          console.error("OCR extraction failed:", err);
        } finally {
          setOcrLoading(false);
        }
      };
      reader.readAsDataURL(file);
    } else {
      const isBinaryDoc = [".pdf", ".docx", ".doc", ".csv", ".tsv"].includes(ext) || file.type === "application/pdf";
      if (isBinaryDoc) {
        const docObj = {
          name: file.name,
          sizeKb,
          ext,
          content: ""
        };
        setAttachedFile(docObj);
        setPreviewItem(docObj);
        setRightPanelOpen(true);
        setFileLoading(true);
        try {
          const formData = new FormData();
          formData.append("file", file);
          const extractRes = await fetch("/api/file/extract", {
            method: "POST",
            body: formData
          });
          if (extractRes.ok) {
            const data = await extractRes.json();
            const txt = data.success && data.text ? data.text : (data.error || "تعذر استخراج النص من هذا الملف.");
            setAttachedFile((prev) => prev ? { ...prev, content: txt } : null);
            setPreviewItem((prev) => prev && prev.name === file.name ? { ...prev, content: txt } : prev);
            loadMediaItems();
          } else {
            const errTxt = "خطأ في الاتصال بمحرك قراءة الملفات.";
            setAttachedFile((prev) => prev ? { ...prev, content: errTxt } : null);
            setPreviewItem((prev) => prev && prev.name === file.name ? { ...prev, content: errTxt } : prev);
          }
        } catch (err: any) {
          const errTxt = "تعذر قراءة الملف: " + err.message;
          setAttachedFile((prev) => prev ? { ...prev, content: errTxt } : null);
          setPreviewItem((prev) => prev && prev.name === file.name ? { ...prev, content: errTxt } : prev);
        } finally {
          setFileLoading(false);
        }
      } else {
        const reader = new FileReader();
        reader.onload = async (event) => {
          const txt = (event.target?.result as string) || "";
          const txtObj = {
            name: file.name,
            sizeKb,
            ext: ext || ".txt",
            content: txt
          };
          setAttachedFile(txtObj);
          setPreviewItem(txtObj);
          setRightPanelOpen(true);

          // Store text/code file in Media Storage
          try {
            const fd = new FormData();
            fd.append("file", file);
            await fetch("/api/media/upload", { method: "POST", body: fd });
            loadMediaItems();
          } catch {}
        };
        reader.readAsText(file, "UTF-8");
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processSelectedFile(file);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      await processSelectedFile(file);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          await processSelectedFile(file);
          break;
        }
      }
    }
  };

  // Screen Awareness Capture (Native Desktop Grab + Web DisplayMedia Fallback)
  const handleCaptureScreen = async () => {
    if (screenCapturing) return;
    setScreenCapturing(true);
    try {
      const res = await fetch("/api/vision/capture_screen", { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          const capObj = {
            name: data.filename,
            sizeKb: data.sizeKb,
            ext: ".png",
            content: data.text || "",
            isImage: true,
            dataUrl: data.dataUrl,
          };
          setAttachedFile(capObj);
          setPreviewItem(capObj);
          setRightPanelOpen(true);
          loadMediaItems();
          textareaRef.current?.focus();
          return;
        }
      }
      // Browser/WebView fallback via getDisplayMedia
      if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const video = document.createElement("video");
        video.srcObject = stream;
        await video.play();
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 1280;
        canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext("2d");
        ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
        stream.getTracks().forEach((t) => t.stop());
        canvas.toBlob(async (blob) => {
          if (blob) {
            const file = new File([blob], `screen_${Date.now()}.png`, { type: "image/png" });
            await processSelectedFile(file);
            textareaRef.current?.focus();
          }
        }, "image/png");
      }
    } catch (err) {
      console.error("Screen capture error:", err);
    } finally {
      setScreenCapturing(false);
    }
  };

  const openExternalSourceUrl = async (url: string) => {
    try {
      await fetch("/api/system/open_url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  // 4. Media Storage Management (replaces RAG)
  const handleMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setMediaUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/media/upload", {
        method: "POST",
        body: formData
      });

      if (res.ok) {
        await loadMediaItems();
      } else {
        const err = await res.json();
        alert(err.error || "فشل حفظ الملف في Media Storage");
      }
    } catch (err: any) {
      alert("خطأ أثناء الحفظ: " + err.message);
    } finally {
      setMediaUploading(false);
      if (mediaUploadInputRef.current) mediaUploadInputRef.current.value = "";
    }
  };

  const handleDeleteMediaItem = async (id: number) => {
    if (!confirm("هل أنت متأكد من حذف هذا الملف من Media Storage؟")) return;
    try {
      const res = await fetch(`/api/media/${id}`, { method: "DELETE" });
      if (res.ok) {
        setMediaItems((prev) => prev.filter((d) => d.id !== id));
      }
    } catch {}
  };

  // Auto-Save Chat as .md archive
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
    } catch (e) {
      console.warn("Auto-save chat error:", e);
    }
  };

  // 5. Send Message with Streaming & RAG
  const handleSendMessage = async () => {
    const text = inputText.trim();
    if ((!text && !attachedFile) || fileLoading || ocrLoading) return;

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
    let msgAttachment: ChatAttachment | undefined = undefined;

    if (attachedFile) {
      msgAttachment = {
        name: attachedFile.name,
        sizeKb: attachedFile.sizeKb,
        ext: attachedFile.ext,
        isImage: attachedFile.isImage,
        dataUrl: attachedFile.dataUrl,
        content: attachedFile.content,
      };
      if (attachedFile.isImage) {
        displayUserText = text || "حلل واشرح محتوى هذه الصورة بدقة.";
        fullUserText = `[صورة مرفقة باسم: ${attachedFile.name}]:\n${
          attachedFile.content ? `النصوص المستخرجة من الصورة (OCR):\n"""\n${attachedFile.content}\n"""\n` : ""
        }\n${text || "اشرح وحلل ما في هذه الصورة بدقة."}`;
      } else {
        displayUserText = text || "يرجى قراءة ومراجعة هذا الملف بدقة.";
        const contentSlice = attachedFile.content.slice(0, 24000);
        const truncNote = attachedFile.content.length > 24000 ? "\n\n*(تم تضمين أول 24,000 حرف من المستند لتناسب نافذة السياق بسلاسة)*" : "";
        fullUserText = `<file name="${attachedFile.name}">\n${contentSlice}\n</file>${truncNote}\n\n${text || "قدم مراجعة احترافية وشاملة لمحتوى هذا الملف."}`;
      }
    }

    const updatedUserMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: fullUserText, display: displayUserText, attachment: msgAttachment },
    ];

    const currentImageDataUrl = attachedFile?.isImage ? attachedFile.dataUrl : undefined;

    setMessages(updatedUserMessages);
    setInputText("");
    setAttachedFile(null);
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    setIsStreaming(true);
    abortControllerRef.current = new AbortController();

    const assistantPlaceholder: ChatMessage = { role: "assistant", content: "" };
    setMessages([...updatedUserMessages, assistantPlaceholder]);

    try {
      const activePersonaConfig = PRESET_PERSONAS[selectedPersona] || PRESET_PERSONAS.universal;
      const response = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: abortControllerRef.current.signal,
        body: JSON.stringify({
          messages: updatedUserMessages.map((m) => ({ role: m.role, content: m.content })),
          model: currentModel,
          use_web_search: useWebSearch,
          api_keys: apiKeys,
          image_data_url: currentImageDataUrl,
          system_prompt: activePersonaConfig.prompt
        }),
      });

      if (!response.ok || !response.body) {
        throw new Error(`خطأ في الخادم: ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let streamBuffer = "";
      let accumulatedContent = "";
      let collectedSources: WebSource[] = [];

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        streamBuffer += decoder.decode(value, { stream: true });
        const lines = streamBuffer.split("\n");
        streamBuffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          if (trimmed === "data: [DONE]" || trimmed === "[DONE]") continue;

          let jsonStr = trimmed;
          if (jsonStr.startsWith("data:")) {
            jsonStr = jsonStr.replace(/^data:\s*/, "");
          }

          try {
            const parsed = JSON.parse(jsonStr);
            if (parsed.sources && Array.isArray(parsed.sources)) {
              collectedSources = parsed.sources;
            }
            const token =
              parsed.content ||
              parsed.choices?.[0]?.delta?.content ||
              parsed.choices?.[0]?.message?.content ||
              parsed.message?.content ||
              parsed.response ||
              "";
            if (parsed.status && typeof parsed.status === "string") {
              setMessages((prev) => {
                const next = [...prev];
                const last = next[next.length - 1];
                if (last && last.role === "assistant") {
                  next[next.length - 1] = { ...last, status: parsed.status };
                }
                return next;
              });
            }
            if (token || parsed.sources) {
              if (token) accumulatedContent += token;
              setMessages((prev) => {
                const next = [...prev];
                const prevStatus = next[next.length - 1]?.status;
                next[next.length - 1] = {
                  role: "assistant",
                  content: accumulatedContent,
                  status: prevStatus,
                  sources: collectedSources.length > 0 ? collectedSources : undefined,
                };
                return next;
              });
            }
          } catch {}
        }
      }

      const finalConversation: ChatMessage[] = [
        ...updatedUserMessages,
        {
          role: "assistant",
          content: accumulatedContent,
          sources: collectedSources.length > 0 ? collectedSources : undefined,
        },
      ];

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

      autoSaveChatToRag(chatId, chatTitle, finalConversation);
    } catch (err: any) {
      if (err.name !== "AbortError") {
        setMessages((prev) => {
          const next = [...prev];
          next[next.length - 1] = {
            role: "assistant",
            content: `⚠️ تعذر استكمال الرد: ${err.message || "خطأ غير متوقع"}`,
          };
          return next;
        });
      }
    } finally {
      setIsStreaming(false);
      abortControllerRef.current = null;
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

  const handleExportMarkdown = () => {
    if (messages.length === 0) return;
    const lines = [`# محادثة MOMO 2 AI - ${new Date().toLocaleDateString("ar-EG")}\n`];
    messages.forEach((m) => {
      lines.push(`### ${m.role === "user" ? "👤 المستخدم" : "🤖 MOMO 2"}:`);
      lines.push(`${m.content}\n`);
    });
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `MOMO2_Chat_${Date.now()}.md`;
    a.click();
  };

  const handleExportPrint = () => {
    window.print();
  };

  const handleTextareaInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    e.target.style.height = "auto";
    e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
  };

  // Group History
  const now = Date.now();
  const oneDay = 24 * 60 * 60 * 1000;
  const chatList = Object.values(chats).sort((a, b) => b.timestamp - a.timestamp);
  const todayChats = chatList.filter((c) => now - c.timestamp < oneDay);
  const previousChats = chatList.filter((c) => now - c.timestamp >= oneDay);

  return (
    <div
      className={`theme-surface font-sans antialiased h-screen w-screen overflow-hidden flex select-none relative ${
        theme === "light"
          ? "bg-[radial-gradient(ellipse_at_center,#ffffff_0%,#f0f1f5_100%)] text-neutral-800"
          : "bg-[radial-gradient(ellipse_at_center,#171717_0%,#000_100%)] text-neutral-300"
      }`}
    >
      <DotPattern
        width={18}
        height={18}
        cx={1}
        cy={1}
        cr={1}
        className={
          theme === "light"
            ? "fill-neutral-900/20 [mask-image:radial-gradient(650px_circle_at_center,white,transparent)]"
            : "fill-white/25 [mask-image:radial-gradient(650px_circle_at_center,white,transparent)]"
        }
      />
      {/* Saved Chats Popover (anchored cleanly under Top NavBar) */}
      {historyPopoverOpen && (
        <div
          ref={historyPopoverRef}
          className="fixed top-16 left-1/2 -translate-x-1/2 w-80 glass-dropdown rounded-2xl p-2.5 z-50 space-y-2"
        >
          <div className="px-2 py-1 flex items-center justify-between text-[11px] font-mono text-zinc-400">
            <span>CHATS ({chatList.length})</span>
            <button
              onClick={() => {
                setHistoryPopoverOpen(false);
                handleStartNewChat();
              }}
              className="text-white hover:text-neutral-300 cursor-pointer flex items-center gap-1"
            >
              <Plus size={11} />
              <span>New</span>
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto space-y-1">
            {chatList.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500 font-arabic">لا توجد محادثات بعد.</div>
            ) : (
              <>
                {todayChats.length > 0 && (
                  <div className="px-2 pt-1 text-[10px] font-mono text-zinc-500 uppercase">Today</div>
                )}
                {todayChats.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => {
                      handleLoadChat(c.id);
                      setHistoryPopoverOpen(false);
                    }}
                    className={`group flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer transition ${
                      activeChatId === c.id
                        ? "bg-white/[0.12] text-white border border-white/[0.14]"
                        : "text-zinc-300 hover:bg-white/[0.07]"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <MessageSquare size={12} className="text-zinc-400 shrink-0" />
                      <span className="truncate">{c.title}</span>
                    </div>
                    <button
                      onClick={(e) => handleDeleteChat(c.id, e)}
                      className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-400 p-1 transition cursor-pointer"
                      title="حذف"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
                {previousChats.length > 0 && (
                  <div className="px-2 pt-2 text-[10px] font-mono text-zinc-500 uppercase">Previous 7 Days</div>
                )}
                {previousChats.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => {
                      handleLoadChat(c.id);
                      setHistoryPopoverOpen(false);
                    }}
                    className={`group flex items-center justify-between px-2.5 py-2 rounded-xl text-xs cursor-pointer transition ${
                      activeChatId === c.id
                        ? "bg-white/[0.12] text-white border border-white/[0.14]"
                        : "text-zinc-300 hover:bg-white/[0.07]"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <MessageSquare size={12} className="text-zinc-400 shrink-0" />
                      <span className="truncate">{c.title}</span>
                    </div>
                    <button
                      onClick={(e) => handleDeleteChat(c.id, e)}
                      className="opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-rose-400 p-1 transition cursor-pointer"
                      title="حذف"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}

      {/* Main Frosted Blur Workspace */}
      <div className="flex-1 flex overflow-hidden relative w-full h-full z-10">
        {/* BEGIN: Main Stage */}
        <main
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className="flex-1 flex flex-col justify-between h-full relative overflow-hidden"
        >
          {/* Non-Overlapping Top Bar Row */}
          <header className="w-full h-14 px-4 pt-2 flex items-center justify-between gap-2 shrink-0 z-30 relative">
            <div className="w-8 shrink-0 hidden sm:block" />
            <div className="flex-1 flex justify-center min-w-0">
              <BottomMenu
                direction="down"
                onNewChat={() => {
                  setHistoryPopoverOpen(false);
                  handleStartNewChat();
                }}
                onToggleHistory={() => setHistoryPopoverOpen((v) => !v)}
                onOpenCode={() => {
                  setHistoryPopoverOpen(false);
                  setActiveNav("code");
                }}
                onOpenMedia={() => {
                  setHistoryPopoverOpen(false);
                  setActiveNav("apps");
                }}
                onOpenWebsites={() => {
                  setHistoryPopoverOpen(false);
                  setActiveNav("websites");
                }}
                onOpenSettings={() => {
                  setHistoryPopoverOpen(false);
                  setActiveNav("settings");
                }}
                onVoiceNote={isListening ? stopAudioRecording : startAudioRecording}
                onCaptureScreen={handleCaptureScreen}
                chatsCount={chatList.length}
                mediaCount={mediaItems.length}
                theme={theme}
                onChangeTheme={setTheme}
                userName={userName}
                userAvatar={userAvatar}
              />
            </div>
            <div className="flex items-center gap-1.5 shrink-0 relative">
              {/* Side Update Icon */}
              <button
                type="button"
                onClick={() => {
                  setUpdatePopoverOpen((v) => !v);
                  if (!updateStatus?.checked) checkAppUpdate();
                }}
                className={`relative w-8 h-8 rounded-full glass-orb-btn flex items-center justify-center cursor-pointer transition ${
                  updateStatus?.has_update
                    ? "text-emerald-400 border-emerald-400/50"
                    : "text-zinc-300 hover:text-white"
                }`}
                title={
                  updateStatus?.has_update
                    ? `يتوفر تحديث جديد v${updateStatus.latest_version}`
                    : "فحص التحديثات"
                }
              >
                <ArrowUpCircle size={15} className={checkingUpdate ? "animate-spin" : ""} />
                {updateStatus?.has_update && (
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                )}
              </button>

              {updatePopoverOpen && (
                <div
                  dir="rtl"
                  className="absolute top-10 right-0 w-72 glass-dropdown rounded-2xl p-3.5 z-50 space-y-2.5 shadow-2xl border border-black/[0.1] dark:border-white/[0.14]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold font-arabic text-neutral-900 dark:text-white">
                      تحديثات MOMO 2
                    </span>
                    <button
                      type="button"
                      onClick={checkAppUpdate}
                      disabled={checkingUpdate}
                      className="text-[11px] text-sky-400 hover:underline flex items-center gap-1 cursor-pointer font-arabic"
                    >
                      <RefreshCw size={10} className={checkingUpdate ? "animate-spin" : ""} />
                      <span>فحص</span>
                    </button>
                  </div>
                  <div className="text-[11px] font-mono text-neutral-500 dark:text-zinc-400">
                    Current: v{updateStatus?.current_version || "2.1.3"}
                    {updateStatus?.latest_version ? ` • Latest: v${updateStatus.latest_version}` : ""}
                  </div>
                  {updateStatus?.has_update ? (
                    <div className="space-y-2 pt-1">
                      <div className="text-xs text-emerald-500 dark:text-emerald-400 font-semibold font-arabic">
                        يتوفر إصدار جديد v{updateStatus.latest_version}!
                      </div>
                      <button
                        type="button"
                        onClick={installAppUpdate}
                        disabled={installingUpdate}
                        className="w-full py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 font-arabic"
                      >
                        <Download size={13} />
                        <span>{installingUpdate ? "جاري التنزيل والتثبيت..." : "تنزيل وتثبيت الآن"}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="text-[11.5px] text-neutral-600 dark:text-zinc-300 font-arabic">
                      {updateStatus?.error
                        ? `⚠️ ${updateStatus.error}`
                        : "✓ لديك أحدث إصدار حالياً."}
                    </div>
                  )}
                </div>
              )}

              {messages.length > 0 && (
                <>
                  <button
                    onClick={handleExportMarkdown}
                    className="w-8 h-8 rounded-full glass-orb-btn flex items-center justify-center text-zinc-200 hover:text-white cursor-pointer"
                    title="تصدير Markdown"
                  >
                    <Download size={14} />
                  </button>
                  <button
                    onClick={handleExportPrint}
                    className="w-8 h-8 rounded-full glass-orb-btn flex items-center justify-center text-zinc-200 hover:text-white cursor-pointer"
                    title="طباعة / PDF"
                  >
                    <FileText size={14} />
                  </button>
                </>
              )}
              {previewItem && (
                <button
                  onClick={() => setRightPanelOpen(!rightPanelOpen)}
                  className={`w-8 h-8 rounded-full glass-orb-btn flex items-center justify-center cursor-pointer ${
                    rightPanelOpen ? "text-white border-white/40" : "text-zinc-200 hover:text-white"
                  }`}
                  title={rightPanelOpen ? "إخفاء المعاينة" : "إظهار المعاينة"}
                >
                  <PanelRight size={14} />
                </button>
              )}
            </div>
          </header>
          {/* Drag & Drop Frosted Glass Overlay */}
          {isDragging && (
            <div className="absolute inset-0 z-50 bg-zinc-900/50 backdrop-blur-2xl border-2 border-dashed border-sky-300/40 m-3 rounded-3xl flex flex-col items-center justify-center pointer-events-none">
              <div className="w-14 h-14 rounded-2xl bg-white/10 border border-white/25 flex items-center justify-center mb-3 shadow-lg">
                <Paperclip size={26} className="text-sky-200" />
              </div>
              <p className="text-base font-semibold text-white font-arabic">أفلت الملف أو الصورة هنا</p>
            </div>
          )}

          {/* Center Scroll / Ultra-Minimal Hero Stage */}
          <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-4 pt-3 pb-6 flex flex-col z-10 relative">
            {messages.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center px-4 max-w-xl mx-auto w-full -mt-6 select-none">
                <div className="relative group mb-5">
                  <div className="absolute -inset-4 bg-gradient-to-tr from-white/15 via-white/5 to-transparent rounded-full blur-2xl opacity-75 group-hover:opacity-100 transition duration-700" />
                  <div className="relative w-16 h-16 rounded-3xl glass-panel flex items-center justify-center p-0">
                    <span className="text-2xl text-white font-mono font-light select-none">⌘</span>
                  </div>
                </div>

                <h1 className="text-3xl md:text-4xl font-serif font-medium tracking-tight title-shimmer text-center">
                  MOMO 2
                </h1>
              </div>
            ) : (
              /* Active Message Stream */
              <div className="max-w-[740px] w-full mx-auto flex flex-col gap-6 select-text pb-4">
                {messages.map((msg, idx) => (
                  <div
                    key={idx}
                    dir="auto"
                    className={`flex flex-col w-full ${msg.role === "user" ? "items-end" : "items-start"}`}
                  >
                    {msg.role === "user" ? (
                      <div
                        dir="auto"
                        className="bg-white/[0.09] border border-white/[0.16] border-t-white/[0.26] text-zinc-100 px-4 py-2.5 rounded-2xl max-w-[82%] text-[15px] leading-relaxed break-words shadow-lg backdrop-blur-2xl flex flex-col gap-2"
                      >
                        {msg.attachment && (
                          msg.attachment.isImage && msg.attachment.dataUrl ? (
                            <div
                              onClick={() => {
                                setPreviewItem(msg.attachment!);
                                setRightPanelOpen(true);
                              }}
                              className="group/img relative rounded-xl overflow-hidden border border-white/[0.12] max-w-[260px] cursor-pointer"
                              title="انقر لفتح الصورة في اللوحة الجانبية"
                            >
                              <img src={msg.attachment.dataUrl} alt={msg.attachment.name} className="w-full max-h-48 object-cover transition group-hover/img:scale-[1.02]" />
                              <div className="px-2.5 py-1 bg-black/70 backdrop-blur-md text-[11px] text-zinc-300 flex items-center justify-between">
                                <span className="truncate">{msg.attachment.name}</span>
                                <span className="text-zinc-400 shrink-0 ml-2">{msg.attachment.sizeKb} KB</span>
                              </div>
                            </div>
                          ) : (
                            <div
                              onClick={() => {
                                setPreviewItem(msg.attachment!);
                                setRightPanelOpen(true);
                              }}
                              className="inline-flex items-center gap-2 bg-white/[0.08] hover:bg-white/[0.12] border border-white/[0.12] px-3 py-1.5 rounded-xl text-xs text-zinc-200 self-start cursor-pointer transition"
                              title="انقر لمعاينة محتوى الملف"
                            >
                              <FileText size={14} className="text-zinc-300 shrink-0" />
                              <span className="font-medium truncate max-w-[220px]">{msg.attachment.name}</span>
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.1] text-zinc-300 font-mono">{msg.attachment.sizeKb} KB</span>
                            </div>
                          )
                        )}
                        <div>{msg.display || msg.content}</div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-3 w-full group">
                        <div className="w-7 h-7 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center text-zinc-200 font-mono text-sm shrink-0 mt-0.5 shadow-xs">
                          ⌘
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col">
                          {/* Assistant Content (Claude Editorial Prose) */}
                          <div
                            dir="auto"
                            className="w-full break-words prose prose-invert max-w-none claude-prose"
                          >
                            {isStreaming && idx === messages.length - 1 && !msg.content ? (
                              <div className="inline-flex items-center gap-2.5 px-3.5 py-2 bg-white/[0.04] border border-white/[0.08] rounded-xl shadow-xs text-xs text-zinc-300 font-arabic">
                                <span className="flex items-center gap-1">
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse delay-75" />
                                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse delay-150" />
                                </span>
                                <span>{msg.status || "⏳ جاري تجهيز الرد..."}</span>
                              </div>
                            ) : (() => {
                              const { thinking, answer } = splitThinkingAndAnswer(msg.content);
                              return (
                                <>
                                  {thinking && !answer && (
                                    <div className="mb-2 rounded-xl bg-white/[0.03] border border-white/[0.08] px-3.5 py-2.5 text-xs text-zinc-400">
                                      <div className="flex items-center gap-2 font-medium text-zinc-300 mb-1.5">
                                        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
                                        <span>💭 جاري التفكير...</span>
                                      </div>
                                      <div className="whitespace-pre-wrap text-[12px] leading-relaxed text-zinc-400">
                                        {thinking}
                                      </div>
                                    </div>
                                  )}
                                  {answer && (
                                    <ReactMarkdown
                                      remarkPlugins={[remarkGfm]}
                                      components={{
                                    a({ href, children, ...props }: any) {
                                      return (
                                        <a
                                          href={href}
                                          onClick={(e) => {
                                            if (href && href.startsWith("http")) {
                                              e.preventDefault();
                                              openExternalSourceUrl(href);
                                            }
                                          }}
                                          className="text-sky-400 hover:underline cursor-pointer"
                                          {...props}
                                        >
                                          {children}
                                        </a>
                                      );
                                    },
                                    img({ src, alt, ...props }: any) {
                                      const resolved = resolveApiUrl(src);
                                      return (
                                        <img
                                          src={resolved}
                                          alt={alt || "Image"}
                                          onClick={() => resolved && setLightboxImage({ src: resolved, name: alt || "Image" })}
                                          className="my-2 max-h-72 rounded-xl border border-white/[0.12] object-contain cursor-zoom-in hover:opacity-95 transition"
                                          {...props}
                                        />
                                      );
                                    },
                                    code({ node, className, children, ...props }: any) {
                                      const match = /language-(\w+)/.exec(className || "");
                                      const codeString = String(children).replace(/\n$/, "");
                                      const isInline = !className && !codeString.includes("\n");

                                      if (!isInline && match) {
                                        const prevUserMsg = idx > 0 ? messages[idx - 1]?.content || "" : "";
                                        const wantsRun = /(شغل|نفذ|تشغيل|run|execute)/i.test(prevUserMsg);
                                        const isLatestFinished = idx === messages.length - 1 && !isStreaming;
                                        return (
                                          <CodeBlock
                                            language={match[1]}
                                            value={codeString}
                                            autoRun={wantsRun && isLatestFinished}
                                          />
                                        );
                                      }
                                      return (
                                        <code
                                          className="bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 rounded text-[13.5px] font-mono text-zinc-200"
                                          {...props}
                                        >
                                          {children}
                                        </code>
                                      );
                                    },
                                  }}
                                >
                                  {answer}
                                </ReactMarkdown>
                                  )}
                                {isStreaming && idx === messages.length - 1 && (
                                  <span className="inline-flex items-center gap-1 ml-2 align-middle">
                                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
                                  </span>
                                )}
                              </>
                              );
                            })()}
                          </div>

                          {/* Web Search Grounding Citations */}
                          {msg.sources && msg.sources.length > 0 && (
                            <div className="mt-3 pt-2.5 border-t border-white/[0.07] flex flex-col gap-1.5">
                              <span className="text-[10.5px] font-mono text-zinc-400 flex items-center gap-1.5">
                                <Globe size={12} className="text-sky-400" />
                                <span>المصادر الحية (Live Web Sources):</span>
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {msg.sources.map((src, sIdx) => (
                                  <button
                                    key={sIdx}
                                    onClick={() => openExternalSourceUrl(src.url)}
                                    className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] text-zinc-200 flex items-center gap-1.5 transition cursor-pointer max-w-[260px]"
                                    title={src.url}
                                  >
                                    <span className="text-sky-400 font-mono font-bold">[{sIdx + 1}]</span>
                                    <span className="truncate">{src.title}</span>
                                    <ExternalLink size={10} className="text-zinc-400 shrink-0" />
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Action Bar (Audio Listen & Copy) */}
                          {!isStreaming && msg.content && (
                            <div className="flex items-center gap-2 mt-2 opacity-0 group-hover:opacity-100 transition-opacity no-print">
                              <button
                                onClick={() => handlePlayVoice(msg.content, idx)}
                                className="p-1 text-zinc-400 hover:text-sky-400 text-xs flex items-center gap-1 rounded hover:bg-white/[0.04] transition"
                                title={playingAudioIdx === idx ? "إيقاف الصوت" : "استماع للرد بصوت طبيعي"}
                              >
                                {playingAudioIdx === idx ? (
                                  <>
                                    <VolumeX size={14} className="text-rose-400" />
                                    <span className="text-rose-400 text-[11px]">إيقاف</span>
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

          {/* BEGIN: Sleek Ultra-Compact Input Bar with Glassy Gray Blur */}
          <div className="w-full max-w-xl mx-auto px-4 pb-4 flex flex-col items-center z-10 relative">
            <div className="w-full glass-input rounded-2xl px-3 py-2 relative">
              {/* Attached File Chip Preview (Staging Area) */}
              {attachedFile && (
                <div className="flex items-center gap-2 mb-2.5">
                  <div className="inline-flex items-center gap-2.5 bg-white/[0.06] border border-white/[0.12] px-3 py-1.5 rounded-xl text-xs text-zinc-200 shadow-sm backdrop-blur-md">
                    {attachedFile.isImage ? (
                      <>
                        {attachedFile.dataUrl && (
                          <img
                            src={attachedFile.dataUrl}
                            alt="preview"
                            onClick={() => setLightboxImage({ src: attachedFile.dataUrl!, name: attachedFile.name })}
                            className="w-7 h-7 rounded-lg object-cover cursor-zoom-in border border-white/[0.1]"
                            title="معاينة الصورة"
                          />
                        )}
                        <ImageIcon size={14} strokeWidth={1.8} className="text-emerald-400 shrink-0" />
                      </>
                    ) : (
                      <FileText size={15} strokeWidth={1.8} className="text-sky-400 shrink-0" />
                    )}
                    <span className="max-w-[240px] truncate font-medium">{attachedFile.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-400 font-mono">
                      {attachedFile.sizeKb} KB
                    </span>
                    {ocrLoading && <span className="text-[10.5px] text-sky-400 animate-pulse">⏳ جاري استخراج النصوص (OCR)...</span>}
                    {fileLoading && <span className="text-[10.5px] text-sky-400 animate-pulse">⏳ جاري قراءة محتوى الملف...</span>}
                    {!ocrLoading && !fileLoading && (
                      <span className="text-[10px] text-emerald-400">✓ جاهز</span>
                    )}
                    <button
                      onClick={() => setAttachedFile(null)}
                      className="text-zinc-400 hover:text-rose-400 transition ml-1 cursor-pointer"
                      title="إزالة المرفق"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              )}

              {/* Textarea */}
              <textarea
                ref={textareaRef}
                rows={1}
                dir="auto"
                value={inputText}
                onChange={handleTextareaInput}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  const shouldSend =
                    sendKeyMode === "enter"
                      ? e.key === "Enter" && !e.shiftKey
                      : e.key === "Enter" && (e.ctrlKey || e.metaKey);
                  if (shouldSend) {
                    e.preventDefault();
                    if (isStreaming) {
                      handleStopStreaming();
                    } else {
                      handleSendMessage();
                    }
                  }
                }}
                placeholder={
                  isListening
                    ? "🎙️ جاري الاستماع إلى صوتك الآن... (تحدث ثم اضغط المايك ثانية للتحويل)"
                    : isTranscribing
                    ? "⏳ جاري تحويل الصوت إلى نص عبر الذكاء الاصطناعي..."
                    : "Send a message... / اكتب رسالتك..."
                }
                className={`w-full bg-transparent border-0 focus:ring-0 text-zinc-100 placeholder-zinc-500 text-[13.5px] resize-none font-sans py-0.5 px-1.5 focus:outline-none leading-snug min-h-[26px] max-h-[140px] overflow-y-auto ${
                  isListening ? "placeholder-red-400 font-medium" : isTranscribing ? "placeholder-amber-400 font-medium animate-pulse" : ""
                }`}
              />

              {/* Control Toolbar (Ultra-Compact) */}
              <div className="flex items-center justify-between pt-1 mt-0.5">
                {/* Left: + Attach Button & Clean Model Selector */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
                    title="إرفاق ملف أو صورة (PDF, Word, Code, Image)"
                  >
                    <Plus size={18} strokeWidth={1.8} />
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    onChange={handleFileChange}
                    className="hidden"
                    accept=".pdf,.docx,.txt,.md,.json,.csv,.py,.js,.html,.css,.png,.jpg,.jpeg,.webp"
                  />

                  <div ref={modelDropdownRef} className="relative">
                    <button
                      onClick={() => {
                        if (!modelDropdownOpen) refreshAllLocalModels();
                        setModelDropdownOpen(!modelDropdownOpen);
                      }}
                      className="px-2 py-1 rounded-lg hover:bg-white/[0.05] text-zinc-200 text-[13px] font-medium flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <span className="truncate max-w-[160px]">{currentModel || "اكتشاف الموديلات..."}</span>
                      <ChevronDown size={13} strokeWidth={2} className="text-zinc-400" />
                    </button>

                    {modelDropdownOpen && (
                      <div className="absolute bottom-full left-0 mb-2 w-72 glass-dropdown rounded-xl p-1.5 flex flex-col z-50 max-h-96 overflow-y-auto">
                        <div className="px-2 py-1 text-[10px] font-mono text-zinc-400 uppercase tracking-wider flex items-center justify-between">
                          <span>Local GGUF ({localGgufModels.length})</span>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              refreshAllLocalModels();
                            }}
                            className="text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer normal-case font-arabic"
                            title="تحديث الموديلات المحلية فوراً"
                          >
                            <RefreshCw size={10} className={refreshingModels ? "animate-spin" : ""} />
                            <span>ربط/تحديث</span>
                          </button>
                        </div>
                        {localGgufModels.length === 0 && ollamaModels.length === 0 && localServerModels.length === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setModelDropdownOpen(false);
                              setActiveNav("settings");
                            }}
                            className="p-2.5 my-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-amber-300 font-arabic text-center cursor-pointer"
                          >
                            لا توجد موديلات على الجهاز — اضغط لتنزيل Ollama أو فحص الموديلات
                          </button>
                        )}
                        {localGgufModels.map((lm) => (
                          <div
                            key={lm.id}
                            onClick={() => {
                              setCurrentModel(lm.id);
                              setModelDropdownOpen(false);
                              if (lm.id.startsWith("cactus:")) {
                                setMiragePaused(false);
                                setMirageCameraOpen(true);
                              }
                            }}
                            className={`p-2 rounded-lg text-xs cursor-pointer transition flex items-center justify-between ${currentModel === lm.id ? "bg-white/[0.1] font-semibold text-white" : "text-zinc-300 hover:bg-white/[0.05]"}`}
                          >
                            <span className="truncate">{lm.name}</span>
                            <span className="text-[10px] bg-sky-400/15 text-sky-400 px-1.5 py-0.5 rounded-full shrink-0">
                              {lm.badge || "Local"}
                            </span>
                          </div>
                        ))}

                        {ollamaModels.length > 0 && (
                          <>
                            <div className="px-2 pt-2 pb-1 text-[10px] font-mono text-zinc-400 uppercase tracking-wider border-t border-white/[0.06] mt-1">
                              Ollama Local ({ollamaModels.length})
                            </div>
                            {ollamaModels.map((om) => (
                              <div
                                key={om.id}
                                onClick={() => { setCurrentModel(om.id); setModelDropdownOpen(false); }}
                                className={`p-2 rounded-lg text-xs cursor-pointer transition flex items-center justify-between gap-2 ${currentModel === om.id ? "bg-white/[0.1] font-semibold text-white" : "text-zinc-300 hover:bg-white/[0.05]"}`}
                              >
                                <span className="truncate">{om.name}</span>
                                <span className="text-[10px] text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded-full font-mono shrink-0">
                                  {om.thinking ? "Thinking • " : ""}{om.badge || "Ollama"}
                                </span>
                              </div>
                            ))}
                          </>
                        )}

                        {localServerModels.length > 0 && (
                          <>
                            <div className="px-2 pt-2 pb-1 text-[10px] font-mono text-zinc-400 uppercase tracking-wider border-t border-white/[0.06] mt-1">
                              LM Studio / Local Servers
                            </div>
                            {localServerModels.map((ls) => (
                              <div
                                key={ls.id}
                                onClick={() => { setCurrentModel(ls.id); setModelDropdownOpen(false); }}
                                className={`p-2 rounded-lg text-xs cursor-pointer transition flex items-center justify-between gap-2 ${currentModel === ls.id ? "bg-white/[0.1] font-semibold text-white" : "text-zinc-300 hover:bg-white/[0.05]"}`}
                              >
                                <span className="truncate">{ls.name}</span>
                                <span className="text-[10px] text-purple-300 bg-purple-500/15 px-1.5 py-0.5 rounded-full shrink-0">
                                  {ls.badge || "Local"}
                                </span>
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Web Search Toggle, Screen Awareness, Voice Mic & Blue Circular Send Button */}
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setUseWebSearch(!useWebSearch)}
                    className={`px-2 py-1 rounded-lg flex items-center gap-1 text-xs transition cursor-pointer ${
                      useWebSearch
                        ? "bg-sky-500/20 text-sky-400 border border-sky-500/35 font-medium"
                        : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                    }`}
                    title={useWebSearch ? "البحث الحي على الويب مفعّل" : "تفعيل البحث الحي على الويب مع المصادر"}
                  >
                    <Globe size={14} strokeWidth={1.7} />
                    <span>Web</span>
                  </button>

                  <button
                    onClick={() => {
                      setMiragePaused(false);
                      setMirageCameraOpen(true);
                    }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                      mirageCameraOpen
                        ? "bg-emerald-500/20 text-emerald-400"
                        : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                    }`}
                    title="كاميرا Mirage المباشرة: رؤية الأشياء أمام الكاميرا محلياً"
                  >
                    <Camera size={16} strokeWidth={1.7} />
                  </button>

                  <button
                    onClick={handleCaptureScreen}
                    disabled={screenCapturing}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                      screenCapturing
                        ? "bg-sky-500/20 text-sky-400 animate-pulse"
                        : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                    }`}
                    title="الوعي بالشاشة: التقاط لقطة للشاشة الحالية وسؤال النموذج عنها"
                  >
                    <Monitor size={16} strokeWidth={1.7} />
                  </button>

                  <button
                    onClick={toggleSpeechRecognition}
                    disabled={isTranscribing}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                      isListening
                        ? "bg-red-500/20 text-red-400 border border-red-500/30 animate-pulse"
                        : isTranscribing
                        ? "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                        : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                    }`}
                    title={
                      isListening
                        ? "اضغط لإيقاف التسجيل وتحويل صوتك إلى نص"
                        : isTranscribing
                        ? "جاري تحويل الصوت إلى نص..."
                        : "تحدث بصوتك (Speech-to-Text)"
                    }
                  >
                    {isListening ? (
                      <MicOff size={16} />
                    ) : isTranscribing ? (
                      <span className="text-xs animate-spin inline-block">⏳</span>
                    ) : (
                      <Mic size={16} strokeWidth={1.7} />
                    )}
                  </button>

                  {/* Circular Blue Send Button */}
                  <button
                    onClick={isStreaming ? handleStopStreaming : handleSendMessage}
                    disabled={!isStreaming && !inputText.trim() && !attachedFile}
                    className={`w-8 h-8 rounded-full flex items-center justify-center transition-all duration-200 active:scale-95 ${
                      isStreaming
                        ? "bg-rose-500 hover:bg-rose-600 text-white cursor-pointer shadow-[0_0_14px_rgba(244,63,94,0.45)]"
                        : inputText.trim() || attachedFile
                        ? "bg-[#3b82f6] hover:bg-[#2563eb] text-white cursor-pointer shadow-[0_0_16px_rgba(59,130,246,0.45)]"
                        : "bg-[#3b82f6]/40 text-white/60 cursor-not-allowed"
                    }`}
                    title={isStreaming ? "إيقاف التوليد" : "إرسال الرسالة"}
                  >
                    {isStreaming ? (
                      <Square size={12} fill="currentColor" />
                    ) : (
                      <ArrowRight size={16} strokeWidth={2.2} />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Subtle Disclaimer */}
            <p className="text-[11px] text-zinc-500 font-arabic mt-2 text-center tracking-normal select-none" dir="rtl">
              MOMO 2 ذكاء اصطناعي مجاني ومحلي قد يرتكب أخطاء، لذا يُرجى التحقق دائماً من المعلومات المهمة.
            </p>
          </div>
        </main>

        {/* Collapsible Right Preview Sidebar for Files & Images */}
        <aside
          className={`h-full glass-rightbar flex flex-col shrink-0 transition-all duration-200 z-20 ${
            rightPanelOpen && previewItem ? "w-80 lg:w-96" : "w-0 translate-x-full border-l-0 overflow-hidden"
          }`}
        >
          {previewItem && (
            <div className="flex flex-col h-full overflow-hidden">
              {/* Right Panel Header */}
              <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  {previewItem.isImage ? (
                    <ImageIcon size={16} className="text-emerald-400 shrink-0" />
                  ) : (
                    <FileText size={16} className="text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100 truncate">
                      {previewItem.name}
                    </div>
                    <div className="text-[10.5px] text-zinc-400 font-mono">
                      {previewItem.ext || "FILE"} • {previewItem.sizeKb} KB
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setRightPanelOpen(false)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
                  title="إغلاق لوحة المعاينة"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Right Panel Content */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {previewItem.isImage && previewItem.dataUrl && (
                  <div
                    onClick={() => setLightboxImage({ src: resolveApiUrl(previewItem.dataUrl!), name: previewItem.name })}
                    className="rounded-xl overflow-hidden border border-white/[0.1] bg-black/50 cursor-zoom-in group relative"
                    title="انقر للتكبير ملء الشاشة"
                  >
                    <img
                      src={resolveApiUrl(previewItem.dataUrl)}
                      alt={previewItem.name}
                      className="w-full max-h-72 object-contain mx-auto transition group-hover:scale-[1.02]"
                    />
                  </div>
                )}

                {/* Extracted Text / File Content Viewer */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold text-zinc-300 uppercase tracking-wider font-mono">
                      {previewItem.isImage ? "النص المستخرج من الصورة (OCR)" : "محتوى الملف المستخرج"}
                    </span>
                    {previewItem.content && (
                      <button
                        onClick={() => navigator.clipboard.writeText(previewItem.content || "")}
                        className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] transition cursor-pointer"
                      >
                        <Copy size={11} />
                        <span>نسخ</span>
                      </button>
                    )}
                  </div>
                  <div
                    dir="auto"
                    className="p-3 rounded-xl bg-black/50 border border-white/[0.08] text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap font-mono max-h-[55vh] overflow-y-auto select-text"
                  >
                    {(ocrLoading || fileLoading) && !previewItem.content ? (
                      <span className="text-zinc-400 animate-pulse">⏳ جاري استخراج وقراءة المحتوى...</span>
                    ) : previewItem.content ? (
                      previewItem.content
                    ) : (
                      <span className="text-zinc-500">لا يوجد محتوى نصي مستخرج.</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* OpenCode CLI Launcher */}
      {activeNav === "code" && (
        <Suspense fallback={null}>
          <OpenCodeCliModal onClose={() => setActiveNav("chat")} />
        </Suspense>
      )}

      {/* User Name Onboarding Modal */}
      {showNameModal && (
        <div
          className="fixed inset-0 bg-black/80 backdrop-blur-md z-[70] flex items-center justify-center p-4"
          dir="rtl"
          onClick={() => {
            if (userName.trim()) setShowNameModal(false);
          }}
        >
          <form
            onSubmit={handleSaveUserName}
            onClick={(e) => e.stopPropagation()}
            className="glass-panel rounded-2xl w-full max-w-md p-6 border border-white/[0.12] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
                  <User size={18} />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-white font-arabic">
                    {userName ? "تعديل اسمك" : "أهلاً بك في MOMO 2"}
                  </h3>
                  <p className="text-xs text-zinc-400 font-arabic">
                    ما اسمك؟ سيتم حفظه محلياً لتخصيص تجربتك داخل البرنامج و MOMO Code.
                  </p>
                </div>
              </div>
              {userName && (
                <button
                  type="button"
                  onClick={() => setShowNameModal(false)}
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-white/[0.06] cursor-pointer"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            <input
              type="text"
              autoFocus
              required
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="اكتب اسمك هنا (مثال: محمد)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-black/50 border border-white/[0.12] text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-sky-400/60 font-arabic"
            />

            <div className="flex justify-end gap-2 pt-1">
              {userName && (
                <button
                  type="button"
                  onClick={() => setShowNameModal(false)}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs text-zinc-300 cursor-pointer"
                >
                  إلغاء
                </button>
              )}
              <button
                type="submit"
                disabled={!nameDraft.trim()}
                className="px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-black font-semibold text-xs transition cursor-pointer font-arabic"
              >
                حفظ الاسم وبدء الاستخدام
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 4. Antigravity-Style Settings Modal */}
      {activeNav === "settings" && (
        <Suspense fallback={null}>
          <SettingsModal
          onClose={() => setActiveNav("chat")}
          personas={PRESET_PERSONAS}
          selectedPersona={selectedPersona}
          onSelectPersona={(key) => {
            setSelectedPersona(key);
            localStorage.setItem("momo1_persona", key);
          }}
          currentModel={currentModel}
          onSelectModel={(model) => setCurrentModel(model)}
          sendKeyMode={sendKeyMode}
          onChangeSendKeyMode={(mode) => {
            setSendKeyMode(mode);
            localStorage.setItem("momo1_send_key", mode);
          }}
          ragDocsCount={mediaItems.length}
          onOpenRagManager={() => setActiveNav("apps")}
          apiKeys={apiKeys}
          onChangeApiKeys={handleSaveApiKeys}
          theme={theme}
          onChangeTheme={setTheme}
          userName={userName}
          onChangeUserName={(name) => {
            setUserName(name);
            localStorage.setItem("momo1_user_name", name);
            fetch("/api/settings/profile", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ user_name: name, user_avatar: userAvatar, theme }),
            }).catch(() => {});
          }}
          userAvatar={userAvatar}
          onChangeUserAvatar={handleSaveUserAvatar}
          onModelsUpdated={refreshAllLocalModels}
          />
        </Suspense>
      )}

      {/* 5. Media Storage Modal (Click anywhere outside to close) */}
      {activeNav === "apps" && (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-md flex items-center justify-center z-50 p-4"
          dir="rtl"
          onClick={() => setActiveNav("chat")}
        >
          <div
            className="glass-panel rounded-2xl w-full max-w-3xl p-6 shadow-2xl max-h-[85vh] flex flex-col border border-white/[0.1]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-between items-center mb-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <HardDrive size={20} className="text-sky-400" />
                <h3 className="text-lg font-semibold text-zinc-100">مخزن الوسائط والملفات (Media Storage)</h3>
              </div>

              <button
                onClick={() => setActiveNav("chat")}
                className="text-zinc-400 hover:text-zinc-100 p-1.5 rounded-lg hover:bg-white/[0.08] transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-zinc-400 mb-4 shrink-0">
              يتم حفظ جميع الصور والملفات التي ترسلها في المحادثة تلقائياً هنا لسهولة الوصول والمعاينة في أي وقت.
            </p>

            {/* Upload Zone */}
            <div
              onClick={() => mediaUploadInputRef.current?.click()}
              className="border-2 border-dashed border-white/[0.12] hover:border-white/[0.25] rounded-xl p-4 flex flex-col items-center justify-center cursor-pointer transition mb-4 shrink-0 bg-white/[0.02] hover:bg-white/[0.05]"
            >
              <input
                ref={mediaUploadInputRef}
                type="file"
                onChange={handleMediaUpload}
                className="hidden"
                accept=".pdf,.docx,.txt,.md,.json,.csv,.py,.js,.html,.css,.png,.jpg,.jpeg,.webp"
              />
              <HardDrive size={24} className="text-zinc-300 mb-1.5" />
              <div className="text-xs font-semibold text-zinc-200">
                {mediaUploading ? "⏳ جاري الحفظ في Media Storage..." : "+ اضغط لرفع وحفظ أي ملف أو صورة في Media Storage"}
              </div>
            </div>

            {/* Stored Media & Files List */}
            <div className="flex-1 overflow-y-auto border border-white/[0.08] rounded-xl divide-y divide-white/[0.06] bg-black/30">
              {mediaItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  لا توجد ملفات أو صور محفوظة بعد. أي صورة أو ملف ترسله في الشات سيُخزن هنا تلقائياً!
                </div>
              ) : (
                mediaItems.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => {
                      setPreviewItem({
                        name: item.filename,
                        sizeKb: item.size_kb,
                        ext: item.ext,
                        isImage: item.is_image,
                        dataUrl: item.is_image ? item.url : undefined,
                        content: item.extracted_text || ""
                      });
                      setRightPanelOpen(true);
                      setActiveNav("chat");
                    }}
                    className="p-3 flex items-center justify-between hover:bg-white/[0.05] transition text-xs cursor-pointer"
                  >
                    <div className="flex items-center gap-3 truncate flex-1">
                      {item.is_image ? (
                        <img
                          src={resolveApiUrl(item.url)}
                          alt={item.filename}
                          className="w-10 h-10 rounded-lg object-cover border border-white/[0.1] shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center shrink-0">
                          <FileText size={18} className="text-sky-400" />
                        </div>
                      )}
                      <div className="truncate">
                        <div className="font-semibold text-zinc-100 truncate">
                          {item.filename}
                        </div>
                        <div className="text-[10.5px] text-zinc-400 flex items-center gap-2 mt-0.5 font-mono">
                          <span>{item.ext || "FILE"}</span>
                          <span>•</span>
                          <span>{item.size_kb} KB</span>
                          <span>•</span>
                          <span>{new Date(item.created_at).toLocaleDateString("ar-EG")}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[10.5px] px-2 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                        معاينة
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteMediaItem(item.id);
                        }}
                        className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-lg hover:bg-white/[0.06] transition"
                        title="حذف من Media Storage"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Live Mirage Camera Vision Modal */}
      {mirageCameraOpen && (
        <div
          className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4"
          dir="rtl"
          onClick={() => setMirageCameraOpen(false)}
        >
          <div
            className="w-full max-w-3xl bg-[#111216] border border-white/[0.12] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between bg-white/[0.02]">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-sm font-semibold text-white">Mirage Live Vision — رؤية الكاميرا المباشرة</span>
                {mirageLiveData?.latencyMs !== undefined && (
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                    {mirageLiveData.latencyMs}ms
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMiragePaused((p) => !p)}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-zinc-200 cursor-pointer"
                >
                  {miragePaused ? "▶ استئناف" : "⏸ إيقاف مؤقت"}
                </button>
                <button
                  type="button"
                  onClick={handleSnapMirageToChat}
                  className="px-3 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/35 text-xs text-sky-300 font-semibold cursor-pointer"
                >
                  📸 التقط وأرسل للموديل الآخر
                </button>
                <button
                  type="button"
                  onClick={() => setMirageCameraOpen(false)}
                  className="p-1 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Video + Bounding Boxes */}
            <div className="relative bg-black flex items-center justify-center overflow-hidden min-h-[320px]">
              {mirageStreamError ? (
                <div className="p-6 text-center text-rose-400 text-xs">{mirageStreamError}</div>
              ) : (
                <div className="relative w-full max-h-[55vh] flex items-center justify-center">
                  <video
                    ref={mirageVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full max-h-[55vh] object-contain"
                  />
                  {/* Live Bounding Boxes Overlay (0..1000 normalized) */}
                  <div className="absolute inset-0 pointer-events-none">
                    {(mirageLiveData?.objects || []).slice(0, 12).map((obj, idx) => {
                      const b = obj.bbox;
                      if (!Array.isArray(b) || b.length < 4) return null;
                      const left = Math.max(0, Math.min(100, b[0] / 10));
                      const top = Math.max(0, Math.min(100, b[1] / 10));
                      const width = Math.max(1, Math.min(100 - left, (b[2] - b[0]) / 10));
                      const height = Math.max(1, Math.min(100 - top, (b[3] - b[1]) / 10));
                      const color = obj.description?.color ? ` (${obj.description.color})` : "";
                      return (
                        <div
                          key={idx}
                          style={{
                            left: `${left}%`,
                            top: `${top}%`,
                            width: `${width}%`,
                            height: `${height}%`,
                          }}
                          className="absolute border-2 border-emerald-400/90 rounded-md bg-emerald-400/5"
                        >
                          <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-emerald-500 text-black text-[10px] font-bold whitespace-nowrap shadow">
                            {obj.name || "object"}{color}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Live Detection Readout */}
            <div className="p-3.5 border-t border-white/[0.08] bg-[#0b0c10] space-y-2 overflow-y-auto max-h-44 text-xs">
              {mirageLiveData?.scene && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-zinc-400 font-semibold">المشهد:</span>
                  {Object.entries(mirageLiveData.scene).map(([k, v]) =>
                    v ? (
                      <span key={k} className="px-2 py-0.5 rounded-full bg-white/[0.07] text-zinc-200 font-mono text-[11px]">
                        {k}: {v}
                      </span>
                    ) : null
                  )}
                </div>
              )}
              {mirageLiveData?.objects && mirageLiveData.objects.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-zinc-400 font-semibold">العناصر ({mirageLiveData.objects.length}):</span>
                  {mirageLiveData.objects.slice(0, 10).map((o, i) => (
                    <span key={i} className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 text-[11px]">
                      {o.name}{o.description?.color ? ` • ${o.description.color}` : ""}{o.position ? ` [${o.position}]` : ""}
                    </span>
                  ))}
                </div>
              )}
              {mirageLiveData?.text && (
                <div className="text-zinc-200 bg-white/[0.04] border border-white/[0.08] rounded-lg p-2 font-mono text-[11px] whitespace-pre-wrap">
                  <span className="text-sky-400 font-sans font-semibold">النص المقروء (OCR): </span>
                  {mirageLiveData.text}
                </div>
              )}
              {!mirageLiveData && !mirageStreamError && (
                <div className="text-zinc-400 animate-pulse">⏳ جاري تشغيل الكاميرا وتحليل الإطار الأول عبر mirage.cact...</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Useful Websites Hub Modal (Click anywhere outside to close) */}
      {activeNav === "websites" && (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-md z-50 flex items-center justify-center p-4"
          dir="rtl"
          onClick={() => setActiveNav("chat")}
        >
          <div
            className="glass-panel rounded-2xl w-full max-w-5xl h-[85vh] flex flex-col overflow-hidden shadow-2xl border border-white/[0.08]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.06] shrink-0 bg-[#1a1c21]/80 backdrop-blur-xl">
              <div className="flex items-center gap-2.5 text-zinc-100">
                <Globe size={20} className="text-emerald-400" />
                <h2 className="text-base font-bold">دليل المواقع و 2,500+ API مجاني (Sites &amp; Public APIs)</h2>
              </div>

              <button
                onClick={() => setActiveNav("chat")}
                className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-white/[0.06] transition cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <Suspense fallback={null}>
                <UsefulToolsHub
                  theme={theme}
                  lang="ar"
                  onUsePromptInChat={(prompt) => {
                    setActiveNav("chat");
                    handleApplySuggestion(prompt);
                  }}
                />
              </Suspense>
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 bg-black/85 backdrop-blur-lg z-[60] flex flex-col items-center justify-center p-6"
          onClick={() => setLightboxImage(null)}
        >
          <div className="flex items-center justify-between w-full max-w-4xl mb-3 text-zinc-300">
            <span className="text-sm font-medium truncate">{lightboxImage.name}</span>
            <button
              onClick={() => setLightboxImage(null)}
              className="p-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] text-white transition cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
          <img
            src={resolveApiUrl(lightboxImage.src)}
            alt={lightboxImage.name}
            className="max-w-full max-h-[82vh] rounded-2xl border border-white/[0.12] shadow-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

interface GeneratedSandboxFile {
  id: number;
  filename: string;
  ext: string;
  size_kb: number;
  is_image: boolean;
  url: string;
}

// Interactive Code Block with Sandbox Python Execution, Chart/File Downloads, and HTML Live Preview
function CodeBlock({ language, value, autoRun = false }: { language: string; value: string; autoRun?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const autoRanRef = useRef(false);
  const [execResult, setExecResult] = useState<{
    stdout: string;
    stderr: string;
    exitCode: number;
    durationMs: number;
    generatedFiles?: GeneratedSandboxFile[];
  } | null>(null);
  const [previewMode, setPreviewMode] = useState(false);

  const isPython = ["python", "py"].includes(language.toLowerCase());
  const isHtml = ["html", "svg", "xml"].includes(language.toLowerCase());

  useEffect(() => {
    if (autoRun && isPython && !autoRanRef.current && value.trim()) {
      autoRanRef.current = true;
      handleRunCode();
    }
  }, [autoRun, isPython]);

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
          durationMs: data.duration_ms,
          generatedFiles: data.generated_files || []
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
    <div className="relative my-3 rounded-xl overflow-hidden border border-white/[0.08] bg-canvas-surface/90">
      {/* Code Header Bar */}
      <div className="flex justify-between items-center px-3.5 py-1.5 text-xs text-zinc-400 bg-white/[0.02] border-b border-white/[0.06]">
        <div className="flex items-center gap-2">
          <span className="font-mono text-zinc-300">{language}</span>
          {isPython && (
            <button
              onClick={handleRunCode}
              disabled={isRunning}
              className="flex items-center gap-1 text-[11px] bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 px-2 py-0.5 rounded font-semibold transition cursor-pointer"
              title="تشغيل الكود محلياً فوراً"
            >
              <Play size={11} fill="currentColor" />
              <span>{isRunning ? "جاري التشغيل..." : "تشغيل ▶"}</span>
            </button>
          )}
          {isHtml && (
            <button
              onClick={() => setPreviewMode(!previewMode)}
              className="flex items-center gap-1 text-[11px] bg-sky-500/10 text-sky-400 hover:bg-sky-500/20 px-2 py-0.5 rounded font-semibold transition cursor-pointer"
              title="معاينة الواجهة"
            >
              <Eye size={11} />
              <span>{previewMode ? "عرض الكود" : "معاينة حية 👁️"}</span>
            </button>
          )}
        </div>

        <button
          onClick={handleCopy}
          className="flex items-center gap-1 text-zinc-400 hover:text-white transition cursor-pointer"
        >
          {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
          <span>{copied ? "Copied!" : "Copy"}</span>
        </button>
      </div>

      {/* Code Body or Live Preview */}
      {previewMode && isHtml ? (
        <div className="p-3 bg-white min-h-[160px]">
          <iframe
            srcDoc={value}
            title="HTML Preview"
            className="w-full h-64 border-0 rounded bg-white"
            sandbox="allow-scripts"
          />
        </div>
      ) : (
        <pre className="p-3.5 overflow-x-auto text-[13.5px] font-mono leading-relaxed text-zinc-200">
          <code>{value}</code>
        </pre>
      )}

      {/* Code Execution Terminal Output */}
      {execResult && (
        <div className="border-t border-white/[0.08] bg-[#0A0D14] text-zinc-200 p-3 text-xs font-mono">
          <div className="flex items-center justify-between text-zinc-400 pb-1.5 border-b border-white/[0.06] mb-1.5 text-[10.5px]">
            <span>مخرجات التشغيل ({execResult.durationMs}ms)</span>
            <span className={execResult.exitCode === 0 ? "text-emerald-400" : "text-rose-400"}>
              {execResult.exitCode === 0 ? "اكتمل بنجاح (Exit 0)" : `خطأ (Exit ${execResult.exitCode})`}
            </span>
          </div>
          {execResult.stdout && <pre className="whitespace-pre-wrap">{execResult.stdout}</pre>}
          {execResult.stderr && (
            <pre className="text-rose-400 whitespace-pre-wrap mt-1">{execResult.stderr}</pre>
          )}
          {execResult.generatedFiles && execResult.generatedFiles.length > 0 && (
            <div className="mt-3 pt-2.5 border-t border-white/[0.08] space-y-2.5">
              <div className="text-[11px] font-semibold text-emerald-400">
                📦 ملفات ومخرجات Sandbox الجاهزة للتحميل والمعاينة:
              </div>
              {execResult.generatedFiles.map((gf) => (
                <div key={gf.id} className="space-y-1.5">
                  {gf.is_image && (
                    <img
                      src={gf.url}
                      alt={gf.filename}
                      className="max-h-72 rounded-xl border border-white/[0.1] bg-black/40 object-contain"
                    />
                  )}
                  <a
                    href={gf.url}
                    download={gf.filename}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.12] text-zinc-100 text-xs transition"
                  >
                    <Download size={13} className="text-sky-400" />
                    <span>{gf.filename}</span>
                    <span className="text-[10px] text-zinc-400">({gf.size_kb} KB)</span>
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
