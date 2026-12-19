"""0007: exam intelligence, community paper uploads, research agent, audit & feedback"""

-- ---------- exam metadata (syllabus/pattern/years) ----------
alter table public.exams
  add column if not exists exam_category text,
  add column if not exists exam_pattern jsonb,
  add column if not exists question_types text[] default '{}',
  add column if not exists available_years int[] default '{}',
  add column if not exists official_source_url text;

create table public.exam_syllabi (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  version int not null default 1,
  source_name text,
  source_url text,
  content jsonb not null default '{}'::jsonb,  -- {subjects:[{name, topics:[...]}]}
  status text not null default 'draft' check (status in ('draft','published','archived')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (exam_id, version)
);

-- ---------- book chapter detection ----------
create table public.book_chapters (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.uploaded_documents(id) on delete cascade,
  chapter_index int not null,
  title text not null,
  start_page int,
  end_page int,
  topics jsonb default '[]',
  syllabus_match jsonb default '{}',  -- {exam_id, matched_topics, coverage}
  created_at timestamptz not null default now()
);
create index book_chapters_doc_idx on public.book_chapters (document_id, chapter_index);

-- ---------- community paper submissions ----------
create type paper_status as enum ('pending','processing','verified','needs_review','rejected');

create table public.paper_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  exam_id uuid references public.exams(id) on delete set null,
  exam_name text,
  year int,
  subject_id uuid references public.subjects(id) on delete set null,
  shift text,
  file_name text,
  storage_path text,
  source_url text,
  status paper_status not null default 'pending',
  extracted_text_preview text,
  detected_exam text,
  detected_year int,
  extracted_questions jsonb default '[]',
  attempts int not null default 0,
  max_attempts int not null default 3,
  next_run_at timestamptz,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index paper_submissions_status_idx on public.paper_submissions (status, created_at desc);
create index paper_submissions_queue_idx on public.paper_submissions (status, next_run_at) where status in ('pending','processing');

create table public.paper_verifications (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.paper_submissions(id) on delete cascade,
  checks jsonb not null default '{}'::jsonb,  -- per-check results + evidence
  confidence numeric(4,3),
  status paper_status not null default 'pending',
  admin_notes text,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index paper_verifications_sub_idx on public.paper_verifications (submission_id);

-- ---------- research agent ----------
create table public.research_sources (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  base_url text not null,
  source_type text not null default 'web' check (source_type in ('official_site','news','aggregator','api')),
  allowed_use text not null default 'metadata_only' check (allowed_use in ('metadata_only','facts','full_text_authorized')),
  is_active boolean not null default true,
  last_crawled_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.research_jobs (
  id uuid primary key default gen_random_uuid(),
  job_type text not null,           -- pyq_search | notification | syllabus | current_affairs
  exam_id uuid references public.exams(id) on delete set null,
  status job_status not null default 'pending',
  schedule text not null default 'manual' check (schedule in ('manual','daily','weekly')),
  params jsonb not null default '{}'::jsonb,
  result jsonb,
  error text,
  items_found int not null default 0,
  items_verified int not null default 0,
  attempts int not null default 0,
  max_attempts int not null default 3,
  next_run_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index research_jobs_status_idx on public.research_jobs (status, created_at desc);
create index research_jobs_queue_idx on public.research_jobs (status, next_run_at) where status in ('pending','processing');

create table public.research_findings (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.research_jobs(id) on delete set null,
  source_id uuid references public.research_sources(id) on delete set null,
  exam_id uuid references public.exams(id) on delete set null,
  finding_type text not null,       -- pyq | answer_key | notification | syllabus | note
  title text,
  url text,
  published_at timestamptz,
  exam_name_detected text,
  year_detected int,
  subject_detected text,
  verification_status text not null default 'unverified' check (verification_status in ('unverified','auto_verified','needs_review','rejected','verified')),
  evidence jsonb default '{}'::jsonb,
  content jsonb,
  created_at timestamptz not null default now()
);
create index research_findings_status_idx on public.research_findings (verification_status, created_at desc);

-- ---------- PYQ verification fields ----------
alter table public.question_bank
  add column if not exists verification_status text not null default 'unverified'
    check (verification_status in ('unverified','auto_verified','verified','needs_review','rejected')),
  add column if not exists confidence numeric(4,3),
  add column if not exists shift text,
  add column if not exists source_url text,
  add column if not exists year_source text,
  add column if not exists updated_at timestamptz not null default now();

-- occurrences can also link multiple exams (add exam_id directly)
alter table public.question_occurrences
  add column if not exists exam_id uuid references public.exams(id) on delete set null;

-- ---------- audit + feedback ----------
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id),
  action text not null,
  entity_type text not null,
  entity_id uuid,
  payload jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_entity_idx on public.audit_logs (entity_type, entity_id);

create table public.student_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  entity_type text not null,
  entity_id uuid,
  correction_text text not null,
  status text not null default 'open' check (status in ('open','reviewed','applied','rejected')),
  created_at timestamptz not null default now()
);

-- ---------- RLS ----------
alter table public.exam_syllabi enable row level security;
alter table public.book_chapters enable row level security;
alter table public.paper_submissions enable row level security;
alter table public.paper_verifications enable row level security;
alter table public.research_sources enable row level security;
alter table public.research_jobs enable row level security;
alter table public.research_findings enable row level security;
alter table public.audit_logs enable row level security;
alter table public.student_feedback enable row level security;

-- syllabi: published readable by all authed, drafts admin only
create policy syllabi_read on public.exam_syllabi for select
  using (status = 'published' or public.is_admin());
create policy syllabi_write on public.exam_syllabi for all
  using (public.is_admin()) with check (public.is_admin());

create policy chapters_read on public.book_chapters for select
  using (exists (select 1 from public.uploaded_documents d where d.id = document_id and (d.owner_id = auth.uid() or public.is_admin())));

create policy papers_own on public.paper_submissions for select
  using (user_id = auth.uid() or public.is_admin());
create policy papers_insert on public.paper_submissions for insert
  with check (user_id = auth.uid());
create policy papers_update_own on public.paper_submissions for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy verif_admin on public.paper_verifications for all
  using (public.is_admin()) with check (public.is_admin());
create policy verif_read_own on public.paper_verifications for select
  using (exists (select 1 from public.paper_submissions p where p.id = submission_id and p.user_id = auth.uid()));

-- research tables: admin-only writes; findings readable by authed users once verified
create policy research_admin on public.research_sources for all
  using (public.is_admin()) with check (public.is_admin());
create policy research_jobs_admin on public.research_jobs for all
  using (public.is_admin()) with check (public.is_admin());
create policy findings_read on public.research_findings for select
  using (verification_status in ('auto_verified','verified','needs_review') or public.is_admin());
create policy findings_admin on public.research_findings for all
  using (public.is_admin()) with check (public.is_admin());

create policy audit_admin on public.audit_logs for all
  using (public.is_admin()) with check (public.is_admin());

create policy feedback_own on public.student_feedback for all
  using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid());
