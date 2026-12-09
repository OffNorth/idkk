/** Message entrant "normalisé" : indépendant du format brut de Meta. */
export interface IncomingMessage {
  waMessageId: string; // identifiant unique Meta (sert à l'idempotence)
  phoneNumberId: string; // numéro du COMMERCE qui a reçu le message -> identifie le tenant
  from: string; // numéro du client (format international sans +)
  profileName?: string;
  timestamp: number; // secondes epoch
  type: "text" | "image" | "audio" | "document" | "interactive" | "unsupported";
  text?: string; // texte, légende de l'image, ou titre du bouton choisi
  mediaId?: string; // image / audio / document
  mimeType?: string;
}

/** Option d'un message interactif (bouton ou ligne de liste) */
export interface ChoiceOption {
  id: string;
  title: string;
  description?: string;
}
