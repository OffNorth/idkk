/** Client Anthropic unique pour toute l'application. */
import Anthropic from "@anthropic-ai/sdk";
import { env } from "../config/env";

export const anthropic = new Anthropic({
  apiKey: env.ANTHROPIC_API_KEY,
  maxRetries: 3, // le SDK réessaie déjà tout seul (429, 5xx, coupures) avec backoff
  timeout: 60_000, // 60 s max par appel : un client WhatsApp n'attend pas plus
});
