/**
 * CALCUL DES CRÉNEAUX LIBRES (logique pure, sans base de données -> facile à tester)
 *
 * Principe : pour un jour donné, on parcourt chaque plage d'ouverture par pas de
 * `stepMinutes`. Un créneau est proposé si la prestation tient ENTIÈREMENT dans la
 * plage, s'il respecte le délai de prévenance, et si au moins un employé est libre.
 */
import { DateTime } from "luxon";
import type { DayKey, OpeningHours } from "../../db/types";

export interface Interval {
  start: DateTime;
  end: DateTime;
}

export interface BusyInterval {
  staff: string;
  start: Date | string;
  end: Date | string;
}

export interface SlotParams {
  date: string; // "2026-12-10" dans le fuseau du commerce
  timezone: string;
  openingHours: OpeningHours;
  closedDates: string[];
  durationMinutes: number;
  stepMinutes: number;
  staff: string[];
  busy: BusyInterval[];
  now: DateTime;
  minNoticeMinutes: number;
}

export interface Slot {
  start: DateTime;
  end: DateTime;
  freeStaff: string[];
}

const DAY_KEYS: DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** Deux intervalles [a.start, a.end) et [b.start, b.end) se chevauchent-ils ? (fin exclue) */
export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

const toDt = (v: Date | string) => (typeof v === "string" ? DateTime.fromISO(v) : DateTime.fromJSDate(v));

/** Retourne les employés libres sur [start, end). */
export function freeStaffFor(interval: Interval, staff: string[], busy: BusyInterval[]): string[] {
  return staff.filter(
    (s) => !busy.some((b) => b.staff === s && overlaps(interval, { start: toDt(b.start), end: toDt(b.end) })),
  );
}

/** Plages d'ouverture d'un jour, en DateTime dans le fuseau du commerce. */
export function openingIntervalsFor(date: string, timezone: string, openingHours: OpeningHours, closedDates: string[]): Interval[] {
  const day = DateTime.fromISO(date, { zone: timezone });
  if (!day.isValid || closedDates.includes(date)) return [];
  const key = DAY_KEYS[day.weekday - 1]; // luxon : lundi = 1
  const ranges = openingHours[key] ?? [];
  return ranges.map(([open, close]) => {
    const [oh, om] = open.split(":").map(Number);
    const [ch, cm] = close.split(":").map(Number);
    return {
      start: day.set({ hour: oh, minute: om, second: 0, millisecond: 0 }),
      end: day.set({ hour: ch, minute: cm, second: 0, millisecond: 0 }),
    };
  });
}

export function computeAvailableSlots(p: SlotParams): Slot[] {
  const earliest = p.now.plus({ minutes: p.minNoticeMinutes });
  const slots: Slot[] = [];

  for (const range of openingIntervalsFor(p.date, p.timezone, p.openingHours, p.closedDates)) {
    let start = range.start;
    // La prestation doit se terminer avant la fermeture de la plage
    while (start.plus({ minutes: p.durationMinutes }) <= range.end) {
      const end = start.plus({ minutes: p.durationMinutes });
      if (start >= earliest) {
        const freeStaff = freeStaffFor({ start, end }, p.staff, p.busy);
        if (freeStaff.length > 0) slots.push({ start, end, freeStaff });
      }
      start = start.plus({ minutes: p.stepMinutes });
    }
  }
  return slots;
}

/**
 * Réduit une longue liste de créneaux pour un message WhatsApp lisible :
 * on garde au plus `max` créneaux répartis sur la journée.
 */
export function spreadSlots<T>(slots: T[], max: number): T[] {
  if (slots.length <= max) return slots;
  const step = slots.length / max;
  return Array.from({ length: max }, (_, i) => slots[Math.floor(i * step)]);
}
