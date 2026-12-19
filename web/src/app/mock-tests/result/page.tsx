"use client";

import { useEffect, useState , Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CheckCircle2, XCircle, MinusCircle } from "lucide-react";

function ResultInner() {
  const params = useSearchParams();
  const attemptId = params.get("attempt");
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "correct" | "wrong" | "skipped">("all");

  useEffect(() => {
    if (!attemptId) return;
    apiFetch<any>(`/api/tests/attempts/${attemptId}/result`)
      .then(setData)
      .catch((e) => setError(e.message));
  }, [attemptId]);

  if (error) return <div className="p-10 text-center text-red-600">{error}</div>;
  if (!data) return <div className="p-10 text-center text-slate-500">Loading results…</div>;

  const answers = (data.answers || []).filter((a: any) => {
    if (filter === "all") return true;
    if (filter === "skipped") return a.selected_option === null;
    return filter === "correct" ? a.is_correct : a.selected_option !== null && !a.is_correct;
  });

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-2xl font-bold text-navy-900">Detailed Analysis</h1>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { l: "Score", v: `${data.attempt.score?.toFixed(1)}/${data.attempt.total_marks?.toFixed(0)}` },
          { l: "Accuracy", v: `${data.attempt.accuracy}%` },
          { l: "Correct", v: data.answers?.filter((a: any) => a.is_correct).length },
          { l: "Wrong", v: data.answers?.filter((a: any) => a.selected_option !== null && !a.is_correct).length },
          { l: "Skipped", v: data.answers?.filter((a: any) => a.selected_option === null).length },
        ].map((s) => (
          <Card key={s.l}><CardContent className="p-3 text-center"><p className="text-lg font-bold text-navy-900">{s.v}</p><p className="text-xs text-slate-500">{s.l}</p></CardContent></Card>
        ))}
      </div>

      <div className="mt-6 flex gap-2">
        {(["all", "correct", "wrong", "skipped"] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={cn("rounded-full px-4 py-1.5 text-xs font-medium capitalize", filter === f ? "bg-navy-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>
            {f}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-4">
        {answers.map((a: any, i: number) => (
          <Card key={a.id || i}>
            <CardContent className="p-5">
              <div className="flex items-start gap-3">
                {a.selected_option === null ? <MinusCircle className="mt-0.5 h-5 w-5 text-slate-400" /> : a.is_correct ? <CheckCircle2 className="mt-0.5 h-5 w-5 text-green-500" /> : <XCircle className="mt-0.5 h-5 w-5 text-red-500" />}
                <div className="flex-1">
                  <p className="font-medium text-slate-800">{a.question_text}</p>
                  <div className="mt-2 space-y-1">
                    {(a.options || []).map((opt: string, j: number) => (
                      <p key={j} className={cn("rounded-lg px-3 py-1.5 text-sm",
                        j === a.correct_option ? "bg-green-50 font-medium text-green-800" :
                        j === a.selected_option ? "bg-red-50 text-red-700" : "text-slate-500")}>
                        {String.fromCharCode(65 + j)}. {opt}
                        {j === a.correct_option && " ✓"}
                        {j === a.selected_option && j !== a.correct_option && " (your answer)"}
                      </p>
                    ))}
                  </div>
                  {a.explanation && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">💡 {a.explanation}</p>}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="mt-6 text-center">
        <Link href="/mock-tests" className="text-sm font-medium text-brand hover:underline">← Back to tests</Link>
      </div>
    </div>
  );
}

export default function ResultPage() {
  return <Suspense fallback={null}><ResultInner /></Suspense>;
}
