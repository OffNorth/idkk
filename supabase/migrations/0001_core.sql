-- =====================================================================
-- 0001 - Tables communes (cœur multi-tenant)
-- Chaque table métier porte un business_id : c'est la clé du multi-tenant.
-- =====================================================================

-- ---------- Commerces (les clients abonnés) ----------
create table if not exists businesses (
  id                   uuid primary key default gen_random_uuid(),
  name                 text not null,
  sector               text not null,                       -- secteur affiché : beauty, restaurant, garage, fitness, events...
  features             text[] not null default '{}',        -- modules activés : appointments, restaurant, garage, classes, quotes
  phone_number_id      text not null unique,                -- identifiant du numéro WhatsApp chez Meta (sert à router le webhook)
  display_phone        text,                                -- numéro lisible, pour info
  wa_access_token_enc  text,                                -- token Meta CHIFFRÉ (AES-256-GCM). Null = token global de la plateforme
  timezone             text not null default 'Europe/Paris',
  opening_hours        jsonb not null default '{}'::jsonb,  -- {"mon":[["09:00","12:00"],["14:00","19:00"]], ...}
  closed_dates         date[] not null default '{}',        -- jours de fermeture exceptionnelle
  bot_tone             text not null default 'chaleureux, professionnel et concis',
  faq                  text not null default '',            -- texte libre fourni par le gérant
  address              text not null default '',
  manager_phone        text not null,                       -- numéro du gérant (format international sans +)
  plan                 text not null default 'starter' check (plan in ('starter', 'pro', 'premium')),
  status               text not null default 'active' check (status in ('active', 'suspended')),
  data_retention_days  integer not null default 365 check (data_retention_days between 30 and 1095),
  settings             jsonb not null default '{}'::jsonb,  -- réglages propres à chaque module
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

-- ---------- Clients finaux (les personnes qui écrivent sur WhatsApp) ----------
-- RGPD : on ne garde que le strict nécessaire (numéro, prénom/nom, langue).
create table if not exists customers (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references businesses(id) on delete cascade,
  phone           text not null,
  name            text,
  language        text,
  notice_sent_at  timestamptz,                -- date d'envoi du message d'information RGPD
  last_seen_at    timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  unique (business_id, phone)
);
create index if not exists customers_last_seen_idx on customers (business_id, last_seen_at);

-- ---------- Historique court de conversation (1 ligne par client) ----------
create table if not exists conversations (
  id                        uuid primary key default gen_random_uuid(),
  business_id               uuid not null references businesses(id) on delete cascade,
  customer_id               uuid not null unique references customers(id) on delete cascade,
  messages                  jsonb not null default '[]'::jsonb,  -- [{role, text, at}] limité aux N derniers
  last_customer_message_at  timestamptz,                         -- sert à calculer la fenêtre de 24 h
  updated_at                timestamptz not null default now()
);

-- ---------- Escalades vers un humain ----------
create table if not exists handoffs (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references businesses(id) on delete cascade,
  customer_id  uuid not null references customers(id) on delete cascade,
  reason       text not null,
  status       text not null default 'open' check (status in ('open', 'closed')),
  created_at   timestamptz not null default now(),
  closed_at    timestamptz
);
create index if not exists handoffs_open_idx on handoffs (business_id, status);

-- ---------- Idempotence : messages WhatsApp déjà traités ----------
create table if not exists processed_messages (
  wa_message_id  text primary key,
  business_id    uuid references businesses(id) on delete cascade,
  processed_at   timestamptz not null default now()
);
create index if not exists processed_messages_date_idx on processed_messages (processed_at);

-- ---------- Rappels / relances (envoyés par le cron via templates) ----------
create table if not exists reminders (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references businesses(id) on delete cascade,
  customer_id        uuid not null references customers(id) on delete cascade,
  kind               text not null,                  -- ex : appointment_reminder, reservation_reminder
  send_at            timestamptz not null,
  template_name      text not null,
  template_language  text not null default 'fr',
  template_params    jsonb not null default '[]'::jsonb,  -- valeurs des {{1}}, {{2}}...
  related_table      text,
  related_id         uuid,
  status             text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  attempts           integer not null default 0,
  last_error         text,
  sent_at            timestamptz,
  created_at         timestamptz not null default now()
);
create index if not exists reminders_due_idx on reminders (send_at) where status = 'pending';
create index if not exists reminders_related_idx on reminders (related_table, related_id);

-- ---------- Consommation IA mensuelle (quota par plan) ----------
create table if not exists usage_monthly (
  business_id    uuid not null references businesses(id) on delete cascade,
  month          date not null,                      -- 1er jour du mois
  ai_messages    integer not null default 0,   -- les alertes 80 % / 100 % sont déclenchées quand le compteur atteint pile le seuil
  primary key (business_id, month)
);

-- Incrément atomique (évite les courses entre deux messages simultanés)
create or replace function increment_ai_usage(p_business_id uuid, p_month date)
returns integer
language sql
as $$
  insert into usage_monthly (business_id, month, ai_messages)
  values (p_business_id, p_month, 1)
  on conflict (business_id, month)
  do update set ai_messages = usage_monthly.ai_messages + 1
  returning ai_messages;
$$;

-- ---------- updated_at automatique ----------
create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists businesses_updated_at on businesses;
create trigger businesses_updated_at before update on businesses
  for each row execute function set_updated_at();

-- ---------- Row Level Security ----------
-- On active la RLS SANS créer de policy : les clés "anon" et "authenticated"
-- n'ont donc accès à RIEN. Seul le serveur, avec la clé service_role
-- (qui contourne la RLS), peut lire/écrire. C'est volontaire.
alter table businesses         enable row level security;
alter table customers          enable row level security;
alter table conversations      enable row level security;
alter table handoffs           enable row level security;
alter table processed_messages enable row level security;
alter table reminders          enable row level security;
alter table usage_monthly      enable row level security;
