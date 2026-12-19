"""notes_generations: tracks each "Generate Smart Notes" run"""
create table public.notes_generations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  document_id uuid references public.uploaded_documents(id) on delete set null,
  exam_id uuid references public.exams(id) on delete set null,
  exam_name text,
  language text not null default 'hinglish' check (language in ('hi','en','hinglish')),
  selected_outputs jsonb not null default '[]',
  status job_status not null default 'pending',
  stage text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index notes_generations_owner_idx on public.notes_generations (owner_id, created_at desc);

alter table public.generated_notes
  add column if not exists generation_id uuid references public.notes_generations(id) on delete cascade,
  add column if not exists exam_id uuid references public.exams(id) on delete set null;
create index generated_notes_generation_idx on public.generated_notes (generation_id);

-- widen note_type to cover all smart-notes outputs
alter table public.generated_notes drop constraint if exists generated_notes_note_type_check;
alter table public.generated_notes add constraint generated_notes_note_type_check
  check (note_type in ('short','detailed','revision','flashcards','mcq','topics'));

-- link generated questions back to their generation
alter table public.generated_questions
  add column if not exists generation_id uuid references public.notes_generations(id) on delete cascade;

-- allow bookmarking generations & notes
alter table public.bookmarks drop constraint if exists bookmarks_target_type_check;
alter table public.bookmarks add constraint bookmarks_target_type_check
  check (target_type in ('chapter','material','question','document','generation','note'));

alter table public.notes_generations enable row level security;
create policy ng_owner on public.notes_generations for all
  using (owner_id = auth.uid() or public.is_admin())
  with check (owner_id = auth.uid());
