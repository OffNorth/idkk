/**
 * MODULE "appointments" : prise de rendez-vous (coiffeur, barbier, institut,
 * onglerie, tatoueur, photographe...).
 */
import type { BotModule } from "../types";
import { appointmentTools } from "./tools";
import { registerAppointmentAdminRoutes } from "./admin";
import { getAppointmentSettings } from "./settings";

export const appointmentsModule: BotModule = {
  id: "appointments",
  label: "Prise de rendez-vous",

  promptSection(business) {
    const settings = getAppointmentSettings(business);
    const staff = settings.staff.filter((s) => s !== "default");
    return [
      "## Module rendez-vous",
      "- Pour un prix ou une durée : appelle list_services. Ne cite jamais un tarif de mémoire.",
      "- Pour une disponibilité : appelle find_available_slots et ne propose QUE les créneaux renvoyés (3 à 5 maximum, les plus proches de la demande).",
      "- Avant book_appointment, récapitule (prestation, date, heure, prix) et obtiens un « oui » clair du client, ainsi que son prénom et nom.",
      "- Pour annuler ou déplacer : appelle d'abord list_my_appointments, puis demande confirmation.",
      "- Si un acompte est demandé, donne le lien de paiement renvoyé par l'outil ; s'il n'y en a pas, dis que le commerce le contactera.",
      staff.length ? `- Employés : ${staff.join(", ")}. Ne demande une préférence que si le client en parle.` : "",
      `- Délai minimum de réservation : ${settings.minNoticeMinutes} minutes. Réservations jusqu'à ${settings.maxDaysAhead} jours à l'avance.`,
    ]
      .filter(Boolean)
      .join("\n");
  },

  tools: appointmentTools,
  registerAdminRoutes: registerAppointmentAdminRoutes,
};
