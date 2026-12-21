"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ClipboardList, Target, TrendingUp, Clock, Award, BrainCircuit } from "lucide-react";

export default function PerformancePage() {
  const router = useRouter();
  const [summary, setSummary] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [analysis, setAnalysis] = useState<any>(null);
  const [plan, setPlan] = useState<any>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      try {
        const [s, h, an] = await Promise.all([
          apiFetch<any>("/api/performance/summary"),
          apiFetch<any>("/api/performance/history?page=1&limit=20"),
          apiFetch<any>("/api/performance/analysis").catch(() => null),
        ]);
        setSummary(s); setHistory(h.items || []); setTotal(h.total || 0); setAnalysis(an);
      } catch (e: any) { setError(e.message); }
    })();
  }, [router]);

  async function loadPage(p: number) {
    setPage(p);
    const h = await apiFetch<any>(`/api/performance/history?page=${p}&limit=20`);
    setHistory(h.items || []);
  }

  async function getPlan() {
    setPlanLoading(true); setError("");
    try { setPlan(await apiFetch("/api/ai/my-analysis")); }
    catch (e: any) { setError(e.message); }
    setPlanLoading(false);
  }

  if (error && !summary) return <div className="p-10 text-center text-red-600">{error}</div>;

  const fmtTime = (s?: number) => s ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : "—";

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">My Performance</h1>
          <p className="text-sm text-slate-500">Complete exam history, trends and AI study plan — based only on your real attempts.</p>
        </div>
        <Button onClick={getPlan} disabled={planLoading}>
          <BrainCircuit className="mr-1 h-4 w-4" /> {planLoading ? "Analyzing…" : "AI Study Plan"}
        </Button>
      </div>
      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}

      {/* Summary cards */}
      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: "Tests Completed", value: summary.completed, icon: ClipboardList },
            { label: "Avg Score", value: summary.average_score ?? "—", icon: Target },
            { label: "Highest Score", value: summary.highest_score ?? "—", icon: Award },
            { label: "Avg Accuracy", value: summary.average_accuracy != null ? `${summary.average_accuracy}%` : "—", icon: TrendingUp },
          ].map((s) => (
            <Card key={s.label}><CardContent className="flex items-center gap-4 p-5">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-navy-50 text-navy-700"><s.icon className="h-5 w-5" /></span>
              <div><p className="text-2xl font-bold text-navy-900">{s.value}</p><p className="text-xs text-slate-500">{s.label}</p></div>
            </CardContent></Card>
          ))}
        </div>
      )}
      {summary && (
        <p className="mt-3 text-xs text-slate-500">
          Study time: {fmtTime(summary.total_study_seconds)} • Pending results: {summary.pending_results}
          {summary.improvement_vs_previous != null && ` • Recent trend: ${summary.improvement_vs_previous >= 0 ? "+" : ""}${summary.improvement_vs_previous}`}
        </p>
      )}

      {/* AI study plan */}
      {plan && (
        <Card className="mt-6"><CardHeader><CardTitle className="text-base">AI Personalized Study Plan</CardTitle></CardHeader>
          <CardContent>
            {plan.weak_topics?.length > 0 && (
              <div className="mb-4">
                <p className="text-xs font-semibold uppercase text-slate-500">Your weak topics (real data)</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {plan.weak_topics.map((w: any) => <Badge key={w.topic} className="bg-red-50 text-red-700">{w.topic} ({w.wrong_count})</Badge>)}
                </div>
              </div>
            )}
            {plan.study_plan?.daily_plan ? (
              <div className="space-y-2">
                {plan.study_plan.daily_plan.map((d: any) => (
                  <div key={d.day} className="rounded-lg border border-slate-200 p-3 text-sm">
                    <p className="font-semibold text-navy-900">Day {d.day}: {d.focus_topic}</p>
                    <p className="mt-1 text-xs text-slate-500">{(d.activities || []).join(" • ")} — {d.practice_questions} practice Qs</p>
                  </div>
                ))}
              </div>
            ) : <p className="text-sm text-slate-500">{plan.message || "Plan generate nahi ho paya."}</p>}
          </CardContent>
        </Card>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {/* History */}
        <Card className="lg:col-span-2"><CardHeader><CardTitle className="text-base">Exam History</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="p-3">Exam</th><th className="p-3">Date</th><th className="p-3">Score</th><th className="p-3">Acc%</th><th className="p-3">Time</th><th className="p-3">Status</th></tr>
              </thead>
              <tbody>
                {history.map((a) => (
                  <tr key={a.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">{a.test_title || "Test"}</td>
                    <td className="p-3 text-slate-500">{a.submitted_at ? new Date(a.submitted_at).toLocaleDateString("en-IN") : "—"}</td>
                    <td className="p-3 font-semibold">{a.score != null ? `${Number(a.score).toFixed(1)}/${Number(a.total_marks || 0).toFixed(0)}` : "—"}</td>
                    <td className="p-3">{a.accuracy != null ? `${Number(a.accuracy).toFixed(0)}%` : "—"}</td>
                    <td className="p-3 text-slate-500">{a.time_taken_seconds ? `${Math.floor(a.time_taken_seconds / 60)}m` : "—"}</td>
                    <td className="p-3">{a.result_pending ? <Badge className="bg-amber-100 text-amber-700">pending</Badge> : a.submitted_at ? <Badge className="bg-green-100 text-green-700">done</Badge> : <Badge className="bg-slate-100">progress</Badge>}</td>
                  </tr>
                ))}
                {!history.length && <tr><td colSpan={6} className="p-8 text-center text-slate-400">No attempts yet.</td></tr>}
              </tbody>
            </table>
            {total > 20 && (
              <div className="flex items-center justify-between border-t p-3 text-xs">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => loadPage(page - 1)}>Prev</Button>
                <span className="text-slate-500">Page {page} of {Math.ceil(total / 20)}</span>
                <Button size="sm" variant="outline" disabled={page * 20 >= total} onClick={() => loadPage(page + 1)}>Next</Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Subject/topic analysis */}
        <Card><CardHeader><CardTitle className="text-base">Weak Areas</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {!analysis && <p className="text-sm text-slate-400">Loading…</p>}
            {analysis?.message && <p className="text-sm text-slate-500">{analysis.message}</p>}
            {analysis?.subjects?.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-500">By Subject (accuracy)</p>
                {analysis.subjects.slice(0, 8).map((s: any) => (
                  <div key={s.name} className="flex items-center justify-between py-1 text-sm">
                    <span className="truncate">{s.name}</span>
                    <span className={s.accuracy >= 60 ? "font-semibold text-green-600" : "font-semibold text-red-500"}>{s.accuracy}% ({s.correct}✓/{s.incorrect}✗)</span>
                  </div>
                ))}
              </div>
            )}
            {analysis?.topics?.length > 0 && (
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Weakest Topics</p>
                {analysis.topics.slice(0, 8).map((s: any) => (
                  <div key={s.name} className="flex items-center justify-between py-1 text-sm">
                    <span className="truncate">{s.name}</span>
                    <span className={s.accuracy >= 60 ? "text-green-600" : "text-red-500"}>{s.accuracy}%</span>
                  </div>
                ))}
              </div>
            )}
            <Link href="/mock-tests"><Button variant="outline" size="sm" className="w-full"><Clock className="mr-1 h-4 w-4" /> Practice weak areas</Button></Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
