-- ALREADY APPLIED MANUALLY in the Supabase SQL editor. This file is a record only: do not run it again.
-- Compare with what was actually run (especially the two index definitions) if the schema is rebuilt from here.
--
-- Court reservation reminders (part 5b): one row per reminder per match, written only by the cron route
-- /api/cron/baan-herinneringen with the service role. Keyed on numbers (not on groep_id), so a regenerated
-- schedule with new groep ids does not remind the same match again.

create table if not exists public.baan_herinneringen (
  id bigint generated always as identity primary key,
  wedstrijd_id uuid not null references public.wedstrijden(id) on delete cascade,
  ronde_id uuid,
  groep_id uuid,
  ronde_nummer integer not null,
  match_nummer integer not null,
  type text not null check (type in ('captain_4d', 'initiator_2d')),
  ontvanger_rol text check (ontvanger_rol in ('captain', 'initiator', 'beheerder')),
  status text not null default 'bezig' check (status in ('bezig', 'verstuurd', 'mislukt', 'overgeslagen')),
  reden text,
  pogingen integer not null default 1,
  geclaimd_op timestamptz not null default now(),
  verstuurd_op timestamptz,
  constraint baan_herinneringen_uniek unique (wedstrijd_id, ronde_nummer, match_nummer, type)
);

create index if not exists baan_herinneringen_wedstrijd_type_idx on public.baan_herinneringen (wedstrijd_id, type);
create index if not exists baan_herinneringen_groep_idx on public.baan_herinneringen (groep_id);

alter table public.baan_herinneringen enable row level security;
revoke all on public.baan_herinneringen from anon, authenticated;

-- Demo clubs never get reminders.
alter table public.clubs add column if not exists is_demo boolean not null default false;
update public.clubs set is_demo = true where naam = 'Demo Racketcomp';
