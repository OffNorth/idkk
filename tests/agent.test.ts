/** Boucle d'agent avec un faux client Claude : vérifie l'appel des tools et les garde-fous. */
import { describe, expect, it, vi } from "vitest";
import { DateTime } from "luxon";
import { runAgent, toAnthropicTool } from "../src/ai/agent";
import { findSlotsTool } from "../src/modules/appointments/tools";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("../src/ai/client", () => ({ anthropic: { beta: { messages: { create } } } }));
vi.mock("../src/modules/appointments/repository", async (orig) => ({
  ...(await orig<any>()),
  listServices: vi.fn(async () => [
    { id: "s1", name: "Coupe femme", description: "", duration_minutes: 45, price_cents: 3500, price_is_from: false, deposit_cents: 0 },
  ]),
}));


const business: any = {
  id: "b1", name: "Salon", features: ["appointments"], timezone: "Europe/Paris", opening_hours: {}, closed_dates: [],
  bot_tone: "sympa", faq: "", address: "", settings: {},
};
const ctx = () => ({ business, customer: { id: "c1", name: null } as any, wa: {} as any, now: DateTime.now(), state: {} });

const reply = (stop_reason: string, content: any[]) => ({ stop_reason, content, usage: {} });

describe("agent", () => {
  it("convertit un schéma zod en tool Claude", () => {
    const t = toAnthropicTool(findSlotsTool as any);
    expect(t.input_schema.type).toBe("object");
    expect(t.input_schema.required).toEqual(["service_id", "date"]);
    expect((t.input_schema as any).$schema).toBeUndefined();
  });

  it("exécute un tool puis renvoie la réponse finale", async () => {
    create
      .mockResolvedValueOnce(reply("tool_use", [{ type: "tool_use", id: "t1", name: "list_services", input: {} }]))
      .mockResolvedValueOnce(reply("end_turn", [{ type: "text", text: "La coupe femme est à 35,00 €." }]));

    const res = await runAgent({ ctx: ctx(), history: [], userText: "Combien coûte une coupe ?" });
    expect(res).toMatchObject({ text: "La coupe femme est à 35,00 €.", turns: 2, degraded: false });

    // Le résultat du tool a bien été renvoyé à Claude avec les vraies données
    const secondCall = create.mock.calls[1][0];
    const toolResult = secondCall.messages.at(-1).content[0];
    expect(toolResult.type).toBe("tool_result");
    expect(toolResult.content).toContain("35,00");
  });

  it("renvoie une erreur à Claude si les arguments sont invalides (sans planter)", async () => {
    create.mockReset();
    create
      .mockResolvedValueOnce(reply("tool_use", [{ type: "tool_use", id: "t1", name: "find_available_slots", input: { date: "demain" } }]))
      .mockResolvedValueOnce(reply("end_turn", [{ type: "text", text: "Pour quelle prestation ?" }]));
    await runAgent({ ctx: ctx(), history: [], userText: "dispo demain ?" });
    const toolResult = create.mock.calls[1][0].messages.at(-1).content[0];
    expect(toolResult.is_error).toBe(true);
  });

  it("s'arrête à la limite de tours (mode dégradé)", async () => {
    create.mockReset();
    create.mockResolvedValue(reply("tool_use", [{ type: "tool_use", id: "t", name: "list_services", input: {} }]));
    const res = await runAgent({ ctx: ctx(), history: [], userText: "boucle" });
    expect(res.degraded).toBe(true);
    expect(create).toHaveBeenCalledTimes(6);
  });

  it("un refus du modèle passe en mode dégradé", async () => {
    create.mockReset();
    create.mockResolvedValueOnce(reply("refusal", []));
    expect((await runAgent({ ctx: ctx(), history: [], userText: "..." })).degraded).toBe(true);
  });
});
