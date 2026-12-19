"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckCircle2, XCircle, RefreshCw, Play, Globe, AlertTriangle, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const JOB_STYLE: Record<string, string> = {
  pending: "bg-slate-100 text-slate-600", processing: "bg-blue-100 text-blue-700",
  completed: "bg-green-100 text-green-700", failed: "bg-red-100 text-red-700",
};
const FINDING_STYLE: Record<string, string> = {
  unverified: "bg-slate-100 text-slate-600", needs_review: "bg-amber-100 text-amber-700",
  verified: "bg-green-100 text-green-700", auto_verified: "bg-green-100 text-green-700", rejected: "bg-red-100 text-red-700",
};

export default function ResearchTab() {
  const [jobs, setJobs] = useState<any[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  const [findings, setFindings] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState("needs_review");
  const [query, setQuery] = useState("");
  const [schedule, setSchedule] = useState("manual");
  const [srcForm, setSrcForm] = useState({ name: "", base_url: "", allowed_use: "metadata_only" });
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const [j, f] = await Promise.all([
        apiFetch<any>("/api/admin/research/jobs"),
        apiFetch<any>(`/api/admin/research/findings?status=${statusFilter}`),
      ]);
      setJobs(j.jobs || []); setSources(j.sources || []); setFindings(f.findings || []);
    } catch (e: any) { setErr(e.message); }
    setLoading(false);
  }, [statusFilter]);

  useEffect(() => { load(); }, [load]);

  async function runJob() {
    try {
      await apiFetch("/api/admin/research/jobs", {
        method: "POST",
        body: JSON.stringify({ job_type: "pyq_search", query, schedule }),
      });
      setQuery(""); load();
    } catch (e: any) { setErr(e.message); }
  }

  async function retry(id: string) {
    try { await apiFetch(`/api/admin/research/jobs/${id}/retry`, { method: "POST" }); load(); }
    catch (e: any) { setErr(e.message); }
  }

  async function reviewFinding(id: string, action: string) {
    try {
      await apiFetch(`/api/admin/research/findings/${id}/review`, {
        method: "POST", body: JSON.stringify({ action, notes: "" }),
      });
      load();
    } catch (e: any) { setErr(e.message); }
  }

  async function addSource() {
    if (!srcForm.name || !srcForm.base_url) return;
    try {
      await apiFetch("/api/admin/research/sources", { method: "POST", body: JSON.stringify(srcForm) });
      setSrcForm({ name: "", base_url: "", allowed_use: "metadata_only" }); load();
    } catch (e: any) { setErr(e.message); }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {err && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-600 lg:col-span-2">{err}</p>}

      {/* jobs */}
      <Card><CardContent className="p-4">
        <h3 className="font-bold text-navy-900">Research Jobs</h3>
        <div className="mt-3 flex gap-2">
          <Input placeholder="Search query (e.g. MP Patwari PYQ)" value={query} onChange={(e) => setQuery(e.target.value)} className="h-9" />
          <select value={schedule} onChange={(e) => setSchedule(e.target.value)} className="h-9 rounded-lg border border-slate-300 px-2 text-sm">
            <option value="manual">Manual</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
          </select>
          <Button size="sm" onClick={runJob} disabled={!query}><Play className="h-4 w-4" /> Run</Button>
        </div>
        <div className="mt-3 space-y-2">
          {jobs.length === 0 && <p className="text-sm text-slate-400">No jobs yet.</p>}
          {jobs.map((j) => (
            <div key={j.id} className="flex items-center justify-between gap-2 rounded-xl border p-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{j.job_type} {j.schedule !== "manual" ? `• ${j.schedule}` : ""}</p>
                <p className="text-xs text-slate-400">{j.items_found} found • {j.items_verified} flagged{j.error ? ` • ${j.error.slice(0, 60)}` : ""}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge className={cn("text-xs", JOB_STYLE[j.status])}>{j.status}</Badge>
                {(j.status === "failed" || j.status === "completed") && (
                  <Button variant="ghost" size="sm" onClick={() => retry(j.id)} title="Retry"><RefreshCw className="h-4 w-4" /></Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </CardContent></Card>

      {/* sources */}
      <Card><CardContent className="p-4">
        <h3 className="font-bold text-navy-900">Authorized Sources</h3>
        <div className="mt-3 space-y-2">
          {sources.map((s) => (
            <div key={s.id} className="flex items-center justify-between rounded-xl border p-3 text-sm">
              <div><p className="font-medium">{s.name}</p><p className="text-xs text-slate-400">{s.base_url} • {s.allowed_use}</p></div>
              <Badge className={s.is_active ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-500"}>{s.is_active ? "active" : "off"}</Badge>
            </div>
          ))}
          {sources.length === 0 && <p className="text-sm text-slate-400">No sources configured — add official exam sites below.</p>}
        </div>
        <div className="mt-3 space-y-2 border-t pt-3">
          <Input placeholder="Source name (e.g. MPESB Official)" value={srcForm.name} onChange={(e) => setSrcForm({ ...srcForm, name: e.target.value })} className="h-9" />
          <Input placeholder="https://official-site.gov.in" value={srcForm.base_url} onChange={(e) => setSrcForm({ ...srcForm, base_url: e.target.value })} className="h-9" />
          <div className="flex gap-2">
            <select value={srcForm.allowed_use} onChange={(e) => setSrcForm({ ...srcForm, allowed_use: e.target.value })} className="h-9 flex-1 rounded-lg border border-slate-300 px-2 text-sm">
              <option value="metadata_only">Metadata only</option>
              <option value="facts">Facts + excerpts</option>
              <option value="full_text_authorized">Full text (authorized)</option>
            </select>
            <Button size="sm" variant="outline" onClick={addSource}><Globe className="h-4 w-4" /> Add</Button>
          </div>
        </div>
      </CardContent></Card>

      {/* findings */}
      <Card className="lg:col-span-2"><CardContent className="p-4">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-navy-900">Discovered Findings</h3>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 rounded-lg border border-slate-300 px-2 text-sm">
            {["needs_review", "unverified", "verified", "rejected", "auto_verified"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
          </select>
        </div>
        <div className="mt-3 space-y-2">
          {loading && <p className="text-sm text-slate-400">Loading…</p>}
          {!loading && findings.length === 0 && (
            <p className="flex items-center gap-2 text-sm text-slate-400"><AlertTriangle className="h-4 w-4" /> No findings with this status.</p>
          )}
          {findings.map((f) => (
            <div key={f.id} className="flex items-center justify-between gap-3 rounded-xl border p-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{f.title}</p>
                <p className="text-xs text-slate-400">
                  {f.finding_type} {f.exam_name_detected ? `• ${f.exam_name_detected}` : ""} {f.year_detected ? `• ${f.year_detected}` : ""}
                  {f.url ? <> • <a href={f.url} target="_blank" rel="noreferrer" className="text-brand underline">source</a></> : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge className={cn("text-xs", FINDING_STYLE[f.verification_status])}>{f.verification_status?.replace(/_/g, " ")}</Badge>
                {f.verification_status === "needs_review" && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => reviewFinding(f.id, "verify")}><CheckCircle2 className="h-3.5 w-3.5 text-green-600" /></Button>
                    <Button size="sm" variant="outline" onClick={() => reviewFinding(f.id, "reject")}><XCircle className="h-3.5 w-3.5 text-red-500" /></Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </CardContent></Card>
    </div>
  );
}
