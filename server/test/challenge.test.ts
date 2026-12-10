import { test } from "node:test";
import assert from "node:assert/strict";
import { CaptchaService } from "../src/captcha/challenge.js";
import { IP, scoringTrace } from "./helpers.js";

test("both games accept consistent shots; tokens are IP-bound and single-use", t => {
  for (const type of ["basketball", "soccer"] as const) {
    let now = 0;
    const service = new CaptchaService({ now: () => now });
    const random = t.mock.method(Math, "random", () => type === "basketball" ? 0.25 : 0.75);
    const ch = service.generateChallenge(IP)!;
    random.mock.restore();
    assert.equal(ch.type, type);
    now = 2000;
    const result = service.verifyChallenge(ch.challengeId, IP, scoringTrace(ch));
    assert.equal(result.ok, true);
    if (!result.ok) throw new Error(result.reason);
    assert.match(result.captchaToken, /^[a-f0-9]{48}$/);
    assert.equal(service.consumeToken(result.captchaToken, "192.0.2.1"), false);
    assert.equal(service.consumeToken(result.captchaToken, IP), true);
    assert.equal(service.consumeToken(result.captchaToken, IP), false);
    assert.equal(service.verifyChallenge(ch.challengeId, IP, scoringTrace(ch)).ok, false);
  }
});

test("the reproduced stationary-trace bypass is rejected, including points on the ball", () => {
  let now = 0;
  const service = new CaptchaService({ now: () => now });
  for (let i = 0; i < 100; i++) {
    const ch = service.generateChallenge(IP)!;
    now += 2000;
    const trace = Array.from({ length: 5 }, (_, n) => ({ x: i % 2 ? ch.ballX : 0, y: i % 2 ? ch.ballY : 0, t: n * 60 }));
    assert.equal(service.verifyChallenge(ch.challengeId, IP, trace).ok, false);
    assert.equal(service.verifyChallenge(ch.challengeId, IP, scoringTrace(ch)).ok, false);
  }
});

test("invalid, non-finite, future-dated and discontinuous traces are rejected", () => {
  let now = 0;
  const service = new CaptchaService({ now: () => now });
  const changes = [
    (p: ReturnType<typeof scoringTrace>) => { p[0].x += 500; },
    (p: ReturnType<typeof scoringTrace>) => { p[1].x = Infinity; },
    (p: ReturnType<typeof scoringTrace>) => { p[1].y = NaN; },
    (p: ReturnType<typeof scoringTrace>) => { p[2].t = p[1].t; },
    (p: ReturnType<typeof scoringTrace>) => { p[4].t = 5001; },
    (p: ReturnType<typeof scoringTrace>) => { p[4].t = 2500; },
    (p: ReturnType<typeof scoringTrace>) => { p[1].x += 250; },
    (p: ReturnType<typeof scoringTrace>) => { p[0].t = 1; },
  ];
  for (const change of changes) {
    const ch = service.generateChallenge(IP)!;
    now += 2000;
    const points = scoringTrace(ch);
    change(points);
    assert.equal(service.verifyChallenge(ch.challengeId, IP, points).ok, false);
  }
});

test("too-fast attempts and misses consume their challenge; wrong IPs cannot consume it", () => {
  let now = 0;
  const service = new CaptchaService({ now: () => now });
  const fast = service.generateChallenge(IP)!;
  assert.equal(service.verifyChallenge(fast.challengeId, IP, scoringTrace(fast)).ok, false);
  now += 2000;
  assert.equal(service.verifyChallenge(fast.challengeId, IP, scoringTrace(fast)).ok, false);
  const ch = service.generateChallenge(IP)!;
  now += 2000;
  assert.equal(service.verifyChallenge(ch.challengeId, "192.0.2.1", scoringTrace(ch)).ok, false);
  const miss = scoringTrace(ch).map((p, i) => ({ ...p, x: ch.ballX + i * 10, y: ch.ballY }));
  assert.equal(service.verifyChallenge(ch.challengeId, IP, miss).ok, false);
  assert.equal(service.verifyChallenge(ch.challengeId, IP, scoringTrace(ch)).ok, false);
});

test("storage caps fail closed, reclaim expired entries, and preserve live tokens", () => {
  let now = 0;
  const service = new CaptchaService({ now: () => now, maxChallenges: 2, maxTokens: 1 });
  const a = service.generateChallenge(IP)!;
  const b = service.generateChallenge(IP)!;
  assert.equal(service.generateChallenge(IP), null);
  now = 2000;
  const result = service.verifyChallenge(a.challengeId, IP, scoringTrace(a));
  assert.equal(result.ok, true);
  assert.equal(service.verifyChallenge(b.challengeId, IP, scoringTrace(b)).ok, false);
  assert.equal(service.sizes.tokens, 1);
  if (!result.ok) throw new Error(result.reason);
  assert.equal(service.consumeToken(result.captchaToken, IP), true);
  service.generateChallenge(IP);
  service.generateChallenge(IP);
  now += 30_000;
  assert.ok(service.generateChallenge(IP));
  assert.equal(service.sizes.challenges, 1);
});

test("pruning removes abandoned challenges, unused tokens and idle client counters", () => {
  let now = 0;
  const service = new CaptchaService({ now: () => now });
  const ch = service.generateChallenge(IP)!;
  now = 2000;
  assert.equal(service.verifyChallenge(ch.challengeId, IP, scoringTrace(ch)).ok, true);
  for (let i = 0; i < 1000; i++) service.generateChallenge(IP);
  service.allowRequest(IP, "challenge");
  now += 600_000;
  service.prune();
  assert.deepEqual(service.sizes, { challenges: 0, tokens: 0, clients: 0 });
});

test("expired challenges and tokens are rejected at their exact expiry", () => {
  let now = 0;
  const service = new CaptchaService({ now: () => now });
  const expired = service.generateChallenge(IP)!;
  now = 30_000;
  assert.equal(service.verifyChallenge(expired.challengeId, IP, scoringTrace(expired)).ok, false);
  const ch = service.generateChallenge(IP)!;
  now += 2000;
  const result = service.verifyChallenge(ch.challengeId, IP, scoringTrace(ch));
  if (!result.ok) throw new Error(result.reason);
  now += 600_000;
  assert.equal(service.consumeToken(result.captchaToken, IP), false);
});

test("rate counters have per-IP limits and a hard cap without eviction bypasses", () => {
  let now = 0;
  const service = new CaptchaService({ now: () => now, maxClients: 1 });
  for (let i = 0; i < 10; i++) assert.equal(service.allowRequest(IP, "challenge"), true);
  assert.equal(service.allowRequest(IP, "challenge"), false);
  for (let i = 0; i < 20; i++) assert.equal(service.allowRequest(IP, "verify"), true);
  assert.equal(service.allowRequest(IP, "verify"), false);
  assert.equal(service.allowRequest("192.0.2.1", "challenge"), false);
  now = 60_000;
  assert.equal(service.allowRequest("192.0.2.1", "challenge"), true);
  assert.equal(service.sizes.clients, 1);
});
