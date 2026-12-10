import { randomBytes } from "node:crypto";
import { ExpiringStore } from "./store.js";

const CHALLENGE_TTL_MS = 30_000;
const TOKEN_TTL_MS = 10 * 60 * 1000;
const MIN_SOLVE_MS = 2000;
const MIN_DRAG_MS = 200;
const MAX_DRAG_MS = 5000;
const MIN_POINTS = 5;
const MAX_JUMP_PX = 200;
export const MAX_POINTS = 128;
export const MAX_COORDINATE = 4096;
const MAX_PULL = 120;
const VEL_SCALE = 0.13;
const MIN_PULL = 6;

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

type ChallengeData =
  | { challengeId: string; type: "basketball"; ballX: number; ballY: number; hoopX: number; hoopY: number }
  | { challengeId: string; type: "soccer"; ballX: number; ballY: number; goalX: number; goalY: number };
type StoredChallenge = ChallengeData & { ip: string; issuedAt: number; expiresAt: number };

interface StoredToken {
  expiresAt: number;
  ip: string;
}

export interface MovementPoint {
  x: number;
  y: number;
  t: number; // ms since drag start
}

function validateMovements(ch: StoredChallenge, movements: MovementPoint[], age: number): boolean {
  if (movements.length < MIN_POINTS || movements.length > MAX_POINTS) return false;
  if (movements.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y)
    || Math.abs(p.x) > MAX_COORDINATE || Math.abs(p.y) > MAX_COORDINATE
    || !Number.isSafeInteger(p.t) || p.t < 0)) return false;
  const first = movements[0];
  const startRadius = (ch.type === "basketball" ? PHYSICS.BALL_RADIUS : SOCCER.BALL_RADIUS) + 12;
  if (first.t !== 0 || Math.hypot(first.x - ch.ballX, first.y - ch.ballY) > startRadius) return false;
  const duration = movements[movements.length - 1].t - movements[0].t;
  if (duration < MIN_DRAG_MS || duration > MAX_DRAG_MS || duration > age) return false;
  for (let i = 1; i < movements.length; i++) {
    if (movements[i].t <= movements[i - 1].t) return false;
    const dist = Math.hypot(movements[i].x - movements[i - 1].x, movements[i].y - movements[i - 1].y);
    if (dist > MAX_JUMP_PX) return false;
  }
  const last = movements[movements.length - 1];
  return Math.hypot(last.x - first.x, last.y - first.y) >= MIN_PULL;
}

type Verification = { ok: true; captchaToken: string } | { ok: false; reason: string };
interface ServiceOptions {
  now?: () => number;
  maxChallenges?: number;
  maxTokens?: number;
  maxClients?: number;
}

export class CaptchaService {
  private readonly now: () => number;
  private readonly challenges: ExpiringStore<StoredChallenge>;
  private readonly tokens: ExpiringStore<StoredToken>;
  private readonly clients: ExpiringStore<{ expiresAt: number; challenge: number; verify: number }>;

  constructor(options: ServiceOptions = {}) {
    this.now = options.now ?? Date.now;
    this.challenges = new ExpiringStore(options.maxChallenges ?? 10_000, this.now);
    this.tokens = new ExpiringStore(options.maxTokens ?? 10_000, this.now);
    this.clients = new ExpiringStore(options.maxClients ?? 10_000, this.now);
  }

  allowRequest(ip: string, kind: "challenge" | "verify"): boolean {
    let client = this.clients.get(ip);
    if (!client) {
      client = { expiresAt: this.now() + 60_000, challenge: 0, verify: 0 };
      if (!this.clients.set(ip, client)) return false;
    }
    if (client[kind] >= (kind === "challenge" ? 10 : 20)) return false;
    client[kind]++;
    return true;
  }

  generateChallenge(ip: string) {
    const challengeId = randomBytes(16).toString("hex");
    const now = this.now();
    const data: ChallengeData = Math.random() < 0.5
      ? { challengeId, type: "basketball", ballX: randInt(70, 160), ballY: randInt(230, 275), hoopX: randInt(240, 280), hoopY: randInt(50, 130) }
      : { challengeId, type: "soccer", ballX: randInt(50, 100), ballY: randInt(80, SOCCER.CANVAS_H - SOCCER.GOAL_HEIGHT - 80), goalX: SOCCER.GOAL_X, goalY: randInt(20, SOCCER.CANVAS_H - SOCCER.GOAL_HEIGHT - 20) };
    if (!this.challenges.set(challengeId, { ...data, ip, issuedAt: now, expiresAt: now + CHALLENGE_TTL_MS })) return null;
    return { ...data, expiresInMs: CHALLENGE_TTL_MS, minSolveMs: MIN_SOLVE_MS };
  }

  verifyChallenge(challengeId: string, ip: string, movements: MovementPoint[]): Verification {
    const ch = this.challenges.get(challengeId);
    if (!ch || ch.ip !== ip) return { ok: false, reason: "Unknown challenge" };
    // One attempt, including invalid traces and misses; no repeated guessing.
    this.challenges.delete(challengeId);
    const now = this.now();
    if (now - ch.issuedAt < MIN_SOLVE_MS) return { ok: false, reason: "Solved too quickly" };
    if (!validateMovements(ch, movements, now - ch.issuedAt)) return { ok: false, reason: "Invalid movement trace" };

    // Derive launch velocity solely from the validated release position.
    const last = movements[movements.length - 1];
    const dx = last.x - ch.ballX;
    const dy = last.y - ch.ballY;
    const length = Math.hypot(dx, dy);
    if (length < MIN_PULL) return { ok: false, reason: "Invalid pull" };
    const scale = Math.min(1, MAX_PULL / length) * -VEL_SCALE;
    const vx = dx * scale;
    const vy = dy * scale;
    const hit = ch.type === "basketball"
      ? simulateBasketball(ch.ballX, ch.ballY, vx, vy, ch.hoopX, ch.hoopY)
      : simulateSoccer(ch.ballX, ch.ballY, vx, vy, ch.goalX, ch.goalY);
    if (!hit) return { ok: false, reason: "Ball missed" };
    const captchaToken = randomBytes(24).toString("hex");
    if (!this.tokens.set(captchaToken, { expiresAt: now + TOKEN_TTL_MS, ip })) return { ok: false, reason: "Service busy" };
    return { ok: true, captchaToken };
  }

  consumeToken(token: string, ip: string): boolean {
    const stored = this.tokens.get(token);
    if (!stored || stored.ip !== ip) return false;
    this.tokens.delete(token);
    return true;
  }

  prune() {
    this.challenges.prune();
    this.tokens.prune();
    this.clients.prune();
  }

  get sizes() {
    return { challenges: this.challenges.size, tokens: this.tokens.size, clients: this.clients.size };
  }
}

export const captchaService = new CaptchaService();
export const consumeToken = (token: string, ip: string) => captchaService.consumeToken(token, ip);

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
