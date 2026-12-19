"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch, apiUpload } from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FileUp, Loader2, Trash2, AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { cn } from "@/lib/utils";

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-slate-100 text-slate-600",
  processing: "bg-blue-100 text-blue-700",
  verified: "bg-green-100 text-green-700",
  needs_review: "bg-amber-100 text-amber-700",
  rejected: "bg-red-100 text-red-700",
};

export default function UploadPaperPage() {
  const [exams, setExams] = useState<any[]>([]);
  const [subs, setSubs] = useState<any[]>([]);
  const [examId, setExamId] = useState("");
  const [examName, setExamName] = useState("");
  const [year, setYear] = useState("");
  const [shift, setShift] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function load() {
    try {
      const supabase = createClient();
      const { data } = await supabase.from("exams").select("id,name,name_hi,slug").eq("is_active", true);
      setExams(data || []);
      const res = await apiFetch<any>("/api/papers/mine");
      setSubs(res.submissions || []);
    } catch {
      /* demo mode handles it */
    }
  }
  useEffect(() => { load(); }, []);

  async function submit() {
    setError(""); setDone("");
    if (!file) { setError("Please choose a PDF or image file."); return; }
    if (!examId && !examName.trim()) { setError("Select an exam or type its name."); return; }
    if (!year || year.length !== 4) { setError("Enter a valid 4-digit year."); return; }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("exam_id", examId);
      fd.append("exam_name", examName);
      fd.append("year", year);
      fd.append("shift", shift);
      fd.append("source_url", sourceUrl);
      await apiUpload("/api/papers/upload", fd);
      setDone("Paper submitted! It is being verified — check status below.");
      setFile(null); setYear(""); setShift(""); setSourceUrl("");
      load();
    } catch (e: any) {
      setError(e.message || "Upload failed");
    }
    setUploading(false);
  }

  async function remove(id: string) {
    try { await apiFetch(`/api/papers/${id}`, { method: "DELETE" }); load(); } catch {}
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-3xl font-bold text-navy-900">Upload Previous Year Paper</h1>
      <p className="mt-1 text-slate-500">
        Help build the verified PYQ database. Papers are checked automatically and reviewed before going public.
      </p>

      <Card className="mt-6"><CardContent className="space-y-4 p-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium text-navy-900">Exam</label>
            <select value={examId} onChange={(e) => { setExamId(e.target.value); const ex = exams.find((x) => x.id === e.target.value); if (ex) setExamName(""); }}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm">
              <option value="">Select exam…</option>
              {exams.map((e) => <option key={e.id} value={e.id}>{e.name_hi || e.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-navy-900">Year</label>
            <Input value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="e.g. 2022" />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-navy-900">Shift (optional)</label>
            <Input value={shift} onChange={(e) => setShift(e.target.value)} placeholder="Morning / Evening" />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-navy-900">Source link (optional)</label>
            <Input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder="https://…" />
          </div>
        </div>
        {!examId && (
          <div>
            <label className="mb-1 block text-sm font-medium text-navy-900">Or exam name (if not listed)</label>
            <Input value={examName} onChange={(e) => setExamName(e.target.value)} placeholder="e.g. MP Patwari" />
          </div>
        )}

        <div>
          <label className="mb-1 block text-sm font-medium text-navy-900">Paper file</label>
          <div onClick={() => fileRef.current?.click()}
            className="cursor-pointer rounded-xl border-2 border-dashed border-slate-300 p-6 text-center hover:border-brand">
            <FileUp className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-1 text-sm text-slate-600">{file ? file.name : "PDF or photo of the paper — max 20 MB"}</p>
            <input ref={fileRef} type="file" accept=".pdf,.png,.jpg,.jpeg" className="hidden"
              onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
        </div>

        {error && <p className="flex items-center gap-2 text-sm text-red-600"><AlertTriangle className="h-4 w-4" /> {error}</p>}
        {done && <p className="flex items-center gap-2 text-sm text-green-700"><CheckCircle2 className="h-4 w-4" /> {done}</p>}

        <Button onClick={submit} disabled={uploading} className="w-full">
          {uploading ? <><Loader2 className="h-4 w-4 animate-spin" /> Uploading & verifying…</> : <><FileUp className="h-4 w-4" /> Submit for Verification</>}
        </Button>
        <p className="text-xs text-slate-400">
          Upload only papers you are authorized to share. Verified papers may be published in the PYQ database with your contribution credited.
        </p>
      </CardContent></Card>

      <h2 className="mt-8 text-xl font-bold text-navy-900">My Submissions</h2>
      <div className="mt-3 space-y-2">
        {subs.length === 0 && <p className="text-sm text-slate-400">No submissions yet.</p>}
        {subs.map((s) => (
          <Card key={s.id}><CardContent className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-navy-900">{s.exam_name || s.detected_exam || "Exam"} {s.year ? `• ${s.year}` : ""} {s.shift ? `• ${s.shift}` : ""}</p>
              <p className="text-xs text-slate-400">{s.file_name} • {new Date(s.created_at).toLocaleDateString()}</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge className={cn("text-xs", STATUS_STYLE[s.status] || STATUS_STYLE.pending)}>
                {s.status === "needs_review" ? "In review" : s.status}
              </Badge>
              {s.status !== "verified" && (
                <Button variant="ghost" size="sm" onClick={() => remove(s.id)}><Trash2 className="h-4 w-4 text-slate-400" /></Button>
              )}
            </div>
          </CardContent></Card>
        ))}
      </div>

      <p className="mt-6 text-center text-sm text-slate-500">
        Want to see verified questions instead? <Link href="/pyq" className="text-brand underline">Open PYQ Analyzer →</Link>
      </p>
    </div>
  );
}
