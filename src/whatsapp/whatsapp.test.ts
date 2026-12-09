import { describe, expect, it } from "vitest";
import { parseWebhookPayload } from "./parser";
import { signBody, verifySignature } from "./signature";

export function textPayload(text: string, id = "wamid.TEST1", from = "33611111111", phoneNumberId = "123456") {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA_ID",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "33100000000", phone_number_id: phoneNumberId },
              contacts: [{ wa_id: from, profile: { name: "Alice" } }],
              messages: [{ id, from, timestamp: "1765000000", type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  };
}

describe("parser du webhook", () => {
  it("extrait un message texte avec le phone_number_id du commerce", () => {
    const [msg] = parseWebhookPayload(textPayload("Bonjour"));
    expect(msg).toMatchObject({ waMessageId: "wamid.TEST1", phoneNumberId: "123456", from: "33611111111", type: "text", text: "Bonjour", profileName: "Alice" });
  });

  it("ignore les notifications de statut et les payloads invalides", () => {
    const status = { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1" }, statuses: [{ id: "x" }] } }] }] };
    expect(parseWebhookPayload(status)).toEqual([]);
    expect(parseWebhookPayload({ hello: "world" })).toEqual([]);
  });

  it("convertit un clic sur bouton en texte", () => {
    const p = textPayload("");
    (p.entry[0].changes[0].value.messages[0] as any) = { id: "w2", from: "33611111111", timestamp: "1", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "opt_0", title: "Mardi 10h" } } };
    expect(parseWebhookPayload(p)[0]).toMatchObject({ type: "interactive", text: "Mardi 10h" });
  });

  it("tronque les messages trop longs", () => {
    expect(parseWebhookPayload(textPayload("a".repeat(5000)))[0].text).toHaveLength(1500);
  });
});

describe("signature X-Hub-Signature-256", () => {
  it("accepte une signature valide et refuse une signature falsifiée", () => {
    const body = JSON.stringify(textPayload("Bonjour"));
    const sig = signBody(body, "secret");
    expect(verifySignature(body, sig, "secret")).toBe(true);
    expect(verifySignature(body + " ", sig, "secret")).toBe(false);
    expect(verifySignature(body, sig, "autre-secret")).toBe(false);
    expect(verifySignature(body, undefined, "secret")).toBe(false);
  });
});
