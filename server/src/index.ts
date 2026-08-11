import Fastify from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
  ZodTypeProvider,
} from "fastify-type-provider-zod";
import captchaRoutes from "./captcha/routes.js";

// trustProxy only matters behind a real reverse proxy; kept so token IP-binding
// behaves consistently when fronted by one (locally the Vite proxy forwards from 127.0.0.1).
const app = Fastify({ logger: true, trustProxy: true }).withTypeProvider<ZodTypeProvider>();

// Required for the zod schemas in captcha/routes.ts
app.setValidatorCompiler(validatorCompiler);
app.setSerializerCompiler(serializerCompiler);

await app.register(captchaRoutes);

app.listen({ port: 3001, host: "127.0.0.1" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
