/**
 * Anti-spam simple : au plus `max` messages par `windowMs` et par clé
 * (clé = commerce + numéro du client). Stockage en mémoire : suffisant
 * pour une instance. Avec plusieurs instances, passer sur Redis.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs = 60_000) {}

  /** true si le message est autorisé */
  allow(key: string, now = Date.now()): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}
