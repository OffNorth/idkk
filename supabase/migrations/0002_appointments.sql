-- =====================================================================
-- 0002 - Module "appointments" (coiffeurs, barbiers, instituts, tatoueurs...)
-- =====================================================================

-- btree_gist permet de mélanger "=" et "&&" (chevauchement) dans une contrainte d'exclusion
create extension if not exists btree_gist;

create table if not exists services (
  id                uuid primary key default gen_random_uuid(),
  business_id       uuid not null references businesses(id) on delete cascade,
  name              text not null,
  description       text not null default '',
  duration_minutes  integer not null check (duration_minutes between 5 and 600),
  price_cents       integer not null check (price_cents >= 0),
  price_is_from     boolean not null default false,  -- "à partir de"
  deposit_cents     integer not null default 0 check (deposit_cents >= 0),
  active            boolean not null default true,
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now()
);
create index if not exists services_business_idx on services (business_id) where active;

create table if not exists appointments (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references businesses(id) on delete cascade,
  customer_id   uuid not null references customers(id) on delete cascade,
  service_id    uuid not null references services(id) on delete restrict,
  staff         text not null default 'default',     -- employé / poste (ex : "Julie")
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  status        text not null default 'confirmed'
                check (status in ('confirmed', 'pending_deposit', 'cancelled', 'completed', 'no_show')),
  price_cents   integer not null,                    -- prix figé au moment de la réservation
  deposit_cents integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  cancelled_at  timestamptz,
  check (ends_at > starts_at),

  -- ANTI-CHEVAUCHEMENT garanti par Postgres : pour un même commerce et un même
  -- employé, deux rendez-vous actifs ne peuvent pas se superposer.
  -- '[)' = début inclus, fin exclue -> 10h-11h et 11h-12h sont compatibles.
  constraint appointments_no_overlap exclude using gist (
    business_id with =,
    staff with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  ) where (status in ('confirmed', 'pending_deposit'))
);
create index if not exists appointments_day_idx on appointments (business_id, starts_at);
create index if not exists appointments_customer_idx on appointments (customer_id, starts_at);

drop trigger if exists appointments_updated_at on appointments;
create trigger appointments_updated_at before update on appointments
  for each row execute function set_updated_at();

alter table services     enable row level security;
alter table appointments enable row level security;
