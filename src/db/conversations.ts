import { db, unwrap } from "./client";
import type { Conversation, StoredMessage } from "./types";

export async function getOrCreateConversation(businessId: string, customerId: string): Promise<Conversation> {
  const existing = unwrap(
    await db.from("conversations").select("*").eq("customer_id", customerId).maybeSingle(),
    "getConversation",
  ) as Conversation | null;
  if (existing) return existing;
  return unwrap(
    await db
      .from("conversations")
      .upsert({ business_id: businessId, customer_id: customerId }, { onConflict: "customer_id" })
      .select("*")
      .single(),
    "createConversation",
  ) as Conversation;
}

/** Ajoute des messages et ne garde que les `keep` derniers (historique court). */
export async function appendMessages(conv: Conversation, newMessages: StoredMessage[], keep: number, customerWrote: boolean) {
  const messages = [...conv.messages, ...newMessages].slice(-keep);
  const values: Record<string, unknown> = { messages, updated_at: new Date().toISOString() };
  if (customerWrote) values.last_customer_message_at = new Date().toISOString();
  unwrap(await db.from("conversations").update(values).eq("id", conv.id).select("id"), "appendMessages");
}

/** Pour l'envoi d'un message libre hors IA : sommes-nous dans la fenêtre de 24 h ? */
export async function getLastCustomerMessageAt(customerId: string): Promise<string | null> {
  const row = unwrap(
    await db.from("conversations").select("last_customer_message_at").eq("customer_id", customerId).maybeSingle(),
    "getLastCustomerMessageAt",
  ) as { last_customer_message_at: string | null } | null;
  return row?.last_customer_message_at ?? null;
}
