"use client";

import React, { useState, useEffect } from "react";
import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface DockItem {
  name: string;
  url?: string;
  icon: LucideIcon;
  onClick?: () => void;
  badge?: boolean;
  avatarUrl?: string;
  avatarLetter?: string;
}

interface TiltedDockProps {
  items: DockItem[];
  activeItem?: string;
  inline?: boolean;
  className?: string;
}

export function TiltedDock({ items, activeItem, inline = false, className }: TiltedDockProps) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      setMouse({
        x: e.clientX / window.innerWidth - 0.5,
        y: e.clientY / window.innerHeight - 0.5,
      });
    };
    window.addEventListener("mousemove", handleMouseMove);
    return () => window.removeEventListener("mousemove", handleMouseMove);
  }, []);

  return (
    <div
      className={cn(
        inline ? "relative z-40" : "fixed bottom-10 left-1/2 -translate-x-1/2 z-50",
        className,
      )}
      style={{ perspective: "900px" }}
    >
      <motion.div
        className="flex items-center gap-6 sm:gap-7 px-6 sm:px-8 py-2.5 rounded-2xl
                   backdrop-blur-2xl bg-white/75 dark:bg-black/45
                   border border-black/[0.12] dark:border-white/[0.14]
                   shadow-[0_12px_32px_rgba(0,0,0,0.28)]"
        style={{ transformStyle: "preserve-3d" }}
        animate={{
          rotateX: 16,
          rotateY: mouse.x * 10,
        }}
        transition={{ type: "spring", stiffness: 80, damping: 20 }}
      >
        {items.map((item) => {
          const Icon = item.icon;
          const isHovered = hovered === item.name;
          const isActive = activeItem === item.name;
          const hasAvatar = Boolean(item.avatarUrl || item.avatarLetter);

          return (
            <motion.button
              type="button"
              key={item.name}
              onClick={() => item.onClick?.()}
              className="relative flex flex-col items-center justify-center cursor-pointer outline-none select-none"
              onHoverStart={() => setHovered(item.name)}
              onHoverEnd={() => setHovered(null)}
              animate={{
                scale: isHovered ? 1.35 : 1,
                z: isHovered ? 80 : hovered ? -15 : 0,
                opacity: hovered && !isHovered ? 0.55 : 1,
              }}
              transition={{ type: "spring", stiffness: 220, damping: 18 }}
              style={{ transformStyle: "preserve-3d" }}
            >
              <motion.div
                animate={{
                  rotateX: isHovered ? -10 : 0,
                  rotateY: isHovered ? 10 : 0,
                }}
                transition={{ type: "spring", stiffness: 150, damping: 15 }}
                className={cn(
                  "relative flex items-center justify-center rounded-xl p-1 transition-colors",
                  isActive
                    ? "text-black dark:text-white bg-black/[0.08] dark:bg-white/[0.14]"
                    : "text-neutral-700 dark:text-neutral-200",
                )}
              >
                {hasAvatar ? (
                  item.avatarUrl ? (
                    <img
                      src={item.avatarUrl}
                      alt={item.name}
                      className="w-6 h-6 rounded-full object-cover border border-black/20 dark:border-white/30"
                    />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-neutral-900 text-white dark:bg-white dark:text-black text-[11px] font-bold flex items-center justify-center">
                      {item.avatarLetter}
                    </span>
                  )
                ) : (
                  <Icon size={20} strokeWidth={2} />
                )}
                {item.badge && (
                  <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-neutral-900 dark:bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]" />
                )}
              </motion.div>

              <motion.span
                className="pointer-events-none absolute -bottom-7 whitespace-nowrap px-2 py-0.5 rounded-md text-[10.5px] font-medium font-arabic
                           bg-white/95 dark:bg-black/85 text-neutral-900 dark:text-neutral-100 border border-black/10 dark:border-white/15 shadow-md"
                animate={{
                  opacity: isHovered ? 1 : 0,
                  y: isHovered ? 0 : 4,
                }}
                transition={{ duration: 0.18 }}
              >
                {item.name}
              </motion.span>
            </motion.button>
          );
        })}
      </motion.div>
    </div>
  );
}

export default TiltedDock;
