"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Flag, ChevronLeft, ChevronRight, Clock, CheckCircle2, XCircle } from "lucide-react";

type Q = { id: string; question_text: string; options: string[]; marks: number; order_index: number };
type Answer = { selected_option: number | null; flagged: boolean; time_spent_seconds: number };

export default function TestRunnerPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [test, setTest] = useState<any>(null);
  const [questions, setQuestions] = useState<Q[]>([]);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [current, setCurrent] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [phase, setPhase] = useState<"loading" | "running" | "submitting" | "done">("loading");
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");
  const startRef = useRef<number>(0);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const [{ data: t }, { data: qs }] = await Promise.all([
        supabase.from("mock_tests").select("*").eq("id", id).eq("is_published", true).single(),
        supabase.from("mock_test_questions").select("id,question_text,options,marks,order_index").eq("test_id", id).order("order_index"),
      ]);
      if (!t || !qs?.length) { setError("Test not found or has no questions."); setPhase("done"); return; }
      setTest(t);
      setQuestions(qs as Q[]);
      try {
        const att = await apiFetch<{ attempt_id: string; started_at?: string }>(`/api/tests/${id}/attempts`, { method: "POST" });
        setAttemptId(att.attempt_id);
        // On a resumed attempt, subtract already-elapsed time so the timer
        // can't be reset by reloading (server enforces the real deadline).
        const elapsed = att.started_at
          ? Math.max(0, Math.floor((Date.now() - new Date(att.started_at).getTime()) / 1000))
          : 0;
        setTimeLeft(Math.max(0, t.duration_minutes * 60 - elapsed));
      } catch (e: any) {
        setError(e.message);
        setPhase("done");
        return;
      }
      setAnswers(Object.fromEntries(qs.map((q) => [q.id, { selected_option: null, flagged: false, time_spent_seconds: 0 }])));
      startRef.current = Date.now();
      setPhase("running");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // timer
  useEffect(() => {
    if (phase !== "running") return;
    const t = setInterval(() => setTimeLeft((s) => s - 1), 1000);
    return () => clearInterval(t);
  }, [phase]);

  // auto-submit on timeout
  useEffect(() => {
    if (phase === "running" && timeLeft <= 0) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeLeft, phase]);

  // Autosave answers every 30s so a closed tab / crash doesn't lose progress.
  // `answers`/`questions` in deps recreate the interval on each change, so
  // the callback always sees the latest state.
  useEffect(() => {
    if (phase !== "running" || !attemptId) return;
    const t = setInterval(() => { saveProgress(); }, 30000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, attemptId, answers, questions]);

  // Warn before leaving mid-test.
  useEffect(() => {
    if (phase !== "running") return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [phase]);

  const q = questions[current];
  const answeredCount = Object.values(answers).filter((a) => a.selected_option !== null).length;

  function setAnswer(qid: string, opt: number | null) {
    setAnswers((prev) => ({ ...prev, [qid]: { ...prev[qid], selected_option: opt } }));
  }
  function toggleFlag(qid: string) {
    setAnswers((prev) => ({ ...prev, [qid]: { ...prev[qid], flagged: !prev[qid].flagged } }));
  }

  async function saveProgress() {
    if (!attemptId) return;
    const elapsed = Math.floor((Date.now() - startRef.current) / 1000);
    const per = Math.floor(elapsed / Math.max(questions.length, 1));
    await apiFetch(`/api/tests/attempts/${attemptId}/answers`, {
      method: "POST",
      body: JSON.stringify({
        answers: questions.map((qq, i) => ({
          question_id: qq.id,
          selected_option: answers[qq.id]?.selected_option ?? null,
          flagged: answers[qq.id]?.flagged ?? false,
          time_spent_seconds: per,
        })),
      }),
    }).catch(() => {});
  }

  async function submit() {
    if (!attemptId || phase !== "running") return;
    setPhase("submitting");
    await saveProgress();
    try {
      const res = await apiFetch<any>(`/api/tests/attempts/${attemptId}/submit`, { method: "POST" });
      setResult(res);
      setPhase("done");
    } catch (e: any) {
      setError(e.message);
      setPhase("running");
    }
  }

  const mm = Math.floor(Math.max(timeLeft, 0) / 60);
  const ss = Math.max(timeLeft, 0) % 60;

  if (phase === "loading") return <div className="p-10 text-center text-slate-500">Loading test…</div>;

  if (phase === "done" && result) {
    const accColor = result.accuracy >= 70 ? "text-green-600" : result.accuracy >= 40 ? "text-amber-600" : "text-red-600";
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Card>
          <CardContent className="p-8 text-center">
            <CheckCircle2 className="mx-auto h-14 w-14 text-green-500" />
            <h1 className="mt-3 text-2xl font-bold text-navy-900">Test Submitted</h1>
            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[
                { label: "Score", value: `${result.score?.toFixed(1)} / ${result.total_marks?.toFixed(0)}` },
                { label: "Accuracy", value: `${result.accuracy}%`, cls: accColor },
                { label: "Correct", value: result.correct, cls: "text-green-600" },
                { label: "Wrong / Skipped", value: `${result.incorrect} / ${result.unattempted}` },
              ].map((s) => (
                <div key={s.label} className="rounded-xl bg-slate-50 p-4">
                  <p className={cn("text-xl font-bold text-navy-900", s.cls)}>{s.value}</p>
                  <p className="text-xs text-slate-500">{s.label}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-sm text-slate-500">Time taken: {Math.floor(result.time_taken_seconds / 60)}m {result.time_taken_seconds % 60}s</p>
            <div className="mt-6 flex justify-center gap-3">
              <Button variant="outline" onClick={async () => {
                const detail = await apiFetch<any>(`/api/tests/attempts/${attemptId}/result`);
                router.push(`/mock-tests/result?attempt=${attemptId}`);
              }}>View Detailed Analysis</Button>
              <Button onClick={() => router.push("/mock-tests")}>More Tests</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error) return <div className="p-10 text-center text-red-600">{error}</div>;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-navy-900">{test?.title}</h1>
          <p className="text-xs text-slate-500">{answeredCount}/{questions.length} answered</p>
        </div>
        <div className={cn("flex items-center gap-2 rounded-xl px-4 py-2 font-mono text-lg font-bold", timeLeft < 300 ? "bg-red-50 text-red-600" : "bg-navy-50 text-navy-800")}>
          <Clock className="h-4 w-4" /> {String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_220px]">
        {/* Question */}
        <Card>
          <CardContent className="p-6">
            <div className="mb-3 flex items-center justify-between">
              <Badge className="bg-navy-50 text-navy-700">Question {current + 1}</Badge>
              <button onClick={() => toggleFlag(q.id)} className={cn("flex items-center gap-1 text-xs", answers[q.id]?.flagged ? "text-amber-500" : "text-slate-400")}>
                <Flag className={cn("h-4 w-4", answers[q.id]?.flagged && "fill-amber-400")} /> {answers[q.id]?.flagged ? "Flagged" : "Flag"}
              </button>
            </div>
            <p className="text-base font-medium leading-relaxed text-slate-800">{q.question_text}</p>
            <div className="mt-5 space-y-2.5">
              {(q.options || []).map((opt, i) => {
                const sel = answers[q.id]?.selected_option === i;
                return (
                  <button
                    key={i}
                    onClick={() => setAnswer(q.id, sel ? null : i)}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-xl border p-3.5 text-left text-sm transition",
                      sel ? "border-brand bg-brand/5 font-medium text-navy-900" : "border-slate-200 hover:border-slate-300"
                    )}
                  >
                    <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold", sel ? "border-brand bg-brand text-white" : "border-slate-300 text-slate-500")}>
                      {String.fromCharCode(65 + i)}
                    </span>
                    {opt}
                  </button>
                );
              })}
            </div>
            <div className="mt-6 flex items-center justify-between">
              <Button variant="outline" onClick={() => setCurrent(Math.max(0, current - 1))} disabled={current === 0}>
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              {current < questions.length - 1 ? (
                <Button onClick={() => setCurrent(current + 1)}>Next <ChevronRight className="h-4 w-4" /></Button>
              ) : (
                <Button onClick={submit} disabled={phase === "submitting"} className="bg-green-600 hover:bg-green-700">
                  {phase === "submitting" ? "Submitting…" : "Submit Test"}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Palette */}
        <Card className="h-fit">
          <CardContent className="p-4">
            <p className="mb-3 text-xs font-semibold uppercase text-slate-500">Questions</p>
            <div className="grid grid-cols-5 gap-1.5 lg:grid-cols-4">
              {questions.map((qq, i) => {
                const a = answers[qq.id];
                return (
                  <button
                    key={qq.id}
                    onClick={() => setCurrent(i)}
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-lg text-xs font-semibold transition",
                      i === current && "ring-2 ring-brand",
                      a?.selected_option !== null ? "bg-brand text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                      a?.flagged && "outline outline-1 outline-amber-400"
                    )}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
            <div className="mt-4 space-y-1 text-[11px] text-slate-500">
              <p className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-brand" /> Answered</p>
              <p className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-slate-100 outline outline-1 outline-slate-300" /> Unanswered</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
