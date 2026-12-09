/**
 * BOUCLE D'AGENT
 * --------------
 * 1. On envoie à Claude : prompt système + historique + nouveau message + liste des tools.
 * 2. Si Claude demande un tool, on l'exécute côté serveur et on lui renvoie le résultat.
 * 3. On recommence jusqu'à une réponse finale, avec une limite de tours (garde-fou coût/boucle).
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { DateTime } from "luxon";
import { anthropic } from "./client";
import { env } from "../config/env";
import { buildDynamicPrompt, buildStaticPrompt } from "./systemPrompt";
import { commonTools } from "./commonTools";
import { modulesFor } from "../modules/registry";
import { ModuleTool, ToolContext, ToolError } from "../modules/types";
import type { StoredMessage } from "../db/types";
import { logger } from "../utils/logger";

type BetaMessageParam = Anthropic.Beta.BetaMessageParam;
type BetaTool = Anthropic.Beta.BetaTool;

export interface AgentResult {
  text: string;
  choices?: ToolContext["state"]["choices"];
  turns: number;
  /** true si l'agent n'a pas pu conclure (refus, limite de tours...) */
  degraded: boolean;
}

/** Convertit un schéma zod en JSON Schema compris par l'API Claude. */
export function toAnthropicTool(tool: ModuleTool): BetaTool {
  const { $schema, ...schema } = z.toJSONSchema(tool.input, { io: "input" }) as Record<string, unknown>;
  return {
    name: tool.name,
    description: tool.description,
    input_schema: schema as BetaTool["input_schema"],
  };
}

/** Exécute un tool demandé par Claude, en validant ses arguments avec zod. */
async function executeTool(tools: Map<string, ModuleTool>, ctx: ToolContext, block: Anthropic.Beta.BetaToolUseBlock) {
  const tool = tools.get(block.name);
  const result = (content: unknown, isError = false): Anthropic.Beta.BetaToolResultBlockParam => ({
    type: "tool_result",
    tool_use_id: block.id,
    content: typeof content === "string" ? content : JSON.stringify(content),
    is_error: isError,
  });

  if (!tool) return result(`Outil inconnu : ${block.name}`, true);
  const parsed = tool.input.safeParse(block.input);
  if (!parsed.success) return result(`Arguments invalides : ${z.prettifyError(parsed.error)}`, true);

  try {
    return result((await tool.execute(ctx, parsed.data)) ?? { success: true });
  } catch (err) {
    if (err instanceof ToolError) return result(err.message, true);
    // Erreur technique : on ne donne pas le détail à l'IA (ni au client)
    logger.error({ err, tool: block.name, businessId: ctx.business.id }, "Erreur technique dans un tool");
    return result("Erreur technique temporaire. Propose au client de transmettre sa demande au gérant.", true);
  }
}

/** Historique stocké -> messages API (le 1er message doit venir du client). */
function historyToMessages(history: StoredMessage[]): BetaMessageParam[] {
  const msgs = history.map((m) => ({ role: m.role, content: m.text }) as BetaMessageParam);
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  return msgs;
}

export interface RunAgentParams {
  ctx: ToolContext;
  history: StoredMessage[];
  userText: string;
}

export async function runAgent({ ctx, history, userText }: RunAgentParams): Promise<AgentResult> {
  const modules = modulesFor(ctx.business);
  const allTools = [...commonTools, ...modules.flatMap((m) => m.tools)];
  const toolMap = new Map(allTools.map((t) => [t.name, t as ModuleTool]));

  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    // cache_control : tools + partie stable du prompt sont mis en cache (~10x moins cher en relecture)
    { type: "text", text: buildStaticPrompt(ctx.business, modules), cache_control: { type: "ephemeral" } },
    { type: "text", text: buildDynamicPrompt(ctx.business, ctx.customer, ctx.now) },
  ];
  const messages: BetaMessageParam[] = [...historyToMessages(history), { role: "user", content: userText }];

  for (let turn = 1; turn <= env.AI_MAX_TURNS; turn++) {
    const response = await anthropic.beta.messages.create({
      model: env.CLAUDE_MODEL,
      max_tokens: 8000,
      system,
      tools: allTools.map(toAnthropicTool),
      messages,
      // effort "low" : réponses rapides et économiques, suffisant pour de la conversation
      output_config: { effort: env.CLAUDE_EFFORT },
      // Si le modèle refuse pour une raison de sécurité, l'API bascule sur un modèle de secours
      ...(env.CLAUDE_REFUSAL_FALLBACK ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    });

    logger.debug(
      { businessId: ctx.business.id, turn, stop: response.stop_reason, usage: response.usage },
      "Réponse Claude",
    );

    if (response.stop_reason === "tool_use") {
      messages.push({ role: "assistant", content: response.content });
      const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      // Tous les résultats doivent revenir dans UN SEUL message "user"
      const results = await Promise.all(toolUses.map((b) => executeTool(toolMap, ctx, b)));
      messages.push({ role: "user", content: results });
      continue;
    }

    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content });
      continue;
    }

    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

    if (response.stop_reason === "refusal" || (!text && !ctx.state.choices)) {
      return { text: "", turns: turn, degraded: true, choices: ctx.state.choices };
    }
    return { text, choices: ctx.state.choices, turns: turn, degraded: false };
  }

  logger.warn({ businessId: ctx.business.id }, "Limite de tours IA atteinte");
  return { text: "", turns: env.AI_MAX_TURNS, degraded: true, choices: ctx.state.choices };
}

/** Raccourci pour construire un contexte de tool (utile dans les tests et le handler). */
export function makeToolContext(base: Omit<ToolContext, "state" | "now"> & { now?: DateTime }): ToolContext {
  return { ...base, now: base.now ?? DateTime.now(), state: {} };
}
