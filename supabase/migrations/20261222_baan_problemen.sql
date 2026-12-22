-- ALREADY APPLIED MANUALLY in the Supabase SQL editor. Do not run it again: this file is a record only.
--
-- Court problems reported by captains (from the home app) and changes of the captain of a match.
-- baan_problemen: one open problem per match (partial unique index); baan_probleem_historiek is filled by the
-- trigger log_baan_probleem from gewijzigd_door / gewijzigd_door_rol; captain_wijzigingen records every
-- captain change. All three: RLS on without policies, no rights for anon and authenticated, so only the
-- service role reads and writes them.
-- wijzig_captain does every check and the change in one transaction with the match locked, and returns
-- 'gewijzigd' or the reason it refused. Only the service role may execute it.

begin;

create table public.baan_problemen (
  id uuid primary key default gen_random_uuid(),
  wedstrijd_id uuid not null references public.wedstrijden(id) on delete cascade,
  groep_id uuid not null references public.groepen(id) on delete cascade,
  reden text not null check (reden in ('baan_niet_gevonden', 'geen_captain_meer', 'spelers_reageren_niet')),
  opmerking text check (opmerking is null or char_length(opmerking) <= 300),
  status text not null default 'open' check (status in ('open', 'opgelost')),
  gemeld_door_speler_id uuid references public.spelers(id) on delete set null,
  aantal_meldingen int not null default 1,
  gemeld_op timestamptz not null default now(),
  bijgewerkt_op timestamptz not null default now(),
  laatste_mail_op timestamptz,
  opgelost_op timestamptz,
  gewijzigd_door uuid,                 -- auth user id; set on every write
  gewijzigd_door_rol text check (gewijzigd_door_rol in ('beheerder', 'captain'))
);
-- One open problem per match.
create unique index baan_problemen_een_open on public.baan_problemen (groep_id) where status = 'open';
create index on public.baan_problemen (wedstrijd_id) where status = 'open';

create table public.baan_probleem_historiek (
  id bigint generated always as identity primary key,
  probleem_id uuid not null,           -- no foreign key: kept when the problem is gone
  wedstrijd_id uuid not null references public.wedstrijden(id) on delete cascade,
  groep_id uuid not null,
  actie text not null check (actie in ('gemeld', 'bijgewerkt', 'opgelost', 'heropend')),
  door uuid,
  door_rol text,
  gegevens jsonb not null,
  op timestamptz not null default now()
);
create index on public.baan_probleem_historiek (groep_id, op desc);

create table public.captain_wijzigingen (
  id bigint generated always as identity primary key,
  wedstrijd_id uuid not null references public.wedstrijden(id) on delete cascade,
  groep_id uuid not null,              -- no foreign key, like the reservation history
  oud_speler_id uuid,
  nieuw_speler_id uuid not null,
  door uuid,
  door_rol text not null check (door_rol in ('beheerder', 'captain')),
  op timestamptz not null default now()
);

alter table public.baan_problemen enable row level security;
alter table public.baan_probleem_historiek enable row level security;
alter table public.captain_wijzigingen enable row level security;
revoke all on public.baan_problemen, public.baan_probleem_historiek, public.captain_wijzigingen
  from anon, authenticated;

create function public.log_baan_probleem() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_actie text;
begin
  if tg_op = 'INSERT' then
    v_actie := 'gemeld';
  elsif new.status = 'opgelost' and old.status = 'open' then
    v_actie := 'opgelost';
  elsif new.status = 'open' and old.status = 'opgelost' then
    v_actie := 'heropend';
  else
    v_actie := 'bijgewerkt';
  end if;
  insert into public.baan_probleem_historiek
    (probleem_id, wedstrijd_id, groep_id, actie, door, door_rol, gegevens)
  values (new.id, new.wedstrijd_id, new.groep_id, v_actie,
          new.gewijzigd_door, new.gewijzigd_door_rol, to_jsonb(new));
  return new;
end $$;

create trigger baan_probleem_historiek_trigger
after insert or update on public.baan_problemen
for each row execute function public.log_baan_probleem();

-- Changes the captain after every check, in one transaction with the match locked.
-- Returns 'gewijzigd' or the reason it refused.
create function public.wijzig_captain(p_groep_id uuid, p_nieuw_speler_id uuid, p_door uuid, p_door_rol text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_oud uuid; v_groep_status text; v_ronde_status text;
  v_wedstrijd_status text; v_wedstrijd_id uuid;
begin
  select g.captain_speler_id, g.status, r.status, w.status, w.id
    into v_oud, v_groep_status, v_ronde_status, v_wedstrijd_status, v_wedstrijd_id
  from public.groepen g
  join public.rondes r on r.id = g.ronde_id
  join public.wedstrijden w on w.id = r.wedstrijd_id
  where g.id = p_groep_id
  for update of g;

  if not found then return 'niet_gevonden'; end if;
  if v_wedstrijd_status <> 'Actief' then return 'niet_actief'; end if;
  if v_ronde_status = 'Afgesloten' then return 'ronde_gesloten'; end if;
  if (v_groep_status is not null and v_groep_status <> 'gepland')
     or exists (select 1 from public.sets s
                where s.groep_id = p_groep_id
                  and (s.games_team1 is not null or s.games_team2 is not null)) then
    return 'heeft_uitslag';
  end if;
  if v_oud = p_nieuw_speler_id then return 'zelfde_captain'; end if;
  if not exists (select 1 from public.groep_spelers gs
                 where gs.groep_id = p_groep_id and gs.speler_id = p_nieuw_speler_id
                   and not coalesce(gs.afwezig, false))
     or exists (select 1 from public.groep_spelers gs
                where gs.groep_id = p_groep_id and gs.vervangt_speler_id = p_nieuw_speler_id) then
    return 'geen_speler_in_match';
  end if;

  update public.groepen set captain_speler_id = p_nieuw_speler_id where id = p_groep_id;
  insert into public.captain_wijzigingen
    (wedstrijd_id, groep_id, oud_speler_id, nieuw_speler_id, door, door_rol)
  values (v_wedstrijd_id, p_groep_id, v_oud, p_nieuw_speler_id, p_door, p_door_rol);
  update public.baan_problemen
     set status = 'opgelost', opgelost_op = now(), bijgewerkt_op = now(),
         gewijzigd_door = p_door, gewijzigd_door_rol = p_door_rol
   where groep_id = p_groep_id and status = 'open' and reden = 'geen_captain_meer';
  return 'gewijzigd';
end $$;

revoke execute on function public.wijzig_captain(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.wijzig_captain(uuid, uuid, uuid, text) to service_role;

commit;
