-- Storydom database setup.
-- Paste this whole file into Supabase: SQL Editor -> New query -> Run.
-- Safe to run once on a fresh project.

-- Every row belongs to the Writer who created it (owner_id),
-- and row-level security makes sure each Writer only ever sees their own rows.

create table public.stories (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  accent text not null default '#7a3fd1',
  header_image_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.pages (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  type text not null check (type in ('book', 'character', 'location', 'event', 'note')),
  title text not null,
  fields jsonb not null default '[]'::jsonb,
  body text not null default '',
  portrait_id uuid,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pages_story_idx on public.pages(story_id);

create table public.page_versions (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  page_id uuid not null references public.pages(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  type text not null,
  title text not null,
  fields jsonb not null default '[]'::jsonb,
  body text not null default '',
  portrait_id uuid,
  created_at timestamptz not null default now()
);
create index page_versions_page_idx on public.page_versions(page_id);

-- A Relationship between two Characters. a_label is what B is to A
-- (shown on A's page), b_label is what A is to B (shown on B's page).
create table public.relationships (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  story_id uuid not null references public.stories(id) on delete cascade,
  a_id uuid not null references public.pages(id) on delete cascade,
  b_id uuid not null references public.pages(id) on delete cascade,
  a_label text not null default '',
  b_label text not null default '',
  created_at timestamptz not null default now()
);
create index relationships_story_idx on public.relationships(story_id);

-- Portraits and header images, stored as small resized JPEG data.
create table public.images (
  id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  data text not null,
  created_at timestamptz not null default now()
);

-- Row-level security: owners only.
do $$
declare t text;
begin
  foreach t in array array['stories', 'pages', 'page_versions', 'relationships', 'images'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "owner can do everything" on public.%I
         for all to authenticated
         using (owner_id = auth.uid())
         with check (owner_id = auth.uid())', t);
  end loop;
end $$;
