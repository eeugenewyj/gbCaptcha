import { randomBytes } from "node:crypto";

const CHALLENGE_TTL_MS = 30_000;
const TOKEN_TTL_MS = 10 * 60 * 1000;
const MIN_SOLVE_MS = 2000;
const MIN_DRAG_MS = 200;
const MAX_DRAG_MS = 5000;
const MIN_POINTS = 5;
const MAX_JUMP_PX = 200;

export type ChallengeType = "basketball" | "soccer";

// Must stay in sync with frontend BasketballCaptcha.tsx constants
export const PHYSICS = {
  GRAVITY: 0.2,
  CANVAS_W: 500,
  CANVAS_H: 320,
  BALL_RADIUS: 24,
  HOOP_W: 200,
  HOOP_H: 100,
  RIM_LEFT: 82,
  RIM_RIGHT: 117,
  RIM_Y: 70,
  RIM_MARGIN: 18,
  MAX_STEPS: 400,
} as const;

// Must stay in sync with frontend SoccerCaptcha.tsx constants
export const SOCCER = {
  CANVAS_W: 500,
  CANVAS_H: 320,
  BALL_RADIUS: 20,
  GOAL_X: 430,
  GOAL_HEIGHT: 100,
} as const;

type StoredChallenge =
  | { type: "basketball"; ballX: number; ballY: number; hoopX: number; hoopY: number; issuedAt: number; expiresAt: number }
  | { type: "soccer"; ballX: number; ballY: number; goalX: number; goalY: number; issuedAt: number; expiresAt: number };

interface StoredToken {
  expiresAt: number;
  ip: string;
}

export interface MovementPoint {
  x: number;
  y: number;
  t: number; // ms since drag start
}

const challenges = new Map<string, StoredChallenge>();
const tokens = new Map<string, StoredToken>();

export function generateChallenge() {
  const id = randomBytes(16).toString("hex");
  const now = Date.now();
  const type: ChallengeType = Math.random() < 0.5 ? "basketball" : "soccer";

  if (type === "basketball") {
    const ballX = randInt(70, 160);
    const ballY = randInt(230, 275);
    const hoopX = randInt(240, 280);
    const hoopY = randInt(50, 130);
    challenges.set(id, { type, ballX, ballY, hoopX, hoopY, issuedAt: now, expiresAt: now + CHALLENGE_TTL_MS });
    return { challengeId: id, type, ballX, ballY, hoopX, hoopY };
  } else {
    const ballX = randInt(50, 100);
    const ballY = randInt(80, SOCCER.CANVAS_H - SOCCER.GOAL_HEIGHT - 80);
    const goalX = SOCCER.GOAL_X;
    const goalY = randInt(20, SOCCER.CANVAS_H - SOCCER.GOAL_HEIGHT - 20);
    challenges.set(id, { type, ballX, ballY, goalX, goalY, issuedAt: now, expiresAt: now + CHALLENGE_TTL_MS });
    return { challengeId: id, type, ballX, ballY, goalX, goalY };
  }
}

function validateMovements(movements: MovementPoint[]): boolean {
  if (movements.length < MIN_POINTS) return false;
  const duration = movements[movements.length - 1].t - movements[0].t;
  if (duration < MIN_DRAG_MS || duration > MAX_DRAG_MS) return false;
  for (let i = 1; i < movements.length; i++) {
    if (movements[i].t <= movements[i - 1].t) return false;
    const dist = Math.hypot(movements[i].x - movements[i - 1].x, movements[i].y - movements[i - 1].y);
    if (dist > MAX_JUMP_PX) return false;
  }
  return true;
}

export function verifyChallenge(
  challengeId: string,
  velocityX: number,
  velocityY: number,
  ip: string,
  movements: MovementPoint[],
): { ok: true; captchaToken: string } | { ok: false; reason: string } {
  const ch = challenges.get(challengeId);
  if (!ch) return { ok: false, reason: "Unknown challenge" };

  const now = Date.now();

  if (now > ch.expiresAt) {
    challenges.delete(challengeId);
    return { ok: false, reason: "Challenge expired" };
  }

  if (now - ch.issuedAt < MIN_SOLVE_MS) {
    return { ok: false, reason: "Solved too quickly" };
  }

  if (!validateMovements(movements)) {
    return { ok: false, reason: "Invalid movement trace" };
  }

  if (Math.abs(velocityX) > 20 || Math.abs(velocityY) > 20) {
    return { ok: false, reason: "Velocity out of range" };
  }

  const hit =
    ch.type === "basketball"
      ? simulateBasketball(ch.ballX, ch.ballY, velocityX, velocityY, ch.hoopX, ch.hoopY)
      : simulateSoccer(ch.ballX, ch.ballY, velocityX, velocityY, ch.goalX, ch.goalY);

  if (!hit) return { ok: false, reason: "Ball missed" };

  challenges.delete(challengeId);
  const token = randomBytes(24).toString("hex");
  tokens.set(token, { expiresAt: now + TOKEN_TTL_MS, ip });
  return { ok: true, captchaToken: token };
}

export function consumeToken(token: string, ip: string): boolean {
  const stored = tokens.get(token);
  if (!stored) return false;
  if (Date.now() > stored.expiresAt) { tokens.delete(token); return false; }
  if (stored.ip !== ip) return false;
  tokens.delete(token);
  return true;
}

function simulateBasketball(
  ballX: number, ballY: number,
  vx: number, vy: number,
  hoopX: number, hoopY: number,
): boolean {
  const { GRAVITY, CANVAS_H, CANVAS_W, BALL_RADIUS, RIM_LEFT, RIM_RIGHT, RIM_Y, RIM_MARGIN, MAX_STEPS } = PHYSICS;
  let x = ballX;
  let y = ballY;
  let prevY = y;

  for (let i = 0; i < MAX_STEPS; i++) {
    prevY = y;
    vy += GRAVITY;
    x += vx;
    y += vy;

    if (y > CANVAS_H + BALL_RADIUS || x < -BALL_RADIUS || x > CANVAS_W + BALL_RADIUS) break;

    const rimY = hoopY + RIM_Y;
    if (vy > 0 && prevY < rimY && y >= rimY) {
      const t = (rimY - prevY) / (y - prevY);
      const crossX = x - vx * (1 - t);
      if (crossX >= hoopX + RIM_LEFT - RIM_MARGIN && crossX <= hoopX + RIM_RIGHT + RIM_MARGIN) return true;
    }
  }
  return false;
}

function simulateSoccer(
  ballX: number, ballY: number,
  vx: number, vy: number,
  goalX: number, goalY: number,
): boolean {
  if (vx <= 0) return false; // must shoot toward goal on the right
  const t = (goalX - ballX) / vx;
  const crossY = ballY + vy * t;
  return crossY >= goalY && crossY <= goalY + SOCCER.GOAL_HEIGHT;
}

function randInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
