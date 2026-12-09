/** Accès base de données du module rendez-vous. */
import { db, unwrap } from "../../db/client";

export interface Service {
  id: string;
  business_id: string;
  name: string;
  description: string;
  duration_minutes: number;
  price_cents: number;
  price_is_from: boolean;
  deposit_cents: number;
  active: boolean;
  sort_order: number;
}

export interface Appointment {
  id: string;
  business_id: string;
  customer_id: string;
  service_id: string;
  staff: string;
  starts_at: string;
  ends_at: string;
  status: "confirmed" | "pending_deposit" | "cancelled" | "completed" | "no_show";
  price_cents: number;
  deposit_cents: number;
}

export const ACTIVE_STATUSES = ["confirmed", "pending_deposit"] as const;

/** Code Postgres levé par la contrainte d'exclusion (chevauchement) */
export const EXCLUSION_VIOLATION = "23P01";

export async function listServices(businessId: string): Promise<Service[]> {
  return unwrap(
    await db.from("services").select("*").eq("business_id", businessId).eq("active", true).order("sort_order"),
    "listServices",
  ) as Service[];
}

export async function getService(businessId: string, serviceId: string): Promise<Service | null> {
  return unwrap(
    await db.from("services").select("*").eq("business_id", businessId).eq("id", serviceId).eq("active", true).maybeSingle(),
    "getService",
  ) as Service | null;
}

export async function createService(values: Partial<Service> & { business_id: string }): Promise<Service> {
  return unwrap(await db.from("services").insert(values).select("*").single(), "createService") as Service;
}

/** Rendez-vous actifs qui touchent l'intervalle [fromIso, toIso) */
export async function getBusyAppointments(businessId: string, fromIso: string, toIso: string): Promise<Appointment[]> {
  return unwrap(
    await db
      .from("appointments")
      .select("*")
      .eq("business_id", businessId)
      .in("status", ACTIVE_STATUSES as unknown as string[])
      .lt("starts_at", toIso)
      .gt("ends_at", fromIso),
    "getBusyAppointments",
  ) as Appointment[];
}

export async function insertAppointment(values: Omit<Appointment, "id">): Promise<Appointment> {
  return unwrap(await db.from("appointments").insert(values).select("*").single(), "insertAppointment") as Appointment;
}

export async function updateAppointment(id: string, values: Partial<Appointment> & { cancelled_at?: string }): Promise<Appointment> {
  return unwrap(await db.from("appointments").update(values).eq("id", id).select("*").single(), "updateAppointment") as Appointment;
}

export async function getCustomerAppointment(businessId: string, customerId: string, id: string): Promise<Appointment | null> {
  return unwrap(
    await db.from("appointments").select("*").eq("business_id", businessId).eq("customer_id", customerId).eq("id", id).maybeSingle(),
    "getCustomerAppointment",
  ) as Appointment | null;
}

export async function listUpcomingForCustomer(businessId: string, customerId: string): Promise<(Appointment & { services: { name: string } | null })[]> {
  return unwrap(
    await db
      .from("appointments")
      .select("*, services(name)")
      .eq("business_id", businessId)
      .eq("customer_id", customerId)
      .in("status", ACTIVE_STATUSES as unknown as string[])
      .gte("starts_at", new Date().toISOString())
      .order("starts_at")
      .limit(10),
    "listUpcomingForCustomer",
  ) as any;
}

/** Pour l'admin : rendez-vous d'une journée avec nom du client et de la prestation */
export async function listForDay(businessId: string, fromIso: string, toIso: string) {
  return unwrap(
    await db
      .from("appointments")
      .select("id, starts_at, ends_at, staff, status, price_cents, deposit_cents, services(name), customers(name, phone)")
      .eq("business_id", businessId)
      .gte("starts_at", fromIso)
      .lt("starts_at", toIso)
      .order("starts_at"),
    "listForDay",
  );
}
