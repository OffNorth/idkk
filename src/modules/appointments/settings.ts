/** Réglages du module, stockés dans businesses.settings.appointments (avec valeurs par défaut). */
import { z } from "zod";
import type { Business } from "../../db/types";

export const AppointmentSettingsSchema = z.object({
  staff: z.array(z.string().min(1)).min(1).default(["default"]), // employés / postes
  slotStepMinutes: z.number().int().min(5).max(120).default(15),
  minNoticeMinutes: z.number().int().min(0).default(60), // délai minimum avant un RDV
  maxDaysAhead: z.number().int().min(1).max(365).default(60),
  cancellationNoticeHours: z.number().int().min(0).default(2), // en dessous : escalade au gérant
  reminderTime: z.string().regex(/^\d{2}:\d{2}$/).default("18:00"), // heure du rappel la veille
  depositPaymentUrl: z.url().optional(), // lien de paiement (Stripe Payment Link, SumUp...)
});

export type AppointmentSettings = z.infer<typeof AppointmentSettingsSchema>;

export function getAppointmentSettings(business: Business): AppointmentSettings {
  const parsed = AppointmentSettingsSchema.safeParse(business.settings?.appointments ?? {});
  return parsed.success ? parsed.data : AppointmentSettingsSchema.parse({});
}

/** Noms des templates WhatsApp à faire valider chez Meta (voir README) */
export const TEMPLATES = {
  reminder: "rappel_rdv", // {{1}} prénom, {{2}} commerce, {{3}} date, {{4}} prestation
};
