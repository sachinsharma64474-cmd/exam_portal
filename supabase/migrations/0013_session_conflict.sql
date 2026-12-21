-- 0013_session_conflict.sql — exam session conflict detection
--
-- One active exam session per attempt. A random session_token is issued on
-- /start; save/submit calls carrying a different token are rejected with 409
-- so two devices can't silently overwrite each other's answers.
--
-- Apply in Supabase SQL Editor AFTER 0012. Additive only — no data touched.

alter table public.test_attempts
  add column if not exists session_token text,
  add column if not exists session_seen_at timestamptz;

create index if not exists idx_test_attempts_session
  on public.test_attempts (id) where session_token is not null;
