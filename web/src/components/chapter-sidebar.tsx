"use client";

import { useEffect, useMemo, useState } from "react";
import {
  getDocumentChapters,
  updateBookChapter,
  createBookChapter,
  updateChapterProgress,
  searchNotes,
} from "@/lib/api";
import type { BookChapter, NotesSearchResult } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  BookOpen,
  Search,
  Loader2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Sparkles,
  Pencil,
  CheckCircle2,
  RefreshCw,
  Plus,
  AlertTriangle,
  History,
} from "lucide-react";

interface ChapterSidebarProps {
  docId: string | null;
  examId?: string | null;
  selectedChapter: BookChapter | null;
  onChapterSelect?: (chapter: BookChapter | null) => void;
  onSearchResultClick?: (result: NotesSearchResult) => void;
  onRegenerateChapter?: (chapter: BookChapter) => void;
  genId?: string | null;
  currentNoteStyle?: "clean" | "notebook";
  className?: string;
}

const OUTPUT_COUNT = 7; // pyq is served from the verified question bank, not generated_notes

function recentKey(docId: string) {
  return `ep_recent_chapters:${docId}`;
}

function readRecent(docId: string): BookChapter[] {
  try {
    const raw = localStorage.getItem(recentKey(docId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
}

function pushRecent(docId: string, chapter: BookChapter) {
  try {
    const next = [chapter, ...readRecent(docId).filter((c) => c.id !== chapter.id)].slice(0, 5);
    localStorage.setItem(recentKey(docId), JSON.stringify(next));
  } catch {}
}

function statusSummary(ch: BookChapter) {
  const status = ch.note_status || {};
  const values = Object.values(status);
  return {
    generated: values.filter((s) => s === "generated").length,
    processing: values.filter((s) => s === "processing").length,
    failed: values.filter((s) => s === "failed").length,
    pending: values.filter((s) => s === "pending").length,
  };
}

export function ChapterSidebar({
  docId,
  examId,
  selectedChapter,
  onChapterSelect,
  onSearchResultClick,
  onRegenerateChapter,
  className,
}: ChapterSidebarProps) {
  const [chapters, setChapters] = useState<BookChapter[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [syllabus, setSyllabus] = useState<ChapterListResponseSyllabus | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<NotesSearchResult[]>([]);
  const [chapterResults, setChapterResults] = useState<NotesSearchResult[]>([]);
  const [pyqResults, setPyqResults] = useState<NotesSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchPage, setSearchPage] = useState(1);
  const [searchHasMore, setSearchHasMore] = useState(false);

  const [recent, setRecent] = useState<BookChapter[]>([]);
  const [editing, setEditing] = useState<BookChapter | null>(null);
  const [editForm, setEditForm] = useState({ title: "", start_page: "", end_page: "" });
  const [adding, setAdding] = useState(false);
  const [addForm, setAddForm] = useState({ title: "", start_page: "", end_page: "" });
  const [saving, setSaving] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);

  async function loadFirstPage() {
    if (!docId) return;
    setLoading(true);
    setError("");
    try {
      const res = await getDocumentChapters(docId, { examId, page: 1, pageSize: 50 });
      setChapters(res.chapters || []);
      setPage(1);
      setHasMore(res.has_more);
      setTotal(res.total || 0);
      setSyllabus(res.syllabus || null);
    } catch (e: any) {
      setError(e.message || "Could not load chapters");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setChapters([]);
    setRecent([]);
    setSearchResults([]);
    setChapterResults([]);
    setPyqResults([]);
    setEditing(null);
    setAdding(false);
    if (docId) {
      setRecent(readRecent(docId));
      loadFirstPage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, examId]);

  async function loadMore() {
    if (!docId || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const next = page + 1;
      const res = await getDocumentChapters(docId, { examId, page: next, pageSize: 50 });
      setChapters((old) => {
        const seen = new Set(old.map((c) => c.id));
        return [...old, ...(res.chapters || []).filter((c) => !seen.has(c.id))];
      });
      setPage(next);
      setHasMore(res.has_more);
      setSyllabus(res.syllabus || syllabus);
    } catch (e: any) {
      setError(e.message || "Could not load more chapters");
    } finally {
      setLoadingMore(false);
    }
  }

  const selectedIndex = useMemo(
    () => chapters.findIndex((c) => c.id === selectedChapter?.id),
    [chapters, selectedChapter?.id]
  );

  function selectChapter(ch: BookChapter | null) {
    if (ch && docId) {
      updateChapterProgress(docId, ch.id, "open")
        .then((res) => {
          setChapters((old) => old.map((c) => c.id === ch.id ? { ...c, progress: { ...(c.progress || {}), ...res.progress } } : c));
        })
        .catch(() => {});
      pushRecent(docId, ch);
      setRecent(readRecent(docId));
    }
    onChapterSelect?.(ch);
  }

  async function handleSearch(more = false) {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      setChapterResults([]);
      setPyqResults([]);
      return;
    }
    setSearching(true);
    try {
      const nextPage = more ? searchPage + 1 : 1;
      const res = await searchNotes(q, { docId: docId || undefined, examId: examId || undefined, page: nextPage, pageSize: 10 });
      if (more) {
        setSearchResults((old) => [...old, ...(res.results || [])]);
        setChapterResults((old) => [...old, ...(res.chapter_results || [])]);
        setPyqResults((old) => [...old, ...(res.pyq_results || [])]);
      } else {
        setSearchResults(res.results || []);
        setChapterResults(res.chapter_results || []);
        setPyqResults(res.pyq_results || []);
      }
      setSearchPage(nextPage);
      setSearchHasMore(res.has_more);
    } catch {
      if (!more) {
        setSearchResults([]);
        setChapterResults([]);
        setPyqResults([]);
      }
    } finally {
      setSearching(false);
    }
  }

  function startEdit(ch: BookChapter) {
    setEditing(ch);
    setEditForm({
      title: ch.title || "",
      start_page: ch.start_page == null ? "" : String(ch.start_page),
      end_page: ch.end_page == null ? "" : String(ch.end_page),
    });
  }

  async function saveEdit() {
    if (!docId || !editing || saving) return;
    setSaving(true);
    try {
      const res = await updateBookChapter(docId, editing.id, {
        title: editForm.title.trim() || undefined,
        start_page: editForm.start_page ? Number(editForm.start_page) : undefined,
        end_page: editForm.end_page ? Number(editForm.end_page) : undefined,
      });
      setChapters((old) => old.map((c) => c.id === editing.id ? { ...c, ...res.chapter } : c));
      setEditing(null);
    } catch (e: any) {
      setError(e.message || "Could not update chapter");
    } finally {
      setSaving(false);
    }
  }

  async function saveNewChapter() {
    if (!docId || saving) return;
    const start = Number(addForm.start_page);
    const end = Number(addForm.end_page);
    if (!addForm.title.trim() || !start || !end) {
      setError("Enter a chapter title and valid page range");
      return;
    }
    setSaving(true);
    try {
      await createBookChapter(docId, { title: addForm.title.trim(), start_page: start, end_page: end });
      setAdding(false);
      setAddForm({ title: "", start_page: "", end_page: "" });
      await loadFirstPage();
    } catch (e: any) {
      setError(e.message || "Could not add chapter");
    } finally {
      setSaving(false);
    }
  }

  async function toggleComplete(ch: BookChapter) {
    if (!docId || actionId) return;
    const next = !(ch.progress?.completed);
    setActionId(ch.id);
    try {
      const res = await updateChapterProgress(docId, ch.id, next ? "complete" : "uncomplete");
      setChapters((old) => old.map((c) => c.id === ch.id ? { ...c, progress: { ...(c.progress || {}), ...res.progress } } : c));
      if (selectedChapter?.id === ch.id) {
        onChapterSelect?.({ ...ch, progress: { ...(ch.progress || {}), ...res.progress } });
      }
    } catch (e: any) {
      setError(e.message || "Could not update progress");
    } finally {
      setActionId(null);
    }
  }

  const uncovered = syllabus?.uncovered_topics || [];

  return (
    <div className={cn("flex h-[70vh] min-h-0 flex-col bg-white md:h-full", className)}>
      <div className="border-b p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-navy-900">
          <BookOpen className="h-4 w-4 text-brand" />
          Book chapters
        </h3>
        <p className="mt-1 text-[11px] text-slate-400">{total ? `${total} detected` : "No chapters loaded"}</p>
      </div>

      <div className="border-b p-3">
        <div className="relative">
          <Search className="absolute left-2 top-2 h-4 w-4 text-slate-400" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSearch()}
            placeholder="Search notes, formulas, PYQs…"
            className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-2 text-sm"
          />
        </div>
        <button
          onClick={() => handleSearch()}
          disabled={searching}
          className="mt-2 w-full rounded-lg bg-brand py-1.5 text-xs font-medium text-white hover:bg-brand/90 disabled:opacity-50"
        >
          {searching ? <Loader2 className="mx-auto h-3 w-3 animate-spin" /> : "Search notes"}
        </button>
      </div>

      {error && (
        <div className="mx-3 mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </div>
      )}

      {searchResults.length > 0 || chapterResults.length > 0 || pyqResults.length > 0 ? (
        <div className="flex-1 overflow-y-auto p-3">
          <p className="mb-2 text-xs font-medium text-slate-500">Search results</p>
          <div className="space-y-2">
            {chapterResults.slice(0, 5).map((r, i) => (
              <button key={`c-${i}`} onClick={() => onSearchResultClick?.(r)} className="w-full rounded-lg border border-slate-200 p-2 text-left text-xs hover:border-brand">
                <p className="font-medium text-navy-900">{r.title}</p>
                <p className="mt-1 truncate text-slate-500">{r.snippet}</p>
                <span className="mt-1 inline-block rounded bg-slate-100 px-1 text-[10px] text-slate-600">chapter</span>
              </button>
            ))}
            {pyqResults.slice(0, 5).map((r, i) => (
              <button key={`p-${i}`} onClick={() => onSearchResultClick?.(r)} className="w-full rounded-lg border border-slate-200 p-2 text-left text-xs hover:border-brand">
                <p className="font-medium text-navy-900">{r.title || "PYQ"}</p>
                <p className="mt-1 line-clamp-2 text-slate-500">{r.snippet}</p>
                <span className="mt-1 inline-block rounded bg-red-50 px-1 text-[10px] text-red-700">PYQ</span>
              </button>
            ))}
            {searchResults.map((r, i) => (
              <button key={`n-${i}`} onClick={() => onSearchResultClick?.(r)} className="w-full rounded-lg border border-slate-200 p-2 text-left text-xs hover:border-brand">
                <p className="font-medium text-navy-900">{r.chapter_title || r.title || "Notes"}</p>
                <p className="mt-1 line-clamp-2 text-slate-500">{r.snippet}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-600">{r.note_key || r.note_type || "note"}</span>
                  {r.chapter_title && <span className="rounded bg-brand/10 px-1 text-[10px] text-brand">{r.chapter_title}</span>}
                </div>
              </button>
            ))}
            {searchHasMore && (
              <button onClick={() => handleSearch(true)} disabled={searching} className="w-full rounded-lg border border-slate-200 py-1.5 text-xs font-medium text-slate-600 hover:border-brand">
                {searching ? "Loading…" : "Load more results"}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {syllabus && (
            <div className="border-b p-3 text-[11px] text-slate-500">
              <p className="flex items-center gap-1 font-medium text-navy-900"><Sparkles className="h-3.5 w-3.5 text-brand" /> Syllabus mapping</p>
              <p className="mt-1">{syllabus.matched_topics?.length || 0} topics matched • {uncovered.length} not covered by this book</p>
              {uncovered.length > 0 && (
                <p className="mt-1 text-amber-700">Not covered: {uncovered.slice(0, 4).join(", ")}{uncovered.length > 4 ? "…" : ""}</p>
              )}
              <p className="mt-1 text-slate-400">Title/topic matches are evidence only — not full syllabus coverage.</p>
            </div>
          )}

          {recent.length > 0 && (
            <div className="border-b p-3">
              <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-500"><History className="h-3 w-3" /> Recent</p>
              <div className="flex flex-wrap gap-1">
                {recent.map((ch) => (
                  <button key={ch.id} onClick={() => selectChapter(chapters.find((c) => c.id === ch.id) || ch)} className="rounded-full border border-slate-200 px-2 py-1 text-[10px] text-slate-600 hover:border-brand">
                    {ch.chapter_index}. {ch.title}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-b px-3 py-2">
            <button
              onClick={() => selectedIndex > 0 && selectChapter(chapters[selectedIndex - 1])}
              disabled={selectedIndex <= 0}
              className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 disabled:opacity-40"
            >
              <ChevronLeft className="h-3 w-3" /> Prev
            </button>
            <span className="text-[11px] text-slate-400">{selectedIndex >= 0 ? `${selectedIndex + 1}/${chapters.length}` : "Book"}</span>
            <button
              onClick={() => selectedIndex >= 0 && selectedIndex < chapters.length - 1 && selectChapter(chapters[selectedIndex + 1])}
              disabled={selectedIndex < 0 || selectedIndex >= chapters.length - 1}
              className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 disabled:opacity-40"
            >
              Next <ChevronRight className="h-3 w-3" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {loading ? (
              <div className="flex items-center justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
            ) : chapters.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
                <FileText className="mx-auto mb-2 h-6 w-6 text-slate-300" />
                No chapters detected. Add a chapter manually if you know the page range.
              </div>
            ) : (
              <div className="space-y-1.5">
                <button
                  onClick={() => selectChapter(null)}
                  className={cn("w-full rounded-lg border p-2 text-left text-xs transition", !selectedChapter ? "border-brand bg-brand/5 font-medium text-navy-900" : "border-slate-200 hover:border-slate-300")}
                >
                  <div className="flex items-center gap-2"><FileText className="h-3.5 w-3.5" />All book notes</div>
                </button>
                {chapters.map((ch) => {
                  const sum = statusSummary(ch);
                  const matched = ch.syllabus_match?.matched_topics?.length || 0;
                  return (
                    <div key={ch.id} className={cn("rounded-lg border transition", selectedChapter?.id === ch.id ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300")}>
                      <button onClick={() => selectChapter(ch)} className="w-full p-2 text-left text-xs">
                        <div className="flex items-start gap-2">
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-600">{ch.chapter_index}</span>
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-navy-900">{ch.title}</p>
                            <p className="mt-0.5 text-[10px] text-slate-500">Pages {ch.start_page ?? "?"}–{ch.end_page ?? "?"}</p>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {ch.progress?.completed && <span className="inline-flex items-center gap-0.5 rounded bg-green-50 px-1.5 py-0.5 text-[10px] text-green-700"><CheckCircle2 className="h-2.5 w-2.5" />Completed</span>}
                              {sum.processing > 0 && <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700">Generating</span>}
                              {sum.generated > 0 && <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">Notes {sum.generated}/{OUTPUT_COUNT}</span>}
                              {sum.generated === 0 && sum.processing === 0 && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">Pending</span>}
                              {syllabus && matched > 0 && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-700">Syllabus {matched}</span>}
                              {syllabus && ch.syllabus_match?.coverage === "none" && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">No syllabus match</span>}
                            </div>
                          </div>
                        </div>
                      </button>
                      <div className="flex items-center gap-1 border-t border-slate-100 px-2 py-1">
                        <button onClick={() => startEdit(ch)} className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] text-slate-500 hover:text-brand"><Pencil className="h-3 w-3" />Edit</button>
                        <button onClick={() => toggleComplete(ch)} disabled={actionId === ch.id} className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] text-slate-500 hover:text-green-700 disabled:opacity-50">
                          {actionId === ch.id ? <Loader2 className="h-3 w-3 animate-spin" /> : ch.progress?.completed ? "Mark incomplete" : "Mark complete"}
                        </button>
                      </div>
                      {editing?.id === ch.id && (
                        <div className="space-y-1.5 border-t border-slate-100 p-2">
                          <input value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} className="w-full rounded border border-slate-200 px-2 py-1 text-xs" placeholder="Chapter title" />
                          <div className="grid grid-cols-2 gap-1.5">
                            <input value={editForm.start_page} onChange={(e) => setEditForm({ ...editForm, start_page: e.target.value })} className="rounded border border-slate-200 px-2 py-1 text-xs" placeholder="Start page" inputMode="numeric" />
                            <input value={editForm.end_page} onChange={(e) => setEditForm({ ...editForm, end_page: e.target.value })} className="rounded border border-slate-200 px-2 py-1 text-xs" placeholder="End page" inputMode="numeric" />
                          </div>
                          <div className="flex gap-1.5">
                            <button onClick={saveEdit} disabled={saving} className="flex-1 rounded bg-brand px-2 py-1 text-[10px] font-medium text-white disabled:opacity-50">{saving ? "Saving…" : "Save"}</button>
                            <button onClick={() => setEditing(null)} className="flex-1 rounded border border-slate-200 px-2 py-1 text-[10px]">Cancel</button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {hasMore && (
                  <button onClick={loadMore} disabled={loadingMore} className="w-full rounded-lg border border-slate-200 py-1.5 text-xs font-medium text-slate-600 hover:border-brand">
                    {loadingMore ? <Loader2 className="mx-auto h-3 w-3 animate-spin" /> : `Load more chapters (${total - chapters.length} left)`}
                  </button>
                )}
              </div>
            )}

            <button onClick={() => setAdding((v) => !v)} className="mt-3 flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 py-2 text-xs text-slate-500 hover:border-brand hover:text-brand">
              <Plus className="h-3.5 w-3.5" /> Add missing chapter
            </button>
            {adding && (
              <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 p-2">
                <input value={addForm.title} onChange={(e) => setAddForm({ ...addForm, title: e.target.value })} className="w-full rounded border border-slate-200 px-2 py-1 text-xs" placeholder="Chapter title (as printed in book)" />
                <div className="grid grid-cols-2 gap-1.5">
                  <input value={addForm.start_page} onChange={(e) => setAddForm({ ...addForm, start_page: e.target.value })} className="rounded border border-slate-200 px-2 py-1 text-xs" placeholder="Start page" inputMode="numeric" />
                  <input value={addForm.end_page} onChange={(e) => setAddForm({ ...addForm, end_page: e.target.value })} className="rounded border border-slate-200 px-2 py-1 text-xs" placeholder="End page" inputMode="numeric" />
                </div>
                <div className="flex gap-1.5">
                  <button onClick={saveNewChapter} disabled={saving} className="flex-1 rounded bg-brand px-2 py-1 text-[10px] font-medium text-white disabled:opacity-50">{saving ? "Saving…" : "Add chapter"}</button>
                  <button onClick={() => setAdding(false)} className="flex-1 rounded border border-slate-200 px-2 py-1 text-[10px]">Cancel</button>
                </div>
              </div>
            )}
          </div>

          {selectedChapter && onRegenerateChapter && (
            <div className="border-t p-3">
              <button
                onClick={() => onRegenerateChapter(selectedChapter)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-1.5 text-xs font-medium text-slate-700 hover:border-brand hover:text-brand"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Regenerate this chapter
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type ChapterListResponseSyllabus = NonNullable<Awaited<ReturnType<typeof getDocumentChapters>>["syllabus"]>;
