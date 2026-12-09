/**
 * Client Supabase côté serveur.
 * On utilise la clé service_role : elle contourne la RLS, donc elle ne doit
 * JAMAIS sortir du serveur (ni front, ni logs, ni dépôt git).
 */
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { env } from "../config/env";

export const db: SupabaseClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Lève une erreur lisible si Supabase renvoie une erreur, sinon retourne les données. */
export function unwrap<T>(res: { data: T | null; error: { message: string; code?: string } | null }, context: string): T {
  if (res.error) {
    const err = new Error(`[db:${context}] ${res.error.message}`) as Error & { code?: string };
    err.code = res.error.code;
    throw err;
  }
  return res.data as T;
}
