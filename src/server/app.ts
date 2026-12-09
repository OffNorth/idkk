/** Construction de l'application Fastify (séparée de index.ts pour pouvoir la tester). */
import Fastify from "fastify";
import { ZodError } from "zod";
import { env } from "../config/env";
import { logger } from "../utils/logger";
import { webhookRoutes } from "./webhook";
import { adminRoutes } from "../admin/routes";
import { dryRunOutbox } from "../whatsapp/client";

declare module "fastify" {
  interface FastifyRequest {
    rawBody?: string;
  }
}

export function buildApp() {
  const app = Fastify({ loggerInstance: logger, bodyLimit: 1_000_000 });

  // On garde le corps brut (nécessaire pour vérifier la signature Meta), puis on parse le JSON
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    req.rawBody = body as string;
    try {
      done(null, body ? JSON.parse(body as string) : {});
    } catch (err) {
      (err as any).statusCode = 400;
      done(err as Error, undefined);
    }
  });

  // Erreurs de validation zod -> 400 lisible ; le reste -> 500 sans détail
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: "Requête invalide", details: err.issues });
    const status = (err as any).statusCode ?? 500;
    if (status >= 500) req.log.error({ err }, "Erreur serveur");
    return reply.code(status).send({ error: status >= 500 ? "Erreur interne" : (err as Error).message });
  });

  app.get("/health", async () => ({ ok: true }));
  app.register(webhookRoutes);
  app.register(adminRoutes, { prefix: "/admin" });

  // Uniquement en local + simulation : lire les messages "envoyés" par le bot
  if (env.WHATSAPP_DRY_RUN && env.NODE_ENV !== "production") {
    app.get("/dev/outbox", async (req) => {
      const { since } = req.query as { since?: string };
      return dryRunOutbox.filter((m) => !since || m.at > since);
    });
  }

  return app;
}
