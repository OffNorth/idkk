/**
 * Aide pour les dates. Toutes les dates sont stockées en UTC en base,
 * et converties dans le fuseau du commerce pour l'affichage et les calculs d'horaires.
 */
import { DateTime } from "luxon";

/** "2026-12-10T14:00" interprété dans le fuseau du commerce -> DateTime (ou null si invalide) */
export function parseLocal(value: string, timezone: string): DateTime | null {
  const dt = DateTime.fromISO(value, { zone: timezone });
  return dt.isValid ? dt : null;
}

/** Affichage lisible : "mercredi 10 décembre à 14:00" */
export function formatHuman(iso: string | Date, timezone: string, locale = "fr"): string {
  const dt = typeof iso === "string" ? DateTime.fromISO(iso) : DateTime.fromJSDate(iso);
  return dt.setZone(timezone).setLocale(locale).toFormat("cccc d LLLL 'à' HH:mm");
}

/** Format local court pour l'IA : "2026-12-10T14:00" */
export function toLocalIso(iso: string | Date, timezone: string): string {
  const dt = typeof iso === "string" ? DateTime.fromISO(iso) : DateTime.fromJSDate(iso);
  return dt.setZone(timezone).toFormat("yyyy-LL-dd'T'HH:mm");
}

/** Premier jour du mois courant (clé du quota mensuel) */
export function currentMonthKey(now = DateTime.utc()): string {
  return now.startOf("month").toISODate()!;
}

export function euros(cents: number): string {
  return (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
}
