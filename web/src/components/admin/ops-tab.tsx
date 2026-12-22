"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { API_URL } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Plus, Users, Trash2, Download, Activity, Search } from "lucide-react";

type Batch = { id: string; name: string; description?: string; status: string; student_count: number; exam_title?: string };
type Student = { id: string; full_name?: string; email?: string; membership?: string; batch_name?: string; created_at?: string };
type MonitorRow = { attempt_id: string; student: string; admit_card_no?: string; batch?: string; status: string; remaining_seconds?: number; disconnected?: boolean; session_active?: boolean };

export default function OpsTab() {
  const [tab, setTab] = useState<"batches" | "students" | "monitor">("batches");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [newName, setNewName] = useState("");
  const [monitorId, setMonitorId] = useState("");
  const [monitor, setMonitor] = useState<{ exam: any; attempts: MonitorRow[] } | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const loadBatches = useCallback(async () => {
    try { setBatches((await apiFetch<{ batches: Batch[] }>("/api/admin/batches")).batches); }
    catch (e: any) { setErr(e.message); }
  }, []);

  const loadStudents = useCallback(async () => {
    try {
      const r = await apiFetch<{ students: Student[]; total: number }>(
        `/api/admin/students?page=${page}&size=20${search ? `&search=${encodeURIComponent(search)}` : ""}`);
      setStudents(r.students); setTotal(r.total);
    } catch (e: any) { setErr(e.message); }
  }, [page, search]);

  useEffect(() => { loadBatches(); }, [loadBatches]);
  useEffect(() => { if (tab === "students") loadStudents(); }, [tab, loadStudents]);

  async function createBatch() {
    if (!newName.trim()) return;
    try {
      await apiFetch("/api/admin/batches", { method: "POST", body: JSON.stringify({ name: newName.trim(), status: "active" }) });
      setNewName(""); setMsg("Batch created"); loadBatches();
    } catch (e: any) { setErr(e.message); }
  }

  async function archiveBatch(b: Batch) {
    if (!confirm(`Archive batch "${b.name}"? Students stay assigned but batch becomes inactive.`)) return;
    try {
      await apiFetch(`/api/admin/batches/${b.id}`, { method: "PATCH", body: JSON.stringify({ ...b, status: b.status === "active" ? "archived" : "active" }) });
      loadBatches();
    } catch (e: any) { setErr(e.message); }
  }

  async function deleteBatch(b: Batch) {
    if (!confirm(`Permanently delete batch "${b.name}"?`)) return;
    try {
      await apiFetch(`/api/admin/batches/${b.id}`, { method: "DELETE" });
      loadBatches();
    } catch (e: any) { setErr(e.message); } // 409 shows "has N students"
  }

  async function loadMonitor() {
    if (!monitorId.trim()) return;
    try { setMonitor(await apiFetch(`/api/admin/exams/${monitorId}/monitor`)); }
    catch (e: any) { setErr(e.message); }
  }

  function exportCsv(path: string, filename: string) {
    // Downloads need the bearer token — fetch as blob then trigger download.
    import("@/lib/supabase/client").then(async ({ createClient }) => {
      const { data: { session } } = await createClient().auth.getSession();
      const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${session?.access_token}` } });
      if (!res.ok) { setErr("Export failed"); return; }
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    });
  }

  const subTabs = [
    { key: "batches", label: "Batches" },
    { key: "students", label: "Students" },
    { key: "monitor", label: "Live Monitor" },
  ] as const;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {subTabs.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.key ? "border-brand bg-brand/10 text-brand" : "border-slate-200 bg-white text-slate-600 hover:border-brand/40"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {msg && <p className="text-sm text-green-600">{msg}</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}

      {tab === "batches" && (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4" /> Batches</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input placeholder="New batch name (e.g. Batch A - Morning)" value={newName} onChange={(e) => setNewName(e.target.value)} className="max-w-xs" />
              <Button size="sm" onClick={createBatch}><Plus className="h-4 w-4" /> Create</Button>
            </div>
            <div className="space-y-2">
              {batches.map((b) => (
                <div key={b.id} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
                  <div>
                    <p className="text-sm font-medium">{b.name} <Badge className="ml-1">{b.status}</Badge></p>
                    <p className="text-xs text-slate-500">{b.student_count} students {b.exam_title ? `· Exam: ${b.exam_title}` : ""}</p>
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" onClick={() => archiveBatch(b)}>{b.status === "active" ? "Archive" : "Activate"}</Button>
                    <Button size="sm" variant="outline" onClick={() => deleteBatch(b)} className="text-red-600"><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </div>
              ))}
              {!batches.length && <p className="text-sm text-slate-500">No batches yet.</p>}
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "students" && (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4" /> Students</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input placeholder="Search name or email…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="max-w-xs" />
              <Button size="sm" variant="outline" onClick={() => exportCsv("/api/admin/export/students", "students.csv")}><Download className="h-4 w-4" /> Export CSV</Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-slate-500">
                  <th className="py-2">Name</th><th>Email</th><th>Plan</th><th>Batch</th><th>Joined</th>
                </tr></thead>
                <tbody>
                  {students.map((s) => (
                    <tr key={s.id} className="border-b last:border-0">
                      <td className="py-2 font-medium">{s.full_name || "—"}</td>
                      <td className="text-slate-600">{s.email}</td>
                      <td><Badge>{s.membership}</Badge></td>
                      <td>{s.batch_name || "—"}</td>
                      <td className="text-slate-500">{(s.created_at || "").slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!students.length && <p className="py-4 text-sm text-slate-500">No students found.</p>}
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Prev</Button>
              <span className="text-slate-500">Page {page} · {total} total</span>
              <Button size="sm" variant="outline" disabled={page * 20 >= total} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {tab === "monitor" && (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Activity className="h-4 w-4" /> Live Exam Monitor</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input placeholder="Exam (mock_tests) ID" value={monitorId} onChange={(e) => setMonitorId(e.target.value)} className="max-w-xs" />
              <Button size="sm" onClick={loadMonitor}><Search className="h-4 w-4" /> Load</Button>
            </div>
            {monitor && (
              <>
                <p className="text-sm text-slate-600">{monitor.exam.title} — {monitor.attempts.length} candidates</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b text-left text-xs text-slate-500">
                      <th className="py-2">Candidate</th><th>Admit Card</th><th>Batch</th><th>Status</th><th>Remaining</th><th>Session</th>
                    </tr></thead>
                    <tbody>
                      {monitor.attempts.map((a) => (
                        <tr key={a.attempt_id} className="border-b last:border-0">
                          <td className="py-2 font-medium">{a.student}</td>
                          <td className="font-mono text-xs">{a.admit_card_no || "—"}</td>
                          <td>{a.batch}</td>
                          <td><Badge className={a.status === "submitted" ? "bg-green-100 text-green-700" : a.disconnected ? "bg-red-100 text-red-700" : ""}>{a.status}{a.disconnected ? " · disconnected" : ""}</Badge></td>
                          <td>{a.remaining_seconds != null ? `${Math.floor(a.remaining_seconds / 60)}m` : "—"}</td>
                          <td className="text-xs text-slate-500">{a.session_active ? "active" : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Button size="sm" variant="outline" onClick={() => exportCsv(`/api/admin/export/exam-results?test_id=${monitorId}`, "exam-results.csv")}><Download className="h-4 w-4" /> Export Results CSV</Button>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
