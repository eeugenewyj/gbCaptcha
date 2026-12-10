import { useRef, useEffect, useCallback, useState } from "react";
import { useDragTrace, useVerification, type CaptchaStatus } from "./captchaInteraction.js";

const BASE_W = 500;
const BASE_H = 320;
const BALL_RADIUS = 20;
const BALL_SIZE = BALL_RADIUS * 2;
const GOAL_HEIGHT = 100;
const GOAL_POST_W = 180; // display width (goal_post.png is 603×334, ratio ≈1.8 → 180×100)
const MAX_PULL = 120;
const VEL_SCALE = 0.13;

interface Vec2 { x: number; y: number }

export interface SoccerChallenge {
  challengeId: string;
  ballX: number;
  ballY: number;
  goalX: number;
  goalY: number;
}

type Status = CaptchaStatus;

function toBaseCoords(canvas: HTMLCanvasElement, clientX: number, clientY: number, scale: number): Vec2 {
  const r = canvas.getBoundingClientRect();
  return { x: (clientX - r.left) / scale, y: (clientY - r.top) / scale };
}

function clampPull(raw: Vec2): Vec2 {
  const dist = Math.hypot(raw.x, raw.y);
  if (dist <= MAX_PULL) return raw;
  return { x: (raw.x / dist) * MAX_PULL, y: (raw.y / dist) * MAX_PULL };
}

