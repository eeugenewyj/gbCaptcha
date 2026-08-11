# gbCaptcha

A hand-made, physics-based CAPTCHA — proof of concept from **ICT2216 Secure
Software Design** (Singapore Institute of Technology).

Instead of delegating bot protection to third-party services such as Google
reCAPTCHA, hCaptcha, or Cloudflare Turnstile, this project explores building
the security control **in-house, from first principles**: no external scripts,
no user data leaving the application, and full visibility into how every
verification decision is made.

The user proves they are human by flicking a ball — a basketball free throw or
a soccer penalty — on an HTML canvas. The server independently re-simulates
the shot with the same physics constants and inspects the drag gesture for
human-like movement before issuing a single-use verification token.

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
   The browser only reports the launch velocity and drag trace; the server
   replays the trajectory with identical physics constants and decides whether
   the shot actually scored.
2. **Human-movement heuristics** — minimum 2 s solve time, drag duration
   between 200 ms and 5 s, at least 5 sampled drag points, strictly increasing
   timestamps, max 200 px jump between points, velocity capped at |20|.
3. **Challenge lifecycle** — every challenge is random (ball/hoop/goal
   positions), single-use, and expires after 30 seconds.
4. **Token hygiene** — success issues a 24-byte cryptographically random
   token that is single-use, bound to the requesting IP, and expires after
   10 minutes.

## Architecture

```
web/ (Vite + React, :5173)                server/ (Fastify 5 + TypeScript, :3001)
┌─────────────────────────┐   /api proxy   ┌──────────────────────────────┐
│ CaptchaWidget           │ ─────────────▶ │ GET  /captcha/challenge      │
│  ├─ BasketballCaptcha   │                │ POST /captcha/verify         │
│  └─ SoccerCaptcha       │ ◀───────────── │  → { captchaToken }          │
└─────────────────────────┘                └──────────────────────────────┘
```

Flow: fetch challenge → play the mini-game → client POSTs launch velocity +
movement trace → server replays the trajectory and validates the trace →
`captchaToken` returned to the widget's `onSolved` callback.

## ⚠️ Physics sync

The `PHYSICS` and `SOCCER` constant blocks in `server/src/captcha/challenge.ts`
must stay **numerically identical** to the simulation constants inside
`web/src/components/BasketballCaptcha.tsx` and `SoccerCaptcha.tsx`. The server
replays the shot independently — if the constants drift, valid human shots get
rejected.

## Running it

Requires Node 20.

```powershell
# Terminal 1 — API
cd server
npm install
npm run dev        # Fastify on http://localhost:3001

# Terminal 2 — demo page
cd web
npm install
npm run dev        # Vite on http://localhost:5173 (proxies /api → :3001)
```

Open http://localhost:5173, flick the ball to score, and the page displays the
issued `captchaToken`.

## Known limitations (PoC scope)

- Challenges and tokens live in in-memory `Map`s — single process only; a
  restart wipes all state. A real deployment would use Redis or a database.
- `consumeToken(token, ip)` is exported from `challenge.ts` but not exposed
  over HTTP. A host application must either run in-process with the captcha
  module or a `/captcha/consume` endpoint (shared-secret protected) would need
  to be added.
- No rate limiting, CORS, or hardening on the server — the demo relies on the
  Vite proxy keeping everything same-origin.
- The heuristics deter naive scripted replay, but a determined attacker who
  reverse-engineers the physics can compute a scoring shot programmatically.
  Production use would need additional signals (rate limiting per IP,
  fingerprinting, anomaly scoring) layered on top.

## Origin

Built as a proof of concept for the login flow of **Hestia**, an ICT2216 team
project (secure furniture e-commerce platform), where it gated
`POST /auth/login` after repeated failed attempts. Extracted here as a
standalone project.
