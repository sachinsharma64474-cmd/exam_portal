import { createClient } from "@/lib/supabase/client";
import { API_URL } from "@/lib/utils";
import { demoApi } from "./api-demo";

const DEMO = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export type NoteKey = "short" | "detailed" | "topics" | "pyq" | "mcq" | "revision" | "onepager" | "flashcards";

export type ChapterProgress = {
  completed: boolean;
  completed_at?: string | null;
  last_opened_at?: string | null;
};

export type BookChapter = {
  id: string;
  document_id: string;
  chapter_index: number;
  title: string;
  start_page?: number | null;
  end_page?: number | null;
  topics?: string[];
  syllabus_match?: { matched_topics?: string[]; coverage?: string };
  note_status?: Record<NoteKey, string>;
  generated_note_types?: string[];
  latest_generation_id?: string | null;
  latest_generation_status?: string | null;
  progress?: ChapterProgress;
};

export type ChapterListResponse = {
  document: { id: string; title?: string; page_count?: number };
  chapters: BookChapter[];
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
  syllabus?: {
    exam_id?: string;
    version?: number;
    status?: string;
    topics?: string[];
    matched_topics?: string[];
    uncovered_topics?: string[];
    matched_chapter_count?: number;
    unmatched_chapter_count?: number;
    coverage_scope?: string;
    complete_coverage?: boolean;
  } | null;
};

export type ChapterNote = {
  id: string;
  note_type: string;
  title?: string;
  language?: string;
  content: any;
  generation_id?: string;
  book_chapter_id?: string;
  created_at?: string;
};

export type ChapterNotesResponse = {
  chapter: BookChapter;
  note_key?: NoteKey | string | null;
  notes: ChapterNote[];
  generation_id?: string | null;
  generation_status?: string | null;
  available_note_keys?: string[];
  external?: boolean;
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
};

export type NotesSearchResult = {
  type: "note" | "chapter" | "page" | "pyq";
  id?: string;
  title?: string;
  snippet?: string;
  note_type?: string;
  note_key?: NoteKey | string;
  chapter_id?: string;
  chapter_title?: string;
  chapter_index?: number;
  document_id?: string;
  document_title?: string;
  generation_id?: string;
  page_number?: number;
  topic?: string;
  location: string;
};

export type NotesSearchResponse = {
  results: NotesSearchResult[];
  chapter_results: NotesSearchResult[];
  page_results: NotesSearchResult[];
  pyq_results: NotesSearchResult[];
  page: number;
  page_size: number;
  notes_total: number;
  has_more: boolean;
};

/** Call the FastAPI backend with the user's Supabase access token. */
export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  if (DEMO) return demoApi(path, options) as Promise<T>;
  const supabase = createClient();
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export async function apiUpload<T = any>(path: string, formData: FormData): Promise<T> {
  if (DEMO) return demoApi(path, { method: "POST" }) as Promise<T>;
  const supabase = createClient();
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    body: formData,
    headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `Upload failed (${res.status})`);
  }
  return res.json();
}

/** Chapter-related API helpers */
export async function getDocumentChapters(docId: string, opts: { examId?: string | null; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (opts.examId) params.set("exam_id", opts.examId);
  params.set("page", String(opts.page || 1));
  params.set("page_size", String(opts.pageSize || 50));
  return apiFetch<ChapterListResponse>(`/api/documents/${docId}/chapters?${params}`);
}

export async function getChapterNotes(chapterId: string, opts: { noteKey?: string | null; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (opts.noteKey) params.set("note_key", opts.noteKey);
  params.set("page", String(opts.page || 1));
  params.set("page_size", String(opts.pageSize || 5));
  return apiFetch<ChapterNotesResponse>(`/api/ai/chapter/${chapterId}/notes?${params}`);
}

export async function createBookChapter(docId: string, chapter: { title: string; start_page: number; end_page: number; chapter_index?: number }) {
  return apiFetch<{ chapter: BookChapter }>(`/api/documents/${docId}/chapters`, {
    method: "POST",
    body: JSON.stringify(chapter),
  });
}

export async function updateBookChapter(docId: string, chapterId: string, updates: { title?: string; start_page?: number; end_page?: number }) {
  return apiFetch<{ chapter: BookChapter }>(`/api/documents/${docId}/chapters/${chapterId}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export async function updateChapterProgress(docId: string, chapterId: string, action: "open" | "complete" | "uncomplete") {
  return apiFetch<{ progress: ChapterProgress }>(`/api/documents/${docId}/chapters/${chapterId}/progress`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

export async function regenerateChapterNotes(docId: string, chapterIndex: number, opts: {
  outputs?: string[];
  language?: string;
  exam_id?: string | null;
  exam_name?: string | null;
  exam_slug?: string | null;
  mcq_count?: number;
} = {}) {
  return apiFetch<{ generation_id: string; status: string }>(`/api/documents/${docId}/chapters/${chapterIndex}/regenerate`, {
    method: "POST",
    body: JSON.stringify(opts),
  });
}

/** Search across generated notes, chapter titles, pages, and verified PYQs. */
export async function searchNotes(query: string, opts: {
  docId?: string;
  chapterId?: string;
  noteKey?: string;
  examId?: string;
  includePages?: boolean;
  page?: number;
  pageSize?: number;
} = {}) {
  const params = new URLSearchParams({ q: query });
  if (opts.docId) params.set("doc_id", opts.docId);
  if (opts.chapterId) params.set("chapter_id", opts.chapterId);
  if (opts.noteKey) params.set("note_key", opts.noteKey);
  if (opts.examId) params.set("exam_id", opts.examId);
  if (opts.includePages) params.set("include_pages", "true");
  params.set("page", String(opts.page || 1));
  params.set("page_size", String(opts.pageSize || 20));
  return apiFetch<NotesSearchResponse>(`/api/documents/search?${params}`);
}
