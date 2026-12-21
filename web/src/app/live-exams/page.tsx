"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CalendarClock, ClipboardCheck, FileBadge, Trophy } from "lucide-react";

const STATUS: Record<string, { label: string; cls: string }> = {
  upcoming: { label: "Upcoming", cls: "bg-slate-100 text-slate-600" },
  live: { label: "LIVE NOW", cls: "bg-green-100 text-green-700" },
  ended: { label: "Ended", cls: "bg-amber-100 text-amber-700" },
  results_out: { label: "Result Declared", cls: "bg-blue-100 text-blue-700" },
};

export default function LiveExamsPage() {
  const router = useRouter();
  const [exams, setExams] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      try {
        const d = await apiFetch<any>("/api/live-exams");
        setExams(d.exams || []);
      } catch (e: any) { setError(e.message); }
      setLoading(false);
    })();
  }, [router]);

  if (loading) return <div className="p-10 text-center text-slate-500">Loading exams…</div>;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-navy-900">Live Exams</h1>
        <p className="mt-1 text-sm text-slate-500">
          Government-style online exams — download your admit card, appear in the window, result declared by authority.
        </p>
      </div>
      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-600">{error} — backend running hai?</p>}

      <div className="space-y-4">
        {exams.map((e) => {
          const st = STATUS[e.status] || STATUS.upcoming;
          const att = e.my_attempt;
          return (
            <Card key={e.id} className={`animate-fade-up ${e.status === "live" ? "border-green-300" : ""}`}>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold text-navy-900">{e.title}</h2>
                    <Badge className={st.cls}>{e.status === "live" && <span className="animate-pulse-dot mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-green-500" />}{st.label}</Badge>
                    {e.is_premium && <Badge className="bg-amber-100 text-amber-700">Premium</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {e.duration_minutes} minutes • {e.total_marks || "—"} marks
                    {e.scheduled_start_at && ` • ${new Date(e.scheduled_start_at).toLocaleString("en-IN")}`}
                    {e.live_started_at && ` • Live: ${new Date(e.live_started_at).toLocaleTimeString("en-IN")}`}
                  </p>
                  {att?.submitted_at && <p className="mt-1 text-xs text-green-600">✓ You submitted this exam</p>}
                </div>
                <div className="flex gap-2">
                  <Link href={`/live-exams/${e.id}`}>
                    <Button variant="outline" size="sm"><FileBadge className="mr-1 h-4 w-4" /> Admit Card</Button>
                  </Link>
                  {e.can_start && !att?.submitted_at && (
                    <Link href={`/live-exams/${e.id}/exam`}>
                      <Button size="sm" className="bg-green-600 hover:bg-green-700"><ClipboardCheck className="mr-1 h-4 w-4" /> {att ? "Resume" : "Start Exam"}</Button>
                    </Link>
                  )}
                  {e.status === "results_out" && (
                    <Link href={`/mock-tests/result?attempt=${att?.id || ""}`}>
                      <Button size="sm" variant="outline"><Trophy className="mr-1 h-4 w-4" /> Result</Button>
                    </Link>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
        {!exams.length && !error && (
          <Card><CardContent className="p-10 text-center text-slate-500">
            <CalendarClock className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2">Koi live exam scheduled nahi hai abhi.</p>
          </CardContent></Card>
        )}
      </div>
    </div>
  );
}
