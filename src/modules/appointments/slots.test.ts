import { describe, expect, it } from "vitest";
import { DateTime } from "luxon";
import { computeAvailableSlots, openingIntervalsFor, spreadSlots, SlotParams } from "./slots";

const TZ = "Europe/Paris";
// Mercredi 9 décembre 2026
const DATE = "2026-12-09";

function params(overrides: Partial<SlotParams> = {}): SlotParams {
  return {
    date: DATE,
    timezone: TZ,
    openingHours: { wed: [["09:00", "12:00"], ["14:00", "18:00"]], thu: [["09:00", "12:00"]] },
    closedDates: [],
    durationMinutes: 60,
    stepMinutes: 30,
    staff: ["default"],
    busy: [],
    now: DateTime.fromISO("2026-12-01T10:00", { zone: TZ }),
    minNoticeMinutes: 60,
    ...overrides,
  };
}

const labels = (p: SlotParams) => computeAvailableSlots(p).map((s) => s.start.toFormat("HH:mm"));

describe("calcul des créneaux", () => {
  it("propose des créneaux dont la prestation tient entièrement dans chaque plage", () => {
    expect(labels(params())).toEqual([
      "09:00", "09:30", "10:00", "10:30", "11:00", // 11:30 + 1h dépasserait 12:00
      "14:00", "14:30", "15:00", "15:30", "16:00", "16:30", "17:00",
    ]);
  });

  it("ne propose rien un jour fermé (jour non ouvré ou fermeture exceptionnelle)", () => {
    expect(labels(params({ date: "2026-12-13" }))).toEqual([]); // dimanche
    expect(labels(params({ closedDates: [DATE] }))).toEqual([]);
  });

  it("respecte le délai de prévenance", () => {
    const now = DateTime.fromISO(`${DATE}T14:10`, { zone: TZ });
    expect(labels(params({ now, minNoticeMinutes: 60 }))).toEqual(["15:30", "16:00", "16:30", "17:00"]);
  });

  it("retire les créneaux qui chevauchent un rendez-vous existant", () => {
    const busy = [{ staff: "default", start: `${DATE}T10:00:00+01:00`, end: `${DATE}T11:00:00+01:00` }];
    expect(labels(params({ busy })).slice(0, 4)).toEqual(["09:00", "11:00", "14:00", "14:30"]);
  });

  it("accepte un créneau qui commence pile à la fin d'un autre (fin exclue)", () => {
    const busy = [{ staff: "default", start: `${DATE}T09:00:00+01:00`, end: `${DATE}T10:00:00+01:00` }];
    expect(labels(params({ busy }))[0]).toBe("10:00");
  });

  it("avec plusieurs employés, un créneau reste libre tant qu'un employé est disponible", () => {
    const busy = [{ staff: "Julie", start: `${DATE}T09:00:00+01:00`, end: `${DATE}T12:00:00+01:00` }];
    const slots = computeAvailableSlots(params({ staff: ["Julie", "Marc"], busy }));
    expect(slots[0].start.toFormat("HH:mm")).toBe("09:00");
    expect(slots[0].freeStaff).toEqual(["Marc"]);
  });

  it("gère le passage à l'heure d'été (29 mars 2026)", () => {
    const intervals = openingIntervalsFor("2026-03-29", TZ, { sun: [["09:00", "10:00"]] }, []);
    expect(intervals[0].start.toUTC().toFormat("HH:mm")).toBe("07:00"); // UTC+2 après le changement
  });

  it("spreadSlots limite le nombre de créneaux en les répartissant", () => {
    expect(spreadSlots([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5)).toEqual([1, 3, 5, 7, 9]);
    expect(spreadSlots([1, 2], 5)).toEqual([1, 2]);
  });
});
