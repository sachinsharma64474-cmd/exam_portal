"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { apiFetch, apiUpload } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FileUp, Loader2, Sparkles, Trash2, ChevronRight, BookOpen,
  AlertTriangle, CheckCircle2, BarChart3, FileText, GraduationCap,
} from "lucide-react";

type Exam = { id: string; slug: string; name: string };
type Doc = { id: string; title: string; status?: string };
type Paper = { id: string; title?: string; year?: number | null; file_name?: string; page_count?: number; status: string; question_count: number; error?: string };
type TopicStat = {
  id: string; topic: string; chapter?: string | null;
  question_count: number; paper_count: number; year_count: number; years?: number[];
  priority?: "high" | "medium" | "low" | null; reasoning?: string;
  definitions?: string[]; formulas?: string[]; patterns?: string[];
};
type PyqSet = {
  id: string; title?: string; status: string; stage?: string; error?: string;
  stats?: any; report_status?: string; report?: Record<string, any>; created_at: string;
};
type Question = {
  id: string; question_type: string; question_text: string; options?: string[] | null;
  answer?: string | null; explanation?: string | null; topic?: string | null;
  page_number?: number | null; year?: number | null; paper_title?: string | null;
  is_repeated?: boolean; repeat_years?: number[] | null;
};

const LANGS = [
  { value: "hinglish", label: "Hinglish" },
  { value: "hi", label: "हिन्दी" },
  { value: "en", label: "English" },
];

const OUTPUT_BTNS = [
  { key: "short", label: "Short Notes" },
  { key: "detailed", label: "Detailed Notes" },
  { key: "mcq", label: "Practice MCQs" },
  { key: "practice", label: "Expected PYQ-Style" },
  { key: "revision", label: "Quick Revision" },
];

const PRIORITY_STYLE: Record<string, string> = {
  high: "bg-red-100 text-red-700 border-red-200",
  medium: "bg-amber-100 text-amber-700 border-amber-200",
  low: "bg-slate-100 text-slate-600 border-slate-200",
};

