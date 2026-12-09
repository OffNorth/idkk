/**
 * Routes du webhook WhatsApp.
 *  GET  /webhook : vérification initiale demandée par Meta (hub.challenge)
 *  POST /webhook : réception des messages -> 200 IMMÉDIAT puis traitement en arrière-plan
 *                  (Meta réessaie si on met trop de temps à répondre)
 */
import type { FastifyInstance } from "fastify";
import { env } from "../config/env";
import { verifySignature } from "../whatsapp/signature";
import { parseWebhookPayload } from "../whatsapp/parser";
import { handleIncomingMessage } from "../core/messageHandler";
import { logger } from "../utils/logger";

export async function webhookRoutes(app: FastifyInstance) {
  app.get("/webhook", async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    if (q["hub.mode"] === "subscribe" && q["hub.verify_token"] === env.WHATSAPP_VERIFY_TOKEN) {
      return reply.type("text/plain").send(q["hub.challenge"] ?? "");
    }
    return reply.code(403).send("Forbidden");
  });

  app.post("/webhook", async (req, reply) => {
    // 1. Sécurité : la signature est calculée sur le corps BRUT
    if (!verifySignature(req.rawBody ?? "", req.headers["x-hub-signature-256"] as string | undefined, env.WHATSAPP_APP_SECRET)) {
      logger.warn("Webhook : signature invalide");
      return reply.code(401).send({ error: "invalid signature" });
    }

    // 2. On répond tout de suite à Meta...
    const messages = parseWebhookPayload(req.body);
    reply.code(200).send({ received: true });

    // 3. ... et on traite après (sans bloquer la réponse)
    setImmediate(() => {
      for (const msg of messages) {
        handleIncomingMessage(msg).catch((err) => logger.error({ err }, "Erreur non gérée dans le traitement"));
      }
    });
    return reply;
  });
}
