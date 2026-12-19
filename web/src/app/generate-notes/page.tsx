"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { apiFetch, apiUpload, getDocumentChapters, getChapterNotes, updateChapterProgress } from "@/lib/api";
import type { BookChapter, ChapterNote, NotesSearchResult, NoteKey } from "@/lib/api";
import { API_URL } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ChapterSidebar } from "@/components/chapter-sidebar";
import {
  Languages, Upload, BookOpen, Search, Sparkles, Loader2, FileText,
  Crown, AlertTriangle, CheckCircle2, GraduationCap, CloudUpload,
  Copy, Printer, Bookmark, RefreshCw, MessageSquare, Download, Trash2,
  XCircle, ChevronRight,
} from "lucide-react";

// ---------- types ----------
type Exam = { id: string; slug: string; name: string; name_hi?: string };
type Doc = { id: string; title: string; status?: string; page_count?: number; source_url?: string };
type BookResult = { source: string; identifier: string; title: string; author?: string; year?: any; url: string; license: string };
type OutputDef = { key: string; label: string; desc: string };
type Note = { id: string; note_type: string; title: string; content: any };

const LANGS = [
  { value: "hi", label: "हिन्दी" },
  { value: "en", label: "English" },
  { value: "hinglish", label: "Hinglish" },
];

const OUTPUTS: OutputDef[] = [
  { key: "short", label: "Short Notes", desc: "Simple explanations, bullet points, key definitions" },
  { key: "detailed", label: "Detailed Notes", desc: "Chapter-wise explanations, examples, concepts" },
  { key: "topics", label: "Important Topics", desc: "High/medium/low priority analysis for your exam" },
  { key: "pyq", label: "Repeated PYQs", desc: "Verified repeated questions from past papers" },
  { key: "mcq", label: "Practice MCQs", desc: "Exam-style questions with answers & explanations" },
  { key: "revision", label: "Complete Revision Notes", desc: "Full revision material in one place" },
  { key: "onepager", label: "One-Page Revision Sheet", desc: "Everything important on a single page" },
  { key: "flashcards", label: "Flashcards", desc: "Q&A cards for quick last-minute revision" },
];

const STEPS = ["Language", "Source", "Exam", "Notes Type", "Generate"];

const NOTE_TABS = [
  { key: "short", label: "Short Notes" },
  { key: "detailed", label: "Detailed Notes" },
  { key: "topics", label: "Important Topics" },
  { key: "pyq", label: "Repeated Questions" },
  { key: "mcq", label: "Practice MCQs" },
  { key: "revision", label: "Revision Notes" },
  { key: "onepager", label: "One-Page Sheet" },
  { key: "flashcards", label: "Flashcards" },
];

