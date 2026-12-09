# Bot WhatsApp pour petits commerces (multi-tenant, multi-secteurs)

Un client écrit sur le numéro WhatsApp d'un commerce ; une IA (Claude) répond selon le secteur du
commerce et agit **uniquement via des outils** (créneaux, réservations…) branchés sur la base de données.

> **État du projet : étape 1 / 5** – cœur + webhook + module **rendez-vous** (testable de bout en bout).
> À venir : restaurant, garage, cours collectifs, devis événementiel.

---

## 1. Architecture en 30 secondes

Parcours d'un message :

1. Le client écrit au numéro du commerce → Meta appelle `POST /webhook` (Fastify).
2. Le serveur vérifie la signature de Meta, répond **200 tout de suite**, puis traite le message en arrière-plan.
3. `core/messageHandler` enchaîne : idempotence → commerce actif ? → anti-spam → RGPD → quota.
4. L'IA (`ai/agent`) répond en appelant des **tools** :
   - tools communs : escalade au gérant, nom du client, boutons de choix ;
   - tools des **modules activés** pour ce commerce (`features`) : `appointments`, puis `restaurant`, etc.
5. Les tools lisent et écrivent dans Supabase ; la réponse est renvoyée au client via l'API WhatsApp.

| Dossier | Rôle |
|---|---|
| `src/server` | Fastify : vérification du webhook (GET), réception (POST), signature `X-Hub-Signature-256` |
| `src/whatsapp` | Envoi (texte, boutons, listes, templates), parsing des messages entrants, fenêtre 24 h |
| `src/ai` | Prompt système dynamique, boucle d'agent avec tools, limite de tours |
| `src/modules/*` | **Un dossier par secteur** : tools, logique métier, routes admin, tests |
| `src/core` | Clients, conversation, escalade, idempotence, quota, RGPD, anti-spam |
| `src/reminders` | Cron : rappels J-1, purge RGPD, tâches des modules |
| `src/admin` | Mini API protégée par clé (`x-admin-key`) |
| `src/db` | Client Supabase + requêtes typées des tables communes |
| `src/config` | Variables d'environnement validées par zod, plans d'abonnement |
| `supabase/migrations` | SQL (une migration pour le cœur, une par module) |
| `scripts` | Seed de démo, simulateur de client WhatsApp |

### Choix techniques (pourquoi ?)

- **Un module = un contrat `BotModule`** (`src/modules/types.ts`) : un bout de prompt + des tools
  (schéma zod) + éventuellement des routes admin et des crons. Le cœur ne connaît que ce contrat.
- **zod partout** : le même schéma sert à décrire le tool à Claude (converti en JSON Schema) **et**
  à valider ce que Claude renvoie. Une entrée invalide ne touche jamais la base.
- **L'IA ne décide de rien toute seule** : `business_id` et `customer_id` viennent du serveur,
  jamais de l'IA. Un client ne peut donc pas agir sur le rendez-vous d'un autre, même par injection de prompt.
