import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Clock, Crown } from "lucide-react";

export const dynamic = "force-dynamic";

const typeLabel: Record<string, string> = { chapter: "Chapter-wise", subject: "Subject-wise", full: "Full Mock", pyq: "Previous Year", custom: "Custom" };

export default async function MockTestsPage({ searchParams }: { searchParams: { exam?: string } }) {
  const supabase = createClient();
  // Practice tests only — live/scheduled government exams live under /live-exams
  // (exam_mode column added in migration 0011).
  let query = supabase.from("mock_tests").select("id,title,description,test_type,duration_minutes,total_marks,is_premium,exam_id").eq("is_published", true).eq("exam_mode", "practice").order("created_at", { ascending: false });
  if (searchParams.exam) query = query.eq("exam_id", searchParams.exam);
  const { data: tests } = await query;
  const { data: exams } = await supabase.from("exams").select("id,name,name_hi");
  const examName = (id?: string) => exams?.find((e) => e.id === id)?.name || "General";

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <h1 className="text-3xl font-bold text-navy-900">Mock Tests</h1>
      <p className="mt-1 text-slate-500">Real exam pattern • Timer • Negative marking • Instant results</p>
      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {(tests || []).map((t, i) => (
          <Card key={t.id} className={`animate-fade-up flex flex-col transition hover:-translate-y-1 hover:shadow-lg ${["", "delay-1", "delay-2", "delay-3", "delay-4", "delay-5"][i % 6]}`}>
            <CardContent className="flex flex-1 flex-col p-6">
              <div className="mb-2 flex items-center justify-between">
                <Badge className="bg-navy-50 text-navy-700">{typeLabel[t.test_type] || t.test_type}</Badge>
                {t.is_premium && <Badge className="bg-amber-100 text-amber-700"><Crown className="mr-1 h-3 w-3" />Premium</Badge>}
              </div>
              <h2 className="font-bold text-navy-900">{t.title}</h2>
              <p className="mt-1 line-clamp-2 text-sm text-slate-500">{t.description}</p>
              <p className="mt-1 text-xs text-slate-400">{examName(t.exam_id)}</p>
              <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
                <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {t.duration_minutes} min</span>
                <span>{t.total_marks} marks</span>
              </div>
              <Link href={`/mock-tests/${t.id}`} className={cn(buttonVariants({ size: "sm" }), "mt-4 w-full")}>Start Test</Link>
            </CardContent>
          </Card>
        ))}
        {(tests || []).length === 0 && (
          <p className="col-span-full rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No published tests yet. Admins can create tests from the admin panel.
          </p>
        )}
      </div>
    </div>
  );
}
