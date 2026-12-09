/**
 * SIMULATEUR de client WhatsApp (en local, sans Meta).
 * Envoie de faux webhooks SIGNÉS au serveur et affiche les réponses du bot.
 *
 * Prérequis : serveur lancé avec WHATSAPP_DRY_RUN=true (npm run dev).
 *   npm run simulate                       -> parle au coiffeur de démo
 *   npm run simulate -- --to 100000000000001 --from 33612345678
 */
import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { randomUUID } from "node:crypto";
import { signBody } from "../src/whatsapp/signature";

function arg(name: string, fallback: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

const BASE = arg("url", `http://localhost:${process.env.PORT ?? 3000}`);
const TO = arg("to", "100000000000001"); // phone_number_id du commerce
const FROM = arg("from", "33699999999"); // numéro du faux client
const SECRET = process.env.WHATSAPP_APP_SECRET ?? "";

async function send(text: string) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{
      id: "SIMULATEUR",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "simu", phone_number_id: TO },
          contacts: [{ wa_id: FROM, profile: { name: "Client Simulé" } }],
          messages: [{ id: `wamid.simu.${randomUUID()}`, from: FROM, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
        },
      }],
    }],
  });
  const res = await fetch(`${BASE}/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signBody(body, SECRET) },
    body,
  });
  if (!res.ok) throw new Error(`Webhook refusé : HTTP ${res.status}`);
}

/** Attend les réponses du bot (boîte d'envoi du mode dry-run). */
async function waitReplies(since: string) {
  const deadline = Date.now() + 90_000;
  let lastCount = 0;
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));
    const items = (await (await fetch(`${BASE}/dev/outbox?since=${encodeURIComponent(since)}`)).json()) as any[];
    const mine = items.filter((m) => m.to === FROM || m.kind === "template");
    for (const m of mine.slice(lastCount)) {
      const label = m.to === FROM ? "🤖 Bot" : `📟 Alerte gérant (${m.to})`;
      console.log(`\n${label} [${m.kind}] :\n${m.preview}\n`);
    }
    if (mine.length !== lastCount) {
      lastCount = mine.length;
      quietSince = Date.now();
    }
    // On rend la main 2,5 s après la dernière réponse reçue
    if (lastCount > 0 && Date.now() - quietSince > 2500) return;
  }
  console.log("(pas de réponse - regardez les logs du serveur)");
}

async function main() {
  if (!SECRET) throw new Error("WHATSAPP_APP_SECRET manquant dans .env");
  console.log(`Simulateur : client ${FROM} -> commerce ${TO}. Tapez vos messages (Ctrl+C pour quitter).`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  while (true) {
    const text = (await rl.question("👤 Vous : ")).trim();
    if (!text) continue;
    const since = new Date().toISOString();
    await send(text);
    await waitReplies(since);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
