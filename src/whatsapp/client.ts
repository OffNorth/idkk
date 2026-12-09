/**
 * Envoi de messages via la WhatsApp Business Cloud API officielle (Graph API de Meta).
 * Un client = un numéro de commerce (phone_number_id + token).
 *
 * Mode WHATSAPP_DRY_RUN=true : rien n'est envoyé chez Meta, les messages sont
 * stockés dans une "boîte d'envoi" en mémoire (lue par le simulateur local).
 */
import { env } from "../config/env";
import { decrypt } from "../utils/crypto";
import { logger, maskPhone } from "../utils/logger";
import { withRetry } from "../utils/retry";
import type { Business } from "../db/types";
import type { ChoiceOption } from "./types";

export class WhatsAppError extends Error {
  constructor(message: string, public status?: number, public metaCode?: number) {
    super(message);
  }
}

// ---------- Boîte d'envoi du mode simulation ----------
export interface OutboxItem {
  phoneNumberId: string;
  to: string;
  kind: "text" | "buttons" | "list" | "template";
  preview: string; // version texte lisible du message
  at: string;
}
export const dryRunOutbox: OutboxItem[] = [];

function toPreview(payload: Record<string, any>): string {
  switch (payload.type) {
    case "text":
      return payload.text.body;
    case "interactive": {
      const i = payload.interactive;
      const options =
        i.type === "button"
          ? i.action.buttons.map((b: any) => `[${b.reply.title}]`).join(" ")
          : i.action.sections.flatMap((s: any) => s.rows.map((r: any) => `• ${r.title}`)).join("\n");
      return `${i.body.text}\n${options}`;
    }
    case "template":
      return `(template ${payload.template.name}) ${JSON.stringify(payload.template.components?.[0]?.parameters?.map((p: any) => p.text) ?? [])}`;
    default:
      return JSON.stringify(payload);
  }
}

// ---------- Client ----------
export class WhatsAppClient {
  constructor(private phoneNumberId: string, private accessToken: string) {}

  /** Construit le client d'un commerce (déchiffre son token, ou prend le token global). */
  static forBusiness(business: Pick<Business, "phone_number_id" | "wa_access_token_enc">): WhatsAppClient {
    const token = business.wa_access_token_enc ? decrypt(business.wa_access_token_enc) : env.WHATSAPP_DEFAULT_TOKEN;
    if (!token && !env.WHATSAPP_DRY_RUN) throw new WhatsAppError("Aucun token WhatsApp pour ce commerce");
    return new WhatsAppClient(business.phone_number_id, token ?? "dry-run");
  }

  private get baseUrl() {
    return `https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${this.phoneNumberId}`;
  }

  /** Appel HTTP vers Meta avec réessais (uniquement sur erreurs temporaires). */
  private async post(payload: Record<string, unknown>): Promise<{ messageId?: string }> {
    if (env.WHATSAPP_DRY_RUN) {
      const item: OutboxItem = {
        phoneNumberId: this.phoneNumberId,
        to: String(payload.to ?? ""),
        kind: payload.type === "template" ? "template" : payload.type === "interactive" ? ((payload as any).interactive.type === "button" ? "buttons" : "list") : "text",
        preview: toPreview(payload),
        at: new Date().toISOString(),
      };
      if (payload.type) {
        dryRunOutbox.push(item);
        if (dryRunOutbox.length > 200) dryRunOutbox.shift();
        logger.info({ to: maskPhone(item.to), kind: item.kind }, "[dry-run] message WhatsApp simulé");
      }
      return { messageId: "dryrun." + Date.now() };
    }

    return withRetry(
      async () => {
        const res = await fetch(`${this.baseUrl}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${this.accessToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
          signal: AbortSignal.timeout(15_000),
        });
        const body: any = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new WhatsAppError(body?.error?.message ?? `HTTP ${res.status}`, res.status, body?.error?.code);
        }
        return { messageId: body?.messages?.[0]?.id };
      },
      {
        retries: 3,
        // 429 et 5xx = temporaire -> on réessaie. 4xx = erreur de notre côté -> inutile.
        shouldRetry: (err) => !(err instanceof WhatsAppError) || err.status === undefined || err.status === 429 || err.status >= 500,
      },
    );
  }

  sendText(to: string, body: string) {
    return this.post({ to, type: "text", text: { body: body.slice(0, 4096), preview_url: false } });
  }

  /** Jusqu'à 3 boutons de réponse rapide (titre : 20 caractères max). */
  sendButtons(to: string, body: string, options: ChoiceOption[]) {
    return this.post({
      to,
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body.slice(0, 1024) },
        action: {
          buttons: options.slice(0, 3).map((o) => ({ type: "reply", reply: { id: o.id.slice(0, 256), title: o.title.slice(0, 20) } })),
        },
      },
    });
  }

  /** Liste déroulante : jusqu'à 10 lignes (titre 24 car., description 72 car.). */
  sendList(to: string, body: string, buttonLabel: string, options: ChoiceOption[]) {
    return this.post({
      to,
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: body.slice(0, 1024) },
        action: {
          button: buttonLabel.slice(0, 20),
          sections: [
            {
              title: "Choix",
              rows: options.slice(0, 10).map((o) => ({
                id: o.id.slice(0, 200),
                title: o.title.slice(0, 24),
                description: o.description?.slice(0, 72),
              })),
            },
          ],
        },
      },
    });
  }

  /** Template approuvé par Meta : seul type de message autorisé hors fenêtre de 24 h. */
  sendTemplate(to: string, templateName: string, languageCode: string, bodyParams: string[] = []) {
    return this.post({
      to,
      type: "template",
      template: {
        name: templateName,
        language: { code: languageCode },
        components: bodyParams.length
          ? [{ type: "body", parameters: bodyParams.map((text) => ({ type: "text", text: text.slice(0, 1000) })) }]
          : [],
      },
    });
  }

  /** Affiche les deux coches bleues chez le client (non bloquant). */
  async markAsRead(messageId: string) {
    try {
      await this.post({ status: "read", message_id: messageId });
    } catch (err) {
      logger.debug({ err }, "markAsRead échoué (ignoré)");
    }
  }

  /** Récupère l'URL temporaire d'un média reçu (photo, audio...). */
  async getMediaUrl(mediaId: string): Promise<string | null> {
    if (env.WHATSAPP_DRY_RUN) return `dry-run://media/${mediaId}`;
    const res = await fetch(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${mediaId}`, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    if (!res.ok) return null;
    const body: any = await res.json();
    return body?.url ?? null;
  }
}
