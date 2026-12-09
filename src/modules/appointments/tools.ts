/**
 * Tools exposés à l'IA pour la prise de rendez-vous.
 * Règle d'or : TOUTE vérification (horaires, disponibilité, appartenance du RDV
 * au client) est faite ici, côté serveur. L'IA ne fait que demander.
 */
import { z } from "zod";
import { DateTime } from "luxon";
import { defineTool, ToolContext, ToolError } from "../types";
import { euros, formatHuman, toLocalIso } from "../../utils/time";
import { updateCustomer } from "../../db/customers";
import { cancelRemindersFor, createReminder } from "../../db/reminders";
import { computeAvailableSlots, spreadSlots } from "./slots";
import { getAppointmentSettings, TEMPLATES } from "./settings";
import * as repo from "./repository";

const LocalDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  .describe("Date et heure locales au format AAAA-MM-JJTHH:MM, exactement comme renvoyé par find_available_slots");
const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Date au format AAAA-MM-JJ");

// ---------- Fonctions internes ----------

/** Calcule les créneaux d'un jour pour une prestation (optionnellement en ignorant un RDV qu'on déplace). */
async function slotsForDay(ctx: ToolContext, service: repo.Service, date: string, ignoreAppointmentId?: string) {
  const { business, now } = ctx;
  const settings = getAppointmentSettings(business);
  const day = DateTime.fromISO(date, { zone: business.timezone });
  const busy = await repo.getBusyAppointments(
    business.id,
    day.startOf("day").toUTC().toISO()!,
    day.endOf("day").toUTC().toISO()!,
  );
  return computeAvailableSlots({
    date,
    timezone: business.timezone,
    openingHours: business.opening_hours,
    closedDates: business.closed_dates,
    durationMinutes: service.duration_minutes,
    stepMinutes: settings.slotStepMinutes,
    staff: settings.staff,
    busy: busy
      .filter((a) => a.id !== ignoreAppointmentId)
      .map((a) => ({ staff: a.staff, start: a.starts_at, end: a.ends_at })),
    now,
    minNoticeMinutes: settings.minNoticeMinutes,
  });
}

function checkDateRange(ctx: ToolContext, date: string) {
  const settings = getAppointmentSettings(ctx.business);
  const day = DateTime.fromISO(date, { zone: ctx.business.timezone });
  if (!day.isValid) throw new ToolError("Date invalide.");
  if (day < ctx.now.setZone(ctx.business.timezone).startOf("day")) throw new ToolError("Cette date est passée.");
  if (day > ctx.now.plus({ days: settings.maxDaysAhead })) {
    throw new ToolError(`Les réservations sont ouvertes ${settings.maxDaysAhead} jours à l'avance maximum.`);
  }
}

/** Trouve le créneau demandé parmi les créneaux réellement libres (source de vérité unique). */
async function findExactSlot(ctx: ToolContext, service: repo.Service, start: string, ignoreAppointmentId?: string) {
  const date = start.slice(0, 10);
  checkDateRange(ctx, date);
  const slots = await slotsForDay(ctx, service, date, ignoreAppointmentId);
  return slots.find((s) => s.start.toFormat("yyyy-LL-dd'T'HH:mm") === start) ?? null;
}

async function scheduleReminder(ctx: ToolContext, appt: repo.Appointment, service: repo.Service, customerName: string) {
  const { business } = ctx;
  const settings = getAppointmentSettings(business);
  const [h, m] = settings.reminderTime.split(":").map(Number);
  const sendAt = DateTime.fromISO(appt.starts_at).setZone(business.timezone).minus({ days: 1 }).set({ hour: h, minute: m });
  await createReminder({
    business_id: business.id,
    customer_id: ctx.customer.id,
    kind: "appointment_reminder",
    send_at: sendAt.toUTC().toISO()!,
    template_name: TEMPLATES.reminder,
    template_language: "fr",
    // Meta refuse un paramètre vide : on met "client" si le nom est inconnu
    template_params: [customerName || "client", business.name, formatHuman(appt.starts_at, business.timezone), service.name],
    related_table: "appointments",
    related_id: appt.id,
  });
}

