/**
 * Transforme le JSON envoyé par Meta en liste de IncomingMessage.
 * Doc du format : https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples
 * Validation zod "souple" : on vérifie ce dont on a besoin et on ignore le reste.
 */
import { z } from "zod";
import type { IncomingMessage } from "./types";

const MAX_TEXT_LENGTH = 1500; // anti-abus : on tronque les pavés

const MessageSchema = z.object({
  id: z.string(),
  from: z.string().regex(/^\d{6,20}$/),
  timestamp: z.coerce.number(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  image: z.object({ id: z.string(), mime_type: z.string().optional(), caption: z.string().optional() }).optional(),
  audio: z.object({ id: z.string(), mime_type: z.string().optional() }).optional(),
  document: z.object({ id: z.string(), mime_type: z.string().optional(), caption: z.string().optional() }).optional(),
  button: z.object({ text: z.string() }).optional(), // clic sur un bouton de template
  interactive: z
    .object({
      type: z.string(),
      button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
    })
    .optional(),
});

const PayloadSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            contacts: z.array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string() }).optional() })).optional(),
            messages: z.array(z.unknown()).optional(), // validés un par un plus bas
          }),
        }),
      ),
    }),
  ),
});

export function parseWebhookPayload(body: unknown): IncomingMessage[] {
  const parsed = PayloadSchema.safeParse(body);
  if (!parsed.success) return [];

  const result: IncomingMessage[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      const value = change.value;
      const phoneNumberId = value.metadata?.phone_number_id;
      // Les "statuses" (envoyé, lu...) arrivent aussi ici : on les ignore (pas de messages)
      if (change.field !== "messages" || !phoneNumberId || !value.messages) continue;

      for (const raw of value.messages) {
        const m = MessageSchema.safeParse(raw);
        if (!m.success) continue;
        const msg = m.data;
        const profileName = value.contacts?.find((c) => c.wa_id === msg.from)?.profile?.name;
        const base = { waMessageId: msg.id, phoneNumberId, from: msg.from, profileName, timestamp: msg.timestamp };

        switch (msg.type) {
          case "text":
            result.push({ ...base, type: "text", text: msg.text?.body.slice(0, MAX_TEXT_LENGTH) });
            break;
          case "image":
            result.push({ ...base, type: "image", mediaId: msg.image?.id, mimeType: msg.image?.mime_type, text: msg.image?.caption?.slice(0, MAX_TEXT_LENGTH) });
            break;
          case "document":
            result.push({ ...base, type: "document", mediaId: msg.document?.id, mimeType: msg.document?.mime_type, text: msg.document?.caption?.slice(0, MAX_TEXT_LENGTH) });
            break;
          case "audio":
            result.push({ ...base, type: "audio", mediaId: msg.audio?.id, mimeType: msg.audio?.mime_type });
            break;
          case "interactive": {
            const reply = msg.interactive?.button_reply ?? msg.interactive?.list_reply;
            result.push({ ...base, type: "interactive", text: reply?.title });
            break;
          }
          case "button":
            result.push({ ...base, type: "interactive", text: msg.button?.text });
            break;
          default:
            result.push({ ...base, type: "unsupported" });
        }
      }
    }
  }
  return result;
}
