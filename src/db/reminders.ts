import { db, unwrap } from "./client";
import type { Reminder } from "./types";

export interface NewReminder {
  business_id: string;
  customer_id: string;
  kind: string;
  send_at: string;
  template_name: string;
  template_language?: string;
  template_params: string[];
  related_table?: string;
  related_id?: string;
}

export async function createReminder(r: NewReminder) {
  // Pas de rappel dans le passé (ex : rendez-vous pris pour dans 3 heures)
  if (new Date(r.send_at).getTime() <= Date.now()) return;
  unwrap(await db.from("reminders").insert(r).select("id"), "createReminder");
}

/** Annule les rappels en attente liés à un objet (ex : un rendez-vous annulé ou déplacé). */
export async function cancelRemindersFor(relatedTable: string, relatedId: string) {
  unwrap(
    await db
      .from("reminders")
      .update({ status: "cancelled" })
      .eq("related_table", relatedTable)
      .eq("related_id", relatedId)
      .eq("status", "pending")
      .select("id"),
    "cancelRemindersFor",
  );
}

export async function getDueReminders(limit = 50): Promise<Reminder[]> {
  return unwrap(
    await db
      .from("reminders")
      .select("*")
      .eq("status", "pending")
      .lte("send_at", new Date().toISOString())
      .order("send_at")
      .limit(limit),
    "getDueReminders",
  ) as Reminder[];
}

export async function markReminder(id: string, values: Partial<Pick<Reminder, "status" | "attempts">> & { last_error?: string; sent_at?: string }) {
  unwrap(await db.from("reminders").update(values).eq("id", id).select("id"), "markReminder");
}
