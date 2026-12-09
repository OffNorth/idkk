import { db, unwrap } from "./client";
import type { Customer } from "./types";

/** Récupère le client ou le crée au premier message (upsert sur business_id + phone). */
export async function findOrCreateCustomer(businessId: string, phone: string, profileName?: string): Promise<{ customer: Customer; isNew: boolean }> {
  const existing = unwrap(
    await db.from("customers").select("*").eq("business_id", businessId).eq("phone", phone).maybeSingle(),
    "findCustomer",
  ) as Customer | null;

  if (existing) {
    await db.from("customers").update({ last_seen_at: new Date().toISOString() }).eq("id", existing.id);
    return { customer: existing, isNew: false };
  }

  const created = unwrap(
    await db
      .from("customers")
      // Le nom de profil WhatsApp est seulement une proposition : le client peut le corriger
      .upsert({ business_id: businessId, phone, name: profileName?.slice(0, 80) ?? null }, { onConflict: "business_id,phone" })
      .select("*")
      .single(),
    "createCustomer",
  ) as Customer;
  return { customer: created, isNew: true };
}

export async function updateCustomer(id: string, values: Partial<Pick<Customer, "name" | "language" | "notice_sent_at">>) {
  unwrap(await db.from("customers").update(values).eq("id", id).select("id"), "updateCustomer");
}

/** RGPD : supprime le client. Les ON DELETE CASCADE effacent conversations, rendez-vous, rappels... */
export async function deleteCustomer(id: string) {
  unwrap(await db.from("customers").delete().eq("id", id).select("id"), "deleteCustomer");
}

export async function findCustomerByPhone(businessId: string, phone: string): Promise<Customer | null> {
  return unwrap(
    await db.from("customers").select("*").eq("business_id", businessId).eq("phone", phone).maybeSingle(),
    "findCustomerByPhone",
  ) as Customer | null;
}

export async function getCustomerById(id: string): Promise<Customer | null> {
  return unwrap(await db.from("customers").select("*").eq("id", id).maybeSingle(), "getCustomerById") as Customer | null;
}

/** RGPD : supprime les clients inactifs depuis plus de `days` jours. Retourne le nombre supprimé. */
export async function purgeInactiveCustomers(businessId: string, days: number): Promise<number> {
  const limit = new Date(Date.now() - days * 86_400_000).toISOString();
  const rows = unwrap(
    await db.from("customers").delete().eq("business_id", businessId).lt("last_seen_at", limit).select("id"),
    "purgeInactiveCustomers",
  ) as { id: string }[];
  return rows.length;
}
