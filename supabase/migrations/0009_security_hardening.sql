-- 0009_security_hardening.sql
-- Fixes privilege-escalation & result-tampering vectors found in the audit.
-- All changes are additive/restrictive; no data is deleted.

-- ============================================================
-- 1) profiles: block self-service membership changes
--    profiles_update_own (0002) lets a user UPDATE their whole row,
--    including membership='premium' → free premium via the Supabase client.
--    Legit membership changes happen via the service-role backend
--    (payments verify, admin actions) where auth.uid() is NULL,
--    or by admins (is_admin()).
-- ============================================================
create or replace function public.guard_profile_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null
     and new.membership is distinct from old.membership
     and not public.is_admin() then
    raise exception 'membership can only be changed by the system or an admin';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_membership on public.profiles;
create trigger profiles_guard_membership
  before update on public.profiles
  for each row execute function public.guard_profile_membership();

-- ============================================================
-- 2) test_attempts: students may SELECT and INSERT only.
--    The old "for all" policy allowed UPDATE/DELETE → a student could
--    set score/total_marks/submitted_at directly via PostgREST and
--    forge results. All writes now go through the FastAPI backend
--    (service role bypasses RLS).
-- ============================================================
drop policy if exists attempts_owner on public.test_attempts;
create policy attempts_select_own on public.test_attempts for select
  using (user_id = auth.uid() or public.is_admin());
-- No INSERT/UPDATE/DELETE policies for authenticated users: attempt rows
-- (including score/submitted_at) may only be written by the FastAPI backend
-- via the service role, which bypasses RLS.

-- ============================================================
-- 3) student_answers: SELECT only for students.
--    Same tampering vector — selected_option/is_correct/marks_awarded
--    could be rewritten after submission. Backend service role writes.
-- ============================================================
drop policy if exists answers_owner on public.student_answers;
create policy answers_select_own on public.student_answers for select
  using (exists (
    select 1 from public.test_attempts a
    where a.id = attempt_id and (a.user_id = auth.uid() or public.is_admin())
  ));

-- ============================================================
-- 4) mock_tests: only published tests (or admins) are readable.
--    Previously any authenticated user could enumerate unpublished tests.
-- ============================================================
drop policy if exists mt_read on public.mock_tests;
create policy mt_read on public.mock_tests for select to authenticated
  using (is_published or public.is_admin());

-- ============================================================
-- 5) mock_test_questions: published tests only, and premium tests
--    only for premium members (or admins). Column privileges from
--    0005 already hide correct_option/explanation from clients;
--    this additionally hides premium question content entirely.
--    Backend scoring uses the service role and is unaffected.
-- ============================================================
drop policy if exists mtq_read on public.mock_test_questions;
create policy mtq_read on public.mock_test_questions for select to authenticated
  using (
    exists (
      select 1 from public.mock_tests t
      where t.id = test_id
        and (t.is_published or public.is_admin())
        and (
          not t.is_premium
          or public.is_admin()
          or exists (
            select 1 from public.profiles p
            where p.id = auth.uid() and p.membership = 'premium'
          )
        )
    )
  );

-- ============================================================
-- 6) paper_submissions: remove the user UPDATE policy.
--    papers_update_own let an uploader set status='verified' (or edit
--    detected_exam/detected_year) on their own submission. Status is
--    owned by the verification pipeline/admin via service role.
--    SELECT + INSERT policies from 0007 remain unchanged.
-- ============================================================
drop policy if exists papers_update_own on public.paper_submissions;

-- papers_insert (0007) only checks user_id, so a user could INSERT a row
-- with status='verified' or pre-filled detected_* fields. Restrict the
-- insertable columns to the uploader-provided fields; status and all
-- pipeline-owned columns can only be set by the service role.
revoke insert on public.paper_submissions from authenticated;
grant insert (user_id, exam_id, exam_name, year, subject_id, shift,
              file_name, storage_path, source_url)
  on public.paper_submissions to authenticated;

-- ============================================================
-- 8) Immutability of generated content & chat history.
--    The old "for all" owner policies allowed UPDATE on generated
--    notes/questions, notes_generations status, chat messages and
--    feedback status — letting users rewrite AI output provenance or
--    fake assistant messages / review states. Generated rows may be
--    read, created (where the app needs it) and deleted by their
--    owner, but never updated; pipeline-owned status fields are only
--    writable by the service role.
-- ============================================================

-- generated_notes / generated_questions / topic_analysis:
-- owner may SELECT, INSERT (own rows) and DELETE; UPDATE denied.
drop policy if exists gn_owner on public.generated_notes;
create policy gn_select on public.generated_notes for select
  using (owner_id = auth.uid() or public.is_admin());
create policy gn_insert on public.generated_notes for insert
  with check (owner_id = auth.uid());
create policy gn_delete on public.generated_notes for delete
  using (owner_id = auth.uid() or public.is_admin());

drop policy if exists gq_owner on public.generated_questions;
create policy gq_select on public.generated_questions for select
  using (owner_id = auth.uid() or public.is_admin());
create policy gq_insert on public.generated_questions for insert
  with check (owner_id = auth.uid());
create policy gq_delete on public.generated_questions for delete
  using (owner_id = auth.uid() or public.is_admin());

drop policy if exists ta_owner on public.topic_analysis;
create policy ta_select on public.topic_analysis for select
  using (owner_id = auth.uid() or public.is_admin());
create policy ta_insert on public.topic_analysis for insert
  with check (owner_id = auth.uid());
create policy ta_delete on public.topic_analysis for delete
  using (owner_id = auth.uid() or public.is_admin());

-- notes_generations: pipeline-owned — read + delete only for users.
drop policy if exists ng_owner on public.notes_generations;
create policy ng_select on public.notes_generations for select
  using (owner_id = auth.uid() or public.is_admin());
create policy ng_delete on public.notes_generations for delete
  using (owner_id = auth.uid() or public.is_admin());

-- chat_sessions: read + delete (session writes go through the API).
drop policy if exists sessions_owner on public.chat_sessions;
create policy sessions_select on public.chat_sessions for select
  using (user_id = auth.uid() or public.is_admin());
create policy sessions_delete on public.chat_sessions for delete
  using (user_id = auth.uid());

-- chat_messages: immutable history — SELECT only. All writes (user and
-- assistant messages) go through the FastAPI backend (service role).
drop policy if exists messages_owner on public.chat_messages;
create policy messages_select on public.chat_messages for select
  using (exists (
    select 1 from public.chat_sessions s
    where s.id = session_id and (s.user_id = auth.uid() or public.is_admin())
  ));

-- student_feedback: users submit and read their own; status transitions
-- (reviewed/applied/rejected) are admin-owned via the backend.
drop policy if exists feedback_own on public.student_feedback;
create policy feedback_select on public.student_feedback for select
  using (user_id = auth.uid() or public.is_admin());
create policy feedback_insert on public.student_feedback for insert
  with check (user_id = auth.uid());

-- ============================================================
-- 7) payments: columns used by the hardened verify/webhook flow.
-- ============================================================
alter table public.payments add column if not exists paid_at timestamptz;
alter table public.payments add column if not exists razorpay_signature text;
