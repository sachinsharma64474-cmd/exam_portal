"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileSearch, CheckCircle2, XCircle, HelpCircle, Trash2, FileText, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-slate-100 text-slate-600",
  processing: "bg-blue-100 text-blue-700",
  verified: "bg-green-100 text-green-700",
  needs_review: "bg-amber-100 text-amber-700",
  rejected: "bg-red-100 text-red-700",
};
const STATUSES = ["", "pending", "processing", "verified", "needs_review", "rejected"];

export default function PapersTab() {
  const [papers, setPapers] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ status: "", q: "", year: "", exam_id: "", date_from: "", date_to: "" });
  const [detail, setDetail] = useState<any>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const pageSize = 15;

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const p = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
      Object.entries(filters).forEach(([k, v]) => { if (v) p.set(k, v); });
      const res = await apiFetch<any>(`/api/admin/papers?${p}`);
      setPapers(res.papers || []); setTotal(res.total || 0);
    } catch (e: any) { setErr(e.message); }
    setLoading(false);
  }, [page, filters]);

  useEffect(() => { load(); }, [load]);

  async function openDetail(id: string) {
    setNotes("");
    try { setDetail(await apiFetch<any>(`/api/admin/papers/${id}`)); }
    catch (e: any) { setErr(e.message); }
  }

  async function act(action: string) {
    if (!detail) return;
    const label = action === "verify" ? "verify" : action === "reject" ? "reject" : "move to review";
    if (!confirm(`Are you sure you want to ${label} this paper?`)) return;
    setBusy(true);
    try {
      await apiFetch(`/api/admin/papers/${detail.submission.id}/review`, {
        method: "POST", body: JSON.stringify({ action, notes }),
      });
      setDetail(null); load();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  }

  async function remove(id: string) {
    if (!confirm("Permanently delete this submission and its file? This is logged in audit.")) return;
    try { await apiFetch(`/api/admin/papers/${id}`, { method: "DELETE" }); setDetail(null); load(); }
    catch (e: any) { setErr(e.message); }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const latestVer = detail?.verifications?.[0];

  return (
    <div>
      {/* filters */}
      <Card><CardContent className="grid gap-2 p-4 sm:grid-cols-3 lg:grid-cols-6">
        <select value={filters.status} onChange={(e) => { setFilters({ ...filters, status: e.target.value }); setPage(1); }}
          className="h-9 rounded-lg border border-slate-300 px-2 text-sm">
          {STATUSES.map((s) => <option key={s} value={s}>{s || "All statuses"}</option>)}
        </select>
        <Input placeholder="Search file / exam…" value={filters.q}
          onChange={(e) => { setFilters({ ...filters, q: e.target.value }); setPage(1); }} className="h-9" />
        <Input placeholder="Year" value={filters.year}
          onChange={(e) => { setFilters({ ...filters, year: e.target.value.replace(/\D/g, "").slice(0, 4) }); setPage(1); }} className="h-9" />
        <Input type="date" value={filters.date_from} onChange={(e) => { setFilters({ ...filters, date_from: e.target.value }); setPage(1); }} className="h-9" />
        <Input type="date" value={filters.date_to} onChange={(e) => { setFilters({ ...filters, date_to: e.target.value }); setPage(1); }} className="h-9" />
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}
        </Button>
      </CardContent></Card>

      {err && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-600">{err}</p>}

      {/* table */}
      <Card className="mt-4"><CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
            <tr><th className="p-3">Paper</th><th className="p-3">Exam</th><th className="p-3">Year</th><th className="p-3">Detected</th><th className="p-3">Status</th><th className="p-3">Submitted</th><th className="p-3"></th></tr>
          </thead>
          <tbody>
            {papers.length === 0 && !loading && (
              <tr><td colSpan={7} className="p-8 text-center text-slate-400">No papers match these filters.</td></tr>
            )}
            {papers.map((p) => (
              <tr key={p.id} className="cursor-pointer border-b last:border-0 hover:bg-slate-50" onClick={() => openDetail(p.id)}>
                <td className="max-w-[220px] truncate p-3 font-medium">{p.file_name}</td>
                <td className="p-3">{p.exam_name || "—"}</td>
                <td className="p-3">{p.year || "—"}</td>
                <td className="p-3 text-xs text-slate-500">{p.detected_exam || "—"}{p.detected_year ? ` ${p.detected_year}` : ""}</td>
                <td className="p-3"><Badge className={cn("text-xs", STATUS_STYLE[p.status])}>{p.status?.replace(/_/g, " ")}</Badge></td>
                <td className="p-3 text-slate-400">{new Date(p.created_at).toLocaleDateString("en-IN")}</td>
                <td className="p-3"><FileSearch className="h-4 w-4 text-slate-400" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent></Card>

      {/* pagination */}
      <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
        <span>{total} submission{total === 1 ? "" : "s"}</span>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
          <span>Page {page} / {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </div>

      {/* detail modal */}
      {detail && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 p-4" onClick={() => setDetail(null)}>
          <div className="mx-auto my-6 max-w-4xl rounded-2xl bg-white p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-lg font-bold text-navy-900">{detail.submission.file_name}</h2>
                <p className="text-sm text-slate-500">
                  {detail.submission.exam_name || detail.submission.detected_exam || "Unknown exam"}
                  {" • "}{detail.submission.year || detail.submission.detected_year || "?"}
                  {" • "}<Badge className={cn("text-xs", STATUS_STYLE[detail.submission.status])}>{detail.submission.status?.replace(/_/g, " ")}</Badge>
                </p>
              </div>
              <button onClick={() => setDetail(null)} className="text-slate-400 hover:text-slate-600">✕</button>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              {/* PDF preview */}
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-400">Original file</p>
                {detail.pdf_url ? (
                  <iframe src={detail.pdf_url} className="h-96 w-full rounded-xl border" title="paper preview" />
                ) : (
                  <div className="flex h-40 items-center justify-center rounded-xl border border-dashed text-sm text-slate-400">
                    <FileText className="mr-2 h-5 w-5" /> No preview available (demo / file missing)
                  </div>
                )}
              </div>

              {/* verification report */}
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-400">AI verification report</p>
                {latestVer ? (
                  <div className="rounded-xl border p-3 text-sm">
                    <p className="mb-2">Confidence: <b>{Math.round((latestVer.confidence || 0) * 100)}%</b></p>
                    <ul className="space-y-1">
                      {Object.entries(latestVer.checks || {}).map(([k, c]: [string, any]) => (
                        <li key={k} className="flex items-start gap-2 text-xs">
                          {c.passed ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-green-600" /> : <XCircle className="mt-0.5 h-3.5 w-3.5 text-red-500" />}
                          <span><b>{k.replace(/_/g, " ")}</b> — {c.detail || (c.passed ? "pass" : "fail")}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : <p className="text-sm text-slate-400">No verification report yet.</p>}

                {/* extracted questions */}
                {(detail.submission.extracted_questions || []).length > 0 && (
                  <div className="mt-3">
                    <p className="mb-1 text-xs font-semibold uppercase text-slate-400">Extracted questions ({detail.submission.extracted_questions.length})</p>
                    <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border p-2 text-xs">
                      {detail.submission.extracted_questions.slice(0, 20).map((q: any, i: number) => (
                        <p key={i}><b>Q{i + 1}.</b> {q.text || q.question || JSON.stringify(q).slice(0, 120)}</p>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* actions */}
            <div className="mt-5 border-t pt-4">
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-400">Reviewer notes</label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes recorded in audit log…" className="mb-3" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" className="bg-green-600 hover:bg-green-700" disabled={busy} onClick={() => act("verify")}>
                  <CheckCircle2 className="h-4 w-4" /> Approve / Verify
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => act("needs_review")}>
                  <HelpCircle className="h-4 w-4" /> Needs Review
                </Button>
                <Button size="sm" variant="destructive" disabled={busy} onClick={() => act("reject")}>
                  <XCircle className="h-4 w-4" /> Reject
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto text-red-500" disabled={busy} onClick={() => remove(detail.submission.id)}>
                  <Trash2 className="h-4 w-4" /> Delete
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
