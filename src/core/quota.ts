/**
 * QUOTA MENSUEL de messages IA selon le plan du commerce.
 * - à 80 % : alerte au gérant (une seule fois par mois)
 * - à 100 % : l'IA ne répond plus, un message fixe est envoyé et le gérant est prévenu
 */
import { db, unwrap } from "../db/client";
import { PLANS, QUOTA_ALERT_RATIO } from "../config/plans";
import type { Business } from "../db/types";
import { currentMonthKey } from "../utils/time";
import { notifyManager } from "./notify";

export interface QuotaDecision {
  allowed: boolean;
  used: number;
  limit: number;
  /** true quand on vient de franchir un seuil (80 % ou 100 %) */
  crossed?: "alert" | "limit";
}

/** Logique pure (testable) : décide selon le compteur APRÈS incrément. */
export function evaluateQuota(used: number, limit: number): QuotaDecision {
  const alertAt = Math.ceil(limit * QUOTA_ALERT_RATIO);
  if (used > limit) return { allowed: false, used, limit, crossed: used === limit + 1 ? "limit" : undefined };
  return { allowed: true, used, limit, crossed: used === alertAt ? "alert" : undefined };
}

export async function consumeAiQuota(business: Business): Promise<QuotaDecision> {
  const limit = PLANS[business.plan]?.monthlyAiMessages ?? PLANS.starter.monthlyAiMessages;
  const used = unwrap(
    await db.rpc("increment_ai_usage", { p_business_id: business.id, p_month: currentMonthKey() }),
    "increment_ai_usage",
  ) as number;
  const decision = evaluateQuota(used, limit);

  if (decision.crossed === "alert") {
    await notifyManager(business, `Vous avez utilisé ${used}/${limit} messages IA ce mois-ci (80 %). Pensez à passer au plan supérieur.`);
  } else if (decision.crossed === "limit") {
    await notifyManager(business, `Quota mensuel de ${limit} messages IA atteint : l'assistant ne répond plus automatiquement jusqu'au mois prochain.`);
  }
  return decision;
}
