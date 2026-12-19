"""Chapter-wise smart notes: links generations/notes to detected book chapters,
adds explicit book-chapter progress, and a search-friendly notes index."""

create extension if not exists pg_trgm;

-- ---------- book chapter ownership (denormalized for safe server-side filtering) ----------
alter table public.book_chapters
  add column if not exists owner_id uuid references public.profiles(id) on delete cascade;

update public.book_chapters bc
set owner_id = d.owner_id
from public.uploaded_documents d
where bc.document_id = d.id
  and bc.owner_id is null;

alter table public.book_chapters alter column owner_id set not null;

create index if not exists book_chapters_owner_idx on public.book_chapters (owner_id, document_id, chapter_index);

-- ---------- chapter-aware generations and notes ----------
alter table public.notes_generations
  add column if not exists book_chapter_id uuid references public.book_chapters(id) on delete set null;
create index if not exists notes_generations_chapter_idx on public.notes_generations (book_chapter_id, created_at desc);

alter table public.generated_notes
  add column if not exists book_chapter_id uuid references public.book_chapters(id) on delete set null,
  add column if not exists search_text text generated always as (
    lower(coalesce(title, '') || ' ' || coalesce(content::text, ''))
  ) stored;
create index if not exists generated_notes_chapter_idx on public.generated_notes (book_chapter_id, note_type, created_at desc);
create index if not exists generated_notes_search_idx on public.generated_notes using gin (search_text gin_trgm_ops);

alter table public.generated_questions
  add column if not exists book_chapter_id uuid references public.book_chapters(id) on delete set null;
create index if not exists generated_questions_chapter_idx on public.generated_questions (book_chapter_id, created_at desc);

-- ---------- explicit progress for uploaded-book chapters ----------
-- public.chapter_progress is for syllabus chapters (public.chapters), so it cannot
-- represent progress on detected book_chapters without breaking its FK/unique key.
create table if not exists public.book_chapter_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  book_chapter_id uuid not null references public.book_chapters(id) on delete cascade,
  document_id uuid not null references public.uploaded_documents(id) on delete cascade,
  last_opened_at timestamptz,
  completed boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, book_chapter_id)
);
create index if not exists book_chapter_progress_user_idx on public.book_chapter_progress (user_id, document_id, last_opened_at desc);

alter table public.book_chapter_progress enable row level security;
create policy book_chapter_progress_owner on public.book_chapter_progress for all
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid());
