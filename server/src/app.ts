import Fastify, { type FastifyError } from "fastify";
import captchaRoutes from "./captcha/routes.js";
import type { CaptchaService } from "./captcha/challenge.js";

export function buildApp(options: { service?: CaptchaService; cleanupIntervalMs?: number; logger?: boolean } = {}) {
  const app = Fastify({
    logger: options.logger ?? false,
    // Forwarding headers are untrusted. Configure a validated proxy chain when deploying.
    trustProxy: false,
    bodyLimit: 16 * 1024,
    ajv: { customOptions: { allErrors: false, coerceTypes: false, removeAdditional: false } },
  });
  app.setErrorHandler<FastifyError>((error, _req, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) app.log.error(error);
    reply.status(status).send({ error: status === 413 ? "Request too large" : status < 500 ? "Invalid request" : "Internal server error" });
  });
  app.register(captchaRoutes, { service: options.service, cleanupIntervalMs: options.cleanupIntervalMs });
  return app;
}
