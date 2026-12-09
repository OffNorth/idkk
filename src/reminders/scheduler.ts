/**
 * TÂCHES PLANIFIÉES (node-cron)
 *  - toutes les 5 min : envoi des rappels/relances arrivés à échéance (templates WhatsApp)
 *  - chaque nuit : purge RGPD (clients inactifs, ids de messages traités)
 *  - + les tâches déclarées par les modules (ex : relance des devis)
 */
import cron from "node-cron";
import { db } from "../db/client";
import { getBusinessById, listActiveBusinesses } from "../db/businesses";
import { getCustomerById, purgeInactiveCustomers } from "../db/customers";
import { getDueReminders, markReminder } from "../db/reminders";
import type { Business, Reminder } from "../db/types";
import { WhatsAppClient } from "../whatsapp/client";
import { purgeProcessedMessages } from "../core/idempotency";
import { ALL_MODULES } from "../modules/registry";
import { logger } from "../utils/logger";

const MAX_ATTEMPTS = 3;

/** "Réserve" le rappel : seule l'instance qui le passe de pending à sent l'envoie. */
async function claimReminder(id: string): Promise<boolean> {
  const { data } = await db.from("reminders").update({ status: "sent" }).eq("id", id).eq("status", "pending").select("id");
  return (data?.length ?? 0) > 0;
}

async function sendReminder(r: Reminder, business: Business) {
  if (!(await claimReminder(r.id))) return;
  try {
    const customer = await getCustomerById(r.customer_id);
    if (!customer || business.status !== "active") {
      await markReminder(r.id, { status: "cancelled" });
      return;
    }
    const wa = WhatsAppClient.forBusiness(business);
    await wa.sendTemplate(customer.phone, r.template_name, r.template_language, r.template_params);
    await markReminder(r.id, { status: "sent", sent_at: new Date().toISOString(), attempts: r.attempts + 1 });
  } catch (err: any) {
    const attempts = r.attempts + 1;
    await markReminder(r.id, {
      status: attempts >= MAX_ATTEMPTS ? "failed" : "pending",
      attempts,
      last_error: String(err?.message ?? err).slice(0, 500),
    });
    logger.error({ err, reminderId: r.id }, "Échec d'envoi d'un rappel");
  }
}

export async function processDueReminders() {
  const due = await getDueReminders();
  const businesses = new Map<string, Business | null>();
  for (const r of due) {
    if (!businesses.has(r.business_id)) businesses.set(r.business_id, await getBusinessById(r.business_id));
    const business = businesses.get(r.business_id);
    if (!business) continue;
    await sendReminder(r, business);
  }
  if (due.length) logger.info({ count: due.length }, "Rappels traités");
}

export async function runGdprPurge() {
  for (const b of await listActiveBusinesses()) {
    const n = await purgeInactiveCustomers(b.id, b.data_retention_days);
    if (n) logger.info({ businessId: b.id, deleted: n }, "RGPD : clients inactifs supprimés");
  }
  await purgeProcessedMessages();
}

/** Lance une tâche sans jamais laisser une erreur faire tomber le serveur. */
function safe(name: string, fn: () => Promise<void>) {
  return async () => {
    try {
      await fn();
    } catch (err) {
      logger.error({ err, job: name }, "Tâche planifiée en échec");
    }
  };
}

export function startScheduler() {
  cron.schedule("*/5 * * * *", safe("reminders", processDueReminders));
  cron.schedule("30 3 * * *", safe("gdpr-purge", runGdprPurge), { timezone: "Europe/Paris" });
  for (const m of ALL_MODULES) {
    for (const job of m.cronJobs ?? []) cron.schedule(job.schedule, safe(`${m.id}:${job.name}`, job.run));
  }
  logger.info("Tâches planifiées démarrées");
}
