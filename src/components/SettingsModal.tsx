import React, { useState, useEffect } from "react";
import {
  X,
  Check,
  CheckCircle2,
  BrainCircuit,
  Cpu,
  Sparkles,
  Keyboard,
  HardDrive,
  Zap,
  Code2,
  BookOpen,
  PenTool,
  ShieldCheck,
  Plug,
  Cloud,
  Terminal,
  RefreshCw,
  Server,
  Upload,
  Trash2,
  Download,
  ExternalLink,
  Sun,
  Moon,
  Search,
} from "lucide-react";

export interface PersonaItem {
  id?: string;
  title: string;
  desc: string;
  prompt: string;
}

export interface ApiKeysConfig {
  ollama_url: string;
  gemini?: string;
  openai?: string;
  anthropic?: string;
  groq?: string;
  openrouter?: string;
  opencode?: string;
}

interface McpConnector {
  id: string;
  name: string;
  name_ar: string;
  description: string;
  protocol: string;
  enabled: boolean;
  permission_granted: boolean;
  config: Record<string, string>;
}

interface SettingsModalProps {
  onClose: () => void;
  personas: Record<string, PersonaItem>;
  selectedPersona: string;
  onSelectPersona: (key: string) => void;
  currentModel: string;
  onSelectModel: (model: string) => void;
  sendKeyMode: "enter" | "ctrl+enter";
  onChangeSendKeyMode: (mode: "enter" | "ctrl+enter") => void;
  ragDocsCount: number;
  onOpenRagManager: () => void;
  apiKeys: ApiKeysConfig;
  onChangeApiKeys: (keys: ApiKeysConfig) => void;
  theme?: "dark" | "light";
  onChangeTheme?: (t: "dark" | "light") => void;
  userName?: string;
  onChangeUserName?: (name: string) => void;
  userAvatar?: string;
  onChangeUserAvatar?: (dataUrl: string) => void;
  onModelsUpdated?: () => void;
}

type SettingsTab = "general" | "models" | "apikeys" | "mcp" | "appearance" | "shortcuts" | "rag" | "about";

const TAB_ITEMS: { id: SettingsTab; label: string; labelAr: string }[] = [
  { id: "general", label: "General", labelAr: "عام" },
  { id: "models", label: "Models", labelAr: "النماذج" },
  { id: "apikeys", label: "Local & Free Engines", labelAr: "المحرك المجاني والمحلي" },
  { id: "mcp", label: "MCP Connectors", labelAr: "الموصلات" },
  { id: "appearance", label: "Appearance", labelAr: "المظهر" },
  { id: "shortcuts", label: "Shortcuts", labelAr: "الاختصارات" },
  { id: "rag", label: "Media Storage", labelAr: "المخزن" },
  { id: "about", label: "About", labelAr: "حول" },
];

