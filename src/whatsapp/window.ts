/**
 * Règle Meta : on peut envoyer un message LIBRE seulement dans les 24 h qui suivent
 * le dernier message du client. Au-delà : uniquement des templates approuvés.
 */
export const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

export function isWithinSessionWindow(lastCustomerMessageAt: string | Date | null | undefined, now = Date.now()): boolean {
  if (!lastCustomerMessageAt) return false;
  const last = new Date(lastCustomerMessageAt).getTime();
  return now - last < SESSION_WINDOW_MS;
}
