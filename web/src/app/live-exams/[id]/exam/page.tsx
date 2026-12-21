"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { paletteState, PALETTE_STYLE, PALETTE_LEGEND } from "@/lib/palette";
import type { PaletteAnswer } from "@/lib/palette";
import { Flag, ChevronLeft, ChevronRight, Clock, CheckCircle2, AlertTriangle } from "lucide-react";

type Q = { id: string; question_text: string; options: string[]; marks: number; order_index: number; section?: string | null };
type Answer = PaletteAnswer & { time_spent_seconds: number };

export default function LiveExamRunner() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [exam, setExam] = useState<any>(null);
  const [questions, setQuestions] = useState<Q[]>([]);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [sessionToken, setSessionToken] = useState("");
  const [conflict, setConflict] = useState(false);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [current, setCurrent] = useState(0);
  const [visited, setVisited] = useState<Set<number>>(new Set([0]));
  const [timeLeft, setTimeLeft] = useState(0);
  const [phase, setPhase] = useState<"loading" | "running" | "review" | "submitting" | "done">("loading");
  const [error, setError] = useState("");
  const startRef = useRef<number>(0);

  // group questions by section (preserve order)
  const sections = useMemo(() => {
    const map = new Map<string, Q[]>();
    for (const q of questions) {
      const s = q.section || "General";
      if (!map.has(s)) map.set(s, []);
      map.get(s)!.push(q);
    }
    return Array.from(map.entries()).map(([name, qs]) => ({ name, qs }));
  }, [questions]);

  const qIndexInSection = useMemo(() => {
    const m = new Map<string, number>();
    sections.forEach((s) => s.qs.forEach((q, i) => m.set(q.id, i + 1)));
    return m;
  }, [sections]);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      try {
        const detail = await apiFetch<any>(`/api/live-exams/${id}`);
        setExam(detail.exam);
        if (!detail.window_open) { setError("Exam window is not open right now."); setPhase("done"); return; }
        const td = await apiFetch<any>(`/api/tests/${id}`);
        const qs = (td.questions || []) as Q[];
        if (!qs.length) { setError("This exam has no questions yet."); setPhase("done"); return; }
        setQuestions(qs);
        // Session token: persisted per exam so refresh keeps the same session.
        // A second device generates a different token -> backend returns 409.
        const storedTok = sessionStorage.getItem(`exam-sess-${id}`);
        const myToken = storedTok || crypto.randomUUID();
        const pendingTakeover = sessionStorage.getItem(`exam-takeover-${id}`) === "1";
        if (pendingTakeover) sessionStorage.removeItem(`exam-takeover-${id}`);
        const att = await apiFetch<{ attempt_id: string; resumed?: boolean; session_token?: string }>(
          `/api/live-exams/${id}/start${pendingTakeover ? "?takeover=true" : ""}`,
          { method: "POST", headers: { "X-Session-Token": myToken } });
        setAttemptId(att.attempt_id);
        const finalToken = att.session_token || myToken;
        setSessionToken(finalToken);
        sessionStorage.setItem(`exam-sess-${id}`, finalToken);
        // Restore previously saved answers on resume
        const saved = await apiFetch<any>(`/api/tests/attempts/${att.attempt_id}/answers`).catch(() => null);
        const merged: Record<string, Answer> = Object.fromEntries(qs.map((qq) => [qq.id, { selected_option: null, flagged: false, time_spent_seconds: 0 }]));
        for (const a of saved?.answers || []) {
          if (merged[a.question_id]) merged[a.question_id] = {
            selected_option: a.selected_option, flagged: !!a.flagged, time_spent_seconds: a.time_spent_seconds || 0,
          };
        }
        setAnswers(merged);
        const elapsed = detail.my_attempt?.started_at
          ? Math.max(0, Math.floor((Date.now() - new Date(detail.my_attempt.started_at).getTime()) / 1000))
          : 0;
        setTimeLeft(Math.max(0, (detail.exam.duration_minutes || 60) * 60 - elapsed));
        // Base per-question time on the ATTEMPT start (server timestamp),
        // not page load — correct on resume/refresh.
        startRef.current = detail.my_attempt?.started_at
          ? new Date(detail.my_attempt.started_at).getTime()
          : Date.now();
        setPhase("running");
      } catch (e: any) {
        if (String(e?.message || e).includes("session is active")) {
          sessionStorage.setItem(`exam-takeover-${id}`, "1");
          setError("Another exam session is active on a different device. Reload this page to take over the session.");
        } else {
          setError(e.message);
        }
        setPhase("done");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (phase !== "running") return;
    const t = setInterval(() => setTimeLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  useEffect(() => {
    // Authoritative deadline reached -> auto-submit (server enforces anyway).
    if (phase === "running" && timeLeft <= 0) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft, phase]);

  useEffect(() => {
    if (phase !== "running" || !attemptId) return;
    const t = setInterval(() => { saveProgress(); }, 30000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, attemptId, answers, questions]);

  useEffect(() => {
    if (phase !== "running") return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [phase]);

  const q = questions[current];
  const answeredCount = Object.values(answers).filter((a) => a.selected_option !== null).length;
  const flaggedCount = Object.values(answers).filter((a) => a.flagged).length;

  function goTo(i: number) {
    setCurrent(Math.max(0, Math.min(questions.length - 1, i)));
    setVisited((s) => new Set(s).add(i));
    saveProgress(); // persist on every navigation — refresh/reconnect safe
  }
  function setAnswer(qid: string, opt: number | null) {
    setAnswers((prev) => ({ ...prev, [qid]: { ...prev[qid], selected_option: opt } }));
  }
  function toggleFlag(qid: string) {
    setAnswers((prev) => ({ ...prev, [qid]: { ...prev[qid], flagged: !prev[qid].flagged } }));
  }
  function clearResponse() {
    if (!q) return;
    setAnswer(q.id, null);
  }
  // Government-style: flag current question and move to next
  function markForReviewAndNext() {
    if (!q) return;
    toggleFlag(q.id);
    goTo(current + 1);
  }

  const sessHeaders = (): Record<string, string> => (sessionToken ? { "X-Session-Token": sessionToken } : {});

  async function saveProgress() {
    if (!attemptId) return;
    const elapsed = Math.floor((Date.now() - startRef.current) / 1000);
    const per = Math.floor(elapsed / Math.max(questions.length, 1));
    await apiFetch(`/api/tests/attempts/${attemptId}/answers`, {
      method: "POST",
      headers: sessHeaders(),
      body: JSON.stringify({
        answers: questions.map((qq) => ({
          question_id: qq.id,
          selected_option: answers[qq.id]?.selected_option ?? null,
          flagged: answers[qq.id]?.flagged ?? false,
          time_spent_seconds: per,
        })),
      }),
    }).catch(() => {});
  }

  function goReview() { setPhase("review"); }

  async function submit() {
    if (!attemptId) return;
    setPhase("submitting");
    await saveProgress();
    try {
      await apiFetch(`/api/tests/attempts/${attemptId}/submit`, { method: "POST", headers: sessHeaders() });
      setPhase("done");
    } catch (e: any) { setError(e.message); setPhase("review"); }
  }

  const mm = Math.floor(Math.max(timeLeft, 0) / 60);
  const ss = Math.max(timeLeft, 0) % 60;

  if (phase === "loading") return <div className="p-10 text-center text-slate-500">Loading exam…</div>;

  if (phase === "done") {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <Card><CardContent className="p-10">
          {error ? (
            <><AlertTriangle className="mx-auto h-12 w-12 text-amber-500" /><h1 className="mt-3 text-xl font-bold text-navy-900">{error}</h1>
              <Button className="mt-5" variant="outline" onClick={() => router.push("/live-exams")}>Back to Exams</Button></>
          ) : (
            <><CheckCircle2 className="mx-auto h-14 w-14 text-green-500" />
              <h1 className="mt-3 text-2xl font-bold text-navy-900">Response Submitted</h1>
              <p className="mt-2 text-sm text-slate-500">Aapka exam submit ho gaya. Result exam authority declare karegi — tabhi yahan dikhega.</p>
              <Button className="mt-5" onClick={() => router.push("/live-exams")}>Back to Exams</Button></>
          )}
        </CardContent></Card>
      </div>
    );
  }

  // ---------- REVIEW SCREEN ----------
  if (phase === "review" || phase === "submitting") {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8">
        <Card><CardContent className="p-6">
          <h1 className="text-xl font-bold text-navy-900">Review & Submit</h1>
          <p className="mt-1 text-sm text-slate-500">Submit karne ke baad answers change nahi ho sakte. Ek baar check kar lo.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            {[
              { label: "Answered", value: answeredCount, cls: "text-green-600" },
              { label: "Answered & Marked", value: Object.values(answers).filter((a) => a.selected_option !== null && a.flagged).length, cls: "text-green-700" },
              { label: "Marked for Review", value: Object.values(answers).filter((a) => a.flagged && a.selected_option === null).length, cls: "text-purple-600" },
              { label: "Not Attempted", value: questions.length - answeredCount, cls: "text-red-600" },
            ].map((s) => (
              <div key={s.label} className="rounded-xl bg-slate-50 p-4 text-center">
                <p className={cn("text-2xl font-bold", s.cls)}>{s.value}</p>
                <p className="text-xs text-slate-500">{s.label}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 space-y-2">
            {sections.map((s) => {
              const ans = s.qs.filter((qq) => answers[qq.id]?.selected_option !== null).length;
              return (
                <div key={s.name} className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-2 text-sm">
                  <span className="font-medium text-navy-900">{s.name}</span>
                  <span className="text-slate-500">{ans}/{s.qs.length} answered</span>
                </div>
              );
            })}
          </div>
          <div className="mt-6 flex justify-between">
            <Button variant="outline" onClick={() => setPhase("running")} disabled={phase === "submitting"}>
              <ChevronLeft className="h-4 w-4" /> Go Back
            </Button>
            <Button onClick={submit} disabled={phase === "submitting"} className="bg-green-600 hover:bg-green-700">
              {phase === "submitting" ? "Submitting…" : "Submit Exam"}
            </Button>
          </div>
        </CardContent></Card>
      </div>
    );
  }

  // ---------- QUESTION SCREEN ----------
  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-navy-900">{exam?.title}</h1>
          <p className="text-xs text-slate-500">{answeredCount}/{questions.length} answered • {flaggedCount} flagged</p>
        </div>
        <div className={cn("flex items-center gap-2 rounded-xl px-4 py-2 font-mono text-lg font-bold", timeLeft < 300 ? "bg-red-50 text-red-600" : "bg-navy-50 text-navy-800")}>
          <Clock className="h-4 w-4" /> {String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}
        </div>
      </div>

      {/* Section tabs — click to jump to that section */}
      {sections.length > 1 && (
        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
          {sections.map((s) => {
            const done = s.qs.filter((qq) => answers[qq.id]?.selected_option !== null).length;
            const firstIdx = questions.indexOf(s.qs[0]);
            const active = questions[current]?.section === s.name || (!questions[current]?.section && s.name === "General");
            return (
              <button key={s.name} onClick={() => goTo(firstIdx)}
                className={cn("whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-medium transition",
                  active ? "border-brand bg-brand/10 text-brand" : "border-slate-200 bg-white text-slate-600 hover:border-brand/40")}>
                {s.name} ({done}/{s.qs.length})
              </button>
            );
          })}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_240px]">
        <Card>
          <CardContent className="p-6">
            <div className="mb-3 flex items-center justify-between">
              <Badge className="bg-navy-50 text-navy-700">
                {q.section || "General"} — Q{qIndexInSection.get(q.id)}
              </Badge>
              <button onClick={() => toggleFlag(q.id)} className={cn("flex items-center gap-1 text-xs", answers[q.id]?.flagged ? "text-amber-500" : "text-slate-400")}>
                <Flag className={cn("h-4 w-4", answers[q.id]?.flagged && "fill-amber-400")} /> {answers[q.id]?.flagged ? "Flagged" : "Mark for Review"}
              </button>
            </div>
            <p className="text-base font-medium leading-relaxed text-slate-800">{q.question_text}</p>
            <div className="mt-5 space-y-2.5">
              {(q.options || []).map((opt, i) => {
                const sel = answers[q.id]?.selected_option === i;
                return (
                  <button key={i} onClick={() => setAnswer(q.id, sel ? null : i)}
                    className={cn("flex w-full items-start gap-3 rounded-xl border p-3.5 text-left text-sm transition",
                      sel ? "border-brand bg-brand/5 font-medium text-navy-900" : "border-slate-200 hover:border-slate-300")}>
                    <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold",
                      sel ? "border-brand bg-brand text-white" : "border-slate-300 text-slate-500")}>
                      {String.fromCharCode(65 + i)}
                    </span>
                    {opt}
                  </button>
                );
              })}
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
              <Button variant="outline" onClick={() => goTo(current - 1)} disabled={current === 0}>
                <ChevronLeft className="h-4 w-4" /> Previous
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={clearResponse} disabled={answers[q.id]?.selected_option == null && !answers[q.id]?.flagged}>
                  Clear Response
                </Button>
                <Button variant="outline" onClick={markForReviewAndNext} className="border-purple-300 text-purple-700 hover:bg-purple-50">
                  Mark for Review &amp; Next
                </Button>
                {current < questions.length - 1 ? (
                  <Button onClick={() => goTo(current + 1)}>Save &amp; Next <ChevronRight className="h-4 w-4" /></Button>
                ) : (
                  <Button onClick={goReview} className="bg-green-600 hover:bg-green-700">Review &amp; Submit</Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Palette — government exam style with section groups */}
        <Card className="h-fit">
          <CardContent className="p-4">
            <p className="mb-3 text-xs font-semibold uppercase text-slate-500">Question Palette</p>
            {sections.map((s) => (
              <div key={s.name} className="mb-3">
                <p className="mb-1.5 text-[10px] font-bold uppercase text-slate-400">{s.name}</p>
                <div className="grid grid-cols-6 gap-1">
                  {s.qs.map((qq) => {
                    const gi = questions.indexOf(qq);
                    const st = paletteState(answers[qq.id], visited.has(gi));
                    return (
                      <button key={qq.id} onClick={() => goTo(gi)} title={PALETTE_LEGEND.find(l => l.state === st)?.label}
                        className={cn("flex h-8 w-8 items-center justify-center rounded text-[11px] font-semibold transition",
                          gi === current && "ring-2 ring-offset-1 ring-brand",
                          PALETTE_STYLE[st]
                        )}>
                        {qIndexInSection.get(qq.id)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-[10px] text-slate-500">
              {PALETTE_LEGEND.map((l) => (
                <p key={l.state} className="flex items-center gap-1.5">
                  <span className={cn("flex h-3.5 w-3.5 items-center justify-center rounded text-[8px] font-bold", PALETTE_STYLE[l.state])}>•</span>
                  {l.label}
                </p>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