function getPersonaIcon(key: string) {
  switch (key) {
    case "universal":
      return <Zap size={18} strokeWidth={1.7} className="text-sky-400" />;
    case "software":
      return <Code2 size={18} strokeWidth={1.7} className="text-indigo-400" />;
    case "academic":
      return <BookOpen size={18} strokeWidth={1.7} className="text-emerald-400" />;
    case "writer":
      return <PenTool size={18} strokeWidth={1.7} className="text-amber-400" />;
    default:
      return <Sparkles size={18} strokeWidth={1.7} className="text-sky-400" />;
  }
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  onClose,
  personas,
  selectedPersona,
  onSelectPersona,
  currentModel,
  onSelectModel,
  sendKeyMode,
  onChangeSendKeyMode,
  ragDocsCount,
  onOpenRagManager,
  apiKeys,
  onChangeApiKeys,
  theme = "dark",
  onChangeTheme,
  userName = "",
  onChangeUserName,
  userAvatar = "",
  onChangeUserAvatar,
  onModelsUpdated,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>("general");
  const [connectors, setConnectors] = useState<McpConnector[]>([]);
  const [localModels, setLocalModels] = useState<{ id: string; name: string; badge?: string }[]>([]);
  const [ollamaModels, setOllamaModels] = useState<{ id: string; name: string; badge?: string; thinking?: boolean }[]>([]);
  const [localServers, setLocalServers] = useState<{ id: string; name: string; badge?: string }[]>([]);
  const [freeCloudModels, setFreeCloudModels] = useState<{ id: string; name: string; badge?: string }[]>([]);
  const [refreshingEngines, setRefreshingEngines] = useState(false);
  const [mcpTestOutput, setMcpTestOutput] = useState<string>("");
  const [ollamaStatus, setOllamaStatus] = useState<{ cli_installed: boolean; running: boolean; download_url: string; library_url: string } | null>(null);
  const [pullModelInput, setPullModelInput] = useState("qwen2.5-coder:3b");
  const [pullingModel, setPullingModel] = useState(false);
  const [pullStatusMsg, setPullStatusMsg] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState(userName);
  const [tabSearch, setTabSearch] = useState("");
  const [hwInfo, setHwInfo] = useState<{
    hardware?: { ram_gb?: number; cpu?: string; cores?: number; gpu?: string };
    tier?: string;
    models_dir?: string;
    recommendations?: { name: string; ollama_tag: string; size: string; reason: string; download_url: string }[];
  } | null>(null);
  const [keysSavedMsg, setKeysSavedMsg] = useState<string | null>(null);

  const loadHardwareAdvisor = () => {
    fetch("/api/system/hardware_recommend")
      .then((r) => r.json())
      .then((d) => setHwInfo(d))
      .catch(() => {});
  };

  const openModelsFolder = () => {
    fetch("/api/system/open_models_folder", { method: "POST" }).catch(() => {});
  };
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    checked?: boolean;
    current_version?: string;
    latest_version?: string;
    has_update?: boolean;
    download_url?: string;
    release_url?: string;
    repo_url?: string;
    notes?: string;
    error?: string;
  } | null>(null);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const res = await fetch("/api/system/check_update");
      const data = await res.json();
      setUpdateInfo({ ...data, checked: true });
    } catch (e: any) {
      setUpdateInfo({ checked: true, error: e?.message || "تعذر فحص التحديثات" });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateInfo?.download_url) {
      if (updateInfo?.release_url) openExternal(updateInfo.release_url);
      return;
    }
    setInstallingUpdate(true);
    try {
      const res = await fetch("/api/system/install_update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ download_url: updateInfo.download_url }),
      });
      const data = await res.json();
      if (!data.success) {
        setUpdateInfo((prev) => ({ ...prev, error: data.error || "فشل تثبيت التحديث" }));
      }
    } catch (e: any) {
      setUpdateInfo((prev) => ({ ...prev, error: e?.message || "فشل تنزيل التحديث" }));
    } finally {
      setInstallingUpdate(false);
    }
  };

  const openExternal = (url: string) => {
    fetch("/api/system/open_url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onChangeUserAvatar) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") onChangeUserAvatar(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handlePullOllamaModel = async (modelToPull?: string) => {
    const target = (modelToPull || pullModelInput).trim();
    if (!target) return;
    setPullingModel(true);
    setPullStatusMsg(`⏳ جاري تنزيل وربط ${target} عبر Ollama...`);
    try {
      const res = await fetch("/api/models/ollama_pull", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: target }),
      });
      const data = await res.json();
      if (data.success) {
        setPullStatusMsg(`✓ تم تنزيل وربط ${target} تلقائياً!`);
        loadModelsNow();
        onModelsUpdated?.();
      } else if (data.ollama_missing) {
        setPullStatusMsg("⚠️ Ollama غير مثبت على الجهاز — اضغط رابط تنزيل Ollama بالأسفل ثم أعد الفحص.");
      } else {
        setPullStatusMsg(`❌ ${data.error || "تعذر تنزيل الموديل"}`);
      }
    } catch (err: any) {
      setPullStatusMsg(`❌ ${err?.message || "خطأ في الاتصال"}`);
    } finally {
      setPullingModel(false);
    }
  };

  const loadModelsNow = () => {
    setRefreshingEngines(true);
    fetch("/api/models/ollama_status")
      .then((r) => r.json())
      .then((s) => setOllamaStatus(s))
      .catch(() => {});
    fetch("/api/models/all")
      .then((r) => r.json())
      .then((d) => {
        setLocalModels(d.local || []);
        setOllamaModels(d.ollama || []);
        setLocalServers(d.local_servers || []);
        if (Array.isArray(d.free_cloud) && d.free_cloud.length > 0) {
          setFreeCloudModels(d.free_cloud);
        }
      })
      .catch(() => {})
      .finally(() => setRefreshingEngines(false));
  };

  useEffect(() => {
    if (activeTab === "mcp") {
      fetch("/api/mcp/connectors")
        .then((r) => r.json())
        .then((d) => setConnectors(d.connectors || []))
        .catch(() => {});
    }
    if (activeTab === "models" || activeTab === "apikeys") {
      loadModelsNow();
      loadHardwareAdvisor();
    }
  }, [activeTab]);

  const toggleConnectorState = async (id: string, updates: { enabled?: boolean; permission_granted?: boolean; config?: Record<string, string> }) => {
    try {
      const res = await fetch("/api/mcp/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...updates }),
      });
      if (res.ok) {
        const d = await res.json();
        if (d.connectors) setConnectors(d.connectors);
      }
    } catch {}
  };

  const handleTestConnector = async (c: McpConnector) => {
    setMcpTestOutput(`⏳ جاري اختبار موصل ${c.name_ar}...`);
    try {
      const res = await fetch("/api/mcp/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: c.id, action: "read", params: {} }),
      });
      const d = await res.json();
      setMcpTestOutput(JSON.stringify(d, null, 2));
    } catch (e: any) {
      setMcpTestOutput("خطأ: " + e.message);
    }
  };

  const tabMeta: Record<SettingsTab, { title: string; subtitle: string }> = {
    general: {
      title: "General",
      subtitle: "Configure AI operation mode, input behavior, and system preferences.",
    },
    models: {
      title: "Model Routing",
      subtitle: "Switch seamlessly between Offline Local GGUF, Ollama, LM Studio, and 100% Free Keyless Cloud.",
    },
    apikeys: {
      title: "Local & Free Engines",
      subtitle: "100% Free & Offline-only setup — configure local Ollama, LM Studio, Built-in GGUF, and Keyless Free Cloud.",
    },
    mcp: {
      title: "MCP Tool Connectors",
      subtitle: "Model Context Protocol connectors for GitHub, Workspace, Calendar & Email with permission guard.",
    },
    appearance: {
      title: "Appearance",
      subtitle: "Aurora Blur Glass canvas with frosted specular controls.",
    },
    shortcuts: {
      title: "Shortcuts",
      subtitle: "Keyboard shortcuts for fast navigation and message composition.",
    },
    rag: {
      title: "Media Storage",
      subtitle: "Automatic local storage for all images, charts, and documents sent in chat.",
    },
    about: {
      title: "About MOMO 2",
      subtitle: "100% Free & Offline-First desktop intelligence engineered by Mohamed Shaaban.",
    },
  };

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-md flex items-center justify-center z-50 p-3 md:p-6 select-none"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[86vh] rounded-2xl flex overflow-hidden border border-black/[0.12] dark:border-white/[0.1] bg-white dark:bg-[#0e0e11] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation Sidebar (Antigravity Style) */}
        <aside className="w-56 md:w-60 shrink-0 border-r border-black/[0.08] dark:border-white/[0.08] bg-[#f4f4f7] dark:bg-[#141418] flex flex-col justify-between p-3.5">
          <div className="space-y-3">
            <div className="flex items-center justify-between px-2">
              <span className="text-xs font-semibold text-neutral-900 dark:text-zinc-100 tracking-tight">
                Antigravity Settings
              </span>
              <span className="text-[10px] font-mono text-neutral-500 dark:text-zinc-500">MOMO 2</span>
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={tabSearch}
                onChange={(e) => setTabSearch(e.target.value)}
                placeholder="Search settings..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] border border-black/[0.08] dark:border-white/[0.08] text-xs text-neutral-800 dark:text-zinc-200 outline-none"
              />
            </div>
            <nav className="space-y-0.5">
              {TAB_ITEMS.filter(
                (t) =>
                  !tabSearch.trim() ||
                  t.label.toLowerCase().includes(tabSearch.toLowerCase()) ||
                  t.labelAr.includes(tabSearch),
              ).map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[12.5px] transition-all cursor-pointer ${
                      isActive
                        ? "bg-black/[0.08] dark:bg-white/[0.11] text-neutral-900 dark:text-white font-medium"
                        : "text-neutral-600 dark:text-zinc-400 hover:text-neutral-900 dark:hover:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="text-[10.5px] text-neutral-400 dark:text-zinc-500 font-arabic">{tab.labelAr}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Bottom User Profile Card */}
          <div className="pt-3 border-t border-black/[0.08] dark:border-white/[0.08]">
            <div className="flex items-center gap-2.5 px-2 py-1.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.06]">
              {userAvatar ? (
                <img src={userAvatar} alt="Profile" className="w-8 h-8 rounded-full object-cover border border-black/15 dark:border-white/25 shrink-0" />
              ) : (
                <div className="w-8 h-8 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 text-xs font-bold">
                  {(userName || "M").trim().charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[12.5px] font-medium text-neutral-900 dark:text-zinc-100 truncate">
                  {userName || "MOMO 2 User"}
                </div>
                <div className="text-[10.5px] text-neutral-500 dark:text-zinc-400 truncate">
                  Mohamed Shaaban
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Main Content Pane (Antigravity Style) */}
        <section className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-[#0d0d10] relative">
          {/* Header */}
          <div className="px-8 pt-7 pb-4 flex items-start justify-between shrink-0">
            <div>
              <h2 className="text-2xl font-semibold text-zinc-100 tracking-tight">
                {tabMeta[activeTab].title}
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                {tabMeta[activeTab].subtitle}
              </p>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
              title="إغلاق الإعدادات"
            >
              <X size={18} />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-8 pb-8 pt-2 space-y-7">
            {/* TAB: GENERAL */}
            {activeTab === "general" && (
              <>
                {/* User Profile & Avatar + Theme */}
                <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    {userAvatar ? (
                      <img src={userAvatar} alt="Avatar" className="w-14 h-14 rounded-full object-cover border border-black/15 dark:border-white/25" />
                    ) : (
                      <div className="w-14 h-14 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-black flex items-center justify-center text-lg font-bold">
                        {(userName || "M").trim().charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          onBlur={() => nameInput.trim() && onChangeUserName?.(nameInput.trim())}
                          placeholder="اسم المستخدم..."
                          className="px-2.5 py-1 rounded-lg bg-black/[0.04] dark:bg-black/40 border border-black/[0.1] dark:border-white/[0.12] text-xs font-medium outline-none"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="px-2.5 py-1 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-black text-[11px] font-medium flex items-center gap-1 cursor-pointer hover:opacity-90">
                          <Upload size={11} />
                          <span className="font-arabic">تغيير الصورة</span>
                          <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                        </label>
                        {userAvatar && (
                          <button
                            type="button"
                            onClick={() => onChangeUserAvatar?.("")}
                            className="px-2 py-1 rounded-lg border border-black/[0.1] dark:border-white/[0.12] text-[11px] text-red-500 hover:bg-red-500/10 flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 size={11} />
                            <span className="font-arabic">حذف</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {onChangeTheme && (
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.05] dark:bg-black/40 border border-black/[0.08] dark:border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => onChangeTheme("dark")}
                        className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer transition ${
                          theme === "dark" ? "bg-white text-black font-semibold" : "text-neutral-500 hover:text-neutral-900 dark:text-zinc-400 dark:hover:text-white"
                        }`}
                      >
                        <Moon size={13} />
                        <span>Dark</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeTheme("light")}
                        className={`px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer transition ${
                          theme === "light" ? "bg-neutral-900 text-white font-semibold" : "text-neutral-500 hover:text-neutral-900 dark:text-zinc-400 dark:hover:text-white"
                        }`}
                      >
                        <Sun size={13} />
                        <span>Light</span>
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-medium text-zinc-200">AI Operation Mode</h3>
                    <span className="text-[11px] text-zinc-500 font-arabic">اختر نمط عمل الذكاء الاصطناعي</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {Object.entries(personas).map(([key, p]) => {
                      const isActive = selectedPersona === key;
                      return (
                        <button
                          key={key}
                          onClick={() => onSelectPersona(key)}
                          className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between group ${
                            isActive
                              ? "border-sky-500/50 bg-sky-500/[0.08] shadow-[0_0_24px_rgba(56,189,248,0.08)]"
                              : "border-white/[0.07] bg-white/[0.015] hover:bg-white/[0.04] hover:border-white/[0.12]"
                          }`}
                        >
                          <div className="flex items-center justify-between w-full mb-2.5">
                            <div className="p-1.5 rounded-lg bg-white/[0.04] border border-white/[0.06]">
                              {getPersonaIcon(key)}
                            </div>
                            {isActive && (
                              <span className="w-5 h-5 rounded-full bg-sky-500/20 border border-sky-400/40 flex items-center justify-center">
                                <Check size={12} className="text-sky-400" />
                              </span>
                            )}
                          </div>
                          <div>
                            <div className={`text-[13.5px] font-semibold font-arabic ${isActive ? "text-white" : "text-zinc-200"}`} dir="auto">
                              {p.title}
                            </div>
                            <div className="text-[11.5px] text-zinc-400 mt-1 leading-relaxed font-arabic" dir="auto">
                              {p.desc}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <h3 className="text-sm font-medium text-zinc-200 mb-3">Input Box</h3>
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] divide-y divide-white/[0.05]">
                    <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                      <div>
                        <div className="text-[13px] font-medium text-zinc-100">Send message</div>
                        <div className="text-xs text-zinc-400 mt-0.5">Choose which key sends a message in the chat composer.</div>
                      </div>
                      <div className="flex items-center p-0.5 rounded-lg bg-black/40 border border-white/[0.07] shrink-0">
                        <button
                          onClick={() => onChangeSendKeyMode("enter")}
                          className={`px-3 py-1 rounded-md text-xs transition cursor-pointer ${
                            sendKeyMode === "enter" ? "bg-white/[0.12] text-white font-medium" : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          Enter
                        </button>
                        <button
                          onClick={() => onChangeSendKeyMode("ctrl+enter")}
                          className={`px-3 py-1 rounded-md text-xs transition cursor-pointer ${
                            sendKeyMode === "ctrl+enter" ? "bg-white/[0.12] text-white font-medium" : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          Ctrl+Enter
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* TAB: MODELS (OFFLINE GGUF + OLLAMA / LM STUDIO + FREE KEYLESS CLOUD) */}
            {activeTab === "models" && (
              <div className="space-y-6">
                {/* 0. Hardware-Based Model Recommendations & Dedicated models/ Folder */}
                <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.025] p-4 space-y-3" dir="rtl">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-neutral-900 dark:text-zinc-100 font-arabic flex items-center gap-1.5">
                        <Cpu size={14} className="text-sky-400" />
                        <span>اقتراح الموديلات حسب هاردوير جهازك</span>
                      </h3>
                      {hwInfo?.hardware && (
                        <p className="text-[11px] text-neutral-500 dark:text-zinc-400 font-mono mt-0.5" dir="ltr">
                          RAM: {hwInfo.hardware.ram_gb} GB • {hwInfo.hardware.cores} Threads • {hwInfo.hardware.gpu || "GPU"}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={openModelsFolder}
                      className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-black text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer font-arabic"
                    >
                      <HardDrive size={12} />
                      <span>فتح مجلد الموديلات (models/)</span>
                    </button>
                  </div>
                  {hwInfo?.tier && (
                    <div className="text-[11px] text-emerald-500 dark:text-emerald-400 font-arabic font-medium">
                      التصنيف المناسب لجهازك: {hwInfo.tier}
                    </div>
                  )}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {(hwInfo?.recommendations || []).map((rec) => (
                      <div
                        key={rec.name}
                        className="p-3 rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-black/[0.02] dark:bg-black/30 flex flex-col justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold font-mono text-neutral-900 dark:text-zinc-100 truncate" dir="ltr">
                              {rec.name}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 font-mono shrink-0">
                              {rec.size}
                            </span>
                          </div>
                          <p className="text-[11px] text-neutral-500 dark:text-zinc-400 mt-1 font-arabic">{rec.reason}</p>
                        </div>
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => openExternal(rec.download_url)}
                            className="px-2.5 py-1 rounded-md border border-black/[0.1] dark:border-white/[0.12] text-[10.5px] flex items-center gap-1 cursor-pointer hover:bg-black/[0.05] dark:hover:bg-white/[0.08] font-arabic"
                          >
                            <ExternalLink size={11} />
                            <span>تنزيل GGUF</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePullOllamaModel(rec.ollama_tag)}
                            disabled={pullingModel}
                            className="px-2.5 py-1 rounded-md bg-emerald-600/90 hover:bg-emerald-500 text-white text-[10.5px] flex items-center gap-1 cursor-pointer disabled:opacity-50 font-arabic"
                          >
                            <Download size={11} />
                            <span>سحب عبر Ollama</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <p className="text-[10.5px] text-neutral-500 dark:text-zinc-500 font-arabic">
                    ضع أي ملف <code dir="ltr">.gguf</code> داخل مجلد <code dir="ltr">{hwInfo?.models_dir || "models/"}</code> وسيتم اكتشافه وتشغيله تلقائياً.
                  </p>
                </div>

                {/* 1. Auto-Discovered PC Models (Ollama, LM Studio & Local GGUF) */}
                <div>
                  <div className="flex items-center justify-between mb-2.5">
                    <h3 className="text-xs font-semibold text-zinc-400 uppercase tracking-wider">
                      PC Discovered Models ({ollamaModels.length} Ollama • {localModels.length} GGUF{localServers.length ? ` • ${localServers.length} LM Studio` : ""})
                    </h3>
                    <button
                      onClick={loadModelsNow}
                      className="text-[11px] text-sky-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw size={11} className={refreshingEngines ? "animate-spin" : ""} />
                      <span>إعادة الفحص الآن</span>
                    </button>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-4 space-y-3">
                    {ollamaModels.length === 0 && localServers.length === 0 && localModels.length === 0 ? (
                      <div className="space-y-3">
                        <p className="text-xs text-zinc-400 font-arabic">
                          لم يتم العثور على موديلات Ollama أو LM Studio على الجهاز حالياً. نزّل Ollama أو ابحث عن موديل بالأسفل ليتم ربطه تلقائياً فور التنزيل.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => openExternal("https://ollama.com/download")}
                            className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Download size={12} />
                            <span className="font-arabic">تنزيل Ollama</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openExternal("https://ollama.com/library")}
                            className="px-3 py-1.5 rounded-lg border border-black/[0.12] dark:border-white/[0.14] text-xs flex items-center gap-1.5 cursor-pointer"
                          >
                            <ExternalLink size={12} />
                            <span className="font-arabic">موقع تنزيل الموديلات</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {[...ollamaModels, ...localServers, ...localModels].map((om) => (
                          <button
                            key={om.id}
                            onClick={() => onSelectModel(om.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition cursor-pointer flex items-center gap-1.5 ${
                              currentModel === om.id
                                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-500 dark:text-emerald-300"
                                : "bg-white/[0.04] border-white/[0.08] text-zinc-300 hover:bg-white/[0.08]"
                            }`}
                          >
                            <span>{om.name}</span>
                            {om.badge && <span className="text-[10px] opacity-70">({om.badge})</span>}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Quick Ollama Model Search & Pull */}
                    <div className="pt-3 border-t border-black/[0.08] dark:border-white/[0.08] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-zinc-400 font-arabic">تنزيل وربط موديل أوفلاين عبر Ollama</span>
                        <button
                          type="button"
                          onClick={() => openExternal(ollamaStatus?.library_url || "https://ollama.com/library")}
                          className="text-[11px] text-sky-500 hover:underline flex items-center gap-1 cursor-pointer font-arabic"
                        >
                          <ExternalLink size={11} />
                          <span>مكتبة الموديلات</span>
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1">
                          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                          <input
                            type="text"
                            dir="ltr"
                            value={pullModelInput}
                            onChange={(e) => setPullModelInput(e.target.value)}
                            placeholder="qwen2.5-coder:3b"
                            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-black/[0.04] dark:bg-black/40 border border-black/[0.1] dark:border-white/[0.12] text-xs font-mono outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => handlePullOllamaModel()}
                          disabled={pullingModel}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50 font-arabic"
                        >
                          <Download size={12} />
                          <span>{pullingModel ? "جاري التنزيل..." : "تنزيل وربط"}</span>
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {["qwen2.5-coder:3b", "llama3.2:3b", "deepseek-r1:1.5b", "gemma3:4b", "nomic-embed-text"].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              setPullModelInput(preset);
                              handlePullOllamaModel(preset);
                            }}
                            disabled={pullingModel}
                            className="px-2 py-0.5 rounded-md border border-black/[0.08] dark:border-white/[0.1] text-[10.5px] font-mono hover:bg-black/[0.05] dark:hover:bg-white/[0.08] cursor-pointer"
                          >
                            + {preset}
                          </button>
                        ))}
                      </div>
                      {pullStatusMsg && (
                        <div className="text-[11px] font-arabic text-emerald-500 dark:text-emerald-300">
                          {pullStatusMsg}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3. Free Keyless Cloud Models (No API Key Required) */}
                <div>
                  <div className="flex items-center justify-between mb-2.5">
                    <h3 className="text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                      Free Keyless Cloud (Zero API Keys)
                    </h3>
                    <button
                      onClick={() => setActiveTab("apikeys")}
                      className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer font-arabic"
                    >
                      المحرك المجاني والمحلي ←
                    </button>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] divide-y divide-white/[0.05]">
                    {freeCloudModels.map((cm) => (
                      <div key={cm.id} className="p-3.5 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <Cloud size={17} className="text-emerald-400 shrink-0" />
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-zinc-100">{cm.name}</span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/20">
                              {cm.badge || "Free • No Key"}
                            </span>
                          </div>
                        </div>
                        <button
                          onClick={() => onSelectModel(cm.id)}
                          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer shrink-0 ${
                            currentModel === cm.id ? "bg-[#3b82f6] text-white" : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.1]"
                          }`}
                        >
                          {currentModel === cm.id ? "Active" : "Route Here"}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB: LOCAL & FREE ENGINES */}
            {activeTab === "apikeys" && (
              <div className="space-y-5">
                <div className="p-4 rounded-xl bg-emerald-500/[0.08] border border-emerald-500/25 text-xs text-zinc-200 font-arabic leading-relaxed flex items-start justify-between gap-3">
                  <div>
                    ✨ <b>100% مجاني ومحلي بدون أي مفاتيح API:</b> يعمل MOMO 2 بالكامل عبر نماذج GGUF المدمجة بدون إنترنت، أو خوادم Ollama و LM Studio المحلية، أو السحابة المجانية المفتوحة دون الحاجة لأي اشتراكات أو مفاتيح.
                  </div>
                  <button
                    onClick={loadModelsNow}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-[11px] text-sky-300 flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <RefreshCw size={12} className={refreshingEngines ? "animate-spin" : ""} />
                    <span>فحص المحركات</span>
                  </button>
                </div>

                {/* Local Ollama URL Config */}
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-zinc-100 flex items-center gap-2">
                      <Terminal size={14} className="text-emerald-400" />
                      <span>Ollama Local Server URL</span>
                    </label>
                    <span className={`text-[10.5px] font-mono px-2 py-0.5 rounded-full ${
                      ollamaModels.length > 0
                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/25"
                        : "bg-white/[0.06] text-zinc-400"
                    }`}>
                      {ollamaModels.length > 0 ? `✓ Connected (${ollamaModels.length} models)` : "Ready on 127.0.0.1:11434"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={apiKeys.ollama_url || ""}
                      onChange={(e) => onChangeApiKeys({ ...apiKeys, ollama_url: e.target.value })}
                      placeholder="http://127.0.0.1:11434"
                      className="flex-1 bg-black/45 border border-white/[0.12] focus:border-emerald-400/50 rounded-xl px-3 py-2 text-xs font-mono text-zinc-100 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => onChangeApiKeys({ ...apiKeys, ollama_url: "http://127.0.0.1:11434" })}
                      className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-[11px] font-mono text-zinc-300 cursor-pointer transition"
                    >
                      Default
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-400 font-arabic">
                    يتم الاتصال تلقائياً بخادم Ollama المحلي لعرض وتشغيل جميع النماذج المثبتة على جهازك.
                  </p>
                </div>

                {/* LM Studio / Local OpenAI-Compatible Servers Status */}
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-4 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-purple-500/15 border border-purple-400/25 text-purple-300 mt-0.5">
                      <Server size={17} />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-zinc-100">LM Studio &amp; Local OpenAI Servers</div>
                      <p className="text-xs text-zinc-400 mt-0.5 font-arabic">
                        اكتشاف تلقائي لخادم LM Studio المحلي (المنفذ الافتراضي 1234) وأي خوادم محلية متوافقة.
                      </p>
                    </div>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-[11px] font-mono shrink-0 ${
                    localServers.length > 0
                      ? "bg-purple-500/20 border border-purple-400/35 text-purple-200"
                      : "bg-white/[0.05] border border-white/[0.08] text-zinc-400"
                  }`}>
                    {localServers.length > 0 ? `✓ ${localServers.length} Active` : "Auto-Detect (1234)"}
                  </span>
                </div>

                {/* Online API Keys (OpenAI, Gemini, Groq, OpenRouter, Anthropic) */}
                <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.025] p-4 space-y-3" dir="rtl">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-neutral-900 dark:text-zinc-100 font-arabic">
                        مفاتيح الموديلات الأونلاين (API Keys)
                      </h4>
                      <p className="text-[11px] text-neutral-500 dark:text-zinc-400 font-arabic">
                        أضف أي مفتاح API ليتم تفعيل موديلاته تلقائياً في القائمة بجانب الموديلات المجانية.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onChangeApiKeys(apiKeys);
                        setKeysSavedMsg("✓ تم حفظ المفاتيح وتحديث الموديلات");
                        setTimeout(() => {
                          setKeysSavedMsg(null);
                          loadModelsNow();
                          onModelsUpdated?.();
                        }, 800);
                      }}
                      className="px-3.5 py-1.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-black text-xs font-semibold cursor-pointer font-arabic"
                    >
                      حفظ وتفعيل
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5" dir="ltr">
                    {[
                      { key: "openai" as const, label: "OpenAI API Key", placeholder: "sk-..." },
                      { key: "gemini" as const, label: "Google Gemini API Key", placeholder: "AIza..." },
                      { key: "groq" as const, label: "Groq API Key", placeholder: "gsk_..." },
                      { key: "openrouter" as const, label: "OpenRouter API Key", placeholder: "sk-or-..." },
                      { key: "anthropic" as const, label: "Anthropic API Key", placeholder: "sk-ant-..." },
                    ].map((field) => (
                      <div key={field.key} className="space-y-1">
                        <label className="text-[11px] font-mono text-neutral-500 dark:text-zinc-400">{field.label}</label>
                        <input
                          type="password"
                          value={apiKeys[field.key] || ""}
                          onChange={(e) => onChangeApiKeys({ ...apiKeys, [field.key]: e.target.value })}
                          placeholder={field.placeholder}
                          className="w-full bg-black/[0.04] dark:bg-black/45 border border-black/[0.1] dark:border-white/[0.12] rounded-lg px-3 py-1.5 text-xs font-mono outline-none"
                        />
                      </div>
                    ))}
                  </div>
                  {keysSavedMsg && (
                    <div className="text-[11.5px] text-emerald-500 font-arabic">{keysSavedMsg}</div>
                  )}
                </div>

                {/* Free Keyless Cloud Status */}
                <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.02] dark:bg-white/[0.025] p-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    <Cloud size={16} className="text-emerald-400" />
                    <div>
                      <div className="text-sm font-semibold text-neutral-900 dark:text-zinc-100">Free Keyless Cloud Auto-Router</div>
                      <p className="text-[11px] text-neutral-500 dark:text-zinc-400 font-arabic">
                        موديلات مجانية بدون API Key تعمل تلقائياً مع تبديل فوري عند تعطل أي مزود.
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-400 text-[11px] font-mono shrink-0">
                    Active • Auto-Failover
                  </span>
                </div>
              </div>
            )}

            {/* TAB: MCP CONNECTORS */}
            {activeTab === "mcp" && (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.08] text-xs text-zinc-300 font-arabic leading-relaxed">
                  🔌 <b>بروتوكول MCP (Model Context Protocol):</b> لا يتم تنفيذ أي أمر أو قراءة بيانات خارجية إلا بعد تفعيل الموصل وإعطاء <b>إذن المستخدم الصريح (Permission Granted)</b>.
                </div>

                <div className="space-y-3">
                  {connectors.map((c) => (
                    <div key={c.id} className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex items-start gap-3">
                          <div className="p-2 rounded-lg bg-white/[0.05] border border-white/[0.08] text-sky-400 mt-0.5">
                            <Plug size={17} />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-zinc-100 font-arabic">{c.name_ar}</span>
                              <span className="text-[10px] px-2 py-0.5 rounded bg-white/[0.06] text-zinc-400 font-mono">
                                {c.protocol}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-400 mt-1 font-arabic">{c.description}</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => toggleConnectorState(c.id, { permission_granted: !c.permission_granted })}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition cursor-pointer ${
                              c.permission_granted
                                ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                                : "bg-white/[0.04] border-white/[0.08] text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {c.permission_granted ? "إذن ممنوح ✓" : "منح الإذن"}
                          </button>
                          <button
                            onClick={() => toggleConnectorState(c.id, { enabled: !c.enabled })}
                            className={`px-3 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                              c.enabled
                                ? "bg-sky-500 text-white"
                                : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]"
                            }`}
                          >
                            {c.enabled ? "مفعل" : "تفعيل"}
                          </button>
                        </div>
                      </div>

                      {/* Quick config fields */}
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.05]">
                        {c.id === "github" && (
                          <input
                            type="text"
                            defaultValue={c.config.default_repo || ""}
                            onBlur={(e) => toggleConnectorState(c.id, { config: { default_repo: e.target.value } })}
                            placeholder="المستودع الافتراضي (مثال: facebook/react)"
                            className="flex-1 min-w-[200px] bg-black/50 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-200 outline-none"
                          />
                        )}
                        {c.id === "filesystem" && (
                          <input
                            type="text"
                            defaultValue={c.config.allowed_root || ""}
                            onBlur={(e) => toggleConnectorState(c.id, { config: { allowed_root: e.target.value } })}
                            placeholder="المسار المسموح..."
                            className="flex-1 min-w-[200px] bg-black/50 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-200 outline-none"
                          />
                        )}
                        {c.id === "custom_mcp" && (
                          <input
                            type="text"
                            defaultValue={c.config.endpoint || ""}
                            onBlur={(e) => toggleConnectorState(c.id, { config: { endpoint: e.target.value } })}
                            placeholder="http://127.0.0.1:8080/mcp"
                            className="flex-1 min-w-[200px] bg-black/50 border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs font-mono text-zinc-200 outline-none"
                          />
                        )}
                        <button
                          onClick={() => handleTestConnector(c)}
                          className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs text-zinc-200 flex items-center gap-1.5 transition cursor-pointer"
                        >
                          <RefreshCw size={12} />
                          <span>اختبار وتنفيذ</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {mcpTestOutput && (
                  <pre dir="ltr" className="p-3 rounded-xl bg-black/60 border border-white/[0.08] text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-40">
                    {mcpTestOutput}
                  </pre>
                )}
              </div>
            )}

            {/* TAB: APPEARANCE */}
            {activeTab === "appearance" && (
              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-black/[0.02] dark:bg-white/[0.03] divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100 font-arabic">الوضع الليلي والنهاري (Theme)</div>
                    <div className="text-xs text-zinc-400 mt-0.5 font-arabic">بدّل بين الوضع الداكن والفاتح في جميع أجزاء البرنامج.</div>
                  </div>
                  {onChangeTheme && (
                    <div className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.05] dark:bg-black/40 border border-black/[0.08] dark:border-white/[0.08]">
                      <button
                        type="button"
                        onClick={() => onChangeTheme("dark")}
                        className={`px-3 py-1 rounded-lg text-xs flex items-center gap-1 cursor-pointer ${
                          theme === "dark" ? "bg-white text-black font-semibold" : "text-zinc-400"
                        }`}
                      >
                        <Moon size={12} />
                        <span>Dark</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeTheme("light")}
                        className={`px-3 py-1 rounded-lg text-xs flex items-center gap-1 cursor-pointer ${
                          theme === "light" ? "bg-neutral-900 text-white font-semibold" : "text-zinc-400"
                        }`}
                      >
                        <Sun size={12} />
                        <span>Light</span>
                      </button>
                    </div>
                  )}
                </div>
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <div className="text-[13px] font-medium text-zinc-100">UI Visual Style</div>
                    <div className="text-xs text-zinc-400 mt-0.5">Monochrome DotPattern Canvas + Frosted Blur Glass Controls.</div>
                  </div>
                  <span className="px-3 py-1 rounded-lg bg-white/[0.08] border border-white/[0.12] text-xs font-medium">
                    Blur Glass
                  </span>
                </div>
              </div>
            )}

            {/* TAB: SHORTCUTS */}
            {activeTab === "shortcuts" && (
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] divide-y divide-white/[0.05]">
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2.5 text-[13px] text-zinc-200">
                    <Keyboard size={15} className="text-zinc-400" />
                    <span>New Chat</span>
                  </div>
                  <kbd className="px-2.5 py-1 rounded-md bg-white/[0.06] border border-white/[0.08] text-xs font-mono text-zinc-300">Ctrl + N</kbd>
                </div>
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div className="flex items-center gap-2.5 text-[13px] text-zinc-200">
                    <Keyboard size={15} className="text-zinc-400" />
                    <span>Send Message</span>
                  </div>
                  <kbd className="px-2.5 py-1 rounded-md bg-white/[0.06] border border-white/[0.08] text-xs font-mono text-zinc-300">
                    {sendKeyMode === "enter" ? "Enter" : "Ctrl + Enter"}
                  </kbd>
                </div>
              </div>
            )}

            {/* TAB: MEDIA STORAGE */}
            {activeTab === "rag" && (
              <div className="space-y-4">
                <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] divide-y divide-white/[0.05]">
                  <div className="px-4 py-3.5 flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">Stored Files &amp; Media Items</div>
                      <div className="text-xs text-zinc-400 mt-0.5">All images, screenshots, sandbox outputs, and files sent in chat.</div>
                    </div>
                    <span className="px-3 py-1 rounded-lg bg-sky-500/15 border border-sky-500/25 text-sky-400 text-xs font-mono font-semibold">
                      {ragDocsCount} Items
                    </span>
                  </div>
                  <div className="px-4 py-3.5 flex items-center justify-between">
                    <div>
                      <div className="text-[13px] font-medium text-zinc-100">Manage Stored Files</div>
                      <div className="text-xs text-zinc-400 mt-0.5">Open Media Storage drawer to preview or manage saved files.</div>
                    </div>
                    <button
                      onClick={onOpenRagManager}
                      className="px-3.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-xs font-medium text-white transition cursor-pointer"
                    >
                      Open Media Storage
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: ABOUT */}
            {activeTab === "about" && (
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-6 space-y-5">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-400/30 flex items-center justify-center">
                    <BrainCircuit size={28} className="text-sky-400" />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-white">MOMO 2 Workstation</h3>
                    <p className="text-xs text-zinc-400">100% Free &amp; Offline-First AI • Local GGUF, Ollama, LM Studio &amp; Keyless Cloud</p>
                  </div>
                </div>
                <div className="border-t border-white/[0.06] pt-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Developer &amp; Sole Creator</span>
                    <span className="text-zinc-100 font-semibold font-arabic">محمد شعبان (Mohamed Shaaban)</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Privacy &amp; Control</span>
                    <span className="text-emerald-400 flex items-center gap-1 font-medium">
                      <ShieldCheck size={14} /> 100% Free &amp; Offline-First (Zero API Keys)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">GitHub Repository</span>
                    <button
                      type="button"
                      onClick={() => openExternal(updateInfo?.repo_url || "https://github.com/momoshworks/MOMO-2")}
                      className="text-sky-400 hover:underline flex items-center gap-1 font-mono cursor-pointer"
                    >
                      <span>momoshworks/MOMO-2</span>
                      <ExternalLink size={12} />
                    </button>
                  </div>
                </div>

                {/* Check for Updates (GitHub Releases) */}
                <div className="border-t border-white/[0.08] pt-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-zinc-100 font-arabic">تحديثات البرنامج (Check for Updates)</div>
                      <div className="text-[11px] text-zinc-400 font-mono">
                        Current: v{updateInfo?.current_version || "2.1.1"}
                        {updateInfo?.latest_version ? ` • Latest: v${updateInfo.latest_version}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleCheckUpdate}
                      disabled={checkingUpdate}
                      className="px-3.5 py-1.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-black text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 font-arabic"
                    >
                      <RefreshCw size={12} className={checkingUpdate ? "animate-spin" : ""} />
                      <span>{checkingUpdate ? "جاري الفحص..." : "فحص التحديثات"}</span>
                    </button>
                  </div>

                  {updateInfo?.checked && (
                    <div className="rounded-lg border border-black/[0.08] dark:border-white/[0.1] bg-black/[0.03] dark:bg-white/[0.04] p-3 text-xs space-y-2">
                      {updateInfo.error ? (
                        <div className="text-amber-400 font-arabic">⚠️ {updateInfo.error}</div>
                      ) : updateInfo.has_update ? (
                        <div className="space-y-2">
                          <div className="text-emerald-400 font-semibold font-arabic">
                            🎉 يتوفر إصدار جديد: v{updateInfo.latest_version}
                          </div>
                          {updateInfo.notes && (
                            <p className="text-[11px] text-zinc-400 whitespace-pre-wrap">{updateInfo.notes}</p>
                          )}
                          <button
                            type="button"
                            onClick={handleInstallUpdate}
                            disabled={installingUpdate}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 font-arabic"
                          >
                            <Download size={13} />
                            <span>{installingUpdate ? "جاري التنزيل والتثبيت..." : "تنزيل وتثبيت التحديث الآن"}</span>
                          </button>
                        </div>
                      ) : (
                        <div className="text-emerald-400 font-arabic flex items-center gap-1.5">
                          <CheckCircle2 size={14} />
                          <span>أنت تستخدم أحدث إصدار من MOMO 2 (v{updateInfo.current_version || "2.0.0"}).</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
