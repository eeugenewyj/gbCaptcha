import { useState, useCallback, useEffect, useRef } from "react";
import { BasketballCaptcha, BasketballChallenge } from "./BasketballCaptcha.js";
import { SoccerCaptcha, SoccerChallenge } from "./SoccerCaptcha.js";

type ChallengeData =
  | ({ type: "basketball"; minSolveMs: number; expiresInMs: number } & BasketballChallenge)
  | ({ type: "soccer"; minSolveMs: number; expiresInMs: number } & SoccerChallenge);

export function CaptchaWidget({ onSolved }: { onSolved: (token: string) => void }) {
  const [challenge, setChallenge] = useState<ChallengeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [expired, setExpired] = useState(false);
  const pending = useRef<AbortController>();
  const expiryTimer = useRef<ReturnType<typeof setTimeout>>();

  const fetchChallenge = useCallback(async () => {
    pending.current?.abort();
    clearTimeout(expiryTimer.current);
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 10_000);
    setLoading(true);
    setError(false);
    setExpired(false);
    try {
      const res = await fetch("/api/captcha/challenge", { signal: controller.signal });
      if (!res.ok) throw new Error("API error");
      const data: ChallengeData = await res.json();
      if (pending.current !== controller) return;
      expiryTimer.current = setTimeout(() => setExpired(true), data.expiresInMs);
      // The server's minimum solve time starts at issuance; avoid premature shots.
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, data.minSolveMs);
        controller.signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("Cancelled")); }, { once: true });
      });
      if (pending.current !== controller) return;
      setChallenge(data);
    } catch {
      if (pending.current === controller) setError(true);
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchChallenge();
    return () => { pending.current?.abort(); pending.current = undefined; clearTimeout(expiryTimer.current); };
  }, [fetchChallenge]);

  const handleSolved = useCallback((token: string) => {
    clearTimeout(expiryTimer.current);
    onSolved(token);
  }, [onSolved]);

  if (loading) {
    return <p style={{ color: "#64748b", fontSize: 13 }}>Loading…</p>;
  }

  if (expired || error || !challenge) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
        <p role="status" style={{ color: "#f87171", fontSize: 13 }}>{expired ? "Challenge expired. Please try again." : "Failed to load. Please try again shortly."}</p>
        <button onClick={fetchChallenge} style={{
          padding: "8px 20px", background: "#3b82f6", color: "#fff",
          border: "none", borderRadius: 6, cursor: "pointer", fontSize: 13,
        }}>
          Retry
        </button>
      </div>
    );
  }

  if (challenge.type === "basketball") {
    return (
      <BasketballCaptcha
        key={challenge.challengeId}
        challenge={challenge}
        onSolved={handleSolved}
        onMissed={fetchChallenge}
      />
    );
  }

  return (
    <SoccerCaptcha
      key={challenge.challengeId}
      challenge={challenge}
      onSolved={handleSolved}
      onMissed={fetchChallenge}
    />
  );
}
