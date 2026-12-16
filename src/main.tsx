import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

// In Native Tauri WebView2 (tauri.localhost / tauri://localhost), route relative /api/* calls to the embedded local Rust engine
if (
  typeof window !== "undefined" &&
  (window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost" ||
    window.location.port === "1420")
) {
  const origFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string" && input.startsWith("/api/")) {
      return origFetch(`http://127.0.0.1:11435${input}`, init);
    }
    if (input instanceof Request && input.url.startsWith(`${window.location.origin}/api/`)) {
      const path = input.url.slice(window.location.origin.length);
      return origFetch(new Request(`http://127.0.0.1:11435${path}`, input), init);
    }
    return origFetch(input, init);
  };
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
