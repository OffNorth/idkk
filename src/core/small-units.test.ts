import { describe, expect, it } from "vitest";
import { RateLimiter } from "./rateLimit";
import { evaluateQuota } from "./quota";
import { isDeletionCommand, isHumanCommand } from "./gdpr";
import { sanitizeTemplateParam } from "./notify";
import { runExclusive } from "./keyedQueue";
import { isWithinSessionWindow } from "../whatsapp/window";
import { decrypt, encrypt } from "../utils/crypto";

describe("anti-spam", () => {
  it("bloque au-delà de N messages par minute puis relâche", () => {
    const rl = new RateLimiter(3, 60_000);
    const t = 1_000_000;
    expect([rl.allow("k", t), rl.allow("k", t), rl.allow("k", t), rl.allow("k", t)]).toEqual([true, true, true, false]);
    expect(rl.allow("autre", t)).toBe(true);
    expect(rl.allow("k", t + 61_000)).toBe(true);
  });
});

describe("quota", () => {
  it("alerte exactement au seuil de 80 % et bloque au-delà de la limite", () => {
    expect(evaluateQuota(79, 100)).toMatchObject({ allowed: true, crossed: undefined });
    expect(evaluateQuota(80, 100)).toMatchObject({ allowed: true, crossed: "alert" });
    expect(evaluateQuota(100, 100)).toMatchObject({ allowed: true });
    expect(evaluateQuota(101, 100)).toMatchObject({ allowed: false, crossed: "limit" });
    expect(evaluateQuota(102, 100)).toMatchObject({ allowed: false, crossed: undefined });
  });
});

describe("commandes RGPD", () => {
  it("reconnaît la demande de suppression avec ou sans accents", () => {
    expect(isDeletionCommand("SUPPRIMER MES DONNÉES")).toBe(true);
    expect(isDeletionCommand("supprimer mes donnees")).toBe(true);
    expect(isDeletionCommand("je veux supprimer mes données de rdv")).toBe(false);
    expect(isHumanCommand("Humain")).toBe(true);
  });
});

describe("divers", () => {
  it("nettoie un paramètre de template (pas de retour à la ligne)", () => {
    expect(sanitizeTemplateParam("a\nb\t c")).toBe("a · b ·  c");
  });

  it("fenêtre de 24 h", () => {
    const now = Date.now();
    expect(isWithinSessionWindow(new Date(now - 23 * 3600_000), now)).toBe(true);
    expect(isWithinSessionWindow(new Date(now - 25 * 3600_000), now)).toBe(false);
    expect(isWithinSessionWindow(null, now)).toBe(false);
  });

  it("chiffre et déchiffre un secret", () => {
    const enc = encrypt("EAAG-token-secret");
    expect(enc).not.toContain("EAAG");
    expect(decrypt(enc)).toBe("EAAG-token-secret");
  });

  it("traite les messages d'un même client l'un après l'autre", async () => {
    const order: string[] = [];
    const slow = runExclusive("k", async () => {
      await new Promise((r) => setTimeout(r, 30));
      order.push("1");
    });
    const fast = runExclusive("k", async () => {
      order.push("2");
    });
    await Promise.all([slow, fast]);
    expect(order).toEqual(["1", "2"]);
  });
});
