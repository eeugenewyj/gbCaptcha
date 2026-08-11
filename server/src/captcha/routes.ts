import { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { generateChallenge, verifyChallenge } from "./challenge.js";

const MovementPoint = z.object({
  x: z.number(),
  y: z.number(),
  t: z.number().int().nonnegative(),
});

const captchaRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/captcha/challenge", async () => generateChallenge());

  app.post("/captcha/verify", {
    schema: {
      body: z.object({
        challengeId: z.string().min(1),
        velocityX: z.number(),
        velocityY: z.number(),
        movements: z.array(MovementPoint).min(5),
      }),
    },
  }, async (req, reply) => {
    const { challengeId, velocityX, velocityY, movements } = req.body as {
      challengeId: string; velocityX: number; velocityY: number;
      movements: Array<{ x: number; y: number; t: number }>;
    };
    const result = verifyChallenge(challengeId, velocityX, velocityY, req.ip, movements);
    if (!result.ok) return reply.status(400).send({ error: "Verification failed" });
    return { captchaToken: result.captchaToken };
  });
};

export default captchaRoutes;
