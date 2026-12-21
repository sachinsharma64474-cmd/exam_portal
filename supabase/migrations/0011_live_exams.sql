-- 0011_live_exams.sql
-- Government-exam style live/scheduled exams on top of mock_tests.
-- All additive; no existing data is changed or deleted.

-- ---------- exam mode & scheduling ----------
alter table public.mock_tests
  add column if not exists exam_mode text not null default 'practice';
alter table public.mock_tests
  add column if not exists scheduled_start_at timestamptz;
alter table public.mock_tests
  add column if not exists scheduled_end_at timestamptz;
alter table public.mock_tests
  add column if not exists live_started_at timestamptz;
alter table public.mock_tests
  add column if not exists live_ended_at timestamptz;
alter table public.mock_tests
  add column if not exists instructions text;
alter table public.mock_tests
  add column if not exists sections jsonb not null default '[]'::jsonb;
alter table public.mock_tests
  add column if not exists results_declared_at timestamptz;

alter table public.mock_tests drop constraint if exists mock_tests_exam_mode_check;
alter table public.mock_tests
  add constraint mock_tests_exam_mode_check
  check (exam_mode in ('practice', 'scheduled', 'live'));

create index if not exists mock_tests_schedule_idx
  on public.mock_tests (exam_mode, scheduled_start_at);
create index if not exists mock_tests_results_idx
  on public.mock_tests (results_declared_at) where results_declared_at is not null;

-- ---------- sections on questions ----------
alter table public.mock_test_questions
  add column if not exists section text;
create index if not exists mtq_section_idx on public.mock_test_questions (test_id, section);

-- ---------- admit card number on attempts ----------
alter table public.test_attempts
  add column if not exists admit_card_no text;
create index if not exists test_attempts_admit_idx on public.test_attempts (admit_card_no);

-- RLS: no new tables, existing policies already cover these tables.
-- mock_tests read policy already requires is_published (+ premium membership
-- for premium tests) so live exams are hidden until published.
-- test_attempts/student_answers remain SELECT-only for students (0009);
-- all writes go through the service-role backend.
