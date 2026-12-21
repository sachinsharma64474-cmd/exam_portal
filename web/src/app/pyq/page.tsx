"use client";

import { useEffect, useState , Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Repeat, Sparkles, FileUp } from "lucide-react";

// question_bank.correct_answer is free text — it may be an index ("2"),
// a letter ("C"), or the answer text itself. Resolve to an option index.
function correctIdx(q: any): number {
  const opts = q.options || [];
  const ca = String(q.correct_answer ?? "").trim();
  if (!ca) return -1;
  if (/^\d+$/.test(ca)) {
    const n = parseInt(ca, 10);
    if (n >= 0 && n < opts.length) return n;
    // 1-based index fallback
    if (n - 1 >= 0 && n - 1 < opts.length) return n - 1;
  }
  const up = ca.toUpperCase();
  if (/^[A-E]$/.test(up)) {
    const li = up.charCodeAt(0) - 65;
    if (li >= 0 && li < opts.length) return li;
  }
  const ti = opts.findIndex((o: string) => String(o).trim().toLowerCase() === ca.toLowerCase());
  return ti;
}

function PyqInner() {
  const params = useSearchParams();
  const [questions, setQuestions] = useState<any[]>([]);
  const [minYears, setMinYears] = useState(1);
  const [loading, setLoading] = useState(true);
  const [similarFor, setSimilarFor] = useState<string | null>(null);
  const [similarQs, setSimilarQs] = useState<any[]>([]);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch<any>(`/api/pyq/frequent?min_years=${minYears}${params.get("exam") ? `&exam_id=${params.get("exam")}` : ""}`);
        setQuestions(res.questions || []);
      } catch (e) {
        setQuestions([]);
      }
      setLoading(false);
    })();
  }, [minYears, params]);

  async function generateSimilar(q: any) {
    setSimilarFor(q.id);
    setGenerating(true);
    try {
      const res = await apiFetch<any>("/api/pyq/similar-practice", {
        method: "POST",
        body: JSON.stringify({ question_text: q.question_text, count: 3 }),
      });
      setSimilarQs(res.questions || []);
    } catch {
      setSimilarQs([]);
    }
    setGenerating(false);
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-navy-900">Previous Year Question Analyzer</h1>
          <p className="mt-1 text-slate-500">Verified repeated questions from past papers — only real data, no fabricated frequency.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/pyq/upload"><Button size="sm" variant="outline"><FileUp className="h-4 w-4" /> Upload Paper</Button></Link>
          <label className="text-sm text-slate-600">Min. appearances:</label>
          <Input type="number" min={1} max={10} value={minYears} onChange={(e) => setMinYears(Number(e.target.value))} className="h-9 w-20" />
          <span className="text-slate-500">years</span>
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
        ⚠️ Frequency counts are computed only from verified imports in our question bank. "Similar wording" and "same concept" groups are labelled separately — we never invent historical data.
      </div>

      {loading && <p className="mt-8 text-slate-500">Loading…</p>}
      {!loading && questions.length === 0 && (
        <Card className="mt-8"><CardContent className="p-10 text-center text-sm text-slate-500">
          No repeated questions yet. PYQ data is imported and verified by admins — check back soon.
        </CardContent></Card>
      )}

      <div className="mt-6 space-y-4">
        {questions.map((q) => (
          <Card key={q.id} className="animate-fade-up">
            <CardContent className="p-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className="bg-red-50 text-red-700"><Repeat className="mr-1 h-3 w-3" />Appeared in {q.frequency} year{q.frequency > 1 ? "s" : ""}</Badge>
                {q.topic && <Badge className="bg-slate-100 text-slate-600">{q.topic}</Badge>}
                <Badge className="bg-green-50 text-green-700">Verified</Badge>
              </div>
              <p className="mt-3 font-medium text-slate-800">{q.question_text}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {(q.options || []).map((o: string, i: number) => (
                  <span key={i} className={`rounded-lg px-2.5 py-1 text-xs ${i === correctIdx(q) ? "bg-green-100 font-semibold text-green-800" : "bg-slate-100 text-slate-600"}`}>
                    {String.fromCharCode(65 + i)}. {o}
                  </span>
                ))}
                {correctIdx(q) === -1 && q.correct_answer && (
                  <span className="rounded-lg bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800">Ans: {q.correct_answer}</span>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-slate-400">
                  Years: {q.years.join(", ")} • Sources: {q.occurrences?.map((o: any) => o.paper_reference || `p.${o.page_number || "?"}`).join("; ")}
                </p>
                <Button variant="outline" size="sm" onClick={() => generateSimilar(q)} disabled={generating && similarFor === q.id}>
                  <Sparkles className="h-3.5 w-3.5" /> {generating && similarFor === q.id ? "Generating…" : "Similar Practice Qs"}
                </Button>
              </div>
              {similarFor === q.id && similarQs.length > 0 && (
                <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                  <p className="text-xs font-semibold uppercase text-slate-500">AI-suggested similar questions (same concept, new wording)</p>
                  {similarQs.map((sq: any, i: number) => (
                    <div key={i} className="rounded-lg bg-brand/5 p-3 text-sm">
                      <p className="font-medium">{sq.question}</p>
                      <p className="mt-1 text-xs text-slate-500">Answer: {sq.options?.[sq.correct_option]}</p>
                      {sq.explanation && <p className="mt-1 text-xs text-slate-500">{sq.explanation}</p>}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

export default function PyqPage() {
  return <Suspense fallback={null}><PyqInner /></Suspense>;
}