- **Anti-chevauchement garanti par Postgres** (contrainte d'exclusion `btree_gist`) : même si deux
  clients réservent à la même seconde, un seul passe.
- **Réponse 200 immédiate** à Meta puis traitement asynchrone, **file par client** (les messages d'un
  même client sont traités dans l'ordre, un par un).
- **Modèle Claude** : `claude-opus-5-5` par défaut, avec `effort: low` (rapide et économique pour du chat)
  et **prompt caching** (la partie fixe du prompt et les tools sont mis en cache ⇒ moins cher).
  Les deux sont modifiables dans `.env` (`CLAUDE_MODEL`, `CLAUDE_EFFORT`).
  Le paramètre `fallbacks: "default"` (beta) bascule automatiquement sur un modèle de secours si le
  modèle refuse une requête ; désactivable avec `CLAUDE_REFUSAL_FALLBACK=false`.
- **Boucle d'agent écrite à la main** (Messages API) plutôt qu'un agent hébergé : vous gardez la main sur
  la limite de tours, les logs, et la validation de chaque appel d'outil.
- **RLS activée sans aucune policy** : seules les requêtes avec la clé `service_role` (le serveur) passent.

---

## 2. Installation locale

Prérequis : Node.js 20+, un compte [Supabase](https://supabase.com) (gratuit), une clé API Claude.

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run gen:key
```
Collez le résultat dans `ENCRYPTION_KEY` (et **ne le changez plus** : il sert à déchiffrer les tokens stockés).

### Base de données

1. Créez un projet Supabase, puis **SQL Editor** → collez et exécutez, **dans l'ordre**, chaque fichier de
   `supabase/migrations/` (`0001_core.sql`, `0002_appointments.sql`, …).
   (Avec la CLI Supabase : `supabase link` puis `supabase db push`.)
2. **Project Settings → API** : copiez l'URL et la clé `service_role` dans `.env`.

### Clé Claude

Sur [console.anthropic.com](https://console.anthropic.com) → *API Keys* → créez une clé → `ANTHROPIC_API_KEY`.

### Lancer en local SANS Meta (recommandé pour commencer)

Avec `WHATSAPP_DRY_RUN=true`, rien n'est envoyé chez Meta : les réponses du bot sont lisibles par le simulateur.

```bash
npm run seed
```

```bash
npm run dev
```

Dans un second terminal :

```bash
npm run simulate
```

Essayez : « Bonjour, c'est combien une coupe homme ? », « Je voudrais un rendez-vous samedi matin »,
« Annule mon rendez-vous », « HUMAIN », « SUPPRIMER MES DONNÉES ».
Les alertes envoyées au gérant s'affichent aussi (📟).

### Tests

```bash
npm test
```

Les tests SQL (anti-chevauchement, idempotence) tournent sur un vrai Postgres **en mémoire** (PGlite) avec
les vraies migrations : aucune installation nécessaire.

---

## 3. Brancher un vrai numéro WhatsApp (Meta)

### 3.1 Créer l'app Meta et le numéro de test

1. Créez un compte sur [developers.facebook.com](https://developers.facebook.com) et un **Meta Business Portfolio**
   (business.facebook.com).
2. *My Apps* → **Create app** → type **Business** → ajoutez le produit **WhatsApp**.
3. *WhatsApp → API Setup* : Meta fournit un **numéro de test** gratuit et un **token temporaire (24 h)**.
   - Notez le **Phone number ID** (pas le numéro lui-même !).
   - Ajoutez votre propre téléphone dans la liste des destinataires autorisés (*To*).
4. *App settings → Basic* : copiez l'**App secret** → `WHATSAPP_APP_SECRET`.
5. Token permanent : *Business Settings → Users → System users* → créez un utilisateur système (admin),
   donnez-lui l'app et le compte WhatsApp, générez un token avec les permissions
   `whatsapp_business_messaging` et `whatsapp_business_management` → `WHATSAPP_DEFAULT_TOKEN`.

### 3.2 Exposer votre serveur local avec ngrok

```bash
npm run dev
```

```bash
ngrok http 3000
```

Dans *WhatsApp → Configuration → Webhook* :
- **Callback URL** : `https://<votre-sous-domaine>.ngrok-free.app/webhook`
- **Verify token** : la valeur de `WHATSAPP_VERIFY_TOKEN`
- Cliquez **Verify and save**, puis **Manage** → abonnez-vous au champ **messages**.

### 3.3 Relier le numéro à un commerce

Le webhook trouve le commerce grâce au `phone_number_id`. Relancez le seed avec votre Phone number ID :

```bash
SEED_HAIRDRESSER_PHONE_NUMBER_ID=<votre_phone_number_id> SEED_MANAGER_PHONE=336XXXXXXXX npm run seed
```

Passez `WHATSAPP_DRY_RUN=false`, redémarrez, et écrivez au numéro de test depuis votre téléphone.

---

## 4. Variables d'environnement

| Variable | Obligatoire | Description |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | ✅ | Accès base (clé service_role = secrète) |
| `ANTHROPIC_API_KEY` | ✅ | Clé API Claude |
| `CLAUDE_MODEL` / `CLAUDE_EFFORT` / `AI_MAX_TURNS` | | Modèle, niveau d'effort (`low` par défaut), nb max d'allers-retours avec les outils |
| `CLAUDE_REFUSAL_FALLBACK` | | Bascule auto vers un modèle de secours en cas de refus (`true`) |
| `WHATSAPP_APP_SECRET` | ✅ | Vérification de la signature des webhooks |
| `WHATSAPP_VERIFY_TOKEN` | ✅ | Vérification initiale du webhook |
| `WHATSAPP_DEFAULT_TOKEN` | en prod | Token system user (si le commerce n'a pas son propre token) |
| `WHATSAPP_DRY_RUN` | | `true` = pas d'envoi réel (simulateur) |
| `ENCRYPTION_KEY` | ✅ | Clé AES-256 (base64, 32 octets) pour chiffrer les tokens en base |
| `ADMIN_API_KEY` | ✅ | Clé de l'API `/admin` |
| `CRON_ENABLED` | | Rappels et purges planifiés |
| `CONVERSATION_HISTORY_SIZE` | | Nb de messages gardés en mémoire de conversation (12) |
| `SPAM_MAX_MESSAGES_PER_MINUTE` | | Anti-spam par client (8) |

L'application **refuse de démarrer** si une variable obligatoire manque ou est mal formée.

---

## 5. Déploiement sur Railway

1. Poussez le dépôt sur GitHub, puis sur [railway.app](https://railway.app) : *New Project → Deploy from GitHub repo*.
   Railway détecte le `Dockerfile`.
2. *Variables* : recopiez votre `.env` avec `NODE_ENV=production` et `WHATSAPP_DRY_RUN=false`.
3. *Settings → Networking → Generate Domain* → mettez `https://<domaine>.up.railway.app/webhook` comme
   Callback URL chez Meta.
4. Gardez **une seule instance** (les crons et l'anti-spam sont en mémoire ; les rappels sont tout de même
   protégés contre le double envoi).

---

## 6. Ajouter un nouveau commerce

Via l'API admin (en-tête `x-admin-key`) :

```bash
curl -X POST https://<domaine>/admin/businesses \
  -H "x-admin-key: $ADMIN_API_KEY" -H "content-type: application/json" \
  -d '{
    "name": "Barber Shop Léo",
    "sector": "beauty",
    "features": ["appointments"],
    "phone_number_id": "123456789012345",
    "manager_phone": "33612345678",
    "address": "3 place Bellecour, Lyon",
    "opening_hours": { "tue": [["09:00","19:00"]], "sat": [["09:00","17:00"]] },
    "faq": "Paiement CB uniquement.",
    "plan": "starter",
    "settings": { "appointments": { "staff": ["Léo"], "minNoticeMinutes": 60 } }
  }'
```

Si le commerce a son propre token Meta, ajoutez `"wa_access_token": "<token>"` : il est chiffré avant
d'être stocké. Sinon, le token global `WHATSAPP_DEFAULT_TOKEN` est utilisé.

Puis ajoutez ses prestations :

```bash
curl -X POST https://<domaine>/admin/businesses/<id>/services \
  -H "x-admin-key: $ADMIN_API_KEY" -H "content-type: application/json" \
  -d '{ "name": "Coupe + barbe", "duration_minutes": 45, "price_cents": 3000 }'
```

Autres routes utiles :

| Méthode | Route | Effet |
|---|---|---|
| GET | `/admin/modules` | Modules disponibles et leurs tools |
| GET | `/admin/businesses` | Liste des commerces |
| PATCH | `/admin/businesses/:id` | Modifier (horaires, FAQ, ton, modules, plan…) |
| POST | `/admin/businesses/:id/status` | `{"status":"suspended"}` ou `"active"` |
| GET | `/admin/businesses/:id/usage` | Consommation IA du mois |
| GET | `/admin/businesses/:id/appointments?date=AAAA-MM-JJ` | Rendez-vous du jour |
| PATCH | `/admin/businesses/:id/appointments/:aid` | `{"status":"confirmed"}` (acompte reçu), `no_show`… |
| GET | `/admin/businesses/:id/handoffs` | Escalades en cours |
| POST | `/admin/handoffs/:hid/close` | Clôturer une escalade |
| DELETE | `/admin/businesses/:id/customers/:phone` | RGPD : effacer un client |

### Réglages du module rendez-vous (`settings.appointments`)

| Clé | Défaut | Rôle |
|---|---|---|
| `staff` | `["default"]` | Employés / postes (un RDV par employé à la fois) |
| `slotStepMinutes` | 15 | Pas entre deux créneaux proposés |
| `minNoticeMinutes` | 60 | Délai minimum avant un RDV |
| `maxDaysAhead` | 60 | Réservation au plus tard J+N |
| `cancellationNoticeHours` | 2 | En dessous : pas d'annulation en ligne, escalade |
| `reminderTime` | `"18:00"` | Heure du rappel la veille |
| `depositPaymentUrl` | – | Lien de paiement de l'acompte (Stripe Payment Link, SumUp…) |

---

## 7. Ajouter un nouveau secteur (sans toucher au cœur)

1. Créez `supabase/migrations/000X_monsecteur.sql` (tables avec `business_id`, index, `enable row level security`).
2. Créez `src/modules/monsecteur/` avec :
   - `tools.ts` : vos tools via `defineTool({ name, description, input: z.object(...), execute })` ;
     lancez `throw new ToolError("...")` pour une erreur métier que l'IA expliquera au client ;
   - `index.ts` : exportez un `BotModule` (`id`, `label`, `promptSection`, `tools`, et si besoin
     `registerAdminRoutes`, `cronJobs`) ;
   - des tests `*.test.ts` pour la logique pure.
3. Ajoutez le module dans le tableau de `src/modules/registry.ts`.
4. Activez-le pour un commerce : `"features": ["monsecteur"]`.

---

## 8. Règles implémentées

| Règle | Où |
|---|---|
| Idempotence (id du message WhatsApp) | `core/idempotency.ts` (cache mémoire + clé primaire en base) |
| Fenêtre 24 h : hors fenêtre, templates uniquement | `whatsapp/window.ts` ; rappels et alertes gérant = templates |
| L'IA n'invente rien | Prompt (règles absolues) + toutes les vérifications faites dans les tools |
| Quota mensuel par plan, alerte à 80 % | `config/plans.ts`, `core/quota.ts` |
| RGPD : info au 1er contact, `SUPPRIMER MES DONNÉES`, conservation configurable | `core/gdpr.ts`, purge nocturne |
| Sécurité : signature, secrets chiffrés, validation zod, anti-spam, anti-injection | `whatsapp/signature.ts`, `utils/crypto.ts`, `core/rateLimit.ts` |
| Résilience : réessais avec backoff, excuse au client + alerte gérant | `utils/retry.ts`, SDK Claude (`maxRetries`), `messageHandler.apologize` |
| Logs JSON sans données personnelles (numéros hachés) | `utils/logger.ts` |
| Multi-langue | Le prompt demande de répondre dans la langue du client |

---

## 9. Templates WhatsApp à créer chez Meta

*WhatsApp Manager → Message templates → Create*. Catégorie **Utility**, langue **French (fr)**.
Les noms doivent correspondre **exactement**. Règles de Meta à respecter :

- le corps ne doit **ni commencer ni finir** par une variable `{{n}}` ;
- les variables sont numérotées dans l'ordre (`{{1}}`, `{{2}}`…) ;
- Meta demande un **exemple** de valeur pour chaque variable (colonne « Exemples » ci-dessous).

Templates utilisés par l'étape 1 :

| Nom | Corps | Exemples |
|---|---|---|
| `alerte_gerant` | `🔔 Message de votre assistant WhatsApp : {{1}}. Merci de recontacter le client si besoin.` | {{1}} = `Alice (+33611111111) a besoin de vous. Motif : réclamation` |
| `rappel_rdv` | `Bonjour {{1}}, petit rappel : vous avez rendez-vous chez {{2}} le {{3}} pour : {{4}}. En cas d'empêchement, répondez à ce message.` | {{1}} = `Alice`, {{2}} = `Salon Belle Mèche`, {{3}} = `mercredi 9 décembre à 14:00`, {{4}} = `Coupe femme` |

Templates des étapes suivantes (leur texte exact sera donné avec chaque module) :
`rappel_reservation` (restaurant), `vehicule_pret` et `devis_pret` (garage), `rappel_cours` et
`place_liberee` (cours), `relance_devis` (garage et devis événementiel).
