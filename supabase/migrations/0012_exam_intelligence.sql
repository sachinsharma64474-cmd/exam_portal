-- 0012_exam_intelligence.sql
-- Phase 4/5/6/7 support: admin timer control, AI exam predictions,
-- generated-question approval workflow. Additive only — no data deleted.

-- ---------- per-attempt time adjustment (compensatory time) ----------
alter table public.test_attempts
  add column if not exists time_adjustment_seconds int not null default 0;

create table if not exists public.timer_adjustments (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid references public.test_attempts(id) on delete cascade,
  test_id uuid not null references public.mock_tests(id) on delete cascade,
  admin_id uuid not null,
  adjustment_seconds int not null,
  reason text,
  old_deadline timestamptz,
  new_deadline timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists timer_adjustments_attempt_idx on public.timer_adjustments (attempt_id);
create index if not exists timer_adjustments_test_idx on public.timer_adjustments (test_id);

alter table public.timer_adjustments enable row level security;
drop policy if exists timer_adjustments_admin_read on public.timer_adjustments;
create policy timer_adjustments_admin_read on public.timer_adjustments for select
  using (public.is_admin());
-- No student write policies — all writes via service-role backend.

-- ---------- AI exam predictions & study plans ----------
create table if not exists public.ai_predictions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid references public.exams(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,  -- null = exam-wide prediction
  kind text not null default 'prediction' check (kind in ('prediction','study_plan')),
  payload jsonb not null,
  confidence text,
  sources jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft','approved','rejected')),
  reviewed_by uuid references public.profiles(id),
  review_note text,
  created_at timestamptz not null default now()
);
create index if not exists ai_predictions_exam_idx on public.ai_predictions (exam_id, kind, status, created_at desc);
create index if not exists ai_predictions_user_idx on public.ai_predictions (user_id, kind, created_at desc);

alter table public.ai_predictions enable row level security;
drop policy if exists ai_predictions_read on public.ai_predictions;
create policy ai_predictions_read on public.ai_predictions for select
  using (public.is_admin() or (status = 'approved' and (user_id is null or user_id = auth.uid())));
-- Inserts/updates only via service-role backend.

-- ---------- AI-generated questions (draft -> approve -> publish) ----------
create table if not exists public.ai_generated_questions (
  id uuid primary key default gen_random_uuid(),
  prediction_id uuid references public.ai_predictions(id) on delete set null,
  exam_id uuid references public.exams(id) on delete set null,
  subject_id uuid references public.subjects(id) on delete set null,
  question_text text not null,
  options jsonb not null,
  correct_option int,
  explanation text,
  difficulty text check (difficulty in ('easy','medium','difficult')),
  topic text,
  status text not null default 'draft' check (status in ('draft','approved','rejected')),
  source_reference text,
  reviewed_by uuid references public.profiles(id),
  review_note text,
  published_question_bank_id uuid references public.question_bank(id) on delete set null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists ai_gen_questions_status_idx on public.ai_generated_questions (status, exam_id);

alter table public.ai_generated_questions enable row level security;
drop policy if exists ai_gen_questions_read on public.ai_generated_questions;
create policy ai_gen_questions_read on public.ai_generated_questions for select
  using (public.is_admin() or status = 'approved');
-- Writes only via service-role backend.
