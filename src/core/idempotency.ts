/**
 * IDEMPOTENCE : Meta peut renvoyer plusieurs fois le même webhook (timeouts, réessais).
 * On "réserve" l'id du message AVANT de le traiter : la clé primaire de
 * processed_messages garantit qu'un seul traitement gagne, même en parallèle.
 */
import { db } from "../db/client";

export interface IdempotencyStore {
  /** true si c'est la première fois qu'on voit ce message (et qu'on doit le traiter) */
  claim(messageId: string, businessId: string): Promise<boolean>;
}

const UNIQUE_VIOLATION = "23505";

export class SupabaseIdempotencyStore implements IdempotencyStore {
  async claim(messageId: string, businessId: string): Promise<boolean> {
    const { error } = await db.from("processed_messages").insert({ wa_message_id: messageId, business_id: businessId });
    if (!error) return true;
    if (error.code === UNIQUE_VIOLATION) return false; // déjà traité
    throw new Error(`[idempotency] ${error.message}`);
  }
}

/** Version mémoire : utilisée dans les tests (et comme premier filtre rapide). */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private seen = new Map<string, number>();
  constructor(private maxSize = 10_000) {}

  async claim(messageId: string, _businessId?: string): Promise<boolean> {
    if (this.seen.has(messageId)) return false;
    this.seen.set(messageId, Date.now());
    if (this.seen.size > this.maxSize) {
      // on oublie le plus ancien (Map garde l'ordre d'insertion)
      this.seen.delete(this.seen.keys().next().value!);
    }
    return true;
  }
}

/** Combine un cache mémoire (rapide) et la base (fiable, partagée entre instances). */
export class LayeredIdempotencyStore implements IdempotencyStore {
  constructor(private fast: IdempotencyStore, private durable: IdempotencyStore) {}
  async claim(messageId: string, businessId: string): Promise<boolean> {
    if (!(await this.fast.claim(messageId, businessId))) return false;
    return this.durable.claim(messageId, businessId);
  }
}

/** Purge des ids de plus de 7 jours (Meta ne renvoie pas au-delà). */
export async function purgeProcessedMessages(days = 7) {
  const limit = new Date(Date.now() - days * 86_400_000).toISOString();
  await db.from("processed_messages").delete().lt("processed_at", limit);
}
