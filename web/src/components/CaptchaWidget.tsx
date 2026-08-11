import { useState, useCallback, useEffect } from "react";
import { BasketballCaptcha, BasketballChallenge } from "./BasketballCaptcha.js";
import { SoccerCaptcha, SoccerChallenge } from "./SoccerCaptcha.js";

type ChallengeData =
  | ({ type: "basketball" } & BasketballChallenge)
  | ({ type: "soccer" } & SoccerChallenge);

export function CaptchaWidget({ onSolved }: { onSolved: (token: string) => void }) {
  const [challenge, setChallenge] = useState<ChallengeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchChallenge = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch("/api/captcha/challenge");
      if (!res.ok) throw new Error("API error");
      const data: ChallengeData = await res.json();
      setChallenge(data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchChallenge(); }, [fetchChallenge]);

  if (loading) {
    return <p style={{ color: "#64748b", fontSize: 13 }}>Loading…</p>;
  }

  if (error || !challenge) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
        <p style={{ color: "#f87171", fontSize: 13 }}>Failed to load. Is the API running?</p>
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
        onSolved={onSolved}
        onMissed={fetchChallenge}
      />
    );
  }

  return (
    <SoccerCaptcha
      key={challenge.challengeId}
      challenge={challenge}
      onSolved={onSolved}
      onMissed={fetchChallenge}
    />
  );
}
