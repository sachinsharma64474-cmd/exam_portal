"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, ChevronLeft, ChevronRight, CheckCircle2, XCircle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const VS_STYLE: Record<string, string> = {
  verified: "bg-green-100 text-green-700", unverified: "bg-slate-100 text-slate-500",
  needs_review: "bg-amber-100 text-amber-700", rejected: "bg-red-100 text-red-700", auto_verified: "bg-green-100 text-green-700",
};

export default function PyqTab() {
  const [questions, setQuestions] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [verifiedFilter, setVerifiedFilter] = useState("");
  const [detail, setDetail] = useState<any>(null);
  const [fix, setFix] = useState({ correct_answer: "", explanation: "" });
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const pageSize = 15;

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const p = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
      if (q) p.set("q", q);
      if (verifiedFilter) p.set("verified", verifiedFilter);
      const res = await apiFetch<any>(`/api/admin/questions?${p}`);
      setQuestions(res.questions || []); setTotal(res.total || 0);
    } catch (e: any) { setErr(e.message); }
    setLoading(false);
  }, [page, q, verifiedFilter]);

  useEffect(() => { load(); }, [load]);

  async function openDetail(id: string) {
    try {
      const d = await apiFetch<any>(`/api/admin/questions/${id}`);
      setDetail(d);
      setFix({ correct_answer: d.question.correct_answer || "", explanation: d.question.explanation || "" });
    } catch (e: any) { setErr(e.message); }
  }

  async function saveFix(verify?: boolean) {
    if (!detail) return;
    setBusy(true);
    try {
      await apiFetch(`/api/admin/questions/${detail.question.id}/correct`, {
        method: "POST",
        body: JSON.stringify({
          correct_answer: fix.correct_answer || undefined,
          explanation: fix.explanation || undefined,
          is_verified: verify,
          notes: "admin correction",
        }),
      });
      openDetail(detail.question.id); load();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <Input placeholder="Search question text…" value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }} className="h-10 pl-9" />
        </div>
        <select value={verifiedFilter} onChange={(e) => { setVerifiedFilter(e.target.value); setPage(1); }}
          className="h-10 rounded-lg border border-slate-300 px-2 text-sm">
          <option value="">All</option><option value="true">Verified</option><option value="false">Unverified</option>
        </select>
      </div>
      {err && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{err}</p>}

      <Card className="mt-4"><CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th className="p-3">Question</th><th className="p-3">Topic</th><th className="p-3">Answer</th><th className="p-3">Status</th><th className="p-3"></th></tr>
          </thead>
          <tbody>
            {questions.length === 0 && !loading && (
              <tr><td colSpan={5} className="p-8 text-center text-slate-400">No questions found.</td></tr>
            )}
            {questions.map((qq) => (
              <tr key={qq.id} className="cursor-pointer border-b last:border-0 hover:bg-slate-50" onClick={() => openDetail(qq.id)}>
                <td className="max-w-[380px] truncate p-3">{qq.question_text}</td>
                <td className="p-3 text-xs text-slate-500">{qq.topic || "—"}</td>
                <td className="p-3 text-xs">{qq.correct_answer || "—"}</td>
                <td className="p-3"><Badge className={cn("text-xs", VS_STYLE[qq.verification_status] || VS_STYLE.unverified)}>{(qq.verification_status || "unverified").replace(/_/g, " ")}</Badge></td>
                <td className="p-3 text-slate-400">›</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>

      <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
        <span>{total} questions</span>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
          <span>Page {page} / {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 p-4" onClick={() => setDetail(null)}>
          <div className="mx-auto my-6 max-w-2xl rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-bold text-navy-900">Question detail</h2>
              <button onClick={() => setDetail(null)} className="text-slate-400">✕</button>
            </div>
            <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm">{detail.question.question_text}</p>
            {detail.question.options && (
              <ul className="mt-2 space-y-1 text-sm">
                {(detail.question.options as any[]).map((o: any, i: number) => (
                  <li key={i} className={cn("rounded-lg border px-3 py-1.5", o === detail.question.correct_answer ? "border-green-300 bg-green-50" : "")}>
                    {String.fromCharCode(65 + i)}. {typeof o === "object" ? JSON.stringify(o) : o}
                  </li>
                ))}
              </ul>
            )}
            {detail.question.explanation && <p className="mt-2 text-sm text-slate-600">💡 {detail.question.explanation}</p>}

            <div className="mt-4">
              <p className="text-xs font-semibold uppercase text-slate-400">Verified appearances ({detail.occurrences.length})</p>
              <div className="mt-1 space-y-1">
                {detail.occurrences.length === 0 && <p className="text-sm text-slate-400">No recorded occurrences — treat year claims with caution.</p>}
                {detail.occurrences.map((o: any) => (
                  <p key={o.id} className="text-sm text-slate-600">
                    • {detail.exams?.[o.exam_id]?.name || detail.exams?.[detail.question.exam_id]?.name || "Exam"} — <b>{o.year}</b>
                    {o.paper_reference ? ` (${o.paper_reference})` : ""}{o.page_number ? ` p.${o.page_number}` : ""}
                  </p>
                ))}
              </div>
            </div>

            {detail.groups.length > 0 && (
              <p className="mt-3 text-xs text-slate-400">Grouped with {detail.groups.length} related question(s) ({detail.groups[0]?.relation_type}).</p>
            )}

            <div className="mt-4 border-t pt-4">
              <p className="text-xs font-semibold uppercase text-slate-400">Correct / edit</p>
              <div className="mt-2 grid gap-2">
                <Input value={fix.correct_answer} onChange={(e) => setFix({ ...fix, correct_answer: e.target.value })} placeholder="Correct answer" className="h-9" />
                <Input value={fix.explanation} onChange={(e) => setFix({ ...fix, explanation: e.target.value })} placeholder="Explanation" className="h-9" />
              </div>
              <div className="mt-3 flex gap-2">
                <Button size="sm" disabled={busy} onClick={() => saveFix()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save correction"}</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => saveFix(true)}><CheckCircle2 className="h-4 w-4 text-green-600" /> Mark verified</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => saveFix(false)}><XCircle className="h-4 w-4 text-red-500" /> Unverify</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
