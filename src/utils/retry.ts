/**
 * Réessaie une opération avec un délai qui double à chaque échec (backoff exponentiel)
 * + un peu d'aléatoire (jitter) pour ne pas que tous les appels repartent en même temps.
 */
export interface RetryOptions {
  retries?: number; // nombre de nouvelles tentatives après la première
  baseDelayMs?: number;
  /** Retourne false pour abandonner tout de suite (ex : erreur 400 = inutile de réessayer) */
  shouldRetry?: (err: unknown) => boolean;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { retries = 3, baseDelayMs = 500, shouldRetry = () => true } = opts;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === retries || !shouldRetry(err)) break;
      const delay = baseDelayMs * 2 ** attempt + Math.random() * 200;
      await sleep(delay);
    }
  }
  throw lastError;
}
