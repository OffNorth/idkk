/**
 * Base Postgres EN MÉMOIRE (PGlite) pour tester les vraies migrations SQL
 * sans installer Postgres ni Supabase.
 */
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export async function createTestDb(): Promise<PGlite> {
  const pg = new PGlite({ extensions: { btree_gist } });
  const dir = join(process.cwd(), "supabase", "migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(join(dir, file), "utf8"));
  }
  return pg;
}

/** Crée un commerce + un client de test et renvoie leurs ids. */
export async function seedBasics(pg: PGlite) {
  const b = await pg.query<{ id: string }>(
    `insert into businesses (name, sector, features, phone_number_id, manager_phone)
     values ('Salon Test', 'beauty', '{appointments}', '123456', '33600000000') returning id`,
  );
  const businessId = b.rows[0].id;
  const c = await pg.query<{ id: string }>(
    `insert into customers (business_id, phone, name) values ($1, '33611111111', 'Alice') returning id`,
    [businessId],
  );
  return { businessId, customerId: c.rows[0].id };
}