function describe(ctx: ToolContext, appt: repo.Appointment, serviceName?: string) {
  return {
    appointment_id: appt.id,
    prestation: serviceName,
    debut: toLocalIso(appt.starts_at, ctx.business.timezone),
    date_lisible: formatHuman(appt.starts_at, ctx.business.timezone),
    avec: appt.staff === "default" ? undefined : appt.staff,
    statut: appt.status,
  };
}

// ---------- Tools ----------

export const listServicesTool = defineTool({
  name: "list_services",
  description: "Liste les prestations du commerce avec durée et prix. À appeler avant de parler d'un prix ou d'une durée.",
  input: z.object({}),
  async execute(ctx) {
    const services = await repo.listServices(ctx.business.id);
    return services.map((s) => ({
      service_id: s.id,
      nom: s.name,
      description: s.description || undefined,
      duree_minutes: s.duration_minutes,
      prix: (s.price_is_from ? "à partir de " : "") + euros(s.price_cents),
      acompte: s.deposit_cents > 0 ? euros(s.deposit_cents) : undefined,
    }));
  },
});

export const findSlotsTool = defineTool({
  name: "find_available_slots",
  description:
    "Cherche les créneaux libres pour une prestation, à partir d'une date, sur 1 à 7 jours. Seuls les créneaux renvoyés ici peuvent être proposés au client.",
  input: z.object({
    service_id: z.guid(),
    date: LocalDate,
    days: z.number().int().min(1).max(7).default(1).describe("Nombre de jours à explorer à partir de date"),
  }),
  async execute(ctx, input) {
    const service = await repo.getService(ctx.business.id, input.service_id);
    if (!service) throw new ToolError("Prestation introuvable. Appelle list_services.");
    checkDateRange(ctx, input.date);

    const result: { date: string; jour: string; creneaux: string[] }[] = [];
    let day = DateTime.fromISO(input.date, { zone: ctx.business.timezone });
    for (let i = 0; i < input.days; i++, day = day.plus({ days: 1 })) {
      const iso = day.toISODate()!;
      const slots = await slotsForDay(ctx, service, iso);
      // On limite à 8 créneaux par jour pour garder un message court
      const shown = spreadSlots(slots, 8).map((s) => s.start.toFormat("yyyy-LL-dd'T'HH:mm"));
      result.push({ date: iso, jour: day.setLocale("fr").toFormat("cccc d LLLL"), creneaux: shown });
    }
    return { prestation: service.name, duree_minutes: service.duration_minutes, disponibilites: result };
  },
});

export const bookAppointmentTool = defineTool({
  name: "book_appointment",
  description:
    "Réserve un rendez-vous. Utiliser UNIQUEMENT après accord explicite du client sur la prestation, le créneau et son nom. Le RDV n'est confirmé que si cet outil renvoie success=true.",
  input: z.object({
    service_id: z.guid(),
    start: LocalDateTime,
    customer_name: z.string().min(2).max(80).describe("Prénom et nom du client"),
    staff: z.string().max(50).optional().describe("Employé souhaité, si le client a une préférence"),
  }),
  async execute(ctx, input) {
    const service = await repo.getService(ctx.business.id, input.service_id);
    if (!service) throw new ToolError("Prestation introuvable.");

    const slot = await findExactSlot(ctx, service, input.start);
    if (!slot) throw new ToolError("Ce créneau n'est pas disponible. Propose d'autres créneaux avec find_available_slots.");
    if (input.staff && !slot.freeStaff.includes(input.staff)) {
      throw new ToolError(`${input.staff} n'est pas disponible sur ce créneau. Disponibles : ${slot.freeStaff.join(", ")}`);
    }
    const staff = input.staff ?? slot.freeStaff[0];

    await updateCustomer(ctx.customer.id, { name: input.customer_name });

    let appt: repo.Appointment;
    try {
      appt = await repo.insertAppointment({
        business_id: ctx.business.id,
        customer_id: ctx.customer.id,
        service_id: service.id,
        staff,
        starts_at: slot.start.toUTC().toISO()!,
        ends_at: slot.end.toUTC().toISO()!,
        status: service.deposit_cents > 0 ? "pending_deposit" : "confirmed",
        price_cents: service.price_cents,
        deposit_cents: service.deposit_cents,
      });
    } catch (err: any) {
      // Deux clients ont pris le même créneau à la même seconde : Postgres a refusé le 2e
      if (err?.code === repo.EXCLUSION_VIOLATION) throw new ToolError("Ce créneau vient d'être pris. Propose un autre créneau.");
      throw err;
    }

    await scheduleReminder(ctx, appt, service, input.customer_name);

    const settings = getAppointmentSettings(ctx.business);
    return {
      success: true,
      ...describe(ctx, appt, service.name),
      prix: euros(service.price_cents),
      acompte:
        service.deposit_cents > 0
          ? {
              montant: euros(service.deposit_cents),
              lien_paiement: settings.depositPaymentUrl ?? null,
              note: "Le RDV est réservé en attente de l'acompte. Le commerce confirmera après paiement.",
            }
          : undefined,
    };
  },
});

