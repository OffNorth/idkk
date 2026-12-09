/**
 * Registre des modules disponibles.
 * Pour ajouter un secteur : importer son module et l'ajouter au tableau. C'est tout.
 */
import type { Business } from "../db/types";
import type { BotModule } from "./types";
import { appointmentsModule } from "./appointments";

export const ALL_MODULES: BotModule[] = [appointmentsModule];

export function getModule(id: string): BotModule | undefined {
  return ALL_MODULES.find((m) => m.id === id);
}

/** Modules activés pour un commerce (les ids inconnus sont ignorés). */
export function modulesFor(business: Pick<Business, "features">): BotModule[] {
  return ALL_MODULES.filter((m) => business.features.includes(m.id));
}

export const KNOWN_FEATURES = () => ALL_MODULES.map((m) => m.id);
