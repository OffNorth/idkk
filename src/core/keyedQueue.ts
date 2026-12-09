/**
 * Traite les messages d'un même client UN PAR UN (dans l'ordre d'arrivée).
 * Sans ça, deux messages rapprochés lanceraient deux IA en parallèle
 * qui pourraient réserver deux fois.
 */
const queues = new Map<string, Promise<unknown>>();

export function runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  queues.set(key, next);
  // Nettoyage quand la file est vide
  next.finally(() => {
    if (queues.get(key) === next) queues.delete(key);
  }).catch(() => undefined);
  return next;
}
