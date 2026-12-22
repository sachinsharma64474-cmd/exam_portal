-- 0016_batches.sql — Batch management for admin dashboard (Phase 8)
--
-- Additive only. Apply AFTER 0015. Does NOT touch migrations 0008–0015.
-- (Renumbered from 0014 to keep ordering after 0015_service_role_grants.)

create table if not exists public.batches (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  exam_id uuid references public.mock_tests(id) on delete set null,
  status text not null default 'active' check (status in ('active','archived')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Student -> batch assignment (one batch per student keeps reports simple;
-- a join table can replace this later if multi-batch is needed)
alter table public.profiles
  add column if not exists batch_id uuid references public.batches(id) on delete set null;

create index if not exists idx_profiles_batch on public.profiles(batch_id) where batch_id is not null;
create index if not exists idx_batches_status on public.batches(status);

alter table public.batches enable row level security;

-- Students can see their own batch name only; admins manage via backend.
create policy "students read own batch" on public.batches
  for select using (
    exists (select 1 from public.profiles p
            where p.id = auth.uid() and p.batch_id = batches.id)
  );

-- Admins (backend service role bypasses RLS anyway) — no direct student writes.
