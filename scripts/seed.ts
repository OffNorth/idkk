/**
 * SEED : crée des commerces de démonstration (un par secteur, au fil des étapes).
 * Relançable sans risque : chaque démo est supprimée puis recréée (via son phone_number_id).
 *
 *   npm run seed
 *
 * Les phone_number_id de démo sont fictifs : pour tester avec le simulateur local.
 * Pour tester avec un vrai téléphone, remplacez celui du commerce voulu par
 * le phone_number_id de votre numéro de test Meta (voir README).
 */
import { db, unwrap } from "../src/db/client";
import { logger } from "../src/utils/logger";

const MANAGER = process.env.SEED_MANAGER_PHONE ?? "33600000000"; // votre numéro pour recevoir les alertes

const WEEK_9_19 = {
  tue: [["09:00", "12:30"], ["13:30", "19:00"]],
  wed: [["09:00", "12:30"], ["13:30", "19:00"]],
  thu: [["09:00", "12:30"], ["13:30", "19:00"]],
  fri: [["09:00", "12:30"], ["13:30", "19:00"]],
  sat: [["09:00", "17:00"]],
};

async function recreateBusiness(values: Record<string, unknown>) {
  await db.from("businesses").delete().eq("phone_number_id", values.phone_number_id as string);
  return unwrap(await db.from("businesses").insert(values).select("id, name").single(), "seed") as { id: string; name: string };
}

async function seedHairdresser() {
  const b = await recreateBusiness({
    name: "Salon Belle Mèche (démo)",
    sector: "beauty",
    features: ["appointments"],
    phone_number_id: process.env.SEED_HAIRDRESSER_PHONE_NUMBER_ID ?? "100000000000001",
    display_phone: "+33 1 00 00 00 01",
    address: "12 rue des Lilas, 69003 Lyon",
    opening_hours: WEEK_9_19,
    closed_dates: ["2026-12-25", "2027-01-01"],
    bot_tone: "chaleureux, souriant, tutoiement interdit, emojis avec modération",
    faq: [
      "Paiement : CB, espèces. Pas de chèques.",
      "Parking gratuit dans la cour.",
      "Retard de plus de 15 minutes : le rendez-vous peut être raccourci ou reporté.",
      "Produits utilisés : gamme bio Kevin Murphy.",
    ].join("\n"),
    manager_phone: MANAGER,
    plan: "pro",
    settings: {
      appointments: {
        staff: ["Julie", "Karim"],
        slotStepMinutes: 15,
        minNoticeMinutes: 120,
        cancellationNoticeHours: 24,
        depositPaymentUrl: "https://buy.stripe.com/test_demo",
      },
    },
  });

  unwrap(
    await db.from("services").insert(
      [
        { name: "Coupe femme", duration_minutes: 45, price_cents: 3800 },
        { name: "Coupe homme", duration_minutes: 30, price_cents: 2400 },
        { name: "Coupe enfant (-12 ans)", duration_minutes: 20, price_cents: 1500 },
        { name: "Couleur + coupe", duration_minutes: 120, price_cents: 8500, price_is_from: true, deposit_cents: 2000 },
        { name: "Brushing", duration_minutes: 30, price_cents: 2500 },
        { name: "Barbe", duration_minutes: 20, price_cents: 1500 },
      ].map((s, i) => ({ ...s, business_id: b.id, sort_order: i })),
    ).select("id"),
    "seedServices",
  );
  return b;
}

async function main() {
  const created = [await seedHairdresser()];
  for (const b of created) logger.info({ id: b.id }, `✅ ${b.name}`);
}

main().catch((err) => {
  logger.error({ err }, "Seed en échec");
  process.exit(1);
});
