import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function ExamDetailPage({ params }: { params: { slug: string } }) {
  const supabase = createClient();
  const { data: exam } = await supabase.from("exams").select("*").eq("slug", params.slug).single();
  if (!exam) notFound();

  const { data: subjects } = await supabase.from("subjects").select("id,name,name_hi,order_index").eq("exam_id", exam.id).order("order_index");
  const subjectIds = (subjects || []).map((s) => s.id);
  const { data: chapters } = subjectIds.length
    ? await supabase.from("chapters").select("id,title,title_hi,subject_id").in("subject_id", subjectIds).order("order_index")
    : { data: [] };

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <h1 className="text-3xl font-bold text-navy-900">{exam.name_hi || exam.name}</h1>
      <p className="mt-1 text-slate-500">{exam.description}</p>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {(subjects || []).map((s) => {
            const chs = (chapters || []).filter((c) => c.subject_id === s.id);
            return (
              <Card key={s.id}>
                <CardHeader>
                  <CardTitle className="text-lg">{s.name_hi || s.name}</CardTitle>
                </CardHeader>
                <CardContent className="grid gap-2 sm:grid-cols-2">
                  {chs.map((c) => (
                    <Link key={c.id} href={`/study-material?chapter=${c.id}`} className="rounded-xl border border-slate-200 p-3 text-sm font-medium text-slate-700 transition hover:border-brand hover:text-brand">
                      {c.title_hi || c.title}
                    </Link>
                  ))}
                  {chs.length === 0 && <p className="text-sm text-slate-400">Chapters coming soon</p>}
                </CardContent>
              </Card>
            );
          })}
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Quick Actions</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              <Link href={`/mock-tests?exam=${exam.id}`} className={cn(buttonVariants({ size: "sm" }), "w-full")}>Take Mock Tests</Link>
              <Link href={`/pyq?exam=${exam.id}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}>Previous Year Papers</Link>
              <Link href="/upload" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}>AI Smart Notes (PDF)</Link>
            </CardContent>
          </Card>
          <Card className="border-brand/30 bg-brand/5">
            <CardContent className="p-5 text-sm text-slate-600">
              <p className="font-semibold text-navy-900">Exam tip</p>
              <p className="mt-1">Focus on repeated PYQs — they carry the highest ROI. Use the PYQ analyzer to find them.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
