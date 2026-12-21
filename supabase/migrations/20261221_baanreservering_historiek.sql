-- Change history of court reservations: who changed what and when.
-- ALREADY APPLIED MANUALLY in the Supabase SQL editor. This file is only a record; do not run it again.

begin;

-- Who made the last change. Every write to baanreserveringen must set both columns.
alter table public.baanreserveringen
  add column gewijzigd_door uuid,      -- auth user id
  add column gewijzigd_door_rol text
    check (gewijzigd_door_rol in ('beheerder', 'captain'));

create table public.baanreservering_historiek (
  id bigint generated always as identity primary key,
  wedstrijd_id uuid not null references public.wedstrijden(id) on delete cascade,
  groep_id uuid not null,              -- no foreign key: survives a regenerated schedule
  actie text not null check (actie in ('gemaakt', 'gewijzigd', 'geannuleerd')),
  door uuid,
  door_rol text,
  gegevens jsonb not null,             -- the reservation after the change
  op timestamptz not null default now()
);
create index on public.baanreservering_historiek (groep_id, op desc);

-- RLS without policies: only the service role can read the history.
alter table public.baanreservering_historiek enable row level security;
revoke all on public.baanreservering_historiek from anon, authenticated;

create function public.log_baanreservering() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_actie text;
begin
  -- if/else, because old does not exist for an insert.
  if tg_op = 'INSERT' then
    v_actie := 'gemaakt';
  elsif new.status = 'geannuleerd' and old.status <> 'geannuleerd' then
    v_actie := 'geannuleerd';
  else
    v_actie := 'gewijzigd';
  end if;

  insert into public.baanreservering_historiek
    (wedstrijd_id, groep_id, actie, door, door_rol, gegevens)
  select r.wedstrijd_id, new.groep_id, v_actie,
    new.gewijzigd_door, new.gewijzigd_door_rol, to_jsonb(new)
  from public.groepen g join public.rondes r on r.id = g.ronde_id
  where g.id = new.groep_id;
  return new;
end $$;

create trigger baanreservering_historiek_trigger
after insert or update on public.baanreserveringen
for each row execute function public.log_baanreservering();

commit;
