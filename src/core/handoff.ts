/**
 * ESCALADE HUMAINE : enregistre la demande et prévient le gérant
 * (avec le numéro du client pour qu'il le recontacte directement).
 */
import { db, unwrap } from "../db/client";
import type { Business, Customer } from "../db/types";
import { notifyManager } from "./notify";

const DEDUP_MS = 2 * 60 * 60 * 1000; // pas plus d'une alerte toutes les 2 h pour un même client

export async function createHandoff(business: Business, customer: Customer, reason: string): Promise<{ created: boolean }> {
  const since = new Date(Date.now() - DEDUP_MS).toISOString();
  const recent = unwrap(
    await db.from("handoffs").select("id").eq("customer_id", customer.id).eq("status", "open").gte("created_at", since).limit(1),
    "recentHandoff",
  ) as { id: string }[];
  if (recent.length > 0) return { created: false };

  unwrap(
    await db.from("handoffs").insert({ business_id: business.id, customer_id: customer.id, reason: reason.slice(0, 500) }).select("id"),
    "createHandoff",
  );
  const who = customer.name ? `${customer.name} (+${customer.phone})` : `+${customer.phone}`;
  await notifyManager(business, `${who} a besoin de vous. Motif : ${reason}`);
  return { created: true };
}

export async function closeHandoff(handoffId: string) {
  unwrap(
    await db.from("handoffs").update({ status: "closed", closed_at: new Date().toISOString() }).eq("id", handoffId).select("id"),
    "closeHandoff",
  );
}
