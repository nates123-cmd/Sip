-- wine.com MyWine sync (2026-12-03).
--
-- Nate and Amanda share one wine list in Sip, but only Nate has a wine.com
-- account. A job on Nate's Mac (sync/winecom-sync.mjs) drives his signed-in
-- Chrome: it pulls his MyWine bottles (subscription picks + his ratings) into
-- Sip, pushes ratings made in Sip back to wine.com, and copies each bottle's
-- picture, critic scores and tasting notes onto the row.
--
-- Only the sync job (service key) writes the three winecom columns. The app
-- reads them. RLS is unchanged: the existing household wine policy already
-- lets Amanda rate a row Nate owns.

alter table public.sip_tastings
  add column if not exists winecom_id text,
  -- What the sync last saw on BOTH sides, in Sip's 0.5-5 scale. A side that no
  -- longer matches it is the side that changed; that is how a pull is told
  -- apart from a push without trusting either clock.
  add column if not exists winecom_rating numeric,
  -- Picture, critic scores, community average, somm note, winemaker notes.
  -- Shape is owned by the sync job; the app treats every key as optional.
  add column if not exists winecom jsonb,
  -- Stamped by the trigger below on every rating change, from any writer.
  -- Breaks the tie when both sides changed between two runs.
  add column if not exists rating_changed_at timestamptz;

create unique index if not exists sip_tastings_winecom_id_key
  on public.sip_tastings (winecom_id) where winecom_id is not null;

create or replace function public.sip_stamp_rating_change()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.rating is not null and new.rating_changed_at is null then
      new.rating_changed_at := now();
    end if;
  elsif new.rating is distinct from old.rating then
    new.rating_changed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists sip_stamp_rating_change on public.sip_tastings;
create trigger sip_stamp_rating_change
  before insert or update of rating on public.sip_tastings
  for each row execute function public.sip_stamp_rating_change();
