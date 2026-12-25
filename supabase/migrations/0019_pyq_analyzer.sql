-- AI Previous Year Paper Analyzer: private per-student PYQ analysis.
-- Distinct from paper_submissions (community verification -> question_bank).
-- All additive; safe to apply on production.

create table if not exists public.pyq_analysis_sets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  exam_id uuid references public.exams(id) on delete set null,
  document_id uuid references public.uploaded_documents(id) on delete set null, -- optional textbook/syllabus for comparison
  title text,
  language text not null default 'hinglish' check (language in ('hi','en','hinglish')),
  status job_status not null default 'pending',
  stage text,
  error text,
  ai_provider text,
  ai_model text,
  stats jsonb not null default '{}'::jsonb,   -- deterministic summary (counts only)
  report jsonb not null default '{}'::jsonb,  -- AI-generated outputs (notes/mcqs/practice/revision)
  report_status text not null default 'none' check (report_status in ('none','processing','completed','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pyq_analysis_sets_owner_idx on public.pyq_analysis_sets (owner_id, created_at desc);

create table if not exists public.pyq_papers (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.pyq_analysis_sets(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text,
  year int,
  file_name text,
  storage_path text,
  page_count int,
  status text not null default 'pending' check (status in ('pending','processing','extracted','failed')),
  question_count int not null default 0,
  error text,
  created_at timestamptz not null default now()
);
create index pyq_papers_set_idx on public.pyq_papers (set_id);

create table if not exists public.pyq_questions (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.pyq_analysis_sets(id) on delete cascade,
  paper_id uuid not null references public.pyq_papers(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  question_type text not null default 'pyq' check (question_type in ('pyq','practice')),
  question_text text not null,
  options jsonb,
  answer text,
  explanation text,
  topic text,
  page_number int,
  year int,
  paper_title text,
  text_hash text,             -- normalized-text hash for exact-repeat detection
  is_repeated boolean not null default false,
  repeat_years int[],
  created_at timestamptz not null default now()
);
create index pyq_questions_set_idx on public.pyq_questions (set_id);
create index pyq_questions_set_topic_idx on public.pyq_questions (set_id, topic);
create index pyq_questions_set_hash_idx on public.pyq_questions (set_id, text_hash);

create table if not exists public.pyq_topic_stats (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.pyq_analysis_sets(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  topic text not null,
  chapter text,                  -- mapped textbook chapter when document_id provided
  question_count int not null default 0,   -- real extracted questions mentioning topic
  paper_count int not null default 0,      -- distinct papers containing topic
  year_count int not null default 0,       -- distinct years
  years int[],
  priority text check (priority in ('high','medium','low')),
  reasoning text,
  definitions jsonb not null default '[]'::jsonb,
  formulas jsonb not null default '[]'::jsonb,
  patterns jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (set_id, topic)
);
create index pyq_topic_stats_set_idx on public.pyq_topic_stats (set_id, priority);

alter table public.pyq_analysis_sets enable row level security;
alter table public.pyq_papers enable row level security;
alter table public.pyq_questions enable row level security;
alter table public.pyq_topic_stats enable row level security;

create policy pqs_owner on public.pyq_analysis_sets for all
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid());
create policy pqp_owner on public.pyq_papers for all
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid());
create policy pyq_owner on public.pyq_questions for all
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid());
create policy pyqt_owner on public.pyq_topic_stats for all
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid());
