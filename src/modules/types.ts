/**
 * CONTRAT D'UN MODULE MÉTIER
 * --------------------------
 * Chaque secteur (rendez-vous, restaurant, garage...) est un module qui fournit :
 *  - un morceau de prompt système (ses règles métier),
 *  - ses tools pour l'IA (schéma zod + fonction d'exécution),
 *  - éventuellement des routes d'admin et des tâches cron.
 * Le cœur ne connaît QUE ce contrat : ajouter un secteur = créer un dossier
 * qui exporte un BotModule, puis l'inscrire dans registry.ts.
 */
import type { FastifyInstance } from "fastify";
import type { DateTime } from "luxon";
import type { z } from "zod";
import type { Business, Customer } from "../db/types";
import type { WhatsAppClient } from "../whatsapp/client";
import type { ChoiceOption, IncomingMessage } from "../whatsapp/types";

/** Contexte passé à chaque tool. Le business et le client viennent du SERVEUR, jamais de l'IA. */
export interface ToolContext {
  business: Business;
  customer: Customer;
  wa: WhatsAppClient;
  now: DateTime;
  incoming?: IncomingMessage; // message en cours (utile pour récupérer une photo)
  /** Effets de bord collectés pendant le tour (ex : boutons à envoyer) */
  state: {
    choices?: { text: string; options: ChoiceOption[] };
    handoffCreated?: boolean;
  };
}

export interface ModuleTool<S extends z.ZodType = z.ZodType> {
  name: string; // snake_case, unique dans tout le projet
  description: string; // lu par l'IA : dire QUAND utiliser l'outil
  input: S; // schéma zod -> converti en JSON Schema pour Claude, et utilisé pour valider
  execute(ctx: ToolContext, input: z.infer<S>): Promise<unknown>;
}

/** Petit helper pour garder l'inférence de type de `input` dans execute(). */
export function defineTool<S extends z.ZodType>(tool: ModuleTool<S>): ModuleTool<S> {
  return tool;
}

/** Erreur "métier" renvoyée à l'IA (elle l'expliquera poliment au client). */
export class ToolError extends Error {}

export interface CronJob {
  name: string;
  schedule: string; // syntaxe cron, ex "*/15 * * * *"
  run(): Promise<void>;
}

export interface BotModule {
  id: string; // valeur à mettre dans businesses.features
  label: string;
  /** Instructions métier ajoutées au prompt système */
  promptSection(business: Business): string;
  tools: ModuleTool<any>[];
  registerAdminRoutes?(app: FastifyInstance): void;
  cronJobs?: CronJob[];
}
