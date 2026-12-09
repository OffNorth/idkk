/**
 * Test de bout en bout du webhook (sans réseau) :
 * la base, le quota et l'IA sont simulés ; WhatsApp est en mode dry-run.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signBody } from "../src/whatsapp/signature";
import { textPayload } from "../src/whatsapp/whatsapp.test";
import { buildApp } from "../src/server/app";
import { MESSAGES, setIdempotencyStore } from "../src/core/messageHandler";
import { MemoryIdempotencyStore } from "../src/core/idempotency";
import { dryRunOutbox } from "../src/whatsapp/client";
import { runAgent } from "../src/ai/agent";
import { deleteCustomer } from "../src/db/customers";

const { business } = vi.hoisted(() => ({ business: {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Salon Test",
  sector: "beauty",
  features: ["appointments"],
  phone_number_id: "123456",
  wa_access_token_enc: null,
  timezone: "Europe/Paris",
  opening_hours: {},
  closed_dates: [],
  bot_tone: "sympa",
  faq: "",
  address: "",
  manager_phone: "33600000000",
  plan: "starter",
  status: "active",
  data_retention_days: 365,
  settings: {},
} }));

vi.mock("../src/db/businesses", () => ({ getBusinessByPhoneNumberId: vi.fn(async (id: string) => (id === "123456" ? business : null)) }));
vi.mock("../src/db/customers", () => ({
  findOrCreateCustomer: vi.fn(async () => ({ customer: { id: "c1", phone: "33611111111", name: null, notice_sent_at: "2026-01-01" }, isNew: false })),
  updateCustomer: vi.fn(),
  deleteCustomer: vi.fn(),
}));
vi.mock("../src/db/conversations", () => ({
  getOrCreateConversation: vi.fn(async () => ({ id: "conv1", messages: [] })),
  appendMessages: vi.fn(),
}));
vi.mock("../src/core/quota", () => ({ consumeAiQuota: vi.fn(async () => ({ allowed: true, used: 1, limit: 500 })) }));
vi.mock("../src/core/handoff", () => ({ createHandoff: vi.fn(async () => ({ created: true })) }));
vi.mock("../src/ai/agent", () => ({
  makeToolContext: (base: any) => ({ ...base, state: {} }),
  runAgent: vi.fn(async () => ({ text: "Bonjour ! Comment puis-je vous aider ?", turns: 1, degraded: false })),
}));


const SECRET = "test-secret";
const app = buildApp();
const flush = () => new Promise((r) => setTimeout(r, 50));

async function post(payload: unknown, signature?: string) {
  const body = JSON.stringify(payload);
  return app.inject({
    method: "POST",
    url: "/webhook",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature ?? signBody(body, SECRET) },
    payload: body,
  });
}

beforeEach(() => {
  setIdempotencyStore(new MemoryIdempotencyStore());
  dryRunOutbox.length = 0;
  vi.mocked(runAgent).mockClear();
});

describe("webhook WhatsApp", () => {
  it("vérification GET : renvoie le challenge si le verify token est bon", async () => {
    const ok = await app.inject({ url: "/webhook?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=42" });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe("42");
    const ko = await app.inject({ url: "/webhook?hub.mode=subscribe&hub.verify_token=faux&hub.challenge=42" });
    expect(ko.statusCode).toBe(403);
  });

  it("refuse une signature invalide", async () => {
    const res = await post(textPayload("Bonjour"), "sha256=deadbeef");
    expect(res.statusCode).toBe(401);
  });

  it("répond 200 puis envoie la réponse de l'IA", async () => {
    const res = await post(textPayload("Bonjour", "wamid.A"));
    expect(res.statusCode).toBe(200);
    await flush();
    expect(runAgent).toHaveBeenCalledTimes(1);
    expect(dryRunOutbox.map((m) => m.preview)).toContain("Bonjour ! Comment puis-je vous aider ?");
  });

  it("IDEMPOTENCE : un webhook reçu deux fois n'est traité qu'une fois", async () => {
    await post(textPayload("Bonjour", "wamid.DOUBLON"));
    await post(textPayload("Bonjour", "wamid.DOUBLON"));
    await flush();
    expect(runAgent).toHaveBeenCalledTimes(1);
    expect(dryRunOutbox.filter((m) => m.kind === "text")).toHaveLength(1);
  });

  it("ignore un phone_number_id inconnu", async () => {
    await post(textPayload("Bonjour", "wamid.B", "33611111111", "999"));
    await flush();
    expect(runAgent).not.toHaveBeenCalled();
  });

  it("si l'IA plante : message d'excuse au client + alerte au gérant", async () => {
    vi.mocked(runAgent).mockRejectedValueOnce(new Error("API indisponible"));
    await post(textPayload("Bonjour", "wamid.C"));
    await flush();
    const previews = dryRunOutbox.map((m) => m.preview);
    expect(previews).toContain(MESSAGES.apology);
    expect(dryRunOutbox.some((m) => m.kind === "template" && m.to === "33600000000")).toBe(true);
  });

  it("RGPD : SUPPRIMER MES DONNÉES efface le client sans appeler l'IA", async () => {
    await post(textPayload("SUPPRIMER MES DONNÉES", "wamid.D"));
    await flush();
    expect(deleteCustomer).toHaveBeenCalledWith("c1");
    expect(runAgent).not.toHaveBeenCalled();
  });
});
