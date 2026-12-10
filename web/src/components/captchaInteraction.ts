import { useCallback, useEffect, useRef, useState } from "react";

export interface MovementPoint { x: number; y: number; t: number }
export type CaptchaStatus = "loading" | "ready" | "shooting" | "verifying" | "scored" | "missed" | "error";

/** Sample holds as well as pointer moves, including pointer-down and release. */
export function useDragTrace() {
  const points = useRef<MovementPoint[]>([]);
  const position = useRef({ x: 0, y: 0 });
  const startedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval>>();
  const reset = useCallback(() => {
    clearInterval(timer.current);
    timer.current = undefined;
    points.current = [];
  }, []);
  const sample = useCallback(() => {
    const t = Math.floor(performance.now() - startedAt.current);
    const last = points.current[points.current.length - 1];
    // Release can occur in the same millisecond as a timer sample. Keep its
    // coordinates without duplicating timestamps or losing the down point.
    if (last && points.current.length > 1 && t === last.t) {
      last.x = position.current.x;
      last.y = position.current.y;
    }
    if (t <= 5000 && points.current.length < 128 && (!last || t > last.t)) {
      points.current.push({ ...position.current, t });
    }
  }, []);
  const start = useCallback((pos: { x: number; y: number }) => {
    reset();
    position.current = pos;
    startedAt.current = performance.now();
    points.current = [{ ...pos, t: 0 }];
    timer.current = setInterval(sample, 50);
  }, [reset, sample]);
  const move = useCallback((pos: { x: number; y: number }) => { position.current = pos; }, []);
  const finish = useCallback(() => {
    sample();
    clearInterval(timer.current);
    timer.current = undefined;
    const duration = Math.floor(performance.now() - startedAt.current);
    return points.current.length >= 5 && duration >= 200 && duration <= 5000;
  }, [sample]);
  useEffect(() => reset, [reset]);
  return { points, start, move, finish, reset };
}

export function useVerification(
  onSolved: (token: string) => void,
  setStatus: (status: CaptchaStatus) => void,
  draw: () => void,
) {
  const controller = useRef<AbortController>();
  const [error, setError] = useState("");
  useEffect(() => () => {
    const pending = controller.current;
    controller.current = undefined;
    pending?.abort();
  }, []);

  const verify = useCallback(async (challengeId: string, movements: MovementPoint[]) => {
    controller.current?.abort();
    const pending = new AbortController();
    controller.current = pending;
    setError("");
    setStatus("verifying");
    draw();
    const timeout = setTimeout(() => pending.abort(), 10_000);
    try {
      const response = await fetch("/api/captcha/verify", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeId, movements }), signal: pending.signal,
      });
      if (!response.ok) throw new Error("Verification failed");
      const data = await response.json();
      if (typeof data.captchaToken !== "string" || !/^[a-f0-9]{48}$/.test(data.captchaToken)) throw new Error("Invalid response");
      if (pending.signal.aborted) throw new Error("Timed out");
      if (controller.current !== pending) return;
      setStatus("scored");
      draw();
      onSolved(data.captchaToken);
    } catch {
      if (controller.current !== pending) return;
      setError("Verification failed or timed out. Please try a new challenge.");
      setStatus("error");
      draw();
    } finally {
      clearTimeout(timeout);
      if (controller.current === pending) controller.current = undefined;
    }
  }, [draw, onSolved, setStatus]);
  return { verify, error };
}
