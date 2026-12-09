import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    // Variables minimales pour que la config zod ne bloque pas les tests unitaires
    env: {
      NODE_ENV: "test",
      SUPABASE_URL: "http://localhost:54321",
      SUPABASE_SERVICE_ROLE_KEY: "test",
      ANTHROPIC_API_KEY: "test",
      WHATSAPP_APP_SECRET: "test-secret",
      WHATSAPP_VERIFY_TOKEN: "test-verify",
      ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
      ADMIN_API_KEY: "test-admin-key-1234567890",
      WHATSAPP_DRY_RUN: "true",
      CRON_ENABLED: "false",
      LOG_LEVEL: "fatal",
    },
  },
});
