/** Routes d'admin du module rendez-vous (montées sous /admin, protégées par la clé). */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { DateTime } from "luxon";
import { getBusinessById } from "../../db/businesses";
import { cancelRemindersFor } from "../../db/reminders";
import * as repo from "./repository";

const ServiceBody = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).default(""),
  duration_minutes: z.number().int().min(5).max(600),
  price_cents: z.number().int().min(0),
  price_is_from: z.boolean().default(false),
  deposit_cents: z.number().int().min(0).default(0),
  sort_order: z.number().int().default(0),
});

export function registerAppointmentAdminRoutes(app: FastifyInstance) {
  // Rendez-vous d'une journée (aujourd'hui par défaut)
  app.get("/businesses/:id/appointments", async (req, reply) => {
    const { id } = z.object({ id: z.guid() }).parse(req.params);
    const { date } = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
    const business = await getBusinessById(id);
    if (!business) return reply.code(404).send({ error: "Commerce introuvable" });

    const day = date ? DateTime.fromISO(date, { zone: business.timezone }) : DateTime.now().setZone(business.timezone);
    const rows = await repo.listForDay(id, day.startOf("day").toUTC().toISO()!, day.endOf("day").toUTC().toISO()!);
    return { date: day.toISODate(), appointments: rows };
  });

  app.post("/businesses/:id/services", async (req, reply) => {
    const { id } = z.object({ id: z.guid() }).parse(req.params);
    const body = ServiceBody.parse(req.body);
    const service = await repo.createService({ ...body, business_id: id });
    return reply.code(201).send(service);
  });

  // Changer le statut d'un RDV : acompte reçu -> confirmed, absent -> no_show, etc.
  app.patch("/businesses/:id/appointments/:appointmentId", async (req) => {
    const { appointmentId } = z.object({ id: z.guid(), appointmentId: z.guid() }).parse(req.params);
    const { status } = z.object({ status: z.enum(["confirmed", "cancelled", "completed", "no_show"]) }).parse(req.body);
    const updated = await repo.updateAppointment(appointmentId, {
      status,
      ...(status === "cancelled" ? { cancelled_at: new Date().toISOString() } : {}),
    });
    if (status === "cancelled") await cancelRemindersFor("appointments", appointmentId);
    return updated;
  });
}
