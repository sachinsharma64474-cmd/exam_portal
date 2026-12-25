-- Track which AI provider/model produced each generation and note.
-- Safe additive migration; no data changes.
alter table public.notes_generations
  add column if not exists ai_provider text,
  add column if not exists ai_model text;

alter table public.generated_notes
  add column if not exists provider text,
  add column if not exists model text;

alter table public.generated_questions
  add column if not exists provider text,
  add column if not exists model text;
