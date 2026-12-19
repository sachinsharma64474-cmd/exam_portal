"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { apiFetch, apiUpload } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Upload, FileText, Trash2, Sparkles, Crown, Loader2 } from "lucide-react";

type Doc = { id: string; title: string; original_filename: string; page_count: number; status: string; created_at: string };

export default function UploadPage() {
  const router = useRouter();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [membership, setMembership] = useState("free");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Doc | null>(null);
  const [lang, setLang] = useState("hi");
  const [notes, setNotes] = useState<any>(null);
  const [noteType, setNoteType] = useState<string | null>(null);
  const [generating, setGenerating] = useState<string | null>(null);

  async function refresh() {
    try {
      const res = await apiFetch<any>("/api/documents");
      setDocs(res.documents || []);
    } catch { setDocs([]); }
  }

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const { data: p } = await supabase.from("profiles").select("membership").eq("id", user.id).single();
      setMembership(p?.membership || "free");
      await refresh();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function doUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("title", title || file.name);
      await apiUpload("/api/documents/upload", fd);
      setFile(null);
      setTitle("");
      await refresh();
    } catch (err: any) {
      setError(err.message);
    }
    setUploading(false);
  }

  async function generate(kind: string) {
    if (!selected) return;
    setGenerating(kind);
    setNotes(null);
    setNoteType(kind);
    try {
      const path = kind === "short" ? "/api/ai/notes/short" : kind === "detailed" ? "/api/ai/notes/detailed" : kind === "revision" ? "/api/ai/notes/revision" : "/api/ai/generate-mcqs";
      const body: any = { document_id: selected.id, language: lang };
      if (kind === "mcq") body.count = 10;
      const res = await apiFetch<any>(path, { method: "POST", body: JSON.stringify(body) });
      setNotes(res.content || res);
    } catch (e: any) {
      setNotes({ error: e.message });
    }
    setGenerating(null);
  }

  async function analyze() {
    if (!selected) return;
    setGenerating("topics");
    try {
      const res = await apiFetch<any>("/api/ai/topic-analysis", { method: "POST", body: JSON.stringify({ document_id: selected.id, language: lang }) });
      setNotes({ topics: res.topics });
      setNoteType("topics");
    } catch (e: any) {
      setNotes({ error: e.message });
    }
    setGenerating(null);
  }

  async function remove(id: string) {
    await apiFetch(`/api/documents/${id}`, { method: "DELETE" }).catch(() => {});
    if (selected?.id === id) setSelected(null);
    await refresh();
  }

  const isPremium = membership === "premium";

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-navy-900">AI Smart Notes Generator</h1>
          <p className="mt-1 text-slate-500">Upload a PDF you have permission to use → get notes, MCQs & topic analysis</p>
        </div>
        {!isPremium && (
          <a href="/pricing" className="flex items-center gap-1.5 rounded-xl bg-amber-100 px-4 py-2 text-sm font-medium text-amber-800">
            <Crown className="h-4 w-4" /> PDF upload requires Premium
          </a>
        )}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        {/* Left: upload + doc list */}
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Upload PDF</CardTitle></CardHeader>
            <CardContent>
              <form onSubmit={doUpload} className="space-y-3">
                <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Document title (optional)" className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm" />
                <input type="file" accept=".pdf,application/pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} className="w-full text-sm" disabled={!isPremium} />
                <p className="text-xs text-slate-400">Max {25}MB • Text extraction via PyMuPDF + OCR for scanned pages</p>
                <Button type="submit" className="w-full" disabled={!file || uploading || !isPremium}>
                  {uploading ? <><Loader2 className="h-4 w-4 animate-spin" /> Processing…</> : <><Upload className="h-4 w-4" /> Upload & Extract</>}
                </Button>
              </form>
              {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
            </CardContent>
          </Card>

          <div className="space-y-2">
            {docs.map((d) => (
              <Card key={d.id} className={cn("cursor-pointer transition hover:border-brand", selected?.id === d.id && "border-brand ring-1 ring-brand")} onClick={() => { setSelected(d); setNotes(null); setNoteType(null); }}>
                <CardContent className="flex items-center gap-3 p-4">
                  <FileText className="h-8 w-8 shrink-0 text-brand" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-navy-900">{d.title}</p>
                    <p className="text-xs text-slate-400">{d.page_count || "?"} pages • {d.status}</p>
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); remove(d.id); }} className="text-slate-300 hover:text-red-500"><Trash2 className="h-4 w-4" /></button>
                </CardContent>
              </Card>
            ))}
            {docs.length === 0 && <p className="text-sm text-slate-400">No documents uploaded yet.</p>}
          </div>
        </div>

        {/* Right: generation */}
        <div className="lg:col-span-2">
          {!selected ? (
            <Card><CardContent className="flex h-64 items-center justify-center text-sm text-slate-400">Select or upload a document to generate AI notes</CardContent></Card>
          ) : (
            <div className="space-y-4">
              <Card>
                <CardContent className="flex flex-wrap items-center gap-3 p-4">
                  <span className="text-sm font-medium text-navy-900">{selected.title}</span>
                  <select value={lang} onChange={(e) => setLang(e.target.value)} className="ml-auto h-9 rounded-lg border border-slate-300 px-2 text-sm">
                    <option value="hi">हिन्दी</option>
                    <option value="en">English</option>
                    <option value="hinglish">Hinglish</option>
                  </select>
                  {[
                    { k: "short", l: "Short Notes" }, { k: "detailed", l: "Detailed Notes" },
                    { k: "revision", l: "Revision Material" }, { k: "mcq", l: "Generate MCQs" },
                  ].map((b) => (
                    <Button key={b.k} size="sm" variant={noteType === b.k ? "default" : "outline"} onClick={() => generate(b.k)} disabled={!!generating}>
                      {generating === b.k ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} {b.l}
                    </Button>
                  ))}
                  <Button size="sm" variant="outline" onClick={analyze} disabled={!!generating}>Topic Analysis</Button>
                </CardContent>
              </Card>

              {notes && (
                <Card>
                  <CardHeader><CardTitle className="text-base capitalize">{noteType === "topics" ? "Important Topic Analysis" : noteType} {notes.error ? "" : "— Generated"}</CardTitle></CardHeader>
                  <CardContent>
                    {notes.error ? (
                      <p className="rounded-lg bg-red-50 p-4 text-sm text-red-600">{notes.error}</p>
                    ) : noteType === "topics" ? (
                      <div className="space-y-2">
                        {(notes.topics || []).map((t: any, i: number) => (
                          <div key={i} className="flex items-start gap-3 rounded-xl border border-slate-200 p-3">
                            <Badge className={cn("shrink-0", t.priority === "high" ? "bg-red-100 text-red-700" : t.priority === "medium" ? "bg-amber-100 text-amber-700" : "bg-green-100 text-green-700")}>{t.priority}</Badge>
                            <div><p className="text-sm font-medium">{t.topic}</p><p className="text-xs text-slate-500">{t.reasoning}</p></div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <pre className="max-h-[600px] overflow-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-4 text-sm text-slate-700">{JSON.stringify(notes, null, 2)}</pre>
                    )}
                  </CardContent>
                </Card>
              )}
              {!notes && !generating && (
                <Card><CardContent className="p-8 text-center text-sm text-slate-400">
                  Choose a generation type above. Notes include source page references where available; OCR-extracted text may contain errors.
                </CardContent></Card>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
