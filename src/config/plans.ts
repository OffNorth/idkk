/**
 * Plans d'abonnement : quota de messages traités par l'IA par mois.
 * Ajustez ces chiffres selon vos coûts réels pour garder votre marge.
 */
export const PLANS = {
  starter: { label: "Starter", monthlyAiMessages: 500 },
  pro: { label: "Pro", monthlyAiMessages: 2000 },
  premium: { label: "Premium", monthlyAiMessages: 8000 },
} as const;

export type PlanId = keyof typeof PLANS;

/** Seuil d'alerte envoyé au gérant (80 %) */
export const QUOTA_ALERT_RATIO = 0.8;
