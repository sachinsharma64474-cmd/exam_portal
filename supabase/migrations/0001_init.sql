-- ExamPath MP — initial schema
-- Run with: supabase db push  (or psql against your Supabase project)

create extension if not exists "pgcrypto";
create extension if not exists vector;

-- ---------- enums ----------
create type user_role as enum ('student','admin','content_manager');
create type membership_tier as enum ('free','premium');
create type job_status as enum ('pending','processing','completed','failed');
create type question_source_type as enum ('exact_duplicate','similar_wording','same_concept');

-- ---------- profiles & roles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  avatar_url text,
  phone text,
  preferred_language text not null default 'hi' check (preferred_language in ('hi','en','hinglish')),
  target_exam_id uuid,
  study_goal text,
  membership membership_tier not null default 'free',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role user_role not null,
  primary key (user_id, role)
);

create or replace function public.is_admin() returns boolean language sql stable security definer as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role in ('admin','content_manager'));
$$;

-- auto-create profile + student role on signup
create or replace function public.handle_new_user() returns trigger language plpgsql security definer as $$
begin
  insert into public.profiles (id, email, full_name, preferred_language)
  values (
    new.id, new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)),
    coalesce(new.raw_user_meta_data->>'preferred_language', 'hinglish')
  );
  insert into public.user_roles (user_id, role) values (new.id, 'student');
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- exams / subjects / chapters ----------
create table public.exams (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  name_hi text,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.subjects (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams(id) on delete cascade,
  name text not null,
  name_hi text,
  order_index int not null default 0,
  created_at timestamptz not null default now()
);

create table public.chapters (
  id uuid primary key default gen_random_uuid(),
  subject_id uuid not null references public.subjects(id) on delete cascade,
  title text not null,
  title_hi text,
  order_index int not null default 0,
  created_at timestamptz not null default now()
);

-- ---------- study material ----------
create table public.study_materials (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid references public.chapters(id) on delete set null,
  subject_id uuid references public.subjects(id) on delete set null,
  exam_id uuid references public.exams(id) on delete set null,
  title text not null,
  title_hi text,
  language text not null default 'en' check (language in ('hi','en','hinglish')),
  content_type text not null default 'notes' check (content_type in ('notes','pdf','video','summary')),
  body text,
  file_url text,
  is_premium boolean not null default false,
  is_published boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- uploaded documents & RAG ----------
create table public.uploaded_documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  original_filename text not null,
  storage_path text not null,
  page_count int,
  status job_status not null default 'pending',
  error text,
  language text default 'en',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.uploaded_documents(id) on delete cascade,
  page_number int not null,
  text_content text,
  ocr_used boolean not null default false,
  created_at timestamptz not null default now(),
  unique (document_id, page_number)
);

create table public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.uploaded_documents(id) on delete cascade,
  page_number int,
  chunk_index int not null,
  content text not null,
  embedding vector(1536),
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index document_chunks_embedding_idx on public.document_chunks using hnsw (embedding vector_cosine_ops);
create index document_chunks_document_idx on public.document_chunks (document_id);

-- ---------- AI generated content ----------
create table public.generated_notes (
  id uuid primary key default gen_random_uuid(),
  document_id uuid references public.uploaded_documents(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  note_type text not null check (note_type in ('short','detailed','revision','flashcards')),
  language text not null default 'hi' check (language in ('hi','en','hinglish')),
  title text,
  content jsonb not null,
  created_at timestamptz not null default now()
);

create table public.generated_questions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid references public.uploaded_documents(id) on delete cascade,
  owner_id uuid references public.profiles(id) on delete cascade,
  difficulty text not null check (difficulty in ('easy','medium','difficult')),
  question text not null,
  options jsonb not null,
  correct_option int not null,
  explanation text,
  source_page int,
  verified_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.topic_analysis (
  id uuid primary key default gen_random_uuid(),
  document_id uuid references public.uploaded_documents(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  topic text not null,
  priority text not null check (priority in ('high','medium','low')),
  reasoning text,
  created_at timestamptz not null default now()
);

-- ---------- question bank (PYQ analyzer) ----------
create table public.question_bank (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid references public.exams(id) on delete set null,
  subject_id uuid references public.subjects(id) on delete set null,
  topic text,
  question_text text not null,
  options jsonb,
  correct_answer text,
  explanation text,
  source_reference text,
  is_verified boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.question_occurrences (
  id uuid primary key default gen_random_uuid(),
  question_bank_id uuid not null references public.question_bank(id) on delete cascade,
  year int not null,
  paper_reference text,
  page_number int,
  created_at timestamptz not null default now(),
  unique (question_bank_id, year, paper_reference)
);

create table public.question_groups (
  id uuid primary key default gen_random_uuid(),
  question_bank_id uuid not null references public.question_bank(id) on delete cascade,
  group_key text not null,
  relation_type question_source_type not null,
  unique (question_bank_id, group_key)
);

-- ---------- mock tests ----------
create table public.mock_tests (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid references public.exams(id) on delete set null,
  title text not null,
  description text,
  test_type text not null default 'chapter' check (test_type in ('chapter','subject','full','pyq','custom')),
  duration_minutes int not null default 60,
  total_marks numeric not null default 0,
  negative_marking numeric not null default 0,
  is_published boolean not null default false,
  is_premium boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.mock_test_questions (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references public.mock_tests(id) on delete cascade,
  question_bank_id uuid references public.question_bank(id) on delete set null,
  generated_question_id uuid references public.generated_questions(id) on delete set null,
  question_text text not null,
  options jsonb not null,
  correct_option int not null,
  explanation text,
  marks numeric not null default 1,
  order_index int not null default 0,
  unique (test_id, order_index)
);

create table public.test_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  test_id uuid not null references public.mock_tests(id) on delete cascade,
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score numeric,
  total_marks numeric,
  accuracy numeric,
  time_taken_seconds int
);

create table public.student_answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.test_attempts(id) on delete cascade,
  question_id uuid not null references public.mock_test_questions(id) on delete cascade,
  selected_option int,
  is_correct boolean,
  marks_awarded numeric,
  time_spent_seconds int,
  flagged boolean not null default false,
  unique (attempt_id, question_id)
);

-- ---------- engagement ----------
create table public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('chapter','material','question','document')),
  target_id uuid not null,
  created_at timestamptz not null default now(),
  unique (user_id, target_type, target_id)
);

create table public.chapter_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  chapter_id uuid not null references public.chapters(id) on delete cascade,
  completed boolean not null default false,
  completed_at timestamptz,
  unique (user_id, chapter_id)
);

