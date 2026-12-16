"use client";

import {
  Notification03Icon,
  Search01Icon,
  Sun03Icon,
  Moon02Icon,
  UserEdit01Icon,
  PlusSignIcon,
  Mic01Icon,
  Camera01Icon,
  PencilEdit02Icon,
  FilterHorizontalIcon,
  AutoConversationsIcon,
  SourceCodeIcon,
  Folder01Icon,
  Globe02Icon,
  Settings01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import React, { useMemo, useState, useRef, useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import useMeasure from "react-use-measure";
import { cn } from "@/lib/utils";

export interface BottomMenuProps {
  onNewChat: () => void;
  onToggleHistory: () => void;
  onOpenCode: () => void;
  onOpenMedia: () => void;
  onOpenWebsites: () => void;
  onOpenSettings: () => void;
  onVoiceNote?: () => void;
  onCaptureScreen?: () => void;
  chatsCount?: number;
  mediaCount?: number;
  theme: "dark" | "light";
  onChangeTheme: (t: "dark" | "light") => void;
  userName?: string;
  userAvatar?: string;
  direction?: "up" | "down";
  className?: string;
}

type MenuView = "default" | "home" | "search" | "notifications" | "opencode" | "profile" | "theme";

const MAIN_NAV: { icon: any; name: Exclude<MenuView, "default">; title: string }[] = [
  { icon: PlusSignIcon, name: "home", title: "إجراء سريع" },
  { icon: Search01Icon, name: "search", title: "الأدوات والبحث" },
  { icon: SourceCodeIcon, name: "opencode", title: "OpenCode CLI" },
  { icon: Notification03Icon, name: "notifications", title: "السجل والملفات" },
  { icon: UserEdit01Icon, name: "profile", title: "الملف والإعدادات" },
  { icon: Sun03Icon, name: "theme", title: "المظهر" },
];

export function BottomMenu({
  onNewChat,
  onToggleHistory,
  onOpenCode,
  onOpenMedia,
  onOpenWebsites,
  onOpenSettings,
  onVoiceNote,
  onCaptureScreen,
  chatsCount = 0,
  mediaCount = 0,
  theme,
  onChangeTheme,
  userName = "",
  userAvatar = "",
  direction = "down",
  className,
}: BottomMenuProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [elementRef] = useMeasure();
  const [hiddenRef, hiddenBounds] = useMeasure();
  const [view, setView] = useState<MenuView>("default");
  const [quickQuery, setQuickQuery] = useState("");

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setView("default");
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const sharedHover =
    "group transition-all duration-75 px-3 py-2 text-[13.5px] text-neutral-600 dark:text-neutral-300 w-full text-right rounded-[12px] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white cursor-pointer font-arabic";

  const content = useMemo(() => {
    switch (view) {
      case "default":
        return null;

      case "home":
        return (
          <div className="space-y-0.5 min-w-[210px] p-[6px] py-0.5" dir="rtl">
            <button
              type="button"
              onClick={() => { setView("default"); onNewChat(); }}
              className={`${sharedHover} flex items-center gap-3`}
            >
              <HugeiconsIcon icon={PencilEdit02Icon} size={18} className="shrink-0" />
              <span>محادثة جديدة</span>
            </button>
            {onVoiceNote && (
              <button
                type="button"
                onClick={() => { setView("default"); onVoiceNote(); }}
                className={`${sharedHover} flex items-center gap-3`}
              >
                <HugeiconsIcon icon={Mic01Icon} size={18} className="shrink-0" />
                <span>تسجيل صوتي</span>
              </button>
            )}
            {onCaptureScreen && (
              <button
                type="button"
                onClick={() => { setView("default"); onCaptureScreen(); }}
                className={`${sharedHover} flex items-center gap-3`}
              >
                <HugeiconsIcon icon={Camera01Icon} size={18} className="shrink-0" />
                <span>التقاط الشاشة</span>
              </button>
            )}
          </div>
        );

      case "search":
        return (
          <div className="space-y-2 min-w-[270px] p-[8px] py-1" dir="rtl">
            <div className="relative">
              <HugeiconsIcon
                icon={Search01Icon}
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400"
              />
              <input
                type="text"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                placeholder="OpenCode / المواقع..."
                className="w-full pl-9 pr-3 py-[6px] text-[13px] text-neutral-900 dark:text-white bg-black/[0.05] dark:bg-white/[0.06] border border-black/[0.1] dark:border-white/[0.12] rounded-[12px] focus:outline-none font-arabic"
              />
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => { setView("default"); onOpenCode(); }}
                className={`${sharedHover} flex-1 flex items-center justify-center gap-1.5 bg-black/[0.04] dark:bg-white/[0.06]`}
              >
                <HugeiconsIcon icon={SourceCodeIcon} size={14} strokeWidth={2} />
                <span>OpenCode</span>
              </button>
              <button
                type="button"
                onClick={() => { setView("default"); onOpenWebsites(); }}
                className={`${sharedHover} flex-1 flex items-center justify-center gap-1.5 bg-black/[0.04] dark:bg-white/[0.06]`}
              >
                <HugeiconsIcon icon={Globe02Icon} size={14} strokeWidth={2} />
                <span>المواقع</span>
              </button>
            </div>
          </div>
        );

      case "notifications":
        return (
          <div className="space-y-0.5 min-w-[220px] p-[6px] py-0.5" dir="rtl">
            <button
              type="button"
              onClick={() => { setView("default"); onToggleHistory(); }}
              className={`${sharedHover} flex items-center justify-between gap-3`}
            >
              <span className="flex items-center gap-2.5">
                <HugeiconsIcon icon={AutoConversationsIcon} size={17} />
                <span>سجل المحادثات</span>
              </span>
              <span className="text-[11px] font-mono opacity-70">{chatsCount}</span>
            </button>
            <button
              type="button"
              onClick={() => { setView("default"); onOpenMedia(); }}
              className={`${sharedHover} flex items-center justify-between gap-3`}
            >
              <span className="flex items-center gap-2.5">
                <HugeiconsIcon icon={Folder01Icon} size={17} />
                <span>الوسائط والملفات</span>
              </span>
              <span className="text-[11px] font-mono opacity-70">{mediaCount}</span>
            </button>
          </div>
        );

      case "profile":
        return (
          <div className="space-y-0.5 min-w-[220px] p-[6px] py-0.5" dir="rtl">
            <div className="px-3 py-1.5 text-xs font-semibold text-neutral-900 dark:text-white truncate border-b border-black/[0.08] dark:border-white/[0.08] mb-1">
              {userName || "MOMO 2"}
            </div>
            <button
              type="button"
              onClick={() => { setView("default"); onOpenSettings(); }}
              className={`${sharedHover} flex items-center gap-2.5`}
            >
              <HugeiconsIcon icon={Settings01Icon} size={17} />
              <span>الإعدادات والنماذج</span>
            </button>
            <button
              type="button"
              onClick={() => { setView("default"); onOpenCode(); }}
              className={`${sharedHover} flex items-center gap-2.5`}
            >
              <HugeiconsIcon icon={FilterHorizontalIcon} size={17} />
              <span>OpenCode CLI</span>
            </button>
          </div>
        );

      case "theme":
        return (
          <div className="flex items-center justify-between gap-1.5 min-w-[210px] p-[6px] py-0.5">
            {[
              { key: "light" as const, icon: Sun03Icon, text: "Light" },
              { key: "dark" as const, icon: Moon02Icon, text: "Dark" },
            ].map(({ key, icon: Icon, text }) => (
              <button
                type="button"
                key={key}
                onClick={() => {
                  onChangeTheme(key);
                  setView("default");
                }}
                className={`flex-1 flex items-center justify-center gap-2 rounded-[12px] px-3 py-2 text-xs font-medium transition-all duration-100 cursor-pointer ${
                  theme === key
                    ? "bg-neutral-900 text-white dark:bg-white dark:text-black"
                    : "text-neutral-600 dark:text-neutral-300 hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                }`}
              >
                <HugeiconsIcon icon={Icon} size={16} />
                <span>{text}</span>
              </button>
            ))}
          </div>
        );

      default:
        return null;
    }
  }, [view, theme, chatsCount, mediaCount, userName, quickQuery]);

  const isDown = direction === "down";

  return (
    <div ref={containerRef} className={cn("relative flex flex-col items-center z-40", className)}>
      {/* Hidden for measurement */}
      <div
        ref={hiddenRef}
        className="absolute left-[-9999px] top-[-9999px] invisible pointer-events-none"
      >
        <div className="rounded-[18px] bg-white/95 dark:bg-neutral-950/95 border border-black/[0.1] dark:border-white/[0.12] py-1">
          {content}
        </div>
      </div>

      {/* Animated submenu */}
      <AnimatePresence mode="wait">
        {view !== "default" && (
          <motion.div
            key="submenu"
            initial={{
              opacity: 0,
              scaleY: 0.9,
              scaleX: 0.95,
              height: 0,
              width: 0,
              originY: isDown ? 0 : 1,
              originX: 0.5,
            }}
            animate={{
              opacity: 1,
              scaleY: 1,
              scaleX: 1,
              height: hiddenBounds.height || "auto",
              width: hiddenBounds.width || "auto",
              originY: isDown ? 0 : 1,
              originX: 0.5,
            }}
            exit={{
              opacity: 0,
              scaleY: 0.9,
              scaleX: 0.95,
              height: 0,
              width: 0,
              originY: isDown ? 0 : 1,
              originX: 0.5,
            }}
            transition={{
              duration: 0.28,
              ease: [0.45, 0, 0.25, 1],
            }}
            style={{
              transformOrigin: isDown ? "top center" : "bottom center",
            }}
            className={cn(
              "absolute overflow-hidden z-50 shadow-2xl rounded-[18px]",
              isDown ? "top-[56px]" : "bottom-[64px]",
            )}
          >
            <div
              ref={elementRef}
              className="rounded-[18px] bg-white/95 dark:bg-neutral-950/95 backdrop-blur-xl border border-black/[0.1] dark:border-white/[0.14]"
            >
              <AnimatePresence initial={false} mode="popLayout">
                <motion.div
                  key={view}
                  initial={{
                    opacity: 0,
                    scale: 0.96,
                    filter: "blur(10px)",
                  }}
                  animate={{
                    opacity: 1,
                    scale: 1,
                    filter: "blur(0px)",
                  }}
                  exit={{
                    opacity: 0,
                    scale: 0.95,
                    filter: "blur(12px)",
                  }}
                  transition={{
                    duration: 0.22,
                    ease: [0.42, 0, 0.58, 1],
                  }}
                  className="py-1"
                >
                  {content}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Toolbar */}
      <div className="flex items-center gap-1 bg-white/85 dark:bg-black/70 backdrop-blur-xl border border-black/[0.12] dark:border-white/[0.14] rounded-[18px] p-1 z-10 shadow-lg">
        {MAIN_NAV.map(({ icon: Icon, name, title }) => {
          const isProfile = name === "profile";
          const isTheme = name === "theme";
          return (
            <button
              type="button"
              key={name}
              title={title}
              className={cn(
                "p-2.5 rounded-[14px] transition-all cursor-pointer flex items-center justify-center relative",
                view === name
                  ? "bg-black/[0.1] dark:bg-white/[0.14]"
                  : "hover:bg-black/[0.05] dark:hover:bg-white/[0.08]",
              )}
              onClick={() => {
                if (isProfile) {
                  setView("default");
                  onOpenSettings();
                } else if (name === "opencode") {
                  setView("default");
                  onOpenCode();
                } else {
                  setView(view === name ? "default" : name);
                }
              }}
            >
              {isProfile && userAvatar ? (
                <img
                  src={userAvatar}
                  alt={userName || "Profile"}
                  className="w-5 h-5 rounded-full object-cover border border-black/20 dark:border-white/30"
                />
              ) : isProfile ? (
                <span className="w-5 h-5 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-black text-[10px] font-bold flex items-center justify-center">
                  {(userName || "M").trim().charAt(0).toUpperCase()}
                </span>
              ) : (
                <HugeiconsIcon
                  icon={isTheme ? (theme === "dark" ? Moon02Icon : Sun03Icon) : Icon}
                  size={20}
                  className={cn(
                    "transition-all",
                    view === name
                      ? "text-black dark:text-white"
                      : "text-neutral-600 dark:text-neutral-300",
                  )}
                />
              )}
              {name === "notifications" && mediaCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-neutral-900 dark:bg-white" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default BottomMenu;
