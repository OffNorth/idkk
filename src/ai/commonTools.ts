/** Tools disponibles pour TOUS les commerces, quel que soit le secteur. */
import { z } from "zod";
import { defineTool } from "../modules/types";
import { createHandoff } from "../core/handoff";
import { updateCustomer } from "../db/customers";

export const escalateTool = defineTool({
  name: "escalate_to_human",
  description:
    "Transmet la conversation au gérant, qui recontactera le client. À utiliser pour une réclamation, une demande hors de tes outils, une info manquante, ou si le client veut parler à un humain.",
  input: z.object({
    reason: z.string().min(3).max(300).describe("Résumé court et factuel de la demande, sans donnée de santé"),
  }),
  async execute(ctx, input) {
    const { created } = await createHandoff(ctx.business, ctx.customer, input.reason);
    ctx.state.handoffCreated = true;
    return { success: true, deja_transmis: !created, message: "Le gérant a été prévenu et recontactera le client dès que possible." };
  },
});

export const saveCustomerNameTool = defineTool({
  name: "save_customer_name",
  description: "Enregistre le prénom et nom donnés par le client.",
  input: z.object({ name: z.string().min(2).max(80) }),
  async execute(ctx, input) {
    await updateCustomer(ctx.customer.id, { name: input.name });
    ctx.customer.name = input.name;
    return { success: true };
  },
});

export const offerChoicesTool = defineTool({
  name: "offer_choices",
  description:
    "Envoie ta réponse avec des choix cliquables (2 à 3 = boutons, jusqu'à 10 = liste). Le texte remplace ta réponse finale. Chaque titre : 20 caractères max pour les boutons, 24 pour une liste.",
  input: z.object({
    text: z.string().min(1).max(1000),
    options: z.array(z.object({ title: z.string().min(1).max(24), description: z.string().max(72).optional() })).min(2).max(10),
  }),
  async execute(ctx, input) {
    ctx.state.choices = {
      text: input.text,
      options: input.options.map((o, i) => ({ id: `opt_${i}`, title: o.title, description: o.description })),
    };
    return { success: true, note: "Les choix seront envoyés. Termine ton tour sans répéter le texte." };
  },
});

export const commonTools = [escalateTool, saveCustomerNameTool, offerChoicesTool];
