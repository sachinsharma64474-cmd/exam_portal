-- Row Level Security
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.exams enable row level security;
alter table public.subjects enable row level security;
alter table public.chapters enable row level security;
alter table public.study_materials enable row level security;
alter table public.uploaded_documents enable row level security;
alter table public.document_pages enable row level security;
alter table public.document_chunks enable row level security;
alter table public.generated_notes enable row level security;
alter table public.generated_questions enable row level security;
alter table public.topic_analysis enable row level security;
alter table public.question_bank enable row level security;
alter table public.question_occurrences enable row level security;
alter table public.question_groups enable row level security;
alter table public.mock_tests enable row level security;
alter table public.mock_test_questions enable row level security;
alter table public.test_attempts enable row level security;
alter table public.student_answers enable row level security;
alter table public.bookmarks enable row level security;
alter table public.chapter_progress enable row level security;
alter table public.chat_sessions enable row level security;
alter table public.chat_messages enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payments enable row level security;
alter table public.current_affairs enable row level security;
alter table public.admin_activity enable row level security;
alter table public.ai_usage_logs enable row level security;

-- profiles: own row + admins read all
create policy profiles_select_own on public.profiles for select
  using (id = auth.uid() or public.is_admin());
create policy profiles_update_own on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

-- roles: readable by owner & admins, admin-managed
create policy roles_select on public.user_roles for select
  using (user_id = auth.uid() or public.is_admin());
create policy roles_admin on public.user_roles for all
  using (public.is_admin()) with check (public.is_admin());

-- public reference data: anyone authenticated can read
create policy exams_read on public.exams for select using (auth.uid() is not null);
create policy subjects_read on public.subjects for select using (auth.uid() is not null);
create policy chapters_read on public.chapters for select using (auth.uid() is not null);
create policy qb_read on public.question_bank for select using (auth.uid() is not null);
create policy qo_read on public.question_occurrences for select using (auth.uid() is not null);
create policy qg_read on public.question_groups for select using (auth.uid() is not null);
create policy mt_read on public.mock_tests for select using (auth.uid() is not null);
create policy mtq_read on public.mock_test_questions for select using (auth.uid() is not null);
create policy ca_read on public.current_affairs for select
  using (is_published or public.is_admin());

-- study materials: published visible to all; premium gated in app layer
create policy materials_select on public.study_materials for select
  using (is_published or public.is_admin() or created_by = auth.uid());
create policy materials_write on public.study_materials for all
  using (public.is_admin()) with check (public.is_admin());

-- user documents: owner + admin only
create policy docs_owner on public.uploaded_documents for all
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid());
do $$ begin
  create policy doc_pages_owner on public.document_pages for all
    using (exists (select 1 from public.uploaded_documents d where d.id = document_id and (d.owner_id = auth.uid() or public.is_admin())));
exception when duplicate_object then null; end $$;
create policy doc_chunks_owner on public.document_chunks for all
  using (exists (select 1 from public.uploaded_documents d where d.id = document_id and (d.owner_id = auth.uid() or public.is_admin())));

-- AI outputs owned by user (or admin)
create policy gn_owner on public.generated_notes for all
  using (owner_id = auth.uid() or public.is_admin()) with check (owner_id = auth.uid());
create policy gq_owner on public.generated_questions for all
  using (owner_id = auth.uid() or public.is_admin()) with check (owner_id = auth.uid());
create policy ta_owner on public.topic_analysis for all
  using (owner_id = auth.uid() or public.is_admin()) with check (owner_id = auth.uid());

-- attempts & answers: owner only
create policy attempts_owner on public.test_attempts for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy answers_owner on public.student_answers for all
  using (exists (select 1 from public.test_attempts a where a.id = attempt_id and a.user_id = auth.uid()));

-- personal tables
create policy bookmarks_owner on public.bookmarks for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy progress_owner on public.chapter_progress for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy sessions_owner on public.chat_sessions for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy messages_owner on public.chat_messages for all
  using (exists (select 1 from public.chat_sessions s where s.id = session_id and s.user_id = auth.uid()));
create policy subs_owner on public.subscriptions for select
  using (user_id = auth.uid() or public.is_admin());
create policy payments_owner on public.payments for select
  using (user_id = auth.uid() or public.is_admin());

-- admin tables
create policy admin_activity_admin on public.admin_activity for all
  using (public.is_admin()) with check (public.is_admin());
create policy ai_logs_owner on public.ai_usage_logs for select
  using (user_id = auth.uid() or public.is_admin());
create policy ai_logs_insert on public.ai_usage_logs for insert
  with check (user_id = auth.uid() or user_id is null);

-- storage: owners manage their own document folder
create policy storage_docs_owner on storage.objects for all
  using (bucket_id = 'documents' and (auth.uid()::text = (storage.foldername(name))[1] or public.is_admin()))
  with check (bucket_id = 'documents' and auth.uid()::text = (storage.foldername(name))[1]);
create policy storage_materials_public_read on storage.objects for select
  using (bucket_id = 'materials');
create policy storage_materials_admin_write on storage.objects for all
  using (bucket_id = 'materials' and public.is_admin())
  with check (bucket_id = 'materials' and public.is_admin());
