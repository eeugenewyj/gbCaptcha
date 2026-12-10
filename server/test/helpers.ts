import type { CaptchaService, MovementPoint } from "../src/captcha/challenge.js";

export const IP = "127.0.0.1";
export type Challenge = NonNullable<ReturnType<CaptchaService["generateChallenge"]>>;

// A consistent scoring drag for each game; synthetic traces remain a documented limitation.
export function scoringTrace(ch: Challenge): MovementPoint[] {
  const n = 60;
  const vx = ch.type === "soccer" ? 10 : (ch.hoopX + 99.5 - ch.ballX) / n;
  const vy = ch.type === "soccer"
    ? (ch.goalY + 50 - ch.ballY) * vx / (ch.goalX - ch.ballX)
    : (ch.hoopY + 70 - ch.ballY - 0.1 * n * (n + 1)) / n;
  return Array.from({ length: 5 }, (_, i) => ({
    x: ch.ballX - vx / 0.13 * i / 4,
    y: ch.ballY - vy / 0.13 * i / 4,
    t: i * 60,
  }));
}
