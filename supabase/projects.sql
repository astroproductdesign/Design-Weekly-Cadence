-- Design team: Projects (from AI Creative Ops) and Stats.
-- Paste this whole file into Supabase → SQL Editor → New query → Run, after schema.sql.
-- Safe to run again: it only creates what is missing.
--
-- Money (selling prices, package costs and minimum prices) sits in its own two
-- tables that only the roles picked in Settings → Roles & access can read
-- (the design lead to start with). Everyone else signed in gets nothing back,
-- not even behind the scenes. That lock needs secure sign-in (see the README).

create extension if not exists pgcrypto;

-- Projects --------------------------------------------------------------------
create table if not exists ai_projects (
  id uuid primary key default gen_random_uuid(),
  code text not null,                       -- PROJ-027
  old_code text,                            -- the tracker's number when it was a duplicate
  source_id text,                           -- the tracker's own id, so a second import updates instead of duplicating
  title text not null,
  kind text not null default 'project' check (kind in ('project', 'pitch', 'gifted')),
  packages text[] not null default '{}',
  assignee_ids uuid[] not null default '{}',
  assignee_names text[] not null default '{}', -- names from the tracker who aren't on the team
  stage text not null,
  pitch_stage text,
  stage_entered_at timestamptz not null default now(),
  due_date date,
  brief_link text,
  duration_target text,
  art_direction text,
  stuck_note text,
  stuck_note_at timestamptz,
  last_log_at timestamptz,
  team_id uuid references projects(id) on delete set null,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);
-- Dropped part-way (added later; safe to run again).
alter table ai_projects add column if not exists dropped_at timestamptz;
alter table ai_projects add column if not exists dropped_by uuid;
alter table ai_projects add column if not exists drop_reason text;
alter table ai_projects add column if not exists drop_note text;
-- Why a pitch was won or lost (added later; safe to run again).
alter table ai_projects add column if not exists outcome_note text;
alter table ai_projects add column if not exists outcome_by uuid;
alter table ai_projects add column if not exists outcome_at timestamptz;
alter table ai_projects add column if not exists outcome_tags text[];
create unique index if not exists ai_projects_code_key on ai_projects (code);
create unique index if not exists ai_projects_source_key on ai_projects (source_id);

-- Stage moves: who took the project next, and whether the lead approved a gate.
create table if not exists ai_project_moves (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references ai_projects(id) on delete cascade,
  from_stage text not null,
  to_stage text not null,
  moved_at timestamptz not null default now(),
  taken_by_ids uuid[] not null default '{}',
  taken_by_names text[] not null default '{}',
  lead_approved boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists ai_project_moves_project_idx on ai_project_moves (project_id);

-- The project log (comments).
create table if not exists ai_project_comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references ai_projects(id) on delete cascade,
  person_id uuid references people(id) on delete set null,
  author_name text,                         -- for comments imported from someone not on the team
  text text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);
create index if not exists ai_project_comments_project_idx on ai_project_comments (project_id);
-- Pictures on a log comment, shrunk and stored inline like a weekly card's (up to 6).
alter table ai_project_comments add column if not exists images text[] not null default '{}';

-- Money: one row per project (id = the project's id) ----------------------------
create table if not exists ai_project_prices (
  id uuid primary key references ai_projects(id) on delete cascade,
  selling_price numeric,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- Money settings: who can see money, and each package's baseline cost and minimum price.
create table if not exists ai_money (
  id text primary key check (id = 'config'),
  roles text[] not null default '{lead}',
  packages jsonb not null default '{}',     -- { "Film Lite": { "cost": 5903, "min": 9000 }, ... }
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into ai_money (id) values ('config') on conflict (id) do nothing;

-- A weekly task can point at one project.
alter table tasks add column if not exists ai_project_id uuid references ai_projects(id) on delete set null;

-- Who can see money --------------------------------------------------------------
create or replace function public.can_see_money() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select public.current_role_name() = any (roles) from ai_money where id = 'config'),
    public.current_role_name() = 'lead'
  )
$$;
revoke all on function public.can_see_money() from public;
grant execute on function public.can_see_money() to anon, authenticated;

-- Only the design lead can change who sees money.
create or replace function public.ai_money_guard() returns trigger
language plpgsql security invoker as $$
begin
  if auth.uid() is not null and new.roles is distinct from old.roles and coalesce(public.current_role_name(), '') <> 'lead' then
    raise exception 'Only the design lead can change who sees money.';
  end if;
  if not ('lead' = any (new.roles)) then
    new.roles := array_append(new.roles, 'lead');
  end if;
  return new;
end $$;
drop trigger if exists ai_money_guard on ai_money;
create trigger ai_money_guard before update on ai_money for each row execute function public.ai_money_guard();

-- Access ------------------------------------------------------------------------
-- Projects, moves and comments follow the rest of the board: open until sign-in
-- is locked down, then signed-in team members only (same as lock-down.sql).
do $$
declare
  t text;
  locked boolean := exists (select 1 from pg_policies where tablename = 'tasks' and policyname = 'team access');
begin
  foreach t in array array['ai_projects', 'ai_project_moves', 'ai_project_comments'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "open access" on %I', t);
    execute format('drop policy if exists "team access" on %I', t);
    if locked then
      execute format(
        'create policy "team access" on %I for all to authenticated using (public.current_person() is not null) with check (public.current_person() is not null)',
        t);
    else
      execute format('create policy "open access" on %I for all using (true) with check (true)', t);
    end if;
  end loop;

  -- Money: only the roles allowed to see it, whether or not the rest is locked down.
  foreach t in array array['ai_project_prices', 'ai_money'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "money access" on %I', t);
    execute format(
      'create policy "money access" on %I for all to authenticated using (public.can_see_money()) with check (public.can_see_money())',
      t);
  end loop;
end $$;

-- Realtime: changes appear live, like the weekly board.
do $$
declare t text;
begin
  foreach t in array array['ai_projects', 'ai_project_moves', 'ai_project_comments', 'ai_project_prices', 'ai_money'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
      execute format('alter publication supabase_realtime add table %I', t);
    end if;
  end loop;
end $$;

-- Discord: the channel link that project updates post to, plus which updates
-- have already been posted (so nothing posts twice). Row Level Security is on
-- with no policies, so nobody can read the link from the site; only the server
-- (service key) can. What gets posted is a normal setting ("discord").
create table if not exists discord_webhook (
  id int primary key default 1 check (id = 1),
  url text not null,
  sent jsonb not null default '{}',
  set_by uuid references people(id) on delete set null,
  set_at timestamptz not null default now()
);

alter table discord_webhook enable row level security;
revoke all on discord_webhook from anon, authenticated;