export default function PyqAnalyzerPage() {
  const router = useRouter();
  const [membership, setMembership] = useState("free");
  const [exams, setExams] = useState<Exam[]>([]);
  const [documents, setDocuments] = useState<Doc[]>([]);

  const [files, setFiles] = useState<File[]>([]);
  const [examId, setExamId] = useState("");
  const [docId, setDocId] = useState("");
  const [lang, setLang] = useState("hinglish");
  const [title, setTitle] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const [sets, setSets] = useState<PyqSet[]>([]);
  const [active, setActive] = useState<any | null>(null);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [topics, setTopics] = useState<TopicStat[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [qTotal, setQTotal] = useState(0);
  const [qPage, setQPage] = useState(1);
  const [qFilter, setQFilter] = useState<{ topic?: string; repeated?: boolean }>({});
  const [outputSel, setOutputSel] = useState<Set<string>>(new Set(["short", "mcq"]));
  const [genOutputs, setGenOutputs] = useState(false);
  const [view, setView] = useState<"report" | "questions" | "outputs">("report");
  const [openOutput, setOpenOutput] = useState<string | null>(null);
  const pollRef = useRef<any>(null);

  const isPremium = membership !== "free";

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const [{ data: p }, { data: ex }] = await Promise.all([
        supabase.from("profiles").select("membership").eq("id", user.id).single(),
        supabase.from("exams").select("id,slug,name").eq("is_active", true),
      ]);
      setMembership(p?.membership || "free");
      setExams(ex || []);
      try {
        const res = await apiFetch<{ documents: Doc[] }>("/api/documents?page_size=50");
        setDocuments((res.documents || []).filter((d) => d.status === "completed"));
      } catch { setDocuments([]); }
      loadSets();
    })();
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function loadSets() {
    try {
      const res = await apiFetch<{ sets: PyqSet[] }>("/api/pyq-analysis/sets");
      setSets(res.sets || []);
    } catch { setSets([]); }
  }

  async function openSet(id: string) {
    try {
      const res = await apiFetch<any>(`/api/pyq-analysis/sets/${id}`);
      setActive(res.set);
      setPapers(res.papers || []);
      setTopics(res.topics || []);
      setQuestions([]);
      setQTotal(0);
      setView("report");
      if (res.set?.status === "processing") startPolling(id);
      else if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    } catch (e: any) {
      setError(e.message);
    }
  }

  function startPolling(id: string) {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await apiFetch<any>(`/api/pyq-analysis/sets/${id}`);
        setActive(res.set);
        setPapers(res.papers || []);
        setTopics(res.topics || []);
        if (res.set?.status !== "processing") {
          clearInterval(pollRef.current); pollRef.current = null;
          loadSets();
        }
      } catch { /* keep polling */ }
    }, 4000);
  }

  async function upload() {
    if (!files.length) { setError("Select at least one PDF question paper."); return; }
    setUploading(true); setError("");
    try {
      const fd = new FormData();
      files.forEach((f) => fd.append("files", f));
      if (examId) fd.append("exam_id", examId);
      if (docId) fd.append("document_id", docId);
      fd.append("language", lang);
      if (title.trim()) fd.append("title", title.trim());
      const res = await apiUpload<any>("/api/pyq-analysis/sets", fd);
      setFiles([]); setTitle("");
      if (fileRef.current) fileRef.current.value = "";
      await loadSets();
      openSet(res.set_id);
      startPolling(res.set_id);
    } catch (e: any) {
      setError(e.message);
    }
    setUploading(false);
  }

  async function loadQuestions(p = 1) {
    if (!active) return;
    try {
      const params = new URLSearchParams({ page: String(p), page_size: "10" });
      if (qFilter.topic) params.set("topic", qFilter.topic);
      if (qFilter.repeated !== undefined) params.set("repeated", String(qFilter.repeated));
      const res = await apiFetch<any>(`/api/pyq-analysis/sets/${active.id}/questions?${params}`);
      setQuestions(res.questions || []);
      setQTotal(res.total || 0);
      setQPage(p);
    } catch (e: any) { setError(e.message); }
  }

  async function generate() {
    if (!active || outputSel.size === 0) return;
    setGenOutputs(true); setError("");
    try {
      await apiFetch(`/api/pyq-analysis/sets/${active.id}/outputs`, {
        method: "POST",
        body: JSON.stringify({ outputs: Array.from(outputSel), mcq_count: 10 }),
      });
      startPolling(active.id);
    } catch (e: any) { setError(e.message); }
    setGenOutputs(false);
  }

  async function removeSet(id: string) {
    if (!confirm("Delete this analysis and all extracted questions?")) return;
    await apiFetch(`/api/pyq-analysis/sets/${id}`, { method: "DELETE" }).catch(() => {});
    if (active?.id === id) setActive(null);
    loadSets();
  }

  const stats = active?.stats || {};
  const report = active?.report || {};
  const processing = active?.status === "processing";
  const reportProcessing = active?.report_status === "processing";

  // ---------- render ----------
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      <div className="mb-8">
        <h1 className="flex items-center gap-2 text-3xl font-bold text-navy-900">
          <GraduationCap className="h-8 w-8 text-brand" /> AI Previous Year Paper Analyzer
        </h1>
        <p className="mt-1 text-slate-500">
          Upload previous-year papers — AI extracts real questions, computes actual topic frequencies,
          and ranks what to revise. Frequencies are calculated from your papers, never invented.
        </p>
      </div>

      {!isPremium && (
        <Card className="mb-6 border-amber-200 bg-amber-50">
          <CardContent className="flex items-center gap-3 py-4 text-sm text-amber-800">
            <AlertTriangle className="h-5 w-5" />
            PYQ analysis requires a premium membership.{" "}
            <a href="/pricing" className="font-semibold underline">View plans</a>
          </CardContent>
        </Card>
      )}
      {error && (
        <Card className="mb-6 border-red-200 bg-red-50">
          <CardContent className="py-3 text-sm text-red-700">{error}</CardContent>
        </Card>
      )}

      {/* upload card */}
      <Card className="mb-8">
        <CardContent className="space-y-4 py-5">
          <div className="flex flex-wrap items-center gap-3">
            <select value={examId} onChange={(e) => setExamId(e.target.value)}
              className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm">
              <option value="">Select exam (optional)</option>
              {exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            <select value={docId} onChange={(e) => setDocId(e.target.value)}
              className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm">
              <option value="">Compare with textbook (optional)</option>
              {documents.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
            <select value={lang} onChange={(e) => setLang(e.target.value)}
              className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm">
              {LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
            <Input value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="Analysis name (optional)" className="h-10 w-56" />
          </div>
          <div
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); setFiles(Array.from(e.dataTransfer.files).filter((f) => f.name.toLowerCase().endsWith(".pdf"))); }}
            className="cursor-pointer rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-8 text-center hover:border-brand"
          >
            <FileUp className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-2 text-sm font-medium text-slate-700">
              {files.length ? `${files.length} PDF(s) selected` : "Click or drop previous-year paper PDFs (max 10, 25 MB each)"}
            </p>
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" multiple className="hidden"
              onChange={(e) => setFiles(Array.from(e.target.files || []))} />
          </div>
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((f, i) => (
                <Badge key={i} className="border border-slate-200 text-xs">{f.name}</Badge>
              ))}
            </div>
          )}
          <Button onClick={upload} disabled={uploading || !isPremium || !files.length} className="w-full sm:w-auto">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {uploading ? "Uploading…" : "Analyze Papers"}
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        {/* set list */}
        <Card className="h-fit">
          <CardContent className="py-4">
            <p className="mb-3 text-sm font-semibold text-navy-900">Your Analyses</p>
            {sets.length === 0 && <p className="text-xs text-slate-400">No analyses yet.</p>}
            <div className="space-y-2">
              {sets.map((s) => (
                <button key={s.id} onClick={() => openSet(s.id)}
                  className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition ${active?.id === s.id ? "border-brand bg-brand/5" : "border-slate-200 hover:border-slate-300"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-800">{s.title || "Untitled analysis"}</span>
                    {s.status === "processing" && <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                    <span>{new Date(s.created_at).toLocaleDateString()}</span>
                    {s.status === "completed" && <Badge className="border border-slate-200 text-[10px]">done</Badge>}
                    {s.status === "failed" && <Badge className="border border-red-200 text-[10px] text-red-600">failed</Badge>}
                  </div>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* detail */}
        <div>
          {!active ? (
            <Card><CardContent className="py-16 text-center text-sm text-slate-400">
              Select or create an analysis to see the importance report.
            </CardContent></Card>
          ) : (
            <div className="space-y-4">
              {/* status bar */}
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div>
                    <p className="font-semibold text-navy-900">{active.title || "Untitled analysis"}</p>
                    <p className="text-xs text-slate-500">
                      {processing ? active.stage : active.status === "completed" ? "Analysis complete" : active.error || active.status}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {active.status === "completed" && (
                      <Badge className="bg-emerald-100 text-emerald-700">{stats.total_questions ?? 0} questions · {stats.total_papers ?? papers.length} papers</Badge>
                    )}
                    <Button size="sm" variant="outline" onClick={() => removeSet(active.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* tabs */}
              <div className="flex gap-2">
                {([["report", "Importance Report", BarChart3], ["questions", "Questions", FileText], ["outputs", "Notes & Practice", Sparkles]] as const).map(([k, label, Icon]) => (
                  <button key={k} onClick={() => { setView(k); if (k === "questions") loadQuestions(1); }}
                    className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium ${view === k ? "border-brand bg-brand/5 text-brand" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>
                    <Icon className="h-4 w-4" /> {label}
                  </button>
                ))}
              </div>

              {/* REPORT */}
              {view === "report" && (
                <div className="space-y-4">
                  {/* papers */}
                  <Card>
                    <CardContent className="py-4">
                      <p className="mb-2 text-sm font-semibold text-navy-900">Question Papers</p>
                      <div className="space-y-1.5">
                        {papers.map((p) => (
                          <div key={p.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                            <span className="truncate">{p.title || p.file_name}</span>
                            <span className="flex items-center gap-2 text-xs text-slate-500">
                              {p.year && <Badge className="border border-slate-200">{p.year}</Badge>}
                              {p.question_count > 0 && <span>{p.question_count} Qs</span>}
                              {p.status === "failed" && <span className="text-red-500">failed</span>}
                              {p.status === "extracted" && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                            </span>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>

                  {/* topic stats */}
                  <Card>
                    <CardContent className="py-4">
                      <p className="mb-3 text-sm font-semibold text-navy-900">
                        Topic Importance <span className="text-xs font-normal text-slate-400">(real counts from your papers)</span>
                      </p>
                      {topics.length === 0 && <p className="text-sm text-slate-400">No topic stats yet.</p>}
                      <div className="space-y-3">
                        {["high", "medium", "low"].map((pri) => {
                          const list = topics.filter((t) => (t.priority || "medium") === pri);
                          if (!list.length) return null;
                          return (
                            <div key={pri}>
                              <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                                {pri === "high" ? "High Priority" : pri === "medium" ? "Medium Priority" : "Low Priority"}
                              </p>
                              <div className="space-y-1.5">
                                {list.map((t) => (
                                  <button key={t.id}
                                    onClick={() => { setQFilter({ topic: t.topic }); setView("questions"); loadQuestions(1); }}
                                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left hover:border-brand">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-sm font-medium text-slate-800">{t.topic}</span>
                                      <span className="flex items-center gap-1.5 text-xs text-slate-500">
                                        <Badge className={`border text-[10px] ${PRIORITY_STYLE[pri]}`}>{pri}</Badge>
                                        <span>{t.paper_count} papers · {t.question_count} Qs</span>
                                        {t.years?.length ? <span>({t.years.join(", ")})</span> : null}
                                      </span>
                                    </div>
                                    {t.chapter && <p className="mt-0.5 text-xs text-slate-400">Book chapter: {t.chapter}</p>}
                                    {t.reasoning && <p className="mt-0.5 text-xs text-slate-500">{t.reasoning}</p>}
                                    {t.formulas?.length ? <p className="mt-0.5 text-xs text-slate-500">Formulas: {t.formulas.slice(0, 3).join(" · ")}</p> : null}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                </div>
              )}

              {/* QUESTIONS */}
              {view === "questions" && (
                <Card>
                  <CardContent className="py-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-navy-900">
                        Extracted Questions {qTotal ? `(${qTotal})` : ""}
                      </p>
                      <div className="flex gap-2">
                        <Button size="sm" variant={qFilter.repeated ? "default" : "outline"}
                          onClick={() => { const f = qFilter.repeated ? {} : { repeated: true }; setQFilter(f); loadQuestions(1); }}>
                          Repeated only
                        </Button>
                        {qFilter.topic && (
                          <Button size="sm" variant="outline" onClick={() => { setQFilter({}); loadQuestions(1); }}>
                            Clear filter: {qFilter.topic}
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="space-y-2">
                      {questions.map((q) => (
                        <div key={q.id} className="rounded-lg border border-slate-200 px-3 py-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm text-slate-800">{q.question_text}</p>
                            <Badge className="shrink-0 border border-slate-200 text-[10px]">
                              {q.question_type === "practice" ? "AI practice" : "Actual PYQ"}
                            </Badge>
                          </div>
                          {q.options?.length ? (
                            <ul className="mt-1 list-inside list-disc text-xs text-slate-500">
                              {q.options.map((o, i) => <li key={i}>{o}</li>)}
                            </ul>
                          ) : null}
                          <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-slate-400">
                            {q.topic && <span>Topic: {q.topic}</span>}
                            {q.year && <span>Year: {q.year}</span>}
                            {q.paper_title && <span>Paper: {q.paper_title}</span>}
                            {q.page_number && <span>p.{q.page_number}</span>}
                            {q.is_repeated && <span className="font-medium text-brand">Repeated{q.repeat_years?.length ? ` in ${q.repeat_years.join(", ")}` : ""}</span>}
                          </div>
                        </div>
                      ))}
                      {questions.length === 0 && <p className="py-6 text-center text-sm text-slate-400">No questions found.</p>}
                    </div>
                    {qTotal > 10 && (
                      <div className="mt-3 flex items-center justify-center gap-2">
                        <Button size="sm" variant="outline" disabled={qPage <= 1} onClick={() => loadQuestions(qPage - 1)}>Prev</Button>
                        <span className="text-xs text-slate-500">Page {qPage} / {Math.ceil(qTotal / 10)}</span>
                        <Button size="sm" variant="outline" disabled={qPage * 10 >= qTotal} onClick={() => loadQuestions(qPage + 1)}>Next</Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              )}

              {/* OUTPUTS */}
              {view === "outputs" && (
                <div className="space-y-4">
                  {active.status !== "completed" ? (
                    <Card><CardContent className="py-10 text-center text-sm text-slate-400">
                      Wait for the analysis to complete before generating notes.
                    </CardContent></Card>
                  ) : (
                    <>
                      <Card>
                        <CardContent className="py-4">
                          <p className="mb-3 text-sm font-semibold text-navy-900">Generate revision outputs</p>
                          <div className="flex flex-wrap gap-2">
                            {OUTPUT_BTNS.map((o) => (
                              <button key={o.key}
                                onClick={() => setOutputSel((s) => { const n = new Set(s); n.has(o.key) ? n.delete(o.key) : n.add(o.key); return n; })}
                                className={`rounded-lg border px-3 py-2 text-sm font-medium ${outputSel.has(o.key) ? "border-brand bg-brand/5 text-brand" : "border-slate-200 text-slate-600"}`}>
                                {o.label}
                              </button>
                            ))}
                          </div>
                          <Button className="mt-3" onClick={generate} disabled={genOutputs || reportProcessing || outputSel.size === 0}>
                            {reportProcessing || genOutputs ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                            {reportProcessing ? "Generating…" : "Generate Selected"}
                          </Button>
                          {reportProcessing && <p className="mt-2 text-xs text-slate-500">Outputs are being generated — this page updates automatically.</p>}
                        </CardContent>
                      </Card>

                      {OUTPUT_BTNS.filter((o) => report[o.key]).map((o) => {
                        const entry = report[o.key];
                        const open = openOutput === o.key;
                        return (
                          <Card key={o.key}>
                            <CardContent className="py-4">
                              <button className="flex w-full items-center justify-between text-left" onClick={() => setOpenOutput(open ? null : o.key)}>
                                <span className="text-sm font-semibold text-navy-900">{o.label}</span>
                                <ChevronRight className={`h-4 w-4 text-slate-400 transition ${open ? "rotate-90" : ""}`} />
                              </button>
                              {open && (
                                <div className="mt-3">
                                  <OutputView kind={o.key} data={entry?.content} provider={entry?.provider} model={entry?.model} />
                                </div>
                              )}
                            </CardContent>
                          </Card>
                        );
                      })}
                      {Object.keys(report).length === 0 && !reportProcessing && (
                        <p className="text-sm text-slate-400">No outputs generated yet.</p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- output renderers ----------

function OutputView({ kind, data, provider, model }: { kind: string; data: any; provider?: string; model?: string }) {
  if (!data) return <p className="text-sm text-slate-400">No content.</p>;
  return (
    <div>
      {provider && <p className="mb-2 text-[11px] text-slate-400">Generated by {provider} · {model}</p>}
      {kind === "short" && <SectionsView sections={data.sections} />}
      {kind === "detailed" && <SectionsView sections={data.sections} detailed />}
      {kind === "revision" && <RevisionView data={data} />}
      {(kind === "mcq" || kind === "practice") && <QuestionsView data={data} practice={kind === "practice"} />}
      {data.raw && <pre className="whitespace-pre-wrap text-sm text-slate-600">{data.raw}</pre>}
    </div>
  );
}

function SectionsView({ sections, detailed }: { sections?: any[]; detailed?: boolean }) {
  if (!sections?.length) return <p className="text-sm text-slate-400">Nothing generated for this section.</p>;
  return (
    <div className="space-y-3">
      {sections.map((s, i) => (
        <div key={i} className="rounded-lg bg-slate-50 p-3">
          <p className="text-sm font-semibold text-navy-900">{s.topic}</p>
          {s.explanation && <p className="mt-1 text-sm text-slate-600">{s.explanation}</p>}
          {s.points?.length ? <ul className="mt-1 list-inside list-disc text-sm text-slate-600">{s.points.map((p: string, j: number) => <li key={j}>{p}</li>)}</ul> : null}
          {s.examples?.length ? <ul className="mt-1 list-inside list-disc text-sm text-slate-500">{s.examples.map((p: string, j: number) => <li key={j}>{p}</li>)}</ul> : null}
          {s.key_concepts?.length ? <p className="mt-1 text-xs text-slate-500">Key concepts: {s.key_concepts.join(" · ")}</p> : null}
        </div>
      ))}
    </div>
  );
}

function RevisionView({ data }: { data: any }) {
  return (
    <div className="space-y-3 text-sm">
      {data.one_pager && <div className="rounded-lg bg-slate-50 p-3"><p className="font-semibold text-navy-900">One-Page Summary</p><p className="mt-1 whitespace-pre-wrap text-slate-600">{data.one_pager}</p></div>}
      {data.formulas?.length ? <div><p className="font-semibold text-navy-900">Formulas</p><ul className="mt-1 list-inside list-disc text-slate-600">{data.formulas.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul></div> : null}
      {data.key_facts?.length ? <div><p className="font-semibold text-navy-900">Key Facts</p><ul className="mt-1 list-inside list-disc text-slate-600">{data.key_facts.map((f: string, i: number) => <li key={i}>{f}</li>)}</ul></div> : null}
      {data.flashcards?.length ? <div><p className="font-semibold text-navy-900">Flashcards</p><div className="mt-1 space-y-1">{data.flashcards.map((c: any, i: number) => <div key={i} className="rounded border border-slate-200 p-2"><p className="font-medium">Q: {c.front}</p><p className="text-slate-500">A: {c.back}</p></div>)}</div></div> : null}
    </div>
  );
}

function QuestionsView({ data, practice }: { data: any; practice?: boolean }) {
  const qs = data?.questions || [];
  if (!qs.length) return <p className="text-sm text-slate-400">No questions generated.</p>;
  return (
    <div className="space-y-2">
      {practice && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          These are AI-generated practice questions in exam style — they are NOT verified real previous-year questions.
        </p>
      )}
      {qs.map((q: any, i: number) => (
        <div key={i} className="rounded-lg border border-slate-200 p-3">
          <p className="text-sm font-medium text-slate-800">{i + 1}. {q.question}</p>
          {q.options?.length ? (
            <ul className="mt-1 list-inside list-disc text-xs text-slate-500">
              {q.options.map((o: string, j: number) => <li key={j}>{o}{q.correct_option === j ? " ✓" : ""}</li>)}
            </ul>
          ) : null}
          {q.explanation && <p className="mt-1 text-xs text-slate-500">{q.explanation}</p>}
          <p className="mt-1 text-[11px] text-slate-400">{q.difficulty}{q.topic ? ` · ${q.topic}` : ""}</p>
        </div>
      ))}
    </div>
  );
}
