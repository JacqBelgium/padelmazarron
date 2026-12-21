-- Group chat link (WhatsApp or Telegram invite link) per competition.
-- ALREADY APPLIED MANUALLY in the Supabase SQL editor. This file is only a record; do not run it again.

begin;

alter table public.wedstrijden add column groepschat_link text;

-- Same rule as leesGroepschatLink in src/lib/wedstrijd-instellingen.ts.
alter table public.wedstrijden
  add constraint wedstrijden_groepschat_link_check check (
    groepschat_link is null
    or (
      char_length(groepschat_link) <= 200
      and groepschat_link ~ '^https://(chat\.whatsapp\.com|t\.me)/[A-Za-z0-9_+/?=&%.-]+$'
    )
  );

-- Anonymous visitors keep every existing column, but not groepschat_link. From now on, a new column that a
-- public page reads with the anon key needs its own: grant select (<column>) on public.wedstrijden to anon;
do $$
declare kolommen text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into kolommen
  from information_schema.columns
  where table_schema = 'public' and table_name = 'wedstrijden'
    and column_name <> 'groepschat_link';

  revoke select on public.wedstrijden from anon;
  execute format('grant select (%s) on public.wedstrijden to anon', kolommen);
end $$;

commit;
