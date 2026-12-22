-- 0017_frontend_grants.sql — restore minimum DML privileges for client roles
--
-- BUG: all public tables were created by the `postgres` role (SQL Editor /
-- manual migration runs). postgres's default privileges grant only
-- TRUNCATE/REFERENCES/TRIGGER/MAINTAIN (Dxtm) to anon/authenticated — NO
-- SELECT/INSERT/UPDATE/DELETE. Result: every direct Supabase-client query
-- from the frontend fails with "permission denied", and all RLS policies
-- are unreachable dead code.
--
-- This migration grants the MINIMUM privileges the frontend actually uses.
-- RLS policies (0002/0009/0011/…) remain the authorization layer — grants
-- only make them reachable. service_role is unaffected (already has ALL).
--
-- Apply AFTER 0016. Idempotent (GRANT is a no-op if already held).
-- REVIEW BEFORE APPLYING — see docs/GRANTS.md notes in commit message.

-- ============================================================
-- anon (logged-out visitors — public pages only)
-- ============================================================
-- Homepage (/ ) reads current_affairs for logged-out users.
-- ca_read policy already restricts to is_published=true rows.
grant select on public.current_affairs to anon;

-- NOTE: exams is intentionally NOT granted to anon — exams_read policy
-- requires auth.uid(), so anon could never see rows anyway.

-- ============================================================
-- authenticated (logged-in students)
-- ============================================================
-- SELECT — only tables the frontend queries directly.
-- Everything else (attempts submission, payments, AI, papers) goes through
-- the FastAPI backend with service_role and needs NO client grant.
grant select on public.profiles            to authenticated;
grant select on public.exams               to authenticated;
grant select on public.subjects            to authenticated;
grant select on public.chapters            to authenticated;
grant select on public.study_materials     to authenticated;
grant select on public.current_affairs     to authenticated;
grant select on public.mock_tests          to authenticated;
grant select on public.bookmarks           to authenticated;
grant select on public.chapter_progress    to authenticated;
grant select on public.notes_generations   to authenticated;
grant select on public.test_attempts       to authenticated;
grant select on public.chat_sessions       to authenticated;
grant select on public.uploaded_documents  to authenticated;
grant select on public.user_roles          to authenticated;

-- mock_test_questions is DELIBERATELY excluded from table-level SELECT:
-- migration 0005 already granted column-level SELECT on the 8 safe columns
-- (id, test_id, question_bank_id, generated_question_id, question_text,
-- options, marks, order_index). A table-level grant would expose
-- correct_option/explanation and break the answer-leak protection.

-- INSERT — bookmarks only (study-material/generate-notes save buttons).
grant insert on public.bookmarks to authenticated;

-- DELETE — bookmarks only (unsave button). RLS bookmarks_owner limits to own rows.
grant delete on public.bookmarks to authenticated;

-- UPDATE — profiles, COLUMN-LEVEL ONLY.
-- Settings page edits exactly these 4 fields. batch_id, membership, id,
-- email, target_exam_id etc. are NOT granted → students can never
-- self-assign batches or upgrade membership via direct client writes.
grant update (full_name, preferred_language, study_goal, phone)
  on public.profiles to authenticated;

-- ============================================================
-- Future tables — INTENTIONALLY NO ALTER DEFAULT PRIVILEGES
-- ============================================================
-- We deliberately do NOT change postgres's default privileges.
-- Granting DML to authenticated/anon by default would be unsafe:
-- nothing forces RLS to be enabled on a newly created table, so a
-- future table without `enable row level security` would be exposed
-- to every logged-in user. Deny-by-default is the correct failure
-- mode here — it fails CLOSED (frontend gets permission-denied,
-- which is visible and fixable) instead of open (silent data leak).
--
-- RULE for all future migrations that add client-facing tables:
--   1. alter table public.<t> enable row level security;
--   2. create the needed policies;
--   3. grant the minimum privileges (see this file as the template);
--   4. never grant on answer-key/payment/PII tables to client roles.
