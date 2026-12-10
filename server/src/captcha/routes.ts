import type { FastifyPluginAsync, FastifyRequest, FastifyReply } from "fastify";
import { captchaService, CaptchaService, MAX_COORDINATE, MAX_POINTS, type MovementPoint } from "./challenge.js";

interface VerifyBody { challengeId: string; movements: MovementPoint[] }

const captchaRoutes: FastifyPluginAsync<{ service?: CaptchaService; cleanupIntervalMs?: number }> = async (app, options) => {
  const service = options.service ?? captchaService;
  const cleanup = setInterval(() => service.prune(), options.cleanupIntervalMs ?? 5000);
  cleanup.unref();
  app.addHook("onClose", async () => clearInterval(cleanup));
  app.addHook("onSend", async (_req, reply) => { reply.header("Cache-Control", "no-store"); });

  const limit = (kind: "challenge" | "verify") => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!service.allowRequest(req.ip, kind)) {
      return reply.header("Retry-After", "60").status(429).send({ error: "Too many attempts. Try again in a minute." });
    }
  };

  app.get("/captcha/challenge", { onRequest: limit("challenge") }, async (req, reply) => {
    const challenge = service.generateChallenge(req.ip);
    if (!challenge) return reply.status(503).send({ error: "Service busy. Try again shortly." });
    return challenge;
  });

  app.post<{ Body: VerifyBody }>("/captcha/verify", {
    onRequest: limit("verify"),
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["challengeId", "movements"],
        properties: {
          challengeId: { type: "string", pattern: "^[a-f0-9]{32}$" },
          movements: {
            type: "array", minItems: 5, maxItems: MAX_POINTS,
            items: {
              type: "object", additionalProperties: false, required: ["x", "y", "t"],
              properties: {
                x: { type: "number", minimum: -MAX_COORDINATE, maximum: MAX_COORDINATE },
                y: { type: "number", minimum: -MAX_COORDINATE, maximum: MAX_COORDINATE },
                t: { type: "integer", minimum: 0, maximum: 5000 },
              },
            },
          },
        },
      },
    },
  }, async (req, reply) => {
    const result = service.verifyChallenge(req.body.challengeId, req.ip, req.body.movements);
    if (!result.ok) return reply.status(400).send({ error: "Verification failed. Please try a new challenge." });
    return { captchaToken: result.captchaToken };
  });
};

export default captchaRoutes;
