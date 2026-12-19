"use client";

import { useEffect, useState , Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Search, FileText, Video, Bookmark, Download } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

function StudyMaterialInner() {
  const params = useSearchParams();
  const [materials, setMaterials] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [exams, setExams] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState(params.get("q") || "");
  const [examId, setExamId] = useState("");
  const [subjectId, setSubjectId] = useState(params.get("subject") || "");
  const [chapterId, setChapterId] = useState(params.get("chapter") || "");
  const [selected, setSelected] = useState<any>(null);
  const [bookmarked, setBookmarked] = useState<Set<string>>(new Set());

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const [{ data: ex }, { data: subs }] = await Promise.all([
        supabase.from("exams").select("id,slug,name,name_hi").eq("is_active", true),
        supabase.from("subjects").select("id,name,name_hi,exam_id"),
      ]);
      setExams(ex || []);
      setSubjects(subs || []);
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      let query = supabase.from("study_materials")
        .select("id,title,title_hi,language,content_type,body,file_url,is_premium,subject_id,chapter_id,exam_id")
        .eq("is_published", true).order("created_at", { ascending: false }).limit(60);
      if (examId) query = query.eq("exam_id", examId);
      if (subjectId) query = query.eq("subject_id", subjectId);
      if (chapterId) query = query.eq("chapter_id", chapterId);
      if (q) query = query.ilike("title", `%${q}%`);
      const { data } = await query;
      setMaterials(data || []);
    })();
  }, [examId, subjectId, chapterId, q]);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from("bookmarks").select("target_id").eq("user_id", user.id).eq("target_type", "material");
      setBookmarked(new Set((data || []).map((b) => b.target_id)));
    })();
  }, []);

  async function toggleBookmark(id: string) {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    if (bookmarked.has(id)) {
      await supabase.from("bookmarks").delete().eq("user_id", user.id).eq("target_type", "material").eq("target_id", id);
      setBookmarked((s) => { const n = new Set(s); n.delete(id); return n; });
    } else {
      await supabase.from("bookmarks").insert({ user_id: user.id, target_type: "material", target_id: id });
      setBookmarked((s) => new Set(s).add(id));
    }
  }

  const subjectName = (id?: string) => subjects.find((s) => s.id === id)?.name || "";
  const examName = (id?: string) => exams.find((e) => e.id === id)?.name || "";

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <h1 className="text-3xl font-bold text-navy-900">Study Material</h1>
      <p className="mt-1 text-slate-500">Notes, PDFs & videos — Hindi, English & Hinglish</p>

      {/* Filters */}
      <div className="mt-6 flex flex-wrap gap-3">
        <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); setQ(String(fd.get("q") || "")); }} className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input name="q" defaultValue={q} placeholder="Search topics…" className="pl-9" />
        </form>
        <select value={examId} onChange={(e) => { setExamId(e.target.value); setSubjectId(""); }} className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm">
          <option value="">All Exams</option>
          {exams.map((e) => <option key={e.id} value={e.id}>{e.name_hi || e.name}</option>)}
        </select>
        <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className="h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm">
          <option value="">All Subjects</option>
          {subjects.filter((s) => !examId || s.exam_id === examId).map((s) => <option key={s.id} value={s.id}>{s.name_hi || s.name}</option>)}
        </select>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-1">
          {loading && <p className="text-sm text-slate-400">Loading…</p>}
          {!loading && materials.length === 0 && (
            <Card><CardContent className="p-6 text-center text-sm text-slate-500">No study material found. Try different filters.</CardContent></Card>
          )}
          {materials.map((m) => (
            <Card key={m.id} className={`cursor-pointer transition hover:border-brand ${selected?.id === m.id ? "border-brand ring-1 ring-brand" : ""}`} onClick={() => setSelected(m)}>
              <CardContent className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-navy-900">{m.title_hi || m.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{examName(m.exam_id)} • {subjectName(m.subject_id)}</p>
                  </div>
                  <Badge className="shrink-0 bg-navy-50 text-navy-700">{m.language}</Badge>
                </div>
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
                  {m.content_type === "video" ? <Video className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                  <span className="capitalize">{m.content_type}</span>
                  {m.is_premium && <Badge className="bg-amber-100 text-amber-700">Premium</Badge>}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Reader pane */}
        <div className="lg:col-span-2">
          {selected ? (
            <Card>
              <CardContent className="p-6">
                <div className="mb-4 flex items-start justify-between">
                  <div>
                    <h2 className="text-xl font-bold text-navy-900">{selected.title_hi || selected.title}</h2>
                    <p className="text-sm text-slate-500">{examName(selected.exam_id)} • {subjectName(selected.subject_id)} • {selected.language}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => toggleBookmark(selected.id)}>
                      <Bookmark className={`h-4 w-4 ${bookmarked.has(selected.id) ? "fill-amber-400 text-amber-400" : ""}`} />
                    </Button>
                    {selected.file_url && (
                      <a href={selected.file_url} target="_blank" rel="noreferrer">
                        <Button variant="outline" size="sm"><Download className="h-4 w-4" /> PDF</Button>
                      </a>
                    )}
                  </div>
                </div>
                {selected.content_type === "video" && selected.file_url ? (
                  <video controls className="w-full rounded-xl" src={selected.file_url} />
                ) : selected.body ? (
                  <div className="prose prose-slate max-w-none whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
                    {selected.body}
                  </div>
                ) : selected.file_url ? (
                  <iframe src={selected.file_url} className="h-[70vh] w-full rounded-xl border" title="material" />
                ) : (
                  <p className="text-sm text-slate-500">Content coming soon.</p>
                )}
              </CardContent>
            </Card>
          ) : (
            <Card><CardContent className="flex h-64 items-center justify-center text-sm text-slate-400">Select a material to read</CardContent></Card>
          )}
        </div>
      </div>
    </div>
  );
}

export default function StudyMaterialPage() {
  return <Suspense fallback={null}><StudyMaterialInner /></Suspense>;
}
