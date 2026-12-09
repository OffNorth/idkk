/**
 * Logger structuré (JSON) basé sur pino.
 * RGPD : on ne logge JAMAIS un numéro ou un texte de client en clair.
 * Utilisez maskPhone() pour identifier un client dans les logs.
 */
import pino from "pino";
import { createHash } from "node:crypto";

const level = process.env.LOG_LEVEL ?? "info";
const pretty = process.env.NODE_ENV === "development";

export const logger = pino({
  level,
  // Filet de sécurité : si un champ sensible est loggé par erreur, il est masqué
  redact: {
    paths: ["phone", "*.phone", "text", "*.text", "token", "*.token", "access_token", "authorization", "*.authorization"],
    censor: "[masqué]",
  },
  transport: pretty ? { target: "pino-pretty", options: { translateTime: "HH:MM:ss" } } : undefined,
});

/** Empreinte courte et stable d'un numéro : permet de suivre un client dans les logs sans l'identifier. */
export function maskPhone(phone: string): string {
  return "c_" + createHash("sha256").update(phone).digest("hex").slice(0, 10);
}