export default function GenerateNotesPage() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [exam, setExam] = useState<Exam | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [lang, setLang] = useState("hinglish");
  const [hasBook, setHasBook] = useState<boolean | null>(null);
  const [membership, setMembership] = useState("free");

  // upload
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // book search
  const [bookQuery, setBookQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<BookResult[]>([]);
  const [importing, setImporting] = useState<string | null>(null);
  const [bookError, setBookError] = useState("");

  const [doc, setDoc] = useState<Doc | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set(["short", "detailed"]));

  // generation
  const [genId, setGenId] = useState<string | null>(null);
  const [genStatus, setGenStatus] = useState<{ status: string; stage: string; error?: string } | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("short");
  const [noteStyle, setNoteStyle] = useState<"clean" | "notebook">("clean");
  const [selectedChapter, setSelectedChapter] = useState<BookChapter | null>(null);
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [bookChapters, setBookChapters] = useState<BookChapter[]>([]);
  const [chapterNotes, setChapterNotes] = useState<ChapterNote[]>([]);
  const [chapterGenId, setChapterGenId] = useState<string | null>(null);
  const [chapterNotesLoading, setChapterNotesLoading] = useState(false);
  const [notesScope, setNotesScope] = useState<"book" | "chapter" | null>(null);
  const [hasSavedNotes, setHasSavedNotes] = useState(false);
  const [pyqFocus, setPyqFocus] = useState<string | null>(null);
  const pollRef = useRef<any>(null);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("ep_note_style") : null;
    if (saved === "notebook" || saved === "clean") setNoteStyle(saved);
  }, []);

  function changeStyle(s: "clean" | "notebook") {
    setNoteStyle(s);
    try { localStorage.setItem("ep_note_style", s); } catch {}
  }

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const [{ data: p }, { data: ex }] = await Promise.all([
        supabase.from("profiles").select("membership").eq("id", user.id).single(),
        supabase.from("exams").select("id,slug,name,name_hi").eq("is_active", true),
      ]);
      setMembership(p?.membership || "free");
      setExams(ex || []);
      try {
        const docsRes = await apiFetch<{ documents: Doc[] }>("/api/documents?page_size=20");
        setDocuments(docsRes.documents || []);
      } catch {
        setDocuments([]);
      }
    })();
  }, [router]);

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current); }, []);

  useEffect(() => {
    setSelectedChapter(null);
    setChapterNotes([]);
    setChapterGenId(null);
    setNotesScope(null);
    setHasSavedNotes(false);
    if (!doc?.id) {
      setBookChapters([]);
      return;
    }
    getDocumentChapters(doc.id, { pageSize: 100 })
      .then((res) => setBookChapters(res.chapters || []))
      .catch(() => setBookChapters([]));
    apiFetch<{ generations: any[] }>("/api/ai/generations")
      .then((res) => setHasSavedNotes((res.generations || []).some((g) => g.document_id === doc.id && g.status === "completed")))
      .catch(() => setHasSavedNotes(false));
  }, [doc?.id]);

  const isPremium = membership === "premium";

  // ---------- source handlers ----------
  function pickFile(f?: File | null) {
    if (!f) return;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) {
      setError("Only PDF files are allowed.");
      return;
    }
    if (f.size > 25 * 1024 * 1024) {
      setError("File is too large (max 25 MB).");
      return;
    }
    setError("");
    setFile(f);
  }

  async function doUpload() {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", file.name);
      const res = await apiUpload<any>("/api/documents/upload", fd);
      setDoc({ id: res.document_id, title: file.name, page_count: res.pages });
      setStep(2);
    } catch (e: any) {
      setError(e.message);
    }
    setUploading(false);
  }

  async function searchBooks() {
    if (bookQuery.trim().length < 2) return;
    setSearching(true);
    setBookError("");
    setResults([]);
    try {
      const res = await apiFetch<any>(`/api/books/search?q=${encodeURIComponent(bookQuery)}`);
      setResults(res.results || []);
      if (!res.results?.length) setBookError("No free/public-domain books found. Please upload your own authorized PDF.");
    } catch (e: any) {
      setBookError(e.message);
    }
    setSearching(false);
  }

  async function importBook(b: BookResult) {
    setImporting(b.identifier);
    setBookError("");
    try {
      const res = await apiFetch<any>("/api/books/import", {
        method: "POST",
        body: JSON.stringify({ identifier: b.identifier, title: b.title }),
      });
      setDoc({ id: res.document_id, title: res.title, page_count: res.pages, source_url: res.source_url });
      setStep(2);
    } catch (e: any) {
      setBookError(e.message);
    }
    setImporting(null);
  }

  function toggleOutput(k: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k); else n.add(k);
      return n;
    });
  }

  async function loadBookScope() {
    if (!doc?.id) return;
    try {
      const res = await apiFetch<{ generations: any[] }>("/api/ai/generations");
      const latest = (res.generations || []).find((g) => g.document_id === doc.id && !g.book_chapter_id && g.status === "completed");
      if (!latest) {
        setGenId(null);
        setNotes([]);
        setGenStatus(null);
        setNotesScope(null);
        setStep(3);
        return;
      }
      const detail = await apiFetch<any>(`/api/ai/generations/${latest.id}`);
      setGenId(latest.id);
      setNotes(detail.notes || []);
      setGenStatus({ status: "completed", stage: "Completed" });
      setNotesScope("book");
    } catch {
      // keep current view if history cannot be loaded
    }
  }

  async function loadLatestGeneration() {
    if (!doc?.id) return;
    try {
      const res = await apiFetch<{ generations: any[] }>("/api/ai/generations");
      const latest = (res.generations || []).find((g) => g.document_id === doc.id && g.status === "completed");
      if (!latest) {
        setError("No completed notes generation found for this book yet.");
        return;
      }
      const detail = await apiFetch<any>(`/api/ai/generations/${latest.id}`);
      setGenId(latest.id);
      setNotes(detail.notes || []);
      setGenStatus({ status: "completed", stage: "Completed" });
      setNotesScope(latest.book_chapter_id ? "chapter" : "book");
      if (latest.book_chapter_id) {
        const ch = bookChapters.find((c) => c.id === latest.book_chapter_id) || { id: latest.book_chapter_id, document_id: doc.id, chapter_index: 0, title: latest.exam_name || "Chapter" } as BookChapter;
        setSelectedChapter(ch);
      } else {
        setSelectedChapter(null);
      }
      setStep(4);
    } catch (e: any) {
      setError(e.message || "Could not open saved notes");
    }
  }

  function handleChapterSelect(ch: BookChapter | null) {
    setSelectedChapter(ch);
    setNotesScope(ch ? "chapter" : null);
    if (ch && doc?.id) {
      updateChapterProgress(doc.id, ch.id, "open").catch(() => {});
    } else {
      setNotesScope(null);
      if (step === 4) loadBookScope();
    }
  }

  async function fetchChapterNotes(ch: BookChapter | null = selectedChapter, key: string = tab) {
    if (!ch || key === "pyq") {
      setChapterNotes([]);
      setChapterGenId(null);
      return;
    }
    setChapterNotesLoading(true);
    try {
      const res = await getChapterNotes(ch.id, { noteKey: key, pageSize: 5 });
      setChapterNotes(res.notes || []);
      setChapterGenId(res.generation_id || null);
    } catch {
      setChapterNotes([]);
      setChapterGenId(null);
    } finally {
      setChapterNotesLoading(false);
    }
  }

  useEffect(() => {
    if (step === 4 && selectedChapter && notesScope === "chapter" && genStatus?.status === "completed") {
      fetchChapterNotes(selectedChapter, tab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChapter?.id, tab, genStatus?.status, notesScope, step]);

  async function generateNotes(outputs: string[], chapter: BookChapter | null) {
    if (!doc || outputs.length === 0) return;
    if (!outputs.some((o) => o !== "pyq")) {
      setError("Select at least one AI-generated note type. PYQs are loaded from the verified question bank.");
      return;
    }
    setError("");
    setNotes([]);
    setChapterNotes([]);
    setChapterGenId(null);
    try {
      const res = await apiFetch<any>("/api/ai/generate", {
        method: "POST",
        body: JSON.stringify({
          document_id: doc.id,
          chapter_id: chapter?.id || null,
          exam_id: exam?.id || null,
          exam_name: exam?.name || null,
          exam_slug: exam?.slug || null,
          language: lang,
          outputs,
        }),
      });
      setGenId(res.generation_id);
      setGenStatus({ status: "processing", stage: "Starting…" });
      setNotesScope(chapter ? "chapter" : "book");
      if (chapter) setSelectedChapter(chapter);
      setStep(4);
      pollRef.current = setInterval(() => pollGeneration(res.generation_id), 2500);
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function generateSingleChapterNote(ch: BookChapter, key: NoteKey) {
    if (key === "pyq") return;
    await generateNotes([key], ch);
  }

  // ---------- generation ----------
  async function startGeneration() {
    if (!doc || selected.size === 0) return;
    await generateNotes(Array.from(selected), selectedChapter);
  }

  async function regenerateChapter(ch: BookChapter) {
    const outputs = Array.from(selected);
    await generateNotes(outputs.length ? outputs : ["short", "detailed"], ch);
  }

  async function pollGeneration(id: string) {
    try {
      const res = await apiFetch<any>(`/api/ai/generations/${id}`);
      const g = res.generation;
      setGenStatus({ status: g.status, stage: g.stage, error: g.error });
      if (g.status === "completed") {
        clearInterval(pollRef.current);
        setNotes(res.notes || []);
        setNotesScope(g.book_chapter_id ? "chapter" : "book");
        if (g.book_chapter_id && bookChapters.length) {
          const ch = bookChapters.find((c) => c.id === g.book_chapter_id);
          if (ch) setSelectedChapter(ch);
        }
      } else if (g.status === "failed") {
        clearInterval(pollRef.current);
      }
    } catch {
      // transient — keep polling
    }
  }

  // ---------- result helpers ----------
  const scopedNotes = selectedChapter && notesScope === "chapter" ? chapterNotes : notes;
  const currentNote = scopedNotes.find((n) => {
    const map: Record<string, string[]> = {
      short: ["short"], detailed: ["detailed"], topics: ["topics"], mcq: ["mcq"],
      revision: ["revision"], onepager: ["revision"], flashcards: ["flashcards"], pyq: [],
    };
    const types = map[tab] || [];
    if (tab === "onepager") return n.note_type === "revision" && /one.?page/i.test(n.title || "");
    if (tab === "revision") return n.note_type === "revision" && /complete|revision/i.test(n.title || "");
    return types.includes(n.note_type);
  });

  const availableTabs = selectedChapter
    ? NOTE_TABS
    : NOTE_TABS.filter((t) => {
        if (t.key === "pyq") return selected.has("pyq");
        if (t.key === "revision") return notes.some((n) => n.note_type === "revision" && /complete|revision/i.test(n.title || ""));
        if (t.key === "onepager") return notes.some((n) => n.note_type === "revision" && /one.?page/i.test(n.title || ""));
        return notes.some((n) => n.note_type === t.key);
      });

  async function downloadPdf() {
    const targetGenId = selectedChapter && notesScope === "chapter" ? chapterGenId || genId : genId;
    if (!targetGenId) {
      if (selectedChapter) alert("Generate notes for this chapter before downloading a PDF.");
      return;
    }
    const exportNotes = selectedChapter && notesScope === "chapter" ? chapterNotes : notes;
    if (process.env.NEXT_PUBLIC_DEMO_MODE === "true") {
      // demo: download notes as text (real PDF needs backend + reportlab)
      const blob = new Blob([JSON.stringify(exportNotes, null, 2)], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `exampath-notes${noteStyle === "notebook" ? "-notebook" : ""}-demo.txt`; a.click();
      URL.revokeObjectURL(url);
      return;
    }
    // fetch with auth header then trigger blob download
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch(`${API_URL}/api/ai/generations/${targetGenId}/pdf?style=${noteStyle}`, {
      headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
    });
    if (!res.ok) { alert("PDF download failed"); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `exampath-notes-${targetGenId.slice(0, 8)}.pdf`; a.click();
    URL.revokeObjectURL(url);
  }

  async function bookmark() {
    const targetGenId = selectedChapter && notesScope === "chapter" ? chapterGenId || genId : genId;
    if (!targetGenId) return;
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    await supabase.from("bookmarks").insert({ user_id: user.id, target_type: "generation", target_id: targetGenId });
    alert("Saved to your bookmarks!");
  }

  async function deleteGeneration() {
    const targetGenId = selectedChapter && notesScope === "chapter" ? chapterGenId || genId : genId;
    if (!targetGenId || !confirm("Delete this generation and its notes?")) return;
    await apiFetch(`/api/ai/generations/${targetGenId}`, { method: "DELETE" }).catch(() => {});
    setGenId(null); setNotes([]); setChapterNotes([]); setChapterGenId(null); setGenStatus(null); setNotesScope(null); setStep(3);
  }

  function copyNotes() {
    const text = JSON.stringify(currentNote?.content ?? {}, null, 2);
    navigator.clipboard.writeText(text);
    alert("Copied to clipboard!");
  }

  async function handleSearchResult(r: NotesSearchResult) {
    const validTabs = new Set(NOTE_TABS.map((t) => t.key));
    const rawKey = String(r.note_key || r.note_type || "short");
    const noteTab = (validTabs.has(rawKey as any) ? rawKey : rawKey === "notes" ? "short" : "short") as typeof tab;

    if (r.type === "chapter" && r.chapter_id) {
      const existing = bookChapters.find((c) => c.id === r.chapter_id);
      const ch = existing || {
        id: r.chapter_id,
        document_id: r.document_id || doc?.id || "",
        chapter_index: r.chapter_index || 0,
        title: r.chapter_title || r.title || "Chapter",
      } as BookChapter;
      handleChapterSelect(ch);
      return;
    }

    if (r.type === "pyq") {
      setPyqFocus(r.id || r.title || null);
      setTab("pyq");
      return;
    }

    if (r.chapter_id && doc?.id) {
      const existing = bookChapters.find((c) => c.id === r.chapter_id);
      const ch = existing || {
        id: r.chapter_id,
        document_id: r.document_id || doc.id,
        chapter_index: r.chapter_index || 0,
        title: r.chapter_title || "Chapter",
      } as BookChapter;
      handleChapterSelect(ch);
      setTab(noteTab);
      return;
    }

    if (r.generation_id && r.generation_id !== genId) {
      try {
        const detail = await apiFetch<any>(`/api/ai/generations/${r.generation_id}`);
        setGenId(r.generation_id);
        setNotes(detail.notes || []);
        setGenStatus({ status: "completed", stage: "Completed" });
        setNotesScope(detail.generation?.book_chapter_id ? "chapter" : "book");
        setSelectedChapter(null);
      } catch {}
    }
    setTab(noteTab);
  }

  // ---------- render ----------
  const stepValid = [true, !!doc, !!exam, selected.size > 0, true][step];

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <div className="text-center">
        <h1 className="text-3xl font-bold text-navy-900">AI Smart Notes Generator</h1>
        <p className="mt-1 text-slate-500">Turn your study material into exam-ready notes.</p>
        <p className="mt-1 text-sm text-slate-400">Upload your PDF or enter a book title. Get simplified notes, important topics, repeated-question analysis and practice MCQs in minutes.</p>
      </div>

      {/* stepper */}
      <div className="mt-8 flex items-center justify-center gap-2">
        {STEPS.map((s, i) => (
          <div key={s} className="flex items-center gap-2">
            <button onClick={() => i < step && setStep(i)} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium", i === step ? "bg-navy-800 text-white" : i < step ? "bg-brand/10 text-brand" : "bg-slate-100 text-slate-400")}>
              <span className={cn("flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold", i <= step ? "bg-white/20" : "bg-slate-200")}>{i + 1}</span>
              {s}
            </button>
            {i < STEPS.length - 1 && <ChevronRight className="h-3.5 w-3.5 text-slate-300" />}
          </div>
        ))}
      </div>

      {error && (
        <div className="mt-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" /> {error}
        </div>
      )}

      {/* STEP 0: language */}
      {step === 0 && (
        <Card className="mt-6"><CardContent className="p-6">
          <p className="flex items-center gap-2 font-semibold text-navy-900"><Languages className="h-5 w-5 text-brand" /> Choose your language</p>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
            {LANGS.map((l) => (
              <button key={l.value} onClick={() => { setLang(l.value); setStep(1); }} className={cn("rounded-xl border-2 p-5 text-center transition", lang === l.value ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300")}>
                <p className="text-lg font-bold text-navy-900">{l.label}</p>
                <p className="text-xs text-slate-500">{l.value === "hi" ? "Simple Hindi" : l.value === "en" ? "English" : "Hindi + English mix"}</p>
              </button>
            ))}
          </div>
        </CardContent></Card>
      )}

      {/* STEP 1: source */}
      {step === 1 && (
        <Card className="mt-6"><CardContent className="p-6">
          <p className="font-semibold text-navy-900">Do you have the book PDF?</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <button onClick={() => setHasBook(true)} className={cn("rounded-2xl border-2 p-5 text-left transition", hasBook === true ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300")}>
              <Upload className="h-6 w-6 text-brand" />
              <p className="mt-2 font-semibold">Yes, I have a PDF</p>
              <p className="text-xs text-slate-500">Upload your own PDF or study material.</p>
            </button>
            <button onClick={() => setHasBook(false)} className={cn("rounded-2xl border-2 p-5 text-left transition", hasBook === false ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300")}>
              <BookOpen className="h-6 w-6 text-brand" />
              <p className="mt-2 font-semibold">No, I only have the book name</p>
              <p className="text-xs text-slate-500">Search for an available, legally accessible copy.</p>
            </button>
          </div>

          {documents.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-sm font-medium text-navy-900">Or open an uploaded book</p>
              <div className="space-y-2">
                {documents.slice(0, 6).map((d) => (
                  <button key={d.id} onClick={() => { setDoc(d); setHasBook(true); setStep(2); }} className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-left hover:border-brand">
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText className="h-7 w-7 shrink-0 text-brand" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-navy-900">{d.title}</p>
                        <p className="text-xs text-slate-400">{d.page_count ?? "?"} pages • {d.status || "uploaded"}</p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {hasBook === true && (
            <div className="mt-5">
              {!isPremium ? (
                <div className="flex items-center gap-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
                  <Crown className="h-5 w-5" /> PDF upload & notes generation Premium plan ke liye hai. <a href="/pricing" className="font-medium text-brand underline">Upgrade</a>
                </div>
              ) : !doc ? (
                <div
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files?.[0]); }}
                  onClick={() => fileRef.current?.click()}
                  className={cn("cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition", dragOver ? "border-brand bg-brand/5" : "border-slate-300 hover:border-brand/50")}
                >
                  <CloudUpload className="mx-auto h-10 w-10 text-slate-300" />
                  <p className="mt-2 font-medium text-slate-700">{file ? file.name : "Drag and drop your PDF here"}</p>
                  <p className="text-xs text-slate-400">Or browse files</p>
                  <p className="text-xs text-slate-400">PDF only · Maximum file size: 25 MB</p>
                  <input ref={fileRef} type="file" accept=".pdf,application/pdf" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
                </div>
              ) : (
                <div className="flex items-center justify-between rounded-xl border border-green-200 bg-green-50 p-4">
                  <div className="flex items-center gap-3">
                    <FileText className="h-8 w-8 text-green-600" />
                    <div>
                      <p className="text-sm font-semibold text-navy-900">{doc.title}</p>
                      <p className="text-xs text-slate-500">{doc.page_count ?? "?"} sections extracted</p>
                    </div>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => { setDoc(null); setFile(null); }}>Replace</Button>
                </div>
              )}
              {file && !doc && (
                <Button className="mt-3 w-full" onClick={doUpload} disabled={uploading}>
                  {uploading ? <><Loader2 className="h-4 w-4 animate-spin" /> Uploading & extracting text…</> : <><Upload className="h-4 w-4" /> Upload & Extract</>}
                </Button>
              )}
            </div>
          )}

          {hasBook === false && (
            <div className="mt-5">
              <p className="mb-2 text-sm text-slate-600">Enter book name or author… (e.g. <em>"Indian Polity by Laxmikanth"</em>)</p>
              <div className="flex gap-2">
                <Input value={bookQuery} onChange={(e) => setBookQuery(e.target.value)} onKeyDown={(e) => e.key === "Enter" && searchBooks()} placeholder="Enter book name or author..." />
                <Button onClick={searchBooks} disabled={searching}>
                  {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Search
                </Button>
              </div>
              <p className="mt-2 text-xs text-slate-400">We only search free, public-domain and openly licensed copies. Paid books ke liye apna authorized PDF upload karein.</p>

              {results.length > 0 && (
                <div className="mt-4 space-y-2">
                  {results.map((b) => (
                    <div key={b.identifier} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-navy-900">{b.title}</p>
                        <p className="text-xs text-slate-400">{b.author || "Unknown"} {b.year ? `• ${b.year}` : ""} • {b.source}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge className={b.license === "public" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}>{b.license === "public" ? "Free" : "Check"}</Badge>
                        <Button size="sm" variant="outline" onClick={() => importBook(b)} disabled={importing === b.identifier}>
                          {importing === b.identifier ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Use this book"}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {bookError && (
            <div className="mt-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <div><p className="font-semibold">Can't generate notes</p><p>{bookError}</p></div>
            </div>
          )}
        </CardContent></Card>
      )}

      {/* STEP 2: exam */}
      {step === 2 && (
        <Card className="mt-6"><CardContent className="p-6">
          <p className="flex items-center gap-2 font-semibold text-navy-900"><GraduationCap className="h-5 w-5 text-brand" /> Select your target examination</p>
          <p className="mt-1 text-sm text-slate-500">MP Patwari, MPPSC, MP Police, MPESB, MP TET, SSC, Railway…</p>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {exams.map((e) => (
              <button key={e.id} onClick={() => { setExam(e); setStep(3); }} className={cn("rounded-xl border-2 p-4 text-left transition", exam?.id === e.id ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300")}>
                <p className="font-semibold text-navy-900">{e.name_hi || e.name}</p>
                <p className="text-xs text-slate-500">{e.name}</p>
              </button>
            ))}
            <button onClick={() => { setExam({ id: "", slug: "other", name: "Other" }); setStep(3); }} className="rounded-xl border-2 border-dashed border-slate-300 p-4 text-left text-slate-500 hover:border-brand">
              Other
            </button>
          </div>
        </CardContent></Card>
      )}

      {/* STEP 3: notes type */}
      {step === 3 && doc && (
        <Card className="mt-6"><CardContent className="p-6">
          <div className="flex items-center justify-between">
            <p className="font-semibold text-navy-900">{doc.title} — ready!</p>
            <Button variant="ghost" size="sm" onClick={() => { setDoc(null); setStep(1); }}>Change source</Button>
          </div>

          {bookChapters.length > 0 && (
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <p className="text-sm font-semibold text-navy-900">Choose notes scope</p>
              <p className="mt-0.5 text-xs text-slate-500">Generate the whole book once, or pick one detected chapter for focused notes.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button onClick={() => handleChapterSelect(null)} className={cn("rounded-lg border px-3 py-2 text-xs font-medium", !selectedChapter ? "border-brand bg-brand/5 text-navy-900" : "border-slate-200 bg-white text-slate-600 hover:border-brand")}>
                  Whole book
                </button>
                {bookChapters.slice(0, 12).map((ch) => (
                  <button key={ch.id} onClick={() => handleChapterSelect(ch)} className={cn("max-w-[220px] rounded-lg border px-3 py-2 text-left text-xs", selectedChapter?.id === ch.id ? "border-brand bg-brand/5 font-medium text-navy-900" : "border-slate-200 bg-white text-slate-600 hover:border-brand")}>
                    <span className="block truncate">{ch.chapter_index}. {ch.title}</span>
                    <span className="text-[10px] text-slate-400">Pages {ch.start_page ?? "?"}–{ch.end_page ?? "?"}</span>
                  </button>
                ))}
                {bookChapters.length > 12 && <span className="self-center text-xs text-slate-400">+{bookChapters.length - 12} more in chapter panel</span>}
              </div>
            </div>
          )}

          <p className="mt-4 font-semibold text-navy-900">What do you want AI to generate? <span className="text-xs font-normal text-slate-400">(multiple select)</span></p>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {OUTPUTS.map((o) => (
              <button key={o.key} onClick={() => toggleOutput(o.key)} className={cn("rounded-xl border-2 p-3.5 text-left transition", selected.has(o.key) ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300")}>
                <div className="flex items-center gap-2">
                  <span className={cn("flex h-4 w-4 items-center justify-center rounded border", selected.has(o.key) ? "border-brand bg-brand text-white" : "border-slate-300")}>{selected.has(o.key) && "✓"}</span>
                  <p className="text-sm font-semibold text-navy-900">{o.label}</p>
                </div>
                <p className="mt-1 pl-6 text-xs text-slate-500">{o.desc}</p>
              </button>
            ))}
          </div>
          {hasSavedNotes && (
            <Button variant="outline" className="mt-4" onClick={loadLatestGeneration}>
              <BookOpen className="h-4 w-4" /> Open latest saved notes
            </Button>
          )}
        </CardContent></Card>
      )}

      {/* STEP 4: generating / results */}
      {step === 4 && (
        <div className="mt-6">
          {genStatus?.status === "processing" && (
            <Card><CardContent className="p-10 text-center">
              <Loader2 className="mx-auto h-10 w-10 animate-spin text-brand" />
              <p className="mt-4 text-lg font-semibold text-navy-900">Generating your smart notes…</p>
              <p className="mt-1 text-sm text-slate-500">Current stage: <span className="font-medium text-brand">{genStatus.stage}</span></p>
              <p className="mt-3 text-xs text-slate-400">This runs on the server — you can keep this tab open. Large books take a few minutes.</p>
            </CardContent></Card>
          )}

          {genStatus?.status === "failed" && (
            <Card><CardContent className="p-8 text-center">
              <XCircle className="mx-auto h-10 w-10 text-red-500" />
              <p className="mt-3 font-semibold text-navy-900">Generation failed</p>
              <p className="mt-1 text-sm text-red-600">{genStatus.error || "Unknown error"}</p>
              <Button className="mt-4" variant="outline" onClick={() => setStep(3)}>Try again</Button>
            </CardContent></Card>
          )}

          {genStatus?.status === "completed" && notes.length > 0 && (
            <>
              {/* desktop layout: sidebar + main content */}
              <div className="flex gap-4">
                {/* chapter sidebar */}
                <div className="hidden w-72 shrink-0 md:block">
                  <ChapterSidebar
                    docId={doc?.id || null}
                    examId={exam?.id || null}
                    selectedChapter={selectedChapter}
                    onChapterSelect={handleChapterSelect}
                    onRegenerateChapter={regenerateChapter}
                    onSearchResultClick={handleSearchResult}
                    genId={genId}
                    currentNoteStyle={noteStyle}
                  />
                </div>

                {/* main content */}
                <div className="flex-1">
                  {/* action bar */}
                  <div className="mb-4 flex flex-wrap items-center gap-2">
                    {/* reading style toggle */}
                    <div className="flex rounded-xl border border-slate-200 bg-white p-1">
                  <button onClick={() => changeStyle("clean")} className={cn("rounded-lg px-3 py-1.5 text-xs font-medium transition", noteStyle === "clean" ? "bg-navy-800 text-white" : "text-slate-500 hover:text-navy-800")}>Clean Notes</button>
                  <button onClick={() => changeStyle("notebook")} className={cn("rounded-lg px-3 py-1.5 text-xs font-medium transition", noteStyle === "notebook" ? "bg-navy-800 text-white" : "text-slate-500 hover:text-navy-800")}>✍️ Notebook</button>
                </div>
                <Button size="sm" onClick={downloadPdf}><Download className="h-4 w-4" /> {noteStyle === "notebook" ? "Notebook PDF" : "Download PDF"}</Button>
                <Button size="sm" variant="outline" onClick={copyNotes}><Copy className="h-4 w-4" /> Copy</Button>
                <Button size="sm" variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
                <Button size="sm" variant="outline" onClick={bookmark}><Bookmark className="h-4 w-4" /> Bookmark</Button>
                <Button size="sm" variant="outline" onClick={() => { setStep(3); }}><RefreshCw className="h-4 w-4" /> Regenerate</Button>
                <Button size="sm" variant="outline" onClick={() => router.push(`/ai-assistant`)}><MessageSquare className="h-4 w-4" /> Ask AI</Button>
                <Button size="sm" variant="ghost" className="ml-auto text-red-500" onClick={deleteGeneration}><Trash2 className="h-4 w-4" /> Delete</Button>
              </div>

                  {/* mobile chapter toggle */}
                  <div className="mb-4 md:hidden">
                    <details className="rounded-xl border border-slate-200 bg-white">
                      <summary className="flex cursor-pointer items-center gap-2 p-3 text-sm font-medium text-navy-900">
                        <BookOpen className="h-4 w-4 text-brand" />
                        Chapters & Search
                      </summary>
                      <div className="border-t p-3">
                        <ChapterSidebar
                          docId={doc?.id || null}
                          examId={exam?.id || null}
                          selectedChapter={selectedChapter}
                          onChapterSelect={handleChapterSelect}
                          onRegenerateChapter={regenerateChapter}
                          onSearchResultClick={handleSearchResult}
                          genId={genId}
                          currentNoteStyle={noteStyle}
                        />
                      </div>
                    </details>
                  </div>

                  {/* tabs */}
                  <div className="flex gap-1.5 overflow-x-auto rounded-xl bg-slate-100 p-1.5">
                    {availableTabs.map((t) => (
                      <button key={t.key} onClick={() => setTab(t.key)} className={cn("whitespace-nowrap rounded-lg px-3.5 py-2 text-xs font-medium transition", tab === t.key ? "bg-white text-navy-900 shadow-sm" : "text-slate-500 hover:text-navy-800")}>
                        {t.label}
                      </button>
                    ))}
                  </div>

              {/* tab content */}
              <Card className="mt-4"><CardContent className={cn("p-6", noteStyle === "notebook" && "bg-transparent p-0")}>
                <div className={noteStyle === "notebook" ? "nb-page" : ""}>
                {selectedChapter && notesScope === "chapter" && tab !== "pyq" && chapterNotesLoading ? (
                  <div className="flex items-center justify-center py-10 text-sm text-slate-500"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading chapter notes…</div>
                ) : selectedChapter && notesScope === "chapter" && tab !== "pyq" && !currentNote?.content ? (
                  <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center">
                    <BookOpen className="mx-auto h-7 w-7 text-slate-300" />
                    <p className="mt-2 text-sm font-medium text-navy-900">No {NOTE_TABS.find((t) => t.key === tab)?.label || "notes"} for this chapter yet</p>
                    <p className="mt-1 text-xs text-slate-500">Status: {selectedChapter.note_status?.[tab as NoteKey] || "pending"}. Generate only this chapter and note type.</p>
                    <Button className="mt-4" size="sm" onClick={() => generateSingleChapterNote(selectedChapter, tab as NoteKey)}>
                      <Sparkles className="h-4 w-4" /> Generate this note type
                    </Button>
                  </div>
                ) : tab === "pyq" ? (
                  <PyqPanel examId={exam?.id} chapter={selectedChapter} nb={noteStyle === "notebook"} focusId={pyqFocus} />
                ) : tab === "mcq" ? (
                  <McqPractice questions={currentNote?.content?.questions || []} lang={lang} nb={noteStyle === "notebook"} />
                ) : tab === "flashcards" ? (
                  <Flashcards cards={currentNote?.content?.flashcards || []} nb={noteStyle === "notebook"} />
                ) : tab === "topics" ? (
                  <TopicsView topics={currentNote?.content?.topics || []} nb={noteStyle === "notebook"} />
                ) : (
                  <JsonNotesView content={currentNote?.content} nb={noteStyle === "notebook"} />
                )}
                </div>
              </CardContent></Card>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* nav buttons */}
      {step < 4 && (
        <div className="mt-6 flex justify-between">
          <Button variant="outline" onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0}>Back</Button>
          {step === 3 && (
            <Button onClick={startGeneration} disabled={!stepValid || !doc || selected.size === 0} size="lg">
              <Sparkles className="h-4 w-4" /> Generate Smart Notes with AI
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- tab components ----------

function JsonNotesView({ content, nb }: { content: any; nb?: boolean }) {
  if (!content) return <p className="text-sm text-slate-400">Nothing generated for this section.</p>;
  const st = nb
    ? { h2: "nb-h text-base mt-5 mb-1", body: "nb-ink text-base leading-7", bullet: "nb-ink text-base ml-5" }
    : { h2: "text-sm font-bold text-navy-800 mt-4 mb-1", body: "text-sm text-slate-700 leading-relaxed", bullet: "text-sm text-slate-600 ml-4" };
  return (
    <div className="space-y-1">
      {content.title && <h3 className={nb ? "nb-h text-2xl mb-3" : "text-lg font-bold text-navy-900"}>{content.title}</h3>}
      {(content.chapters || []).map((ch: any, i: number) => (
        <div key={i} className="mt-3">
          <p className={st.h2}>{ch.heading}</p>
          {ch.summary && <p className={st.body}>{ch.summary}</p>}
          {(ch.bullets || []).map((b: string, j: number) => <p key={j} className={st.bullet}>• {b}</p>)}
          {(ch.key_facts || []).map((f: string, j: number) => <p key={j} className={nb ? `${st.bullet} nb-mark` : st.bullet}>★ {f}</p>)}
        </div>
      ))}
      {(content.sections || []).map((s: any, i: number) => (
        <div key={i} className="mt-3">
          <p className={st.h2}>{s.topic}</p>
          {s.explanation && <p className={st.body}>{s.explanation}</p>}
          {(s.examples || []).map((e: string, j: number) => <p key={j} className={st.bullet}>Example: {e}</p>)}
          {(s.key_concepts || []).map((c: string, j: number) => <p key={j} className={st.bullet}>• {c}</p>)}
          {(s.facts || []).map((f: string, j: number) => <p key={j} className={nb ? `${st.bullet} nb-mark` : st.bullet}>★ {f}</p>)}
        </div>
      ))}
      {content.complete_revision && <div className="mt-3"><p className={st.h2}>Complete Revision</p><p className={nb ? "nb-ink whitespace-pre-wrap text-base leading-7" : "whitespace-pre-wrap text-sm text-slate-700"}>{content.complete_revision}</p></div>}
      {content.one_page_sheet && <div className="mt-3"><p className={st.h2}>One-Page Sheet</p><p className={nb ? "nb-ink whitespace-pre-wrap text-base leading-7" : "whitespace-pre-wrap text-sm text-slate-700"}>{content.one_page_sheet}</p></div>}
      {(content.formulas || []).length > 0 && <div className="mt-3"><p className={st.h2}>Formulas</p>{content.formulas.map((f: string, i: number) => <p key={i} className={nb ? "nb-box nb-ink text-base my-1" : st.bullet}>ƒ {f}</p>)}</div>}
      {typeof content === "object" && !content.chapters && !content.sections && !content.complete_revision && !content.one_page_sheet && (
        <pre className="mt-3 max-h-[500px] overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-xs text-slate-600">{JSON.stringify(content, null, 2)}</pre>
      )}
    </div>
  );
}

function TopicsView({ topics, nb }: { topics: any[]; nb?: boolean }) {
  if (!topics?.length) return <p className="text-sm text-slate-400">No topic analysis generated.</p>;
  const color = (p: string) => p === "high" ? "bg-red-100 text-red-700" : p === "medium" ? "bg-amber-100 text-amber-700" : "bg-green-100 text-green-700";
  return (
    <div className="space-y-2">
      <p className={nb ? "nb-ink text-sm" : "text-xs text-slate-400"}>Priority is based on syllabus relevance & content analysis — verified PYQ frequency is shown separately in the Repeated Questions tab.</p>
      {topics.map((t: any, i: number) => (
        <div key={i} className={cn("flex items-start gap-3 rounded-xl border p-3", nb ? "border-[#dbe4f0] bg-white/60" : "border-slate-200")}>
          <Badge className={cn("shrink-0", color(t.priority))}>{(t.priority || "").toUpperCase()}</Badge>
          <div>
            <p className={nb ? (t.priority === "high" ? "nb-red text-base font-bold" : "nb-ink text-base font-semibold") : "text-sm font-medium text-navy-900"}>{t.topic}</p>
            <p className={nb ? "nb-ink text-sm opacity-80" : "text-xs text-slate-500"}>{t.reasoning}{t.basis ? ` (${t.basis})` : ""}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

function Flashcards({ cards, nb }: { cards: any[]; nb?: boolean }) {
  const [flipped, setFlipped] = useState<number | null>(null);
  if (!cards?.length) return <p className="text-sm text-slate-400">No flashcards generated.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {cards.map((c: any, i: number) => (
        <button key={i} onClick={() => setFlipped(flipped === i ? null : i)} className={cn("min-h-[110px] rounded-xl border p-4 text-left transition", nb ? "nb-box nb-ink border-[#dbe4f0] bg-[#fffdf5] hover:border-blue-300" : "border-slate-200 bg-slate-50 hover:border-brand")}>
          <p className={nb ? "text-base" : "text-sm font-semibold text-navy-900"}>{flipped === i ? "Answer" : "Q"}: {flipped === i ? c.back : c.front}</p>
          <p className="mt-2 text-[10px] uppercase text-slate-400">{flipped === i ? "tap to flip" : "tap to reveal"}</p>
        </button>
      ))}
    </div>
  );
}

function McqPractice({ questions, lang, nb }: { questions: any[]; lang: string; nb?: boolean }) {
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [submitted, setSubmitted] = useState<Record<number, boolean>>({});
  const [score, setScore] = useState(0);
  if (!questions?.length) return <p className="text-sm text-slate-400">No MCQs generated.</p>;
  const q = questions[idx];
  const sel = answers[idx];
  const isCorrect = sel === q.correct_option;
  const done = Object.keys(submitted).length;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between text-sm">
        <span className="text-slate-500">Question {idx + 1} of {questions.length} • Score: <b className="text-navy-900">{score}</b></span>
        <div className="flex gap-1">{questions.map((_, i) => <span key={i} className={cn("h-2 w-2 rounded-full", submitted[i] ? (answers[i] === questions[i].correct_option ? "bg-green-500" : "bg-red-400") : "bg-slate-200")} />)}</div>
      </div>
      <p className={nb ? "nb-ink text-base font-semibold" : "font-medium text-slate-800"}>{q.question}</p>
      <div className="mt-3 space-y-2">
        {(q.options || []).map((o: string, i: number) => {
          const chosen = sel === i;
          const showResult = submitted[idx];
          return (
            <button key={i} disabled={!!submitted[idx]} onClick={() => setAnswers((a) => ({ ...a, [idx]: i }))}
              className={cn("flex w-full items-start gap-3 rounded-xl border p-3 text-left text-sm transition",
                showResult && i === q.correct_option ? "border-green-400 bg-green-50 font-medium" :
                showResult && chosen ? "border-red-400 bg-red-50" :
                chosen ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300")}>
              <span className="font-bold">{String.fromCharCode(65 + i)}.</span> {o}
              {showResult && i === q.correct_option && <CheckCircle2 className="ml-auto h-4 w-4 text-green-600" />}
            </button>
          );
        })}
      </div>
      {submitted[idx] && (
        <div className={cn("mt-3 rounded-xl p-3 text-sm", isCorrect ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800")}>
          {isCorrect ? "✅ Correct!" : "❌ Incorrect."} {q.explanation && <span className="block mt-1">{q.explanation}</span>}
          {q.source_page && <span className="block mt-1 text-xs opacity-70">Source: page {q.source_page}</span>}
        </div>
      )}
      <div className="mt-4 flex justify-between">
        <Button variant="outline" size="sm" disabled={idx === 0} onClick={() => setIdx(idx - 1)}>← Prev</Button>
        {!submitted[idx] ? (
          <Button size="sm" disabled={sel === undefined} onClick={() => {
            setSubmitted((s) => ({ ...s, [idx]: true }));
            if (sel === q.correct_option) setScore((s) => s + 1);
          }}>Submit Answer</Button>
        ) : idx < questions.length - 1 ? (
          <Button size="sm" onClick={() => setIdx(idx + 1)}>Next →</Button>
        ) : (
          <Badge className="bg-navy-800 px-4 py-2 text-sm">Done! Score: {score}/{questions.length}</Badge>
        )}
      </div>
    </div>
  );
}

function PyqPanel({ examId, chapter, nb, focusId }: { examId?: string; chapter?: BookChapter | null; nb?: boolean; focusId?: string | null }) {
  const [qs, setQs] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setQs(null);
    setLoading(true);
    (async () => {
      try {
        const res = await apiFetch<any>(`/api/pyq/frequent?min_years=1${examId ? `&exam_id=${examId}` : ""}`);
        setQs(res.questions || []);
      } catch { setQs([]); }
      setLoading(false);
    })();
  }, [examId, chapter?.id]);

  const chapterTerms = chapter
    ? [chapter.title, ...(chapter.topics || []), ...(chapter.syllabus_match?.matched_topics || [])]
        .map((t) => String(t || "").toLowerCase())
        .filter((t) => t.length > 2)
    : [];
  let filtered = chapter
    ? (qs || []).filter((q) => {
        const hay = `${q.question_text || ""} ${q.topic || ""} ${q.explanation || ""}`.toLowerCase();
        return chapterTerms.some((term) => hay.includes(term) || term.split(/\s+/).some((token) => token.length > 3 && hay.includes(token)));
      })
    : qs || [];
  if (focusId) {
    const hit = filtered.filter((q) => String(q.id) === String(focusId));
    if (hit.length) filtered = hit;
  }

  if (loading) return <p className="text-sm text-slate-400">Loading verified PYQ data…</p>;
  if (!filtered.length) return <p className="text-sm text-slate-500">{chapter ? "No verified PYQs matched this chapter's title/topics yet." : "Verified previous-year question data is not available for this topic yet."}</p>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">{filtered.length} verified repeated question{filtered.length > 1 ? "s" : ""} found{chapter ? " for this chapter" : " in the question bank"}.</p>
      {filtered.slice(0, 10).map((q) => (
        <div key={q.id} className="rounded-xl border border-slate-200 p-4">
          <div className="flex flex-wrap gap-1.5">
            <Badge className="bg-red-50 text-red-700">{q.frequency} year{q.frequency > 1 ? "s" : ""}</Badge>
            {q.topic && <Badge className="bg-slate-100">{q.topic}</Badge>}
          </div>
          <p className={nb ? "nb-ink mt-2 text-base font-semibold" : "mt-2 text-sm font-medium text-slate-800"}>{q.question_text}</p>
          <p className={nb ? "nb-ink mt-1 text-sm" : "mt-1 text-xs text-slate-500"}>Answer: {q.correct_answer} • Years: {q.years?.join(", ")}</p>
          {q.explanation && <p className={nb ? "nb-ink mt-1 text-sm opacity-80" : "mt-1 text-xs text-slate-400"}>{q.explanation}</p>}
        </div>
      ))}
    </div>
  );
}
