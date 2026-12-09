/** Requêtes sur la table businesses (avec un petit cache mémoire). */
import { db, unwrap } from "./client";
import type { Business } from "./types";

// Cache de 60 s : le webhook est appelé à chaque message, inutile de relire la base à chaque fois.
const cache = new Map<string, { value: Business; expires: number }>();
const TTL_MS = 60_000;

export async function getBusinessByPhoneNumberId(phoneNumberId: string): Promise<Business | null> {
  const hit = cache.get(phoneNumberId);
  if (hit && hit.expires > Date.now()) return hit.value;

  const data = unwrap(
    await db.from("businesses").select("*").eq("phone_number_id", phoneNumberId).maybeSingle(),
    "getBusinessByPhoneNumberId",
  ) as Business | null;
  if (data) cache.set(phoneNumberId, { value: data, expires: Date.now() + TTL_MS });
  return data;
}

export async function getBusinessById(id: string): Promise<Business | null> {
  return unwrap(await db.from("businesses").select("*").eq("id", id).maybeSingle(), "getBusinessById") as Business | null;
}

export async function listActiveBusinesses(): Promise<Business[]> {
  return unwrap(await db.from("businesses").select("*").eq("status", "active"), "listActiveBusinesses") as Business[];
}

export async function insertBusiness(values: Partial<Business>): Promise<Business> {
  return unwrap(await db.from("businesses").insert(values).select("*").single(), "insertBusiness") as Business;
}

export async function updateBusiness(id: string, values: Partial<Business>): Promise<Business> {
  const updated = unwrap(
    await db.from("businesses").update(values).eq("id", id).select("*").single(),
    "updateBusiness",
  ) as Business;
  cache.delete(updated.phone_number_id); // on invalide le cache
  return updated;
}
