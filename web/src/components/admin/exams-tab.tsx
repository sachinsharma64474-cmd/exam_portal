"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Play, Square, Trophy, Plus, Users, Timer, Clock } from "lucide-react";

const STATUS_STYLE: Record<string, string> = {
  upcoming: "bg-slate-100 text-slate-600",
  live: "bg-green-100 text-green-700 animate-pulse",
  ended: "bg-amber-100 text-amber-700",
  results_out: "bg-blue-100 text-blue-700",
  practice: "bg-slate-100 text-slate-500",
};

export default function ExamsTab() {
  const [exams, setExams] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [attemptsFor, setAttemptsFor] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<any[]>([]);
  const [timersFor, setTimersFor] = useState<string | null>(null);
  const [timers, setTimers] = useState<any[]>([]);
  const [winAdj, setWinAdj] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");

  // create form
  const [f, setF] = useState({
    title: "", exam_mode: "live", duration_minutes: 60, negative_marking: 0,
    is_premium: false, is_published: false,
    scheduled_start_at: "", scheduled_end_at: "", instructions: "",
  });
  const [qText, setQText] = useState(""); // one question per line: section|Q|A|B|C|D|correctIdx|marks

  async function load() {
    try {
      const d = await apiFetch<any>("/api/admin/exams");
      setExams(d.exams || []);
    } catch (e: any) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function act(fn: () => Promise<any>, ok: string) {
    setError(""); setMsg("");
    try { await fn(); setMsg(ok); await load(); }
    catch (e: any) { setError(e.message); }
  }

  async function create() {
    const sections = [];
    const body: any = {
      ...f,
      duration_minutes: Number(f.duration_minutes),
      negative_marking: Number(f.negative_marking),
      scheduled_start_at: f.scheduled_start_at ? new Date(f.scheduled_start_at).toISOString() : null,
      scheduled_end_at: f.scheduled_end_at ? new Date(f.scheduled_end_at).toISOString() : null,
      instructions: f.instructions || null,
    };
    const res = await apiFetch<any>("/api/admin/exams", { method: "POST", body: JSON.stringify(body) });
    // bulk-add questions if provided
    const lines = qText.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length) {
      const questions = lines.map((l) => {
        const p = l.split("|").map((x) => x.trim());
        // format: section | question | optA | optB | optC | optD | correctIdx | marks
        const [section, question_text, ...rest] = p;
        const correct = parseInt(rest[rest.length - 2] ?? "0", 10);
        const marks = parseFloat(rest[rest.length - 1] ?? "1") || 1;
        const opts = rest.slice(0, -2);
        return { section: section || null, question_text, options: opts, correct_option: correct, marks };
      });
      await apiFetch(`/api/admin/exams/${res.id}/questions`, { method: "POST", body: JSON.stringify(questions) });
    }
    setShowForm(false); setQText("");
    setF({ title: "", exam_mode: "live", duration_minutes: 60, negative_marking: 0, is_premium: false, is_published: false, scheduled_start_at: "", scheduled_end_at: "", instructions: "" });
    await load();
    setMsg("Exam created.");
  }

  async function showAttempts(id: string) {
    setAttemptsFor(id);
    const d = await apiFetch<any>(`/api/admin/exams/${id}/attempts`);
    setAttempts(d.attempts || []);
  }

  async function showTimers(id: string) {
    setTimersFor(id);
    try {
      const d = await apiFetch<any>(`/api/admin/exams/${id}/timers`);
      setTimers(d.attempts || []);
    } catch (e: any) { setError(e.message); }
  }

  async function adjustTime(testId: string, attId: string, minutes: number) {
    const reason = window.prompt("Reason for time adjustment (audit log):") || "compensatory_time";
    if (minutes === 0) return;
    await act(() => apiFetch(`/api/admin/exams/${testId}/attempts/${attId}/time`, {
      method: "POST",
      body: JSON.stringify({ adjustment_seconds: minutes * 60, reason }),
    }), `Time ${minutes > 0 ? "extended" : "reduced"} by ${Math.abs(minutes)} min.`);
    if (timersFor === testId) showTimers(testId);
  }

  async function adjustWindow(e: any) {
    const mins = Number(winAdj[e.id] || 0);
    if (!mins) return;
    const reason = window.prompt("Reason for window change (audit log):") || "exam_window_adjust";
    await act(() => apiFetch(`/api/admin/exams/${e.id}/extend-window`, {
      method: "POST",
      body: JSON.stringify({ extend_seconds: mins * 60, reason }),
    }), `Window ${mins > 0 ? "extended" : "shortened"} by ${Math.abs(mins)} min for everyone.`);
  }

  const inputCls = "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-500">Government-style exams: schedule them, start live, declare results.</p>
        <Button size="sm" onClick={() => setShowForm(!showForm)}><Plus className="mr-1 h-4 w-4" /> New Exam</Button>
      </div>

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-600">{error}</p>}
      {msg && <p className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{msg}</p>}

      {showForm && (
        <Card><CardContent className="space-y-3 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input className={inputCls} placeholder="Exam title (e.g. Police Constable 2025)" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            <select className={inputCls} value={f.exam_mode} onChange={(e) => setF({ ...f, exam_mode: e.target.value })}>
              <option value="live">Live (admin presses Start)</option>
              <option value="scheduled">Scheduled (date/time window)</option>
              <option value="practice">Practice (always open)</option>
            </select>
            <Input className={inputCls} type="number" placeholder="Duration (minutes)" value={f.duration_minutes} onChange={(e) => setF({ ...f, duration_minutes: Number(e.target.value) })} />
            <Input className={inputCls} type="number" step="0.25" placeholder="Negative marking per wrong" value={f.negative_marking} onChange={(e) => setF({ ...f, negative_marking: Number(e.target.value) })} />
            {f.exam_mode === "scheduled" && (<>
              <label className="text-xs text-slate-500">Start time<input className={inputCls + " mt-1"} type="datetime-local" value={f.scheduled_start_at} onChange={(e) => setF({ ...f, scheduled_start_at: e.target.value })} /></label>
              <label className="text-xs text-slate-500">End time<input className={inputCls + " mt-1"} type="datetime-local" value={f.scheduled_end_at} onChange={(e) => setF({ ...f, scheduled_end_at: e.target.value })} /></label>
            </>)}
          </div>
          <textarea className={inputCls} rows={3} placeholder="Instructions shown on admit card (eligible rules, documents needed, exam day guidelines…)" value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} />
          <textarea className={inputCls + " font-mono text-xs"} rows={4}
            placeholder={"Questions — one per line:\nSection A | What is 2+2? | 3 | 4 | 5 | 6 | 1 | 1\nFormat: section | question | option1 | option2 | option3 | option4 | correctIndex(0-3) | marks"}
            value={qText} onChange={(e) => setQText(e.target.value)} />
          <div className="flex items-center gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.is_premium} onChange={(e) => setF({ ...f, is_premium: e.target.checked })} /> Premium only</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.is_published} onChange={(e) => setF({ ...f, is_published: e.target.checked })} /> Publish now</label>
          </div>
          <div className="flex gap-2">
            <Button onClick={create} disabled={!f.title.trim()}>Create Exam</Button>
            <Button variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
          </div>
        </CardContent></Card>
      )}

      {exams.map((e) => (
        <Card key={e.id}>
          <CardContent className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-navy-900">{e.title}</h3>
                  <Badge className={STATUS_STYLE[e.status] || STATUS_STYLE.practice}>{e.status}</Badge>
                  <Badge className="border border-slate-300">{e.exam_mode}</Badge>
                  {e.is_premium && <Badge className="bg-amber-100 text-amber-700">premium</Badge>}
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {e.duration_minutes} min • {e.question_count} questions • {e.attempt_count} attempts
                  {e.scheduled_start_at && ` • ${new Date(e.scheduled_start_at).toLocaleString("en-IN")}`}
                  {e.live_started_at && ` • live from ${new Date(e.live_started_at).toLocaleTimeString("en-IN")}`}
                  {e.results_declared_at && ` • results ${new Date(e.results_declared_at).toLocaleDateString("en-IN")}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {e.exam_mode === "live" && e.status !== "live" && !e.live_ended_at && (
                  <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => act(() => apiFetch(`/api/admin/exams/${e.id}/start`, { method: "POST" }), "Exam is LIVE now!")}>
                    <Play className="mr-1 h-3.5 w-3.5" /> Start Exam
                  </Button>
                )}
                {e.status === "live" && e.exam_mode === "live" && (
                  <Button size="sm" variant="outline" onClick={() => act(() => apiFetch(`/api/admin/exams/${e.id}/end`, { method: "POST" }), "Exam ended.")}>
                    <Square className="mr-1 h-3.5 w-3.5" /> End Now
                  </Button>
                )}
                {!e.results_declared_at && (e.status === "ended" || e.status === "live" || e.exam_mode === "practice") && (
                  <Button size="sm" variant="outline" onClick={() => act(() => apiFetch(`/api/admin/exams/${e.id}/declare-results`, { method: "POST" }), "Results declared!")}>
                    <Trophy className="mr-1 h-3.5 w-3.5" /> Declare Results
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => showAttempts(e.id)} title="Attempts"><Users className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="ghost" onClick={() => timersFor === e.id ? setTimersFor(null) : showTimers(e.id)} title="Timer control"><Timer className="h-3.5 w-3.5" /></Button>
                <span className="flex items-center gap-1">
                  <input className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-xs" type="number" placeholder="±min" value={winAdj[e.id] || ""} onChange={(ev) => setWinAdj({ ...winAdj, [e.id]: ev.target.value })} />
                  <Button size="sm" variant="outline" onClick={() => adjustWindow(e)}>Window</Button>
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
      {!exams.length && !error && <p className="text-sm text-slate-400">No exams yet — create your first government-style exam.</p>}

      {timersFor && (
        <Card><CardContent className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-bold text-navy-900">Timer Control — deadlines & remaining time</h4>
            <Button size="sm" variant="ghost" onClick={() => setTimersFor(null)}>Close</Button>
          </div>
          <p className="mb-2 text-xs text-slate-500">± minutes per student (compensatory time). Every change is audit-logged. Only role=admin can do this.</p>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-slate-500"><tr><th className="p-1">Admit Card</th><th className="p-1">Student</th><th className="p-1">State</th><th className="p-1">Remaining</th><th className="p-1">Adj(min)</th><th className="p-1">Actions</th></tr></thead>
              <tbody>
                {timers.map((a) => (
                  <tr key={a.id} className="border-t">
                    <td className="p-1 font-mono">{a.admit_card_no || "—"}</td>
                    <td className="p-1">{a.student_name || a.student_email || ""}</td>
                    <td className="p-1">{a.state}</td>
                    <td className="p-1">{a.state === "submitted" ? "—" : `${Math.floor(a.remaining_seconds / 60)}m`}</td>
                    <td className="p-1">{Math.round((a.time_adjustment_seconds || 0) / 60)}</td>
                    <td className="p-1">
                      {a.state !== "submitted" && (
                        <span className="flex gap-1">
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={() => adjustTime(timersFor, a.id, 5)}>+5m</Button>
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[10px]" onClick={() => adjustTime(timersFor, a.id, -5)}>−5m</Button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent></Card>
      )}

      {attemptsFor && (
        <Card><CardContent className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-bold text-navy-900">Attempts ({attempts.length})</h4>
            <Button size="sm" variant="ghost" onClick={() => setAttemptsFor(null)}>Close</Button>
          </div>
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-slate-500"><tr><th className="p-1">Admit Card</th><th className="p-1">Student</th><th className="p-1">Score</th><th className="p-1">Acc%</th><th className="p-1">Status</th></tr></thead>
              <tbody>
                {attempts.map((a) => (
                  <tr key={a.id} className="border-t">
                    <td className="p-1 font-mono">{a.admit_card_no || "—"}</td>
                    <td className="p-1">{a.student_name || a.student_email || a.user_id.slice(0, 8)}</td>
                    <td className="p-1">{a.score ?? "—"}/{a.total_marks ?? "—"}</td>
                    <td className="p-1">{a.accuracy ?? "—"}</td>
                    <td className="p-1">{a.submitted_at ? "submitted" : "in progress"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent></Card>
      )}
    </div>
  );
}