create table public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null default 'New chat',
  language text not null default 'hi',
  document_id uuid references public.uploaded_documents(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content text not null,
  sources jsonb,
  created_at timestamptz not null default now()
);
create index chat_messages_session_idx on public.chat_messages (session_id, created_at);

-- ---------- billing ----------
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  tier membership_tier not null,
  status text not null default 'active',
  razorpay_subscription_id text,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, razorpay_subscription_id)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  razorpay_order_id text,
  razorpay_payment_id text unique,
  amount_paise int not null,
  currency text not null default 'INR',
  status text not null default 'created',
  created_at timestamptz not null default now()
);

-- ---------- current affairs & ops ----------
create table public.current_affairs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  title_hi text,
  category text not null default 'national' check (category in ('mp','national','international','scheme','quiz')),
  body text,
  source_url text,
  published_on date not null default current_date,
  is_published boolean not null default false,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table public.admin_activity (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id),
  action text not null,
  details jsonb,
  created_at timestamptz not null default now()
);

create table public.ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  feature text not null,
  model text,
  prompt_tokens int,
  completion_tokens int,
  estimated_cost_usd numeric(10,6),
  document_id uuid references public.uploaded_documents(id) on delete set null,
  created_at timestamptz not null default now()
);
create index ai_usage_logs_user_idx on public.ai_usage_logs (user_id, created_at desc);

-- ---------- storage bucket ----------
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false), ('materials', 'materials', true)
on conflict (id) do nothing;
