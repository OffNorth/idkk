/**
 * ORCHESTRATEUR : ce qui se passe quand un message WhatsApp arrive.
 *
 *  webhook -> idempotence -> commerce actif ? -> anti-spam -> client + RGPD
 *          -> commandes (SUPPRIMER / HUMAIN) -> quota -> IA -> réponse -> historique
 *
 * En cas d'échec (IA ou WhatsApp) : message d'excuse au client + alerte au gérant.
 */
import { DateTime } from "luxon";
import { env } from "../config/env";
import { getBusinessByPhoneNumberId } from "../db/businesses";
import { deleteCustomer, findOrCreateCustomer, updateCustomer } from "../db/customers";
import { appendMessages, getOrCreateConversation } from "../db/conversations";
import type { Business, Customer, StoredMessage } from "../db/types";
import { WhatsAppClient } from "../whatsapp/client";
import type { IncomingMessage } from "../whatsapp/types";
import { makeToolContext, runAgent } from "../ai/agent";
import { logger, maskPhone } from "../utils/logger";
import { IdempotencyStore, LayeredIdempotencyStore, MemoryIdempotencyStore, SupabaseIdempotencyStore } from "./idempotency";
import { RateLimiter } from "./rateLimit";
import { runExclusive } from "./keyedQueue";
import { DELETION_CONFIRMATION, isDeletionCommand, isHumanCommand, privacyNotice } from "./gdpr";
import { createHandoff } from "./handoff";
import { consumeAiQuota } from "./quota";
import { notifyManager } from "./notify";

export const MESSAGES = {
  apology: "😕 Désolé, je rencontre un petit souci technique. Le commerce a été prévenu et vous recontacte rapidement.",
  audio: "🎧 Je ne peux pas écouter les messages vocaux. Pouvez-vous m'écrire votre demande ?",
  unsupported: "Je ne peux lire que les messages écrits (et les photos). Pouvez-vous m'écrire votre demande ?",
  quota: "Merci pour votre message ! L'assistant automatique est momentanément indisponible : le commerce vous répondra directement.",
  handoff: "👍 C'est noté, je transmets votre demande. Quelqu'un du commerce vous recontacte dès que possible.",
  degraded: "Je préfère transmettre votre demande à l'équipe pour être sûr de bien vous répondre. Vous serez recontacté rapidement.",
};

// Dépendances remplaçables (pour les tests)
let idempotency: IdempotencyStore = new LayeredIdempotencyStore(new MemoryIdempotencyStore(), new SupabaseIdempotencyStore());
export function setIdempotencyStore(store: IdempotencyStore) {
  idempotency = store;
}
const rateLimiter = new RateLimiter(env.SPAM_MAX_MESSAGES_PER_MINUTE);

/** Point d'entrée appelé (en asynchrone) par le webhook pour chaque message. */
export async function handleIncomingMessage(msg: IncomingMessage): Promise<void> {
  const log = logger.child({ waMessageId: msg.waMessageId, customer: maskPhone(msg.from) });

  const business = await getBusinessByPhoneNumberId(msg.phoneNumberId);
  if (!business) {
    log.warn({ phoneNumberId: msg.phoneNumberId }, "Aucun commerce pour ce phone_number_id");
    return;
  }
  if (!(await idempotency.claim(msg.waMessageId, business.id))) {
    log.info("Message déjà traité, ignoré");
    return;
  }
  if (business.status !== "active") {
    log.info({ businessId: business.id }, "Commerce suspendu : message ignoré");
    return;
  }
  if (!rateLimiter.allow(`${business.id}:${msg.from}`)) {
    log.warn({ businessId: business.id }, "Anti-spam : message ignoré");
    return;
  }

  // Un seul traitement à la fois par client
  await runExclusive(`${business.id}:${msg.from}`, () => processMessage(business, msg, log));
}

