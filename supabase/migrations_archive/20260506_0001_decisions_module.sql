-- Decisions module: decisions, versions, votes, comments

begin;

-- updated_at helper function
create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- Enums
DO $$ BEGIN
  CREATE TYPE decision_template_type AS ENUM (
    'story', 'post', 'reel', 'date', 'binary', 'google_drive'
  );
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE decision_status AS ENUM ('open', 'closed');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE decision_vote_value AS ENUM ('approve', 'reject', 'abstain');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

-- Table: decisions
create table if not exists public.decisions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  template_type decision_template_type not null,
  status decision_status not null default 'open',
  created_by uuid references auth.users(id) on delete set null,
  deadline timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Table: decision_versions
create table if not exists public.decision_versions (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions(id) on delete cascade,
  version_number integer not null,
  title text,
  description text,
  media_url text,
  google_drive_url text,
  date_option timestamptz,
  is_active boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Table: decision_votes (one vote per user per decision)
create table if not exists public.decision_votes (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions(id) on delete cascade,
  version_id uuid references public.decision_versions(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  vote decision_vote_value not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(decision_id, user_id)
);

-- Table: decision_comments
create table if not exists public.decision_comments (
  id uuid primary key default gen_random_uuid(),
  decision_id uuid not null references public.decisions(id) on delete cascade,
  version_id uuid references public.decision_versions(id) on delete set null,
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- updated_at triggers (set_updated_at function already exists in the project)
create trigger decisions_updated_at
  before update on public.decisions
  for each row execute procedure public.set_updated_at();

create trigger decision_votes_updated_at
  before update on public.decision_votes
  for each row execute procedure public.set_updated_at();

create trigger decision_comments_updated_at
  before update on public.decision_comments
  for each row execute procedure public.set_updated_at();

-- RLS
alter table public.decisions enable row level security;
alter table public.decision_versions enable row level security;
alter table public.decision_votes enable row level security;
alter table public.decision_comments enable row level security;

-- decisions policies
create policy "Active users can read decisions"
  on public.decisions for select using (public.is_active_user());
create policy "Active users can insert decisions"
  on public.decisions for insert with check (public.is_active_user());
create policy "Active users can update decisions"
  on public.decisions for update using (public.is_active_user());
create policy "Active users can delete decisions"
  on public.decisions for delete using (public.is_active_user());

-- decision_versions policies
create policy "Active users can read decision_versions"
  on public.decision_versions for select using (public.is_active_user());
create policy "Active users can insert decision_versions"
  on public.decision_versions for insert with check (public.is_active_user());
create policy "Active users can update decision_versions"
  on public.decision_versions for update using (public.is_active_user());
create policy "Active users can delete decision_versions"
  on public.decision_versions for delete using (public.is_active_user());

-- decision_votes policies
create policy "Active users can read decision_votes"
  on public.decision_votes for select using (public.is_active_user());
create policy "Active users can insert decision_votes"
  on public.decision_votes for insert with check (public.is_active_user());
create policy "Active users can update decision_votes"
  on public.decision_votes for update using (public.is_active_user());
create policy "Active users can delete decision_votes"
  on public.decision_votes for delete using (public.is_active_user());

-- decision_comments policies
create policy "Active users can read decision_comments"
  on public.decision_comments for select using (public.is_active_user());
create policy "Active users can insert decision_comments"
  on public.decision_comments for insert with check (public.is_active_user());
create policy "Active users can update decision_comments"
  on public.decision_comments for update using (public.is_active_user());
create policy "Active users can delete decision_comments"
  on public.decision_comments for delete using (public.is_active_user());

commit;
