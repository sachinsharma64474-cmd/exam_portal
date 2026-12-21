"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Check, X, Sparkles, BookOpen } from "lucide-react";

export default function AiReviewTab() {
  const [questions, setQuestions] = useState<any[]>([]);
  const [predictions, setPredictions] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    try {
      const [q, p] = await Promise.all([
        apiFetch<any>("/api/admin/ai-questions?status=draft"),
        apiFetch<any>("/api/admin/predictions").catch(() => ({ predictions: [] })),
      ]);
      setQuestions(q.questions || []);
      setPredictions(p.predictions || p.items || []);
    } catch (e: any) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function act(key: string, fn: () => Promise<any>, ok: string) {
    setBusy(key); setError(""); setMsg("");
    try { await fn(); setMsg(ok); await load(); }
    catch (e: any) { setError(e.message); }
    setBusy("");
  }

  const statusCls: Record<string, string> = {
    draft: "bg-amber-100 text-amber-700", approved: "bg-green-100 text-green-700", rejected: "bg-red-100 text-red-700",
  };

  return (
    <div className="space-y-6">
      <Card><CardContent className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-navy-900">AI Exam Predictor</h3>
            <p className="text-xs text-slate-500">Generates predictions from REAL PYQ frequency — drafts need your approval before students see them.</p>
          </div>
          <Button size="sm" disabled={!!busy} onClick={() => act("pred", () => apiFetch("/api/admin/predictions/generate", { method: "POST", body: JSON.stringify({}) }), "Prediction draft generated — review below.")}>
            <Sparkles className="mr-1 h-4 w-4" /> Generate Prediction
          </Button>
        </div>
        <div className="mt-3 space-y-2">
          {predictions.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded-lg border border-slate-200 p-3 text-sm">
              <div>
                <Badge className={statusCls[p.status] || ""}>{p.status}</Badge>
                <span className="ml-2 text-slate-500">{p.kind} • confidence: {p.confidence || "—"} • {new Date(p.created_at).toLocaleDateString("en-IN")}</span>
              </div>
              {p.status === "draft" && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => act(`pa-${p.id}`, () => apiFetch(`/api/admin/predictions/${p.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved" }) }), "Approved — students can now see it.")}>Approve</Button>
                  <Button size="sm" variant="ghost" onClick={() => act(`pr-${p.id}`, () => apiFetch(`/api/admin/predictions/${p.id}`, { method: "PATCH", body: JSON.stringify({ status: "rejected" }) }), "Rejected.")}>Reject</Button>
                  <Button size="sm" onClick={() => act(`gq-${p.id}`, () => apiFetch(`/api/admin/predictions/${p.id}/generate-questions`, { method: "POST", body: JSON.stringify({ count: 5 }) }), "Draft questions created — approve them below.")}><BookOpen className="mr-1 h-3.5 w-3.5" /> +5 Questions</Button>
                </div>
              )}
            </div>
          ))}
          {!predictions.length && <p className="text-xs text-slate-400">No predictions yet — click Generate.</p>}
        </div>
      </CardContent></Card>

      <Card><CardContent className="p-5">
        <h3 className="font-bold text-navy-900">AI Question Review ({questions.length} drafts)</h3>
        <p className="text-xs text-slate-500">Approve publishes optionally into the verified question bank.</p>
        {error && <p className="mt-2 rounded bg-red-50 p-2 text-xs text-red-600">{error}</p>}
        {msg && <p className="mt-2 rounded bg-green-50 p-2 text-xs text-green-700">{msg}</p>}
        <div className="mt-3 max-h-[32rem] space-y-3 overflow-auto">
          {questions.map((q) => (
            <div key={q.id} className="rounded-xl border border-slate-200 p-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge className={statusCls[q.status] || ""}>{q.status}</Badge>
                {q.topic && <Badge className="bg-slate-100 text-slate-600">{q.topic}</Badge>}
                {q.difficulty && <Badge className="bg-blue-50 text-blue-700">{q.difficulty}</Badge>}
              </div>
              <p className="mt-2 text-sm font-medium text-slate-800">{q.question_text}</p>
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                {(q.options || []).map((o: string, i: number) => (
                  <p key={i} className={`rounded px-2 py-1 text-xs ${i === q.correct_option ? "bg-green-50 font-semibold text-green-800" : "bg-slate-50 text-slate-600"}`}>
                    {String.fromCharCode(65 + i)}. {o}
                  </p>
                ))}
              </div>
              {q.explanation && <p className="mt-2 text-xs text-slate-500">💡 {q.explanation}</p>}
              <div className="mt-3 flex gap-2">
                <Button size="sm" disabled={busy === q.id} onClick={() => act(q.id, () => apiFetch(`/api/admin/ai-questions/${q.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved", publish_to_bank: true }) }), "Approved + published to question bank.")}>
                  <Check className="mr-1 h-3.5 w-3.5" /> Approve & Publish
                </Button>
                <Button size="sm" variant="outline" disabled={busy === q.id} onClick={() => act(q.id, () => apiFetch(`/api/admin/ai-questions/${q.id}`, { method: "PATCH", body: JSON.stringify({ status: "approved", publish_to_bank: false }) }), "Approved (kept as AI question).")}>Approve Only</Button>
                <Button size="sm" variant="ghost" disabled={busy === q.id} onClick={() => act(q.id, () => apiFetch(`/api/admin/ai-questions/${q.id}`, { method: "PATCH", body: JSON.stringify({ status: "rejected" }) }), "Rejected.")}>
                  <X className="mr-1 h-3.5 w-3.5" /> Reject
                </Button>
              </div>
            </div>
          ))}
          {!questions.length && <p className="text-sm text-slate-400">No draft questions — generate from a prediction above.</p>}
        </div>
      </CardContent></Card>
    </div>
  );
}
