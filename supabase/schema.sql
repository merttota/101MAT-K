-- ============================================================================
-- 101MAT-K Score Sheet — Supabase Schema, PIN RLS & Realtime Setup
-- ============================================================================
-- Run this entire script ONCE in Supabase SQL Editor (Dashboard -> SQL Editor).
-- It is idempotent and safe to re-run if needed.
--
-- IMPORTANT: Before clicking RUN, change '1234' below to your own secret
-- Table PIN (digits or text). Share it only with friends who enter scores.
-- ============================================================================

-- 1. Enable pgcrypto for bcrypt PIN hashing
create extension if not exists pgcrypto with schema extensions;

-- 2. Private config table (RLS enabled with ZERO policies -> never readable via API)
create table if not exists public.app_config (
  key text primary key,
  value text not null
);

alter table public.app_config enable row level security;
revoke all on table public.app_config from anon, authenticated;

-- CHANGE '1234' BELOW TO YOUR SECRET TABLE PIN BEFORE RUNNING:
insert into public.app_config (key, value)
values ('pin_hash', extensions.crypt('1234', extensions.gen_salt('bf')))
on conflict (key) do nothing;

-- 3. Security definer PIN verification helpers
create or replace function public.is_valid_pin()
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  req_headers json;
  supplied_pin text;
  stored_hash text;
begin
  begin
    req_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    return false;
  end;

  supplied_pin := req_headers->>'x-table-pin';
  if supplied_pin is null or length(supplied_pin) = 0 then
    return false;
  end if;

  select value into stored_hash
  from public.app_config
  where key = 'pin_hash';

  if stored_hash is null then
    return false;
  end if;

  return extensions.crypt(supplied_pin, stored_hash) = stored_hash;
end;
$$;

