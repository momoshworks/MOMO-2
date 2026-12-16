import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function resolveApiUrl(url?: string): string {
  if (!url) return "";
  if (
    typeof window !== "undefined" &&
    (window.location.protocol === "tauri:" ||
      window.location.hostname === "tauri.localhost" ||
      window.location.port === "1420") &&
    url.startsWith("/api/")
  ) {
    return `http://127.0.0.1:11435${url}`;
  }
  return url;
}
