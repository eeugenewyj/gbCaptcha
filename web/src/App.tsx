import { useState } from "react";
import { CaptchaWidget } from "./components/CaptchaWidget.js";

export function App() {
  const [token, setToken] = useState<string | null>(null);
  // Bumping the key remounts the widget, which fetches a fresh challenge
  const [widgetKey, setWidgetKey] = useState(0);

  const reset = () => {
    setToken(null);
    setWidgetKey((k) => k + 1);
  };

  return (
    <main style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 16, padding: 24 }}>
      <h1 style={{ margin: 0, fontSize: 22 }}>gbCaptcha</h1>
      <p style={{ margin: 0, fontSize: 14, color: "#94a3b8", textAlign: "center", maxWidth: 420 }}>
        Physics-based captcha proof of concept. Flick the ball to score — the
        server replays your shot and issues a one-time token.
      </p>

      <CaptchaWidget key={widgetKey} onSolved={setToken} />

      {token && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, maxWidth: 420 }}>
          <p style={{ margin: 0, fontSize: 13, color: "#4ade80" }}>Verified — captchaToken:</p>
          {/* Token is single-use, IP-bound, ~10 min TTL; a host app would redeem it
              server-side via consumeToken() */}
          <code style={{
            fontSize: 12, background: "#1e293b", padding: "8px 12px", borderRadius: 6,
            wordBreak: "break-all", color: "#e2e8f0",
          }}>
            {token}
          </code>
          <button onClick={reset} style={{
            padding: "8px 20px", background: "#3b82f6", color: "#fff",
            border: "none", borderRadius: 6, cursor: "pointer", fontSize: 13,
          }}>
            Try again
          </button>
        </div>
      )}
    </main>
  );
}
