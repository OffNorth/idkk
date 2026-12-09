/**
 * Vérifie que la requête vient bien de Meta.
 * Meta signe le corps BRUT de la requête avec le "App Secret" (HMAC SHA-256)
 * et envoie le résultat dans l'en-tête X-Hub-Signature-256 = "sha256=<hex>".
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifySignature(rawBody: string | Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const received = header.slice("sha256=".length);
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(received, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Utilisé par le simulateur local pour signer ses faux webhooks. */
export function signBody(rawBody: string, appSecret: string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody).digest("hex");
}
