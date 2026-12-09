/**
 * MINI API D'ADMINISTRATION (pour vous, le vendeur du service).
 * Toutes les routes sont sous /admin et exigent l'en-tête  x-admin-key: <ADMIN_API_KEY>.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { IANAZone } from "luxon";
import { env } from "../config/env";
import { PLANS } from "../config/plans";
import { db, unwrap } from "../db/client";
import { getBusinessById, insertBusiness, updateBusiness } from "../db/businesses";
import { deleteCustomer, findCustomerByPhone } from "../db/customers";
import type { Business } from "../db/types";
import { closeHandoff } from "../core/handoff";
import { encrypt, safeEqual } from "../utils/crypto";
import { currentMonthKey } from "../utils/time";
import { ALL_MODULES, KNOWN_FEATURES } from "../modules/registry";

const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const OpeningHoursSchema = z
  .object(Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, z.array(z.tuple([Time, Time])).optional()])))
  .strict();
const Phone = z.string().regex(/^\d{8,15}$/, "Numéro international sans + ni espaces (ex : 33612345678)");

const BusinessBody = z.object({
  name: z.string().min(1).max(120),
  sector: z.string().min(1).max(40),
  features: z.array(z.string()).min(1).refine((f) => f.every((x) => KNOWN_FEATURES().includes(x)), "Module inconnu"),
  phone_number_id: z.string().regex(/^\d{5,30}$/),
  display_phone: z.string().max(30).optional(),
  wa_access_token: z.string().min(10).optional(), // en clair dans la requête, chiffré avant stockage
  timezone: z.string().refine((tz) => IANAZone.isValidZone(tz), "Fuseau invalide").default("Europe/Paris"),
  opening_hours: OpeningHoursSchema.default({}),
  closed_dates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).default([]),
  bot_tone: z.string().max(200).optional(),
  faq: z.string().max(8000).default(""),
  address: z.string().max(300).default(""),
  manager_phone: Phone,
  plan: z.enum(Object.keys(PLANS) as [keyof typeof PLANS]).default("starter"),
  data_retention_days: z.number().int().min(30).max(1095).default(365),
  settings: z.record(z.string(), z.unknown()).default({}),
});

/** On ne renvoie jamais le token (même chiffré) dans les réponses. */
function publicBusiness(b: Business) {
  const { wa_access_token_enc, ...rest } = b;
  return { ...rest, has_own_token: Boolean(wa_access_token_enc) };
}

function toDbValues(body: Partial<z.infer<typeof BusinessBody>>): Partial<Business> {
  const { wa_access_token, ...rest } = body;
  return { ...rest, ...(wa_access_token ? { wa_access_token_enc: encrypt(wa_access_token) } : {}) } as Partial<Business>;
}

const IdParams = z.object({ id: z.guid() });

export async function adminRoutes(app: FastifyInstance) {
  // Authentification par clé (comparaison en temps constant)
  app.addHook("onRequest", async (req, reply) => {
    const key = req.headers["x-admin-key"];
    if (typeof key !== "string" || !safeEqual(key, env.ADMIN_API_KEY)) {
      return reply.code(401).send({ error: "Clé d'administration invalide" });
    }
  });

  app.get("/modules", async () => ALL_MODULES.map((m) => ({ id: m.id, label: m.label, tools: m.tools.map((t) => t.name) })));

  app.get("/businesses", async () => {
    const rows = unwrap(await db.from("businesses").select("*").order("created_at"), "listBusinesses") as Business[];
    return rows.map(publicBusiness);
  });

  app.post("/businesses", async (req, reply) => {
    const body = BusinessBody.parse(req.body);
    const created = await insertBusiness(toDbValues(body));
    return reply.code(201).send(publicBusiness(created));
  });

  app.get("/businesses/:id", async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const b = await getBusinessById(id);
    return b ? publicBusiness(b) : reply.code(404).send({ error: "Commerce introuvable" });
  });

  app.patch("/businesses/:id", async (req) => {
    const { id } = IdParams.parse(req.params);
    const body = BusinessBody.partial().parse(req.body);
    return publicBusiness(await updateBusiness(id, toDbValues(body)));
  });

  // Activer / suspendre l'abonnement (un commerce suspendu ne reçoit plus de réponses)
  app.post("/businesses/:id/status", async (req) => {
    const { id } = IdParams.parse(req.params);
    const { status } = z.object({ status: z.enum(["active", "suspended"]) }).parse(req.body);
    return publicBusiness(await updateBusiness(id, { status }));
  });

  app.get("/businesses/:id/usage", async (req) => {
    const { id } = IdParams.parse(req.params);
    const b = await getBusinessById(id);
    const row = unwrap(
      await db.from("usage_monthly").select("ai_messages").eq("business_id", id).eq("month", currentMonthKey()).maybeSingle(),
      "usage",
    ) as { ai_messages: number } | null;
    return { month: currentMonthKey(), used: row?.ai_messages ?? 0, limit: b ? PLANS[b.plan].monthlyAiMessages : null };
  });

  app.get("/businesses/:id/handoffs", async (req) => {
    const { id } = IdParams.parse(req.params);
    return unwrap(
      await db.from("handoffs").select("id, reason, status, created_at, customers(name, phone)").eq("business_id", id).eq("status", "open").order("created_at", { ascending: false }),
      "listHandoffs",
    );
  });

  app.post("/handoffs/:handoffId/close", async (req) => {
    const { handoffId } = z.object({ handoffId: z.guid() }).parse(req.params);
    await closeHandoff(handoffId);
    return { success: true };
  });

  // RGPD : suppression des données d'un client à sa demande (reçue par un autre canal)
  app.delete("/businesses/:id/customers/:phone", async (req, reply) => {
    const { id, phone } = z.object({ id: z.guid(), phone: Phone }).parse(req.params);
    const customer = await findCustomerByPhone(id, phone);
    if (!customer) return reply.code(404).send({ error: "Client introuvable" });
    await deleteCustomer(customer.id);
    return { success: true };
  });

  // Routes propres à chaque module (rendez-vous du jour, prestations...)
  for (const m of ALL_MODULES) m.registerAdminRoutes?.(app);
}
