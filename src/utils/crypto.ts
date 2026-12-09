/**
 * Chiffrement symétrique AES-256-GCM pour les secrets stockés en base
 * (ex : token WhatsApp d'un commerce).
 * Format stocké : base64(iv) . base64(tag) . base64(contenu chiffré)
 */
import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

function getKey(): Buffer {
  const key = Buffer.from(process.env.ENCRYPTION_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("ENCRYPTION_KEY invalide (32 octets base64 attendus)");
  return key;
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12); // 12 octets = taille recommandée pour GCM
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag(); // garantit que le texte n'a pas été modifié
  return [iv, tag, data].map((b) => b.toString("base64")).join(".");
}

export function decrypt(payload: string): string {
  const [iv, tag, data] = payload.split(".").map((p) => Buffer.from(p, "base64"));
  if (!iv || !tag || !data) throw new Error("Secret chiffré mal formé");
  const decipher = createDecipheriv("aes-256-gcm", getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/** Comparaison en temps constant (évite les attaques par mesure du temps de réponse). */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