async function processMessage(business: Business, msg: IncomingMessage, log: typeof logger) {
  const wa = WhatsAppClient.forBusiness(business);
  let customer: Customer | undefined;

  try {
    void wa.markAsRead(msg.waMessageId);
    const found = await findOrCreateCustomer(business.id, msg.from, msg.profileName);
    customer = found.customer;

    // 1. RGPD : information au premier contact
    if (!customer.notice_sent_at) {
      await wa.sendText(msg.from, privacyNotice(business));
      await updateCustomer(customer.id, { notice_sent_at: new Date().toISOString() });
    }

    // 2. Types de messages non textuels
    if (msg.type === "audio") return void (await wa.sendText(msg.from, MESSAGES.audio));
    if (msg.type === "unsupported") return void (await wa.sendText(msg.from, MESSAGES.unsupported));

    const text = buildUserText(msg);
    if (!text) return;

    // 3. Commandes réservées (traitées sans IA, donc gratuites)
    if (isDeletionCommand(text)) {
      await wa.sendText(msg.from, DELETION_CONFIRMATION);
      await deleteCustomer(customer.id);
      log.info({ businessId: business.id }, "RGPD : client supprimé à sa demande");
      return;
    }
    const conversation = await getOrCreateConversation(business.id, customer.id);
    const now = new Date().toISOString();

    if (isHumanCommand(text)) {
      await createHandoff(business, customer, "Le client a demandé à parler à un humain");
      await wa.sendText(msg.from, MESSAGES.handoff);
      await appendMessages(conversation, [{ role: "user", text, at: now }, { role: "assistant", text: MESSAGES.handoff, at: now }], env.CONVERSATION_HISTORY_SIZE, true);
      return;
    }

    // 4. Quota mensuel
    const quota = await consumeAiQuota(business);
    if (!quota.allowed) {
      await wa.sendText(msg.from, MESSAGES.quota);
      await createHandoff(business, customer, `Message reçu hors quota : à traiter manuellement`);
      return;
    }

    // 5. IA
    const ctx = makeToolContext({ business, customer, wa, incoming: msg, now: DateTime.now() });
    const result = await runAgent({ ctx, history: conversation.messages, userText: text });

    let replyText = result.text;
    if (result.degraded && !result.choices) {
      replyText = MESSAGES.degraded;
      if (!ctx.state.handoffCreated) await createHandoff(business, customer, "L'assistant n'a pas pu conclure la conversation");
    }

    // 6. Envoi (boutons si ≤ 3 choix, sinon liste)
    if (result.choices) {
      const { text: body, options } = result.choices;
      if (options.length <= 3) await wa.sendButtons(msg.from, body, options);
      else await wa.sendList(msg.from, body, "Voir les choix", options);
      replyText = `${body}\n${options.map((o) => `- ${o.title}`).join("\n")}`;
    } else {
      await wa.sendText(msg.from, replyText);
    }

    const toStore: StoredMessage[] = [
      { role: "user", text, at: now },
      { role: "assistant", text: replyText, at: new Date().toISOString() },
    ];
    await appendMessages(conversation, toStore, env.CONVERSATION_HISTORY_SIZE, true);
    log.info({ businessId: business.id, turns: result.turns, degraded: result.degraded }, "Message traité");
  } catch (err) {
    log.error({ err, businessId: business.id }, "Échec du traitement du message");
    await apologize(business, wa, msg, customer);
  }
}

/** Texte envoyé à l'IA. Une photo devient une mention (le module garage saura la rattacher). */
function buildUserText(msg: IncomingMessage): string {
  if (msg.type === "image" || msg.type === "document") {
    const kind = msg.type === "image" ? "une photo" : "un document";
    return `[Le client a envoyé ${kind}]${msg.text ? ` Légende : ${msg.text}` : ""}`;
  }
  return (msg.text ?? "").trim();
}

/** Plan B : excuse polie au client + alerte au gérant (sans jamais relancer d'erreur). */
async function apologize(business: Business, wa: WhatsAppClient, msg: IncomingMessage, customer?: Customer) {
  try {
    await wa.sendText(msg.from, MESSAGES.apology);
  } catch (err) {
    logger.error({ err }, "Impossible d'envoyer le message d'excuse");
  }
  const who = customer?.name ? `${customer.name} (+${msg.from})` : `+${msg.from}`;
  await notifyManager(business, `Erreur technique en répondant à ${who}. Merci de le recontacter.`);
}
