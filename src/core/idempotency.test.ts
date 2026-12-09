import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { IdempotencyStore, LayeredIdempotencyStore, MemoryIdempotencyStore } from "./idempotency";
import { createTestDb } from "../../tests/helpers/pglite";

describe("MemoryIdempotencyStore", () => {
  it("accepte un message la première fois et le refuse ensuite", async () => {
    const store = new MemoryIdempotencyStore();
    expect(await store.claim("wamid.1", "b1")).toBe(true);
    expect(await store.claim("wamid.1", "b1")).toBe(false);
    expect(await store.claim("wamid.2", "b1")).toBe(true);
  });

  it("un seul gagnant si le même message arrive en parallèle", async () => {
    const store = new MemoryIdempotencyStore();
    const results = await Promise.all(Array.from({ length: 10 }, () => store.claim("wamid.x", "b1")));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("oublie les plus anciens au-delà de la taille max", async () => {
    const store = new MemoryIdempotencyStore(2);
    await store.claim("a", "b");
    await store.claim("b", "b");
    await store.claim("c", "b"); // "a" est oublié
    expect(await store.claim("a", "b")).toBe(true);
  });
});

/** Store qui reproduit la logique Supabase (insert + clé primaire) sur PGlite. */
class PgStore implements IdempotencyStore {
  constructor(private pg: PGlite) {}
  async claim(id: string): Promise<boolean> {
    try {
      await this.pg.query(`insert into processed_messages (wa_message_id) values ($1)`, [id]);
      return true;
    } catch (err: any) {
      if (err.code === "23505") return false;
      throw err;
    }
  }
}

describe("idempotence en base (clé primaire processed_messages)", () => {
  let pg: PGlite;
  beforeAll(async () => (pg = await createTestDb()));
  afterAll(async () => pg?.close());

  it("la base refuse un second traitement même si le cache mémoire a été perdu (redémarrage)", async () => {
    const durable = new PgStore(pg);
    const first = new LayeredIdempotencyStore(new MemoryIdempotencyStore(), durable);
    expect(await first.claim("wamid.restart", "b")).toBe(true);

    // Nouveau process = nouveau cache mémoire vide
    const afterRestart = new LayeredIdempotencyStore(new MemoryIdempotencyStore(), durable);
    expect(await afterRestart.claim("wamid.restart", "b")).toBe(false);
  });
});
