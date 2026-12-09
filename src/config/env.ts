/**
 * Variables d'environnement validées avec zod.
 * Si une variable obligatoire manque, l'application refuse de démarrer
 * avec un message clair (mieux qu'un plantage au milieu d'une conversation).
 */
import "dotenv/config";
import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .default("false")
  .transform((v) => v === "true" || v === "1");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  // Supabase (clé service_role : à garder côté serveur UNIQUEMENT)
  SUPABASE_URL: z.url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

  // Claude
  ANTHROPIC_API_KEY: z.string().min(1),
  CLAUDE_MODEL: z.string().default("claude-opus-5-5"),
  CLAUDE_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("low"),
  AI_MAX_TURNS: z.coerce.number().int().min(1).max(15).default(6),
  CLAUDE_REFUSAL_FALLBACK: bool.default(true), // bascule auto sur un modèle de secours en cas de refus

  // WhatsApp Cloud API (Meta)
  WHATSAPP_API_VERSION: z.string().default("v23.0"),
  WHATSAPP_APP_SECRET: z.string().min(1), // sert à vérifier X-Hub-Signature-256
  WHATSAPP_VERIFY_TOKEN: z.string().min(1), // choisi par vous, saisi chez Meta
  WHATSAPP_DEFAULT_TOKEN: z.string().optional(), // token global (system user) si le commerce n'en a pas
  WHATSAPP_DRY_RUN: bool, // true = n'appelle pas Meta, stocke les envois en mémoire (tests locaux)

  // Sécurité
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, "ENCRYPTION_KEY doit faire 32 octets en base64 (npm run gen:key)"),
  ADMIN_API_KEY: z.string().min(20, "ADMIN_API_KEY : au moins 20 caractères"),

  // Divers
  CRON_ENABLED: bool.default(true),
  CONVERSATION_HISTORY_SIZE: z.coerce.number().int().min(2).max(50).default(12),
  SPAM_MAX_MESSAGES_PER_MINUTE: z.coerce.number().int().default(8),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  // On affiche les champs en erreur (jamais leurs valeurs : ce sont des secrets)
  console.error("❌ Configuration invalide :");
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join(".")} : ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
