import { test } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.js";
import { CaptchaService } from "../src/captcha/challenge.js";
import { IP, scoringTrace, type Challenge } from "./helpers.js";

test("HTTP verification ignores spoofed IP headers and prevents token/challenge replay", async t => {
  let now = 0;
  const service = new CaptchaService({ now: () => now });
  const app = buildApp({ service });
  t.after(() => app.close());
  const issued = await app.inject({ method: "GET", url: "/captcha/challenge", headers: { "x-forwarded-for": "192.0.2.1" } });
  assert.equal(issued.statusCode, 200);
  assert.equal(issued.headers["cache-control"], "no-store");
  const ch = issued.json<Challenge>();
  now = 2000;
  const payload = { challengeId: ch.challengeId, movements: scoringTrace(ch) };
  const verified = await app.inject({ method: "POST", url: "/captcha/verify", headers: { "x-forwarded-for": "192.0.2.2" }, payload });
  assert.equal(verified.statusCode, 200);
  const token = verified.json().captchaToken;
  assert.equal(service.consumeToken(token, "192.0.2.2"), false);
  assert.equal(service.consumeToken(token, IP), true);
  assert.equal(service.consumeToken(token, IP), false);
  assert.equal((await app.inject({ method: "POST", url: "/captcha/verify", payload })).statusCode, 400);
});

test("oversized arrays, malformed points, non-finite numbers and extra velocity fields fail compactly", async t => {
  const app = buildApp({ service: new CaptchaService() });
  t.after(() => app.close());
  const base = { challengeId: "a".repeat(32), movements: Array.from({ length: 5 }, (_, t) => ({ x: 0, y: 0, t })) };
  for (const payload of [
    { ...base, movements: Array.from({ length: 5000 }, () => ({})) },
    { ...base, movements: Array.from({ length: 129 }, () => ({ x: 0, y: 0, t: 0 })) },
    { ...base, movements: [{ x: "0", y: 0, t: 0 }, ...base.movements] },
    { ...base, velocityX: 10, velocityY: 0 },
  ]) {
    const response = await app.inject({ method: "POST", url: "/captcha/verify", payload });
    assert.equal(response.statusCode, 400);
    assert.ok(response.payload.length < 200);
  }
  const infinite = JSON.stringify(base).replace('"x":0', '"x":1e309');
  assert.equal((await app.inject({ method: "POST", url: "/captcha/verify", headers: { "content-type": "application/json" }, payload: infinite })).statusCode, 400);
  const large = await app.inject({ method: "POST", url: "/captcha/verify", headers: { "content-type": "application/json" }, payload: " ".repeat(16 * 1024 + 1) });
  assert.equal(large.statusCode, 413);
  assert.ok(large.payload.length < 200);
});

test("changing forwarding headers cannot evade issuance or verification limits", async t => {
  const app = buildApp({ service: new CaptchaService() });
  t.after(() => app.close());
  for (let i = 0; i < 10; i++) {
    assert.equal((await app.inject({ method: "GET", url: "/captcha/challenge", headers: { "x-forwarded-for": `192.0.2.${i}` } })).statusCode, 200);
  }
  const blocked = await app.inject({ method: "GET", url: "/captcha/challenge", headers: { "x-forwarded-for": "192.0.2.200" } });
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers["retry-after"], "60");
  for (let i = 0; i < 20; i++) await app.inject({ method: "POST", url: "/captcha/verify", payload: {} });
  assert.equal((await app.inject({ method: "POST", url: "/captcha/verify", payload: {} })).statusCode, 429);
});

test("challenge capacity returns service unavailable and idle cleanup runs without requests", async t => {
  let now = 0;
  const service = new CaptchaService({ now: () => now, maxChallenges: 1 });
  const app = buildApp({ service, cleanupIntervalMs: 10 });
  t.after(() => app.close());
  assert.equal((await app.inject({ method: "GET", url: "/captcha/challenge" })).statusCode, 200);
  assert.equal((await app.inject({ method: "GET", url: "/captcha/challenge" })).statusCode, 503);
  now = 60_000;
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(service.sizes, { challenges: 0, tokens: 0, clients: 0 });
});
