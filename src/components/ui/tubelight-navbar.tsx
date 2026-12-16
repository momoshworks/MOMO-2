"use client";

import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface NavItem {
  name: string;
  url: string;
  icon: LucideIcon;
  onClick?: () => void;
  badge?: boolean;
  avatarUrl?: string;
  avatarLetter?: string;
}

export interface NavBarProps {
  items: NavItem[];
  className?: string;
  activeItem?: string;
  onSelect?: (name: string) => void;
  inline?: boolean;
}

export function NavBar({ items, className, activeItem, onSelect, inline = false }: NavBarProps) {
  const [internalActive, setInternalActive] = useState(items[0]?.name ?? "");
  const activeTab = activeItem ?? internalActive;

  useEffect(() => {
    if (activeItem !== undefined) {
      setInternalActive(activeItem);
    }
  }, [activeItem]);

  return (
    <div
      className={cn(
        inline
          ? "relative z-40 max-w-full"
          : "fixed bottom-0 sm:top-0 sm:bottom-auto left-1/2 -translate-x-1/2 z-50 mb-4 sm:mb-0 sm:pt-3",
        className,
      )}
    >
      <div className="flex items-center gap-1 bg-white/85 dark:bg-black/75 border border-black/[0.12] dark:border-white/[0.14] backdrop-blur-md py-1 px-1.5 rounded-full shadow-lg overflow-x-auto max-w-full">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.name;
          const hasAvatar = Boolean(item.avatarUrl || item.avatarLetter);

          return (
            <button
              type="button"
              key={item.name}
              onClick={() => {
                setInternalActive(item.name);
                onSelect?.(item.name);
                item.onClick?.();
              }}
              title={item.name}
              className={cn(
                "relative cursor-pointer text-xs font-semibold px-3 py-1.5 rounded-full transition-colors flex items-center gap-1.5 select-none",
                "text-neutral-700 hover:text-black dark:text-neutral-300 dark:hover:text-white",
                isActive && "bg-black/[0.08] text-black dark:bg-white/[0.12] dark:text-white",
              )}
            >
              {hasAvatar ? (
                item.avatarUrl ? (
                  <img
                    src={item.avatarUrl}
                    alt={item.name}
                    className="w-6 h-6 rounded-full object-cover border border-black/20 dark:border-white/30 shrink-0"
                  />
                ) : (
                  <span className="w-6 h-6 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center shrink-0">
                    {item.avatarLetter}
                  </span>
                )
              ) : (
                <>
                  <Icon size={15} strokeWidth={2.2} className="shrink-0" />
                  <span className="hidden lg:inline font-arabic">{item.name}</span>
                </>
              )}
              {item.badge && (
                <span className="w-1.5 h-1.5 rounded-full bg-neutral-900 dark:bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]" />
              )}
              {isActive && (
                <motion.div
                  layoutId="lamp"
                  className="absolute inset-0 w-full bg-black/[0.04] dark:bg-white/[0.06] rounded-full -z-10"
                  initial={false}
                  transition={{
                    type: "spring",
                    stiffness: 300,
                    damping: 30,
                  }}
                >
                  <div className="absolute -top-2 left-1/2 -translate-x-1/2 w-8 h-1 bg-neutral-900 dark:bg-white rounded-t-full">
                    <div className="absolute w-12 h-6 bg-neutral-900/15 dark:bg-white/25 rounded-full blur-md -top-2 -left-2" />
                    <div className="absolute w-8 h-6 bg-neutral-900/15 dark:bg-white/25 rounded-full blur-md -top-1" />
                    <div className="absolute w-4 h-4 bg-neutral-900/20 dark:bg-white/30 rounded-full blur-sm top-0 left-2" />
                  </div>
                </motion.div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
