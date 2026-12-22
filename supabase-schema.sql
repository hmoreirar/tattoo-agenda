create table public.quote_requests (
  id uuid primary key default gen_random_uuid(),
  style text not null,
  size text not null,
  zone text not null,
  color text not null,
  details text not null,
  name text not null,
  contact text not null,
  email text,
  location text,
  reference_url text,
  preferred_date date,
  preferred_time text,
  estimated_min integer,
  estimated_max integer,
  status text not null default 'pending' check (status in ('pending', 'reviewing', 'approved', 'rejected', 'completed')),
  created_at timestamptz not null default now()
);

alter table public.quote_requests enable row level security;

create policy "public can create quote requests"
on public.quote_requests
for insert
to anon
with check (true);

create policy "authenticated can read quote requests"
on public.quote_requests
for select
to authenticated
using (true);

create policy "authenticated can update quote requests"
on public.quote_requests
for update
to authenticated
using (true)
with check (true);

-- Migración para proyectos ya creados.
alter table public.quote_requests
  add column if not exists email text,
  add column if not exists location text,
  add column if not exists reference_url text;

notify pgrst, 'reload schema';
