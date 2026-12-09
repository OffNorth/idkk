/**
 * Notifications au GÉRANT.
 * Le gérant n'a en général pas écrit au bot depuis 24 h : on passe donc
 * par un template approuvé "alerte_gerant" avec un seul paramètre texte.
 */
import type { Business } from "../db/types";
import { WhatsAppClient } from "../whatsapp/client";
import { logger } from "../utils/logger";

export const MANAGER_TEMPLATE = "alerte_gerant"; // corps : "🔔 Message de votre assistant WhatsApp : {{1}}. Merci de recontacter le client si besoin."

/** Meta refuse les retours à la ligne, tabulations et 4+ espaces dans un paramètre de template. */
export function sanitizeTemplateParam(text: string): string {
  return text.replace(/[\r\n\t]+/g, " · ").replace(/ {4,}/g, "   ").trim().slice(0, 900);
}

export async function notifyManager(business: Business, message: string): Promise<void> {
  try {
    const wa = WhatsAppClient.forBusiness(business);
    await wa.sendTemplate(business.manager_phone, MANAGER_TEMPLATE, "fr", [sanitizeTemplateParam(message)]);
  } catch (err) {
    // On ne fait pas échouer le traitement du client parce que l'alerte gérant a échoué
    logger.error({ err, businessId: business.id }, "Notification gérant impossible");
  }
}
