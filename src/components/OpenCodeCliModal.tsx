import React, { useEffect, useState } from "react";
import { FolderOpen, Play, Terminal, X, CheckCircle2, AlertTriangle, RefreshCw, Download, ExternalLink } from "lucide-react";

interface OpenCodeCliModalProps {
  onClose: () => void;
}

export const OpenCodeCliModal: React.FC<OpenCodeCliModalProps> = ({ onClose }) => {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [version, setVersion] = useState("");
  const [directory, setDirectory] = useState("");
  const [prompt, setPrompt] = useState("");
  const [autoMode, setAutoMode] = useState(true);
  const [continueSession, setContinueSession] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [cliModels, setCliModels] = useState<string[]>([]);

  const openExternal = (url: string) => {
    fetch("/api/system/open_url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    }).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
  };

  const handleInstallOpenCode = async () => {
    setInstalling(true);
    setStatusMsg("⏳ جاري تنزيل وتثبيت OpenCode CLI تلقائياً...");
    try {
      const res = await fetch("/api/opencode/install", { method: "POST" });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMsg("✓ تم تثبيت وربط OpenCode CLI بنجاح!");
        await loadStatus();
      } else {
        setStatusMsg(`❌ ${data.error || "تعذر التثبيت التلقائي — افتح رابط التنزيل المباشر"}`);
      }
    } catch (e: any) {
      setStatusMsg(`❌ ${e?.message || "خطأ أثناء التثبيت"}`);
    } finally {
      setInstalling(false);
    }
  };

  const loadStatus = async () => {
    try {
      const res = await fetch("/api/opencode/status");
      if (res.ok) {
        const data = await res.json();
        setInstalled(Boolean(data.installed));
        setVersion(data.version || "");
        if (!directory && data.default_dir) setDirectory(data.default_dir);
      }
      const mRes = await fetch("/api/opencode/models");
      if (mRes.ok) {
        const mData = await mRes.json();
        if (Array.isArray(mData.models)) setCliModels(mData.models);
      }
    } catch {
      setInstalled(false);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handlePickFolder = async () => {
    try {
      const res = await fetch("/api/code_workspace/pick_folder", { method: "POST" });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.path) setDirectory(data.path);
      }
    } catch {}
  };

  const handleLaunch = async () => {
    setLaunching(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/opencode/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          directory,
          prompt,
          auto: autoMode,
          continue_session: continueSession,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMsg(`✓ تم فتح OpenCode CLI داخل: ${data.directory}`);
      } else {
        setStatusMsg(`❌ ${data.error || "تعذر تشغيل OpenCode CLI"}`);
      }
    } catch (e: any) {
      setStatusMsg(`❌ ${e?.message || "خطأ في الاتصال بالخادم"}`);
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="glass-panel rounded-2xl w-full max-w-xl p-6 space-y-5 border border-white/[0.14] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/[0.08] border border-white/[0.14] flex items-center justify-center">
              <Terminal size={18} className="text-white" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">OpenCode CLI</h3>
              <p className="text-xs text-neutral-400 font-arabic">
                تشغيل وكيل البرمجة OpenCode CLI مباشرةً على مجلد مشروعك
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs">
              {installed ? (
                <>
                  <CheckCircle2 size={15} className="text-emerald-400" />
                  <span className="text-neutral-200 font-mono">{version || "opencode installed"}</span>
                </>
              ) : installed === false ? (
                <>
                  <AlertTriangle size={15} className="text-amber-400" />
                  <span className="text-neutral-300 font-arabic">OpenCode CLI غير مثبت على هذا الجهاز</span>
                </>
              ) : (
                <span className="text-neutral-400 font-arabic">جاري فحص OpenCode CLI...</span>
              )}
            </div>
            <button
              type="button"
              onClick={loadStatus}
              className="p-1.5 rounded-lg hover:bg-white/[0.08] text-neutral-400 hover:text-white cursor-pointer"
              title="إعادة الفحص"
            >
              <RefreshCw size={13} />
            </button>
          </div>

          {installed === false && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
              <button
                type="button"
                onClick={handleInstallOpenCode}
                disabled={installing}
                className="px-3 py-1.5 rounded-lg bg-white text-black hover:bg-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 font-arabic"
              >
                <Download size={13} />
                <span>{installing ? "جاري التثبيت..." : "تثبيت وربط تلقائي (npm)"}</span>
              </button>
              <button
                type="button"
                onClick={() => openExternal("https://opencode.ai")}
                className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-xs text-neutral-200 flex items-center gap-1.5 cursor-pointer font-arabic"
              >
                <ExternalLink size={13} />
                <span>موقع تنزيل OpenCode</span>
              </button>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-neutral-300 font-arabic">مجلد المشروع (Working Directory)</label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              dir="ltr"
              value={directory}
              onChange={(e) => setDirectory(e.target.value)}
              placeholder="D:\MOMO CODE\my-project"
              className="flex-1 bg-black/50 border border-white/[0.14] focus:border-white/40 rounded-xl px-3 py-2 text-xs font-mono text-white outline-none"
            />
            <button
              type="button"
              onClick={handlePickFolder}
              className="px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/[0.12] text-xs text-neutral-200 flex items-center gap-1.5 cursor-pointer font-arabic"
            >
              <FolderOpen size={14} />
              <span>اختيار</span>
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs text-neutral-300 font-arabic">أمر مبدئي اختياري (--prompt)</label>
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="مثال: أنشئ موقعاً أو راجع الكود وأصلح الأخطاء..."
            className="w-full bg-black/50 border border-white/[0.14] focus:border-white/40 rounded-xl px-3 py-2 text-xs text-white outline-none resize-none font-arabic"
          />
        </div>

        <div className="flex items-center gap-4 text-xs text-neutral-300 font-arabic">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={autoMode}
              onChange={(e) => setAutoMode(e.target.checked)}
              className="accent-white"
            />
            <span>موافقة تلقائية (`--auto`)</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={continueSession}
              onChange={(e) => setContinueSession(e.target.checked)}
              className="accent-white"
            />
            <span>استكمال آخر جلسة (`--continue`)</span>
          </label>
        </div>

        {cliModels.length > 0 && (
          <div className="text-[11px] font-mono text-neutral-400 truncate" dir="ltr">
            CLI Models ({cliModels.length}): {cliModels.slice(0, 4).join(" · ")}
          </div>
        )}

        {statusMsg && (
          <div className="text-xs px-3 py-2 rounded-xl bg-white/[0.06] border border-white/[0.12] text-neutral-200 font-arabic">
            {statusMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs text-neutral-300 cursor-pointer font-arabic"
          >
            إغلاق
          </button>
          <button
            type="button"
            disabled={launching || installed === false}
            onClick={handleLaunch}
            className="px-4 py-2 rounded-xl bg-white text-black hover:bg-neutral-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 font-arabic"
          >
            <Play size={13} />
            <span>{launching ? "جاري التشغيل..." : "تشغيل OpenCode CLI"}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