create or replace function public.verify_pin(candidate text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  stored_hash text;
begin
  if candidate is null or length(candidate) = 0 then
    return false;
  end if;

  select value into stored_hash
  from public.app_config
  where key = 'pin_hash';

  if stored_hash is null then
    return false;
  end if;

  return extensions.crypt(candidate, stored_hash) = stored_hash;
end;
$$;

grant usage on schema public to anon, authenticated;
grant execute on function public.is_valid_pin() to anon, authenticated;
grant execute on function public.verify_pin(text) to anon, authenticated;

-- 4. Tables
create table if not exists public.seasons (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  team1 text not null default 'Yusuf-Yüksel',
  team2 text not null default 'Ahmet-Mete',
  players jsonb not null default '["Yusuf","Yüksel","Ahmet","Mete"]'::jsonb,
  default_rounds integer not null default 21 check (default_rounds between 1 and 200),
  baseline1 integer not null default 0 check (baseline1 >= 0),
  baseline2 integer not null default 0 check (baseline2 >= 0),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.seasons(id) on delete cascade,
  title text not null default 'Game-1',
  team1 text not null default 'Yusuf-Yüksel',
  team2 text not null default 'Ahmet-Mete',
  rounds integer not null default 21 check (rounds between 1 and 200),
  s1 jsonb not null default '[]'::jsonb,
  s2 jsonb not null default '[]'::jsonb,
  prizes jsonb not null default '[]'::jsonb,
  status text not null default 'active' check (status in ('active', 'finished')),
  winner_team smallint check (winner_team in (0, 1, 2)),
  net1 numeric,
  net2 numeric,
  played_rounds integer not null default 0,
  note text not null default '',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  client_ref text unique
);

create table if not exists public.paylog (
  id uuid primary key default gen_random_uuid(),
  player_idx smallint not null check (player_idx between 0 and 3),
  player_name text not null,
  team smallint not null check (team in (1, 2)),
  team_name text not null,
  paid_at timestamptz not null default now(),
  client_ref text unique
);

-- Indexes
create index if not exists idx_games_season_status
  on public.games (season_id, status, finished_at desc);

create unique index if not exists idx_one_active_game_per_season
  on public.games (season_id)
  where status = 'active';

create index if not exists idx_paylog_paid_at
  on public.paylog (paid_at desc);

-- 5. updated_at triggers
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_seasons_updated_at on public.seasons;
create trigger trg_seasons_updated_at
  before update on public.seasons
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_games_updated_at on public.games;
create trigger trg_games_updated_at
  before update on public.games
  for each row execute function public.touch_updated_at();

-- 6. Grants & Row Level Security (public read + Realtime, PIN-protected writes)
grant select, insert, update, delete on public.seasons, public.games, public.paylog to anon, authenticated;

alter table public.seasons enable row level security;
alter table public.games enable row level security;
alter table public.paylog enable row level security;

-- seasons policies
drop policy if exists seasons_select_public on public.seasons;
drop policy if exists seasons_insert_pin on public.seasons;
drop policy if exists seasons_update_pin on public.seasons;
drop policy if exists seasons_delete_pin on public.seasons;

create policy seasons_select_public on public.seasons
  for select to anon, authenticated using (true);
create policy seasons_insert_pin on public.seasons
  for insert to anon, authenticated with check (public.is_valid_pin());
create policy seasons_update_pin on public.seasons
  for update to anon, authenticated using (public.is_valid_pin()) with check (public.is_valid_pin());
create policy seasons_delete_pin on public.seasons
  for delete to anon, authenticated using (public.is_valid_pin());

-- games policies
drop policy if exists games_select_public on public.games;
drop policy if exists games_insert_pin on public.games;
drop policy if exists games_update_pin on public.games;
drop policy if exists games_delete_pin on public.games;

create policy games_select_public on public.games
  for select to anon, authenticated using (true);
create policy games_insert_pin on public.games
  for insert to anon, authenticated with check (public.is_valid_pin());
create policy games_update_pin on public.games
  for update to anon, authenticated using (public.is_valid_pin()) with check (public.is_valid_pin());
create policy games_delete_pin on public.games
  for delete to anon, authenticated using (public.is_valid_pin());

-- paylog policies
drop policy if exists paylog_select_public on public.paylog;
drop policy if exists paylog_insert_pin on public.paylog;
drop policy if exists paylog_update_pin on public.paylog;
drop policy if exists paylog_delete_pin on public.paylog;

create policy paylog_select_public on public.paylog
  for select to anon, authenticated using (true);
create policy paylog_insert_pin on public.paylog
  for insert to anon, authenticated with check (public.is_valid_pin());
create policy paylog_update_pin on public.paylog
  for update to anon, authenticated using (public.is_valid_pin()) with check (public.is_valid_pin());
create policy paylog_delete_pin on public.paylog
  for delete to anon, authenticated using (public.is_valid_pin());

-- 7. Realtime publication setup
alter table public.seasons replica identity full;
alter table public.games replica identity full;
alter table public.paylog replica identity full;

do $$
declare
  tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array['seasons', 'games', 'paylog'] loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end;
$$;

-- 8. Initial seed (only runs when database has no seasons yet)
do $$
declare
  v_season_id uuid;
  v_empty_scores jsonb := '[null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null]'::jsonb;
begin
  if not exists (select 1 from public.seasons) then
    insert into public.seasons (name, team1, team2, players, default_rounds, baseline1, baseline2, is_active)
    values ('Season 1', 'Yusuf-Yüksel', 'Ahmet-Mete', '["Yusuf","Yüksel","Ahmet","Mete"]'::jsonb, 21, 0, 0, true)
    returning id into v_season_id;

    insert into public.games (season_id, title, team1, team2, rounds, s1, s2, prizes, status)
    values (v_season_id, 'Game-1', 'Yusuf-Yüksel', 'Ahmet-Mete', 21, v_empty_scores, v_empty_scores, '[]'::jsonb, 'active');
  end if;
end;
$$;

-- ============================================================================
-- LATER — How to change your Table PIN anytime:
-- Run this single query in SQL Editor (replace 'YENI_PIN'):
--
--   update public.app_config set value = extensions.crypt('YENI_PIN', extensions.gen_salt('bf')) where key = 'pin_hash';
--
-- ============================================================================