export const listMyAppointmentsTool = defineTool({
  name: "list_my_appointments",
  description: "Liste les prochains rendez-vous du client qui écrit (pour annuler, déplacer ou vérifier).",
  input: z.object({}),
  async execute(ctx) {
    const list = await repo.listUpcomingForCustomer(ctx.business.id, ctx.customer.id);
    return list.map((a) => describe(ctx, a, a.services?.name));
  },
});

export const cancelAppointmentTool = defineTool({
  name: "cancel_appointment",
  description: "Annule un rendez-vous du client après qu'il a confirmé vouloir l'annuler.",
  input: z.object({ appointment_id: z.guid() }),
  async execute(ctx, input) {
    const appt = await repo.getCustomerAppointment(ctx.business.id, ctx.customer.id, input.appointment_id);
    if (!appt || !repo.ACTIVE_STATUSES.includes(appt.status as any)) throw new ToolError("Rendez-vous introuvable ou déjà annulé.");

    const settings = getAppointmentSettings(ctx.business);
    const hoursBefore = DateTime.fromISO(appt.starts_at).diff(ctx.now, "hours").hours;
    if (hoursBefore < settings.cancellationNoticeHours) {
      throw new ToolError(
        `Annulation impossible en ligne à moins de ${settings.cancellationNoticeHours} h du rendez-vous : propose d'escalader au gérant.`,
      );
    }
    const updated = await repo.updateAppointment(appt.id, { status: "cancelled", cancelled_at: new Date().toISOString() });
    await cancelRemindersFor("appointments", appt.id);
    return { success: true, ...describe(ctx, updated) };
  },
});

export const rescheduleAppointmentTool = defineTool({
  name: "reschedule_appointment",
  description: "Déplace un rendez-vous du client vers un nouveau créneau libre (vérifié avec find_available_slots) après accord du client.",
  input: z.object({ appointment_id: z.guid(), new_start: LocalDateTime }),
  async execute(ctx, input) {
    const appt = await repo.getCustomerAppointment(ctx.business.id, ctx.customer.id, input.appointment_id);
    if (!appt || !repo.ACTIVE_STATUSES.includes(appt.status as any)) throw new ToolError("Rendez-vous introuvable ou annulé.");
    const service = await repo.getService(ctx.business.id, appt.service_id);
    if (!service) throw new ToolError("La prestation n'existe plus : escalade au gérant.");

    const slot = await findExactSlot(ctx, service, input.new_start, appt.id);
    if (!slot) throw new ToolError("Ce nouveau créneau n'est pas disponible.");
    const staff = slot.freeStaff.includes(appt.staff) ? appt.staff : slot.freeStaff[0];

    let updated: repo.Appointment;
    try {
      updated = await repo.updateAppointment(appt.id, {
        starts_at: slot.start.toUTC().toISO()!,
        ends_at: slot.end.toUTC().toISO()!,
        staff,
      });
    } catch (err: any) {
      if (err?.code === repo.EXCLUSION_VIOLATION) throw new ToolError("Ce créneau vient d'être pris.");
      throw err;
    }
    await cancelRemindersFor("appointments", appt.id);
    await scheduleReminder(ctx, updated, service, ctx.customer.name ?? "");
    return { success: true, ...describe(ctx, updated, service.name) };
  },
});

export const appointmentTools = [
  listServicesTool,
  findSlotsTool,
  bookAppointmentTool,
  listMyAppointmentsTool,
  cancelAppointmentTool,
  rescheduleAppointmentTool,
];
