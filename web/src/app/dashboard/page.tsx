import { redirect } from "next/navigation";
import Link from "next/link";
import { ClipboardList, Target, TrendingUp, Bookmark, FileText, Crown } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PerformanceChart } from "@/components/dashboard/performance-chart";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: profile }, { data: attempts }, { data: bookmarks }, { data: progress }, { data: generations }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).single(),
    supabase.from("test_attempts").select("score,total_marks,accuracy,submitted_at,test_id").eq("user_id", user.id).order("submitted_at", { ascending: false }).limit(20),
    supabase.from("bookmarks").select("id").eq("user_id", user.id),
    supabase.from("chapter_progress").select("id").eq("user_id", user.id).eq("completed", true),
    supabase.from("notes_generations").select("id,exam_name,language,status,stage,created_at").eq("owner_id", user.id).order("created_at", { ascending: false }).limit(5),
  ]);

  const done = (attempts || []).filter((a) => a.submitted_at);

  // Hide scores for live/scheduled exams whose results aren't declared yet
  // (students must not see government-exam scores early via the dashboard).
  const testIds = Array.from(new Set(done.map((a) => a.test_id)));
  const { data: testMeta } = testIds.length
    ? await supabase.from("mock_tests").select("id,exam_mode,results_declared_at").in("id", testIds)
    : { data: [] as any[] };
  const hiddenResult = new Set(
    (testMeta || [])
      .filter((t: any) => (t.exam_mode || "practice") !== "practice" && !t.results_declared_at)
      .map((t: any) => t.id)
  );
  const visible = done.map((a) => hiddenResult.has(a.test_id)
    ? { ...a, score: null, total_marks: null, accuracy: null }
    : a);

  const avgScore = visible.filter((a) => a.score != null).reduce((s, a) => s + (a.score || 0), 0)
    / Math.max(visible.filter((a) => a.score != null).length, 1);
  const avgAcc = visible.filter((a) => a.accuracy != null).reduce((s, a) => s + (a.accuracy || 0), 0)
    / Math.max(visible.filter((a) => a.accuracy != null).length, 1);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900">
            Namaste, {profile?.full_name?.split(" ")[0] || "Student"} 👋
          </h1>
          <p className="text-sm text-slate-500">
            {profile?.membership === "premium" ? "Premium member" : "Free plan"} • Language: {profile?.preferred_language || "hinglish"}
          </p>
        </div>
        <div className="flex gap-2">
          {profile?.membership !== "premium" && (
            <Link href="/pricing" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
              <Crown className="h-4 w-4" /> Upgrade
            </Link>
          )}
          <Link href="/mock-tests" className={cn(buttonVariants({ size: "sm" }))}>Take a Test</Link>
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Tests Attempted", value: done.length, icon: ClipboardList },
          { label: "Average Score", value: avgScore.toFixed(1), icon: Target },
          { label: "Avg Accuracy", value: `${avgAcc.toFixed(1)}%`, icon: TrendingUp },
          { label: "Chapters Done", value: (progress || []).length, icon: Bookmark },
        ].map((s, i) => (
          <Card key={s.label} className={`animate-fade-up ${["", "delay-1", "delay-2", "delay-3"][i]}`}>
            <CardContent className="flex items-center gap-4 p-5">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-navy-50 text-navy-700">
                <s.icon className="h-5 w-5" />
              </span>
              <div>
                <p className="text-2xl font-bold text-navy-900">{s.value}</p>
                <p className="text-xs text-slate-500">{s.label}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {/* Performance chart */}
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Performance Trend</CardTitle></CardHeader>
          <CardContent>
            <PerformanceChart attempts={visible.filter((a) => a.score != null).slice().reverse()} />
          </CardContent>
        </Card>

        {/* Quick actions */}
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Quick Actions</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {[
                { href: "/generate-notes", label: "AI Generated Notes", icon: FileText },
                { href: "/upload", label: "Upload PDF & Generate Notes", icon: FileText },
                { href: "/ai-assistant", label: "Chat with ExamPath AI", icon: TrendingUp },
                { href: "/study-material", label: "Browse Study Material", icon: Bookmark },
                { href: "/pyq", label: "Repeated PYQ Practice", icon: Target },
              ].map((a) => (
                <Link key={a.href} href={a.href} className="flex items-center gap-3 rounded-xl border border-slate-200 p-3 text-sm font-medium text-slate-700 transition hover:border-brand hover:text-brand">
                  <a.icon className="h-4 w-4 text-brand" /> {a.label}
                </Link>
              ))}
            </CardContent>
          </Card>

          {/* AI Generated Notes */}
          <Card>
            <CardHeader className="flex-row items-center justify-between"><CardTitle className="text-base">AI Generated Notes</CardTitle>
              <Link href="/generate-notes" className="text-xs font-medium text-brand hover:underline">+ New</Link>
            </CardHeader>
            <CardContent className="space-y-3">
              {(generations || []).length === 0 && <p className="text-sm text-slate-500">No generated notes yet. Create smart notes from any book!</p>}
              {(generations || []).map((g: any) => (
                <Link key={g.id} href="/generate-notes" className="flex items-center justify-between rounded-lg border border-slate-100 p-2.5 text-sm transition hover:border-brand">
                  <span className="truncate font-medium text-slate-700">{g.exam_name || "General"} • {g.language}</span>
                  <span className={cn("text-xs", g.status === "completed" ? "text-green-600" : g.status === "failed" ? "text-red-500" : "text-amber-500")}>{g.stage || g.status}</span>
                </Link>
              ))}
            </CardContent>
          </Card>

          {/* Recent attempts */}
          <Card>
            <CardHeader><CardTitle className="text-base">Recent Tests</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {visible.length === 0 && <p className="text-sm text-slate-500">No tests yet. Start your first mock test!</p>}
              {visible.slice(0, 5).map((a) => (
                <div key={a.test_id + a.submitted_at} className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">{new Date(a.submitted_at).toLocaleDateString("en-IN")}</span>
                  {a.score != null
                    ? <span className="font-semibold text-navy-900">{a.score?.toFixed(1)} / {a.total_marks?.toFixed(0)}</span>
                    : <span className="text-xs text-slate-400">Result pending</span>}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
