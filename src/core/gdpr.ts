/**
 * RGPD : message d'information au premier contact + commandes réservées.
 */
import type { Business } from "../db/types";

/** "SUPPRIMER MES DONNÉES", "supprimer mes donnees", "DELETE MY DATA"... */
export function isDeletionCommand(text: string): boolean {
  const t = text.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  return /^(supprimer mes donnees|delete my data)\.?!?$/.test(t);
}

/** "HUMAIN", "conseiller", "human" : parler à une personne sans passer par l'IA */
export function isHumanCommand(text: string): boolean {
  const t = text.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  return /^(humain|conseiller|human|agent)\.?!?$/.test(t);
}

export function privacyNotice(business: Business): string {
  const months = Math.round(business.data_retention_days / 30);
  return (
    `ℹ️ Bonjour ! Vous échangez avec l'assistant automatique de *${business.name}*.\n` +
    `Nous conservons uniquement votre nom, votre numéro et vos réservations, pendant ${months} mois maximum après votre dernier message, ` +
    `pour gérer vos demandes. Aucune donnée n'est revendue.\n` +
    `• Écrivez *HUMAIN* pour parler à une personne\n` +
    `• Écrivez *SUPPRIMER MES DONNÉES* pour tout effacer à tout moment`
  );
}

export const DELETION_CONFIRMATION =
  "✅ Vos données ont été supprimées (nom, numéro, historique et réservations). Si vous nous réécrivez, une nouvelle fiche sera créée.";
