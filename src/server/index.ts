/** Point d'entrée : démarre le serveur HTTP et les tâches planifiées. */
import { env } from "../config/env";
import { buildApp } from "./app";
import { startScheduler } from "../reminders/scheduler";
import { logger } from "../utils/logger";

async function main() {
  const app = buildApp();
  await app.listen({ port: env.PORT, host: "0.0.0.0" }); // 0.0.0.0 : obligatoire dans Docker/Railway
  if (env.CRON_ENABLED) startScheduler();
  if (env.WHATSAPP_DRY_RUN) logger.warn("WHATSAPP_DRY_RUN actif : aucun message n'est réellement envoyé");

  // Arrêt propre (Railway envoie SIGTERM lors d'un redéploiement)
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      logger.info({ signal }, "Arrêt du serveur");
      await app.close();
      process.exit(0);
    });
  }
}

main().catch((err) => {
  logger.fatal({ err }, "Impossible de démarrer");
  process.exit(1);
});
