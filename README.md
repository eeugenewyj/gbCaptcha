# gbCaptcha

A hand-made, physics-based CAPTCHA — proof of concept from **ICT2216 Secure
Software Design** (Singapore Institute of Technology).

Instead of delegating bot protection to third-party services such as Google
reCAPTCHA, hCaptcha, or Cloudflare Turnstile, this project explores building
the security control **in-house, from first principles**: no external scripts,
no user data leaving the application, and full visibility into how every
verification decision is made.

The user flicks a ball — a basketball free throw or a soccer penalty — on an
HTML canvas. The server derives the shot from the drag trace and independently
re-simulates it before issuing a single-use verification token. This is a
challenge–response learning project: a consistent gesture is not proof of
humanity, and a script can still synthesize a scoring trace.

## Why hand-made instead of a third-party CAPTCHA?

| Concern            | Third-party (reCAPTCHA etc.)       | This PoC                                          |
|--------------------|------------------------------------|---------------------------------------------------|
| Data privacy       | User behaviour shipped to a vendor | Nothing leaves the app                            |
| Transparency       | Opaque scoring black box           | Every rule is readable code                       |
| Supply chain       | External script injected into page | Zero third-party scripts                          |
| Availability       | Depends on vendor uptime / region  | Self-hosted                                       |
| Learning objective | Hidden behind an API               | Demonstrates challenge–response design end-to-end |

The trade-off is acknowledged openly: a vendor's ML-driven bot detection is far
more battle-tested than any hand-rolled heuristic. The point of this PoC is to
**understand and own the security mechanism** — designing the challenge, the
server-side verification, and the token lifecycle ourselves rather than
trusting a black box, in line with the course's secure-development theme.

## How the security works (defence layers)

1. **Server-authoritative verification** — the client never decides success.
   The browser reports only the drag trace. The server checks its start against
   the ball, rejects stationary/invalid traces, and derives velocity from its
   release position using the same 120 px pull cap and 0.13 scale as the browser.
   Client-supplied velocity fields are rejected.
2. **Gesture consistency checks** — minimum 2 s solve time, drag duration
   between 200 ms and 5 s, 5–128 finite points, strictly increasing timestamps
   starting at zero, max 200 px jumps, and timestamps within the challenge age.
   The browser records pointer-down, samples holds/movement, and records release.
3. **Challenge lifecycle** — every challenge is random (ball/hoop/goal
   positions), bound to the issuing IP, allows one verification attempt, and
   expires after 30 seconds. A failed attempt requires a fresh challenge.
4. **Token hygiene** — success issues a 24-byte cryptographically random
   token that is single-use, bound to the requesting IP, and expires after
   10 minutes.
5. **Resource bounds** — expired challenges, tokens and rate counters are
   reclaimed every 5 s. Each store has a 10,000-entry cap and fails closed when
   full. API requests are capped at 16 KiB, validation stops at the first error,
   and error responses are compact.
6. **Request limits** — per IP, at most 10 challenge requests and 20 verification
   requests per 60 s fixed window. Excess requests receive HTTP 429 and
   `Retry-After: 60`. Forwarding headers are untrusted by default.

## Architecture

```
web/ (Vite + React, :5173)                server/ (Fastify 5 + TypeScript, :3001)
┌─────────────────────────┐   /api proxy   ┌──────────────────────────────┐
│ CaptchaWidget           │ ─────────────▶ │ GET  /captcha/challenge      │
│  ├─ BasketballCaptcha   │                │ POST /captcha/verify         │
│  └─ SoccerCaptcha       │ ◀───────────── │  → { captchaToken }          │
└─────────────────────────┘                └──────────────────────────────┘
```

Flow: fetch challenge → wait for the minimum solve time → play the mini-game →
client POSTs the movement trace → server derives and replays the shot →
`captchaToken` returned to the widget's `onSolved` callback.

The widget displays success only after the API returns a token. Rejected,
expired and timed-out requests offer a retry. Unsolved challenges expire in
the widget instead of remaining playable indefinitely.

## ⚠️ Physics sync

The `PHYSICS` and `SOCCER` constant blocks in `server/src/captcha/challenge.ts`
must stay **numerically identical** to the simulation constants inside
`web/src/components/BasketballCaptcha.tsx` and `SoccerCaptcha.tsx`. The server
replays the shot independently — if the constants drift, valid human shots get
rejected.

## Running it

Requires Node 20.19+ or 22.12+ (Node 24 is also supported).

```powershell
# Terminal 1 — API
cd server
npm ci
npm run dev        # Fastify on http://localhost:3001

# Terminal 2 — demo page
cd web
npm ci
npm run dev        # Vite on http://localhost:5173 (proxies /api → :3001)
```

Open http://localhost:5173, flick the ball to score, and the page displays the
issued `captchaToken`.

Run `npm test` and `npm run build` in both `server/` and `web/`. Server tests
cover the fabricated stationary trace, consistent shots in both games, replay,
expiry/cleanup, storage caps, proxy-header spoofing and request limits. Component
tests cover verification success, rejection, network failure and timeout recovery.
Installed dependencies and build output are ignored; package lockfiles are tracked.

## Known limitations (PoC scope)

- Challenges, tokens and rate counters use bounded in-memory storage — single
  process only; a restart wipes all state and resets limits. Multiple API
  processes require shared storage and atomic consumption/rate limits.
- `consumeToken(token, ip)` is exported from `challenge.ts` but not exposed
  over HTTP. A host application must either run in-process with the captcha
  module or a `/captcha/consume` endpoint (shared-secret protected) would need
  to be added.
- The development API binds to loopback and the Vite proxy keeps requests
  same-origin. Because forwarding headers are ignored, requests through that
  proxy share its IP and request budget. For deployment, configure a validated
  proxy address/CIDR allowlist in `server/src/app.ts`, sanitize forwarding headers
  at the proxy, and ensure the host app uses the same trusted IP derivation when
  consuming tokens. Do not enable unrestricted `trustProxy: true`.
- The public deterministic physics remain automatable. Checking a coherent
  trace closes the separate-velocity/stationary-trace bypass; it cannot distinguish
  a synthetic coherent trace from a human gesture. IP limits only bound abuse
  from one address. Do not use this PoC as the sole bot defence for a real login;
  that requires an independently evaluated human-verification control and
  account/action abuse controls in the host application.

## Origin

Built as a proof of concept for the login flow of **Hestia**, an ICT2216 team
project (secure furniture e-commerce platform), where it gated
`POST /auth/login` after repeated failed attempts. Extracted here as a
standalone project.