export function SoccerCaptcha({
  challenge,
  onSolved,
  onMissed,
}: {
  challenge: SoccerChallenge;
  onSolved: (token: string) => void;
  onMissed: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ballImg = useRef<HTMLImageElement | null>(null);
  const goalImg = useRef<HTMLImageElement | null>(null);
  const challengeRef = useRef(challenge);
  const ballPos = useRef<Vec2>({ x: challenge.ballX, y: challenge.ballY });
  const ballVel = useRef<Vec2>({ x: 0, y: 0 });
  const dragActive = useRef(false);
  const dragPull = useRef<Vec2>({ x: 0, y: 0 });
  const { points: movements, start: startTrace, move: moveTrace, finish: finishTrace, reset: resetTrace } = useDragTrace();
  const animId = useRef(0);
  const statusRef = useRef<Status>("loading");
  const scaleRef = useRef(1);

  const [status, setStatus] = useState<Status>("loading");
  const [dragError, setDragError] = useState("");

  const setStatusBoth = useCallback((s: Status) => {
    statusRef.current = s;
    setStatus(s);
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const ch = challengeRef.current;
    if (!canvas || !ch) return;
    const ctx = canvas.getContext("2d")!;
    const s = scaleRef.current;

    ctx.setTransform(s, 0, 0, s, 0, 0);

    // Field background
    ctx.fillStyle = "#3a7d44";
    ctx.fillRect(0, 0, BASE_W, BASE_H);

    // Field stripe pattern
    ctx.save();
    for (let i = 0; i < 5; i++) {
      if (i % 2 === 0) {
        ctx.fillStyle = "rgba(0,0,0,0.06)";
        ctx.fillRect(i * (BASE_W / 5), 0, BASE_W / 5, BASE_H);
      }
    }
    ctx.restore();

    // Center line
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.3)";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(BASE_W / 2, 0);
    ctx.lineTo(BASE_W / 2, BASE_H);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Penalty arc on the left
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, BASE_H / 2, 80, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();
    ctx.restore();

    // Goal post image
    if (goalImg.current) {
      ctx.drawImage(goalImg.current, ch.goalX, ch.goalY, GOAL_POST_W, GOAL_HEIGHT);
    }

    // Trajectory preview when dragging
    if (statusRef.current === "ready" && dragActive.current) {
      const pull = dragPull.current;
      const vx = -pull.x * VEL_SCALE;
      const vy = -pull.y * VEL_SCALE;

      ctx.save();
      ctx.strokeStyle = "rgba(0,0,0,0.5)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ballPos.current.x, ballPos.current.y);
      ctx.lineTo(ballPos.current.x + pull.x, ballPos.current.y + pull.y);
      ctx.stroke();
      ctx.restore();

      // Straight-line trajectory dots (no gravity)
      ctx.save();
      let tx = ballPos.current.x, ty = ballPos.current.y;
      for (let i = 0; i < 80; i++) {
        tx += vx; ty += vy;
        if (ty > BASE_H || ty < 0 || tx < 0 || tx > BASE_W) break;
        if (i % 3 === 0) {
          const r = Math.max(1, 3.5 - i * 0.04);
          ctx.fillStyle = `rgba(255,255,255,${0.65 - i * 0.008})`;
          ctx.beginPath();
          ctx.arc(tx, ty, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // Soccer ball (clipped to circle)
    if (ballImg.current) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(ballPos.current.x, ballPos.current.y, BALL_RADIUS, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(ballImg.current, ballPos.current.x - BALL_RADIUS, ballPos.current.y - BALL_RADIUS, BALL_SIZE, BALL_SIZE);
      ctx.restore();
    }

    if (statusRef.current === "scored") {
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(0, 0, BASE_W, BASE_H);
      ctx.fillStyle = "#4ade80";
      ctx.font = "bold 42px \"Courier New\", monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("GOAL!", BASE_W / 2, BASE_H / 2);
      ctx.restore();
    } else if (statusRef.current === "missed") {
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fillRect(0, 0, BASE_W, BASE_H);
      ctx.fillStyle = "#f87171";
      ctx.font = "bold 30px \"Courier New\", monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("MISSED!", BASE_W / 2, BASE_H / 2);
      ctx.restore();
    }

    if (statusRef.current === "ready" && !dragActive.current) {
      ctx.save();
      ctx.fillStyle = "rgba(255,255,255,0.75)";
      ctx.font = "12px \"Courier New\", monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText("Drag the ball to aim — release to shoot", BASE_W / 2, BASE_H - 6);
      ctx.restore();
    }
  }, []);

  const { verify, error: verificationError } = useVerification(onSolved, setStatusBoth, draw);

  const animate = useCallback(() => {
    if (statusRef.current !== "shooting") return;
    const ch = challengeRef.current;
    if (!ch) return;

    const prevX = ballPos.current.x;
    ballPos.current.x += ballVel.current.x;
    ballPos.current.y += ballVel.current.y;
    // No gravity — straight line

    const { x, y } = ballPos.current;

    // Sub-frame goal crossing check
    if (prevX < ch.goalX && x >= ch.goalX) {
      const t = (ch.goalX - prevX) / (x - prevX);
      const crossY = ballPos.current.y - ballVel.current.y * (1 - t);
      if (crossY >= ch.goalY && crossY <= ch.goalY + GOAL_HEIGHT) {
        ballPos.current.x = ch.goalX;
        ballPos.current.y = crossY;
        void verify(ch.challengeId, movements.current);
        return;
      } else {
        setStatusBoth("missed");
        draw();
        return;
      }
    }

    if (y > BASE_H + BALL_RADIUS || y < -BALL_RADIUS || x > BASE_W + BALL_RADIUS || x < -BALL_RADIUS) {
      setStatusBoth("missed");
      draw();
      return;
    }

    draw();
    animId.current = requestAnimationFrame(animate);
  }, [draw, verify, movements, setStatusBoth]);

  // Keep challengeRef in sync and reset ball position on new challenge
  useEffect(() => {
    challengeRef.current = challenge;
    cancelAnimationFrame(animId.current);
    ballPos.current = { x: challenge.ballX, y: challenge.ballY };
    ballVel.current = { x: 0, y: 0 };
    dragActive.current = false;
    dragPull.current = { x: 0, y: 0 };
    resetTrace();
    setDragError("");
    if (statusRef.current !== "loading") {
      setStatusBoth("ready");
      draw();
    }
  }, [challenge, draw, resetTrace, setStatusBoth]);

  useEffect(() => {
    let loaded = 0;
    const bImg = new Image();
    const gImg = new Image();
    const onLoad = () => {
      if (++loaded === 2) {
        setStatusBoth("ready");
        draw();
      }
    };
    const onError = () => setStatusBoth("error");
    bImg.onload = onLoad; bImg.onerror = onError;
    gImg.onload = onLoad; gImg.onerror = onError;
    bImg.src = "/soccer_ball.png";
    gImg.src = "/goal_post.png";
    ballImg.current = bImg;
    goalImg.current = gImg;
  }, [draw, setStatusBoth]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ro = new ResizeObserver(entries => {
      const w = entries[0].contentRect.width;
      const newScale = Math.min(1, w / BASE_W);
      scaleRef.current = newScale;
      canvas.width = Math.round(BASE_W * newScale);
      canvas.height = Math.round(BASE_H * newScale);
      draw();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [draw]);

  const handleDragStart = useCallback((clientX: number, clientY: number) => {
    if (statusRef.current !== "ready") return;
    const pos = toBaseCoords(canvasRef.current!, clientX, clientY, scaleRef.current);
    if (Math.hypot(pos.x - ballPos.current.x, pos.y - ballPos.current.y) <= BALL_RADIUS + 12) {
      dragActive.current = true;
      dragPull.current = { x: 0, y: 0 };
      startTrace(pos);
      setDragError("");
    }
  }, [startTrace]);

  const handleDragMove = useCallback((clientX: number, clientY: number) => {
    if (!dragActive.current || statusRef.current !== "ready") return;
    const pos = toBaseCoords(canvasRef.current!, clientX, clientY, scaleRef.current);
    dragPull.current = clampPull({ x: pos.x - ballPos.current.x, y: pos.y - ballPos.current.y });
    moveTrace({ x: ballPos.current.x + dragPull.current.x, y: ballPos.current.y + dragPull.current.y });
    draw();
  }, [draw, moveTrace]);

  const handleDragEnd = useCallback(() => {
    if (!dragActive.current || statusRef.current !== "ready") return;
    const validTrace = finishTrace();
    const pull = dragPull.current;
    if (!validTrace) {
      dragActive.current = false;
      setDragError("Aim for at least 0.2 seconds and release within 5 seconds.");
      draw();
      return;
    }
    if (Math.hypot(pull.x, pull.y) < 6) { dragActive.current = false; draw(); return; }
    const vx = -pull.x * VEL_SCALE;
    const vy = -pull.y * VEL_SCALE;
    ballVel.current = { x: vx, y: vy };
    dragActive.current = false;
    setStatusBoth("shooting");
    cancelAnimationFrame(animId.current);
    animId.current = requestAnimationFrame(animate);
  }, [animate, draw, finishTrace, setStatusBoth]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onMouseDown = (e: MouseEvent) => handleDragStart(e.clientX, e.clientY);
    const onMouseMove = (e: MouseEvent) => handleDragMove(e.clientX, e.clientY);
    const onMouseUp = (e: MouseEvent) => { handleDragMove(e.clientX, e.clientY); handleDragEnd(); };
    const onTouchStart = (e: TouchEvent) => { e.preventDefault(); handleDragStart(e.touches[0].clientX, e.touches[0].clientY); };
    const onTouchMove = (e: TouchEvent) => { e.preventDefault(); handleDragMove(e.touches[0].clientX, e.touches[0].clientY); };
    const onTouchEnd = (e: TouchEvent) => {
      e.preventDefault();
      const touch = e.changedTouches[0];
      if (touch) handleDragMove(touch.clientX, touch.clientY);
      handleDragEnd();
    };
    const onTouchCancel = () => {
      dragActive.current = false; resetTrace(); draw();
    };
    canvas.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    canvas.addEventListener("touchend", onTouchEnd, { passive: false });
    canvas.addEventListener("touchcancel", onTouchCancel);
    return () => {
      canvas.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
      canvas.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [handleDragStart, handleDragMove, handleDragEnd, resetTrace, draw]);

  useEffect(() => () => cancelAnimationFrame(animId.current), []);

  return (
    <div ref={containerRef} style={{ width: "100%", maxWidth: BASE_W, display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
      <canvas
        ref={canvasRef}
        width={BASE_W}
        height={BASE_H}
        style={{
          display: "block",
          border: "2px solid #1e293b",
          borderRadius: 8,
          cursor: status === "ready" ? "crosshair" : "default",
          touchAction: "none",
        }}
      />
      {status === "loading" && <p style={{ color: "#64748b", fontSize: 13 }}>Loading…</p>}
      {status === "verifying" && <p role="status">Verifying...</p>}
      {dragError && status === "ready" && <p role="status">{dragError}</p>}
      {(status === "missed" || status === "error") && (
        <button onClick={onMissed} style={{
          padding: "10px 28px", background: "#3b82f6", color: "#fff",
          border: "none", borderRadius: 6, cursor: "pointer", fontSize: 14,
        }}>
          Try Again
        </button>
      )}
      {status === "error" && (
        <p style={{ color: "#f87171", fontSize: 13 }}>{verificationError || "Failed to load images. Please try again."}</p>
      )}
    </div>
  );
}
