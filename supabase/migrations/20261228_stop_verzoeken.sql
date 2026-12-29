-- ALREADY APPLIED MANUALLY in the Supabase SQL editor. This file is a record only: do not run it again.
-- Compare with what was actually run (especially the index definitions) if the schema is rebuilt from here.
--
-- A player's request to leave an Actief competition. The home app creates it (and the player can withdraw it while
-- it is open); the Initiator handles or declines it in comp. One open request per player per competition. The
-- reason is only for the Initiator and the club admins in comp: never in a mail and never on a public page.
-- RLS on without policies and no rights for anon and authenticated, so only the service role reads and writes it.

create table public.stop_verzoeken (
  id uuid primary key default gen_random_uuid(),
  wedstrijd_id uuid not null references public.wedstrijden(id) on delete cascade,
  speler_id uuid not null references public.spelers(id) on delete cascade,
  profiel_id uuid,                               -- gebruikers_platform id of the player who asked
  reden text check (reden is null or char_length(reden) <= 300),
  status text not null default 'open' check (status in ('open', 'afgehandeld', 'ingetrokken', 'afgewezen')),
  aangevraagd_op timestamptz not null default now(),
  afgehandeld_op timestamptz,
  afgehandeld_door uuid,                         -- auth user id of the Initiator
  laatste_mail_op timestamptz
);
-- One open request per player per competition.
create unique index stop_verzoeken_een_open on public.stop_verzoeken (wedstrijd_id, speler_id) where status = 'open';
create index on public.stop_verzoeken (wedstrijd_id) where status = 'open';

alter table public.stop_verzoeken enable row level security;
revoke all on public.stop_verzoeken from anon, authenticated;
