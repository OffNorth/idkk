/**
 * Anti-chevauchement testé à deux niveaux :
 *  1. la fonction pure overlaps() utilisée pour calculer les créneaux ;
 *  2. la CONTRAINTE SQL d'exclusion (la vraie garantie, même en cas de requêtes simultanées),
 *     sur un Postgres en mémoire avec la vraie migration.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import type { PGlite } from "@electric-sql/pglite";
import { overlaps } from "./slots";
import { createTestDb, seedBasics } from "../../../tests/helpers/pglite";

const dt = (s: string) => DateTime.fromISO(s);

describe("overlaps()", () => {
  it("détecte un chevauchement partiel ou total", () => {
    expect(overlaps({ start: dt("2026-12-10T10:00"), end: dt("2026-12-10T11:00") }, { start: dt("2026-12-10T10:30"), end: dt("2026-12-10T11:30") })).toBe(true);
    expect(overlaps({ start: dt("2026-12-10T10:00"), end: dt("2026-12-10T12:00") }, { start: dt("2026-12-10T10:30"), end: dt("2026-12-10T11:00") })).toBe(true);
  });
  it("considère que des créneaux bout à bout ne se chevauchent pas", () => {
    expect(overlaps({ start: dt("2026-12-10T10:00"), end: dt("2026-12-10T11:00") }, { start: dt("2026-12-10T11:00"), end: dt("2026-12-10T12:00") })).toBe(false);
  });
});

describe("contrainte SQL appointments_no_overlap", () => {
  let pg: PGlite;
  let businessId: string;
  let customerId: string;
  let serviceId: string;

  beforeAll(async () => {
    pg = await createTestDb();
    ({ businessId, customerId } = await seedBasics(pg));
    const s = await pg.query<{ id: string }>(
      `insert into services (business_id, name, duration_minutes, price_cents) values ($1, 'Coupe', 60, 2500) returning id`,
      [businessId],
    );
    serviceId = s.rows[0].id;
  });
  afterAll(async () => pg?.close());

  const insert = (start: string, end: string, staff = "default", status = "confirmed") =>
    pg.query(
      `insert into appointments (business_id, customer_id, service_id, staff, starts_at, ends_at, status, price_cents)
       values ($1, $2, $3, $4, $5, $6, $7, 2500)`,
      [businessId, customerId, serviceId, staff, start, end, status],
    );

  it("accepte un premier rendez-vous", async () => {
    await expect(insert("2026-12-10T10:00:00+01", "2026-12-10T11:00:00+01")).resolves.toBeDefined();
  });

  it("refuse un rendez-vous qui chevauche (code 23P01)", async () => {
    await expect(insert("2026-12-10T10:30:00+01", "2026-12-10T11:30:00+01")).rejects.toMatchObject({ code: "23P01" });
  });

  it("accepte un rendez-vous bout à bout", async () => {
    await expect(insert("2026-12-10T11:00:00+01", "2026-12-10T12:00:00+01")).resolves.toBeDefined();
  });

  it("accepte le même horaire pour un autre employé", async () => {
    await expect(insert("2026-12-10T10:00:00+01", "2026-12-10T11:00:00+01", "Marc")).resolves.toBeDefined();
  });

  it("un rendez-vous annulé ne bloque pas le créneau", async () => {
    await insert("2026-12-11T10:00:00+01", "2026-12-11T11:00:00+01", "default", "cancelled");
    await expect(insert("2026-12-11T10:00:00+01", "2026-12-11T11:00:00+01")).resolves.toBeDefined();
  });
});
