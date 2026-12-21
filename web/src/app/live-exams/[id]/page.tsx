"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FileBadge, Clock, CalendarClock, AlertTriangle, Printer } from "lucide-react";

const STATUS: Record<string, { label: string; cls: string }> = {
  upcoming: { label: "Upcoming", cls: "bg-slate-100 text-slate-600" },
  live: { label: "LIVE NOW", cls: "bg-green-100 text-green-700" },
  ended: { label: "Ended", cls: "bg-amber-100 text-amber-700" },
  results_out: { label: "Result Declared", cls: "bg-blue-100 text-blue-700" },
};

export default function AdmitCardPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [declared, setDeclared] = useState(false);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      try {
        setData(await apiFetch(`/api/live-exams/${id}`));
      } catch (e: any) { setError(e.message); }
      setLoading(false);
    })();
  }, [id, router]);

  if (loading) return <div className="p-10 text-center text-slate-500">Loading admit card…</div>;
  if (error) return <div className="p-10 text-center text-red-600">{error}</div>;
  if (!data) return null;

  const { exam: e, student, admit_card_no, my_attempt, window_open } = data;
  const st = STATUS[e.status] || STATUS.upcoming;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold text-navy-900">Admit Card</h1>
        <Button variant="outline" size="sm" onClick={() => window.print()}><Printer className="mr-1 h-4 w-4" /> Print</Button>
      </div>

      <Card className="overflow-hidden border-2 border-navy-800">
        <div className="bg-navy-800 px-6 py-3 text-white">
          <p className="text-center text-sm font-semibold tracking-wide">EXAMPATH MP — ONLINE EXAMINATION HALL TICKET</p>
        </div>
        <CardContent className="p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-xs uppercase text-slate-400">Candidate Name</p>
              <p className="font-bold text-navy-900">{student.full_name || "—"}</p>
              <p className="text-xs text-slate-500">{student.email}</p>
            </div>
            <div>
              <p className="text-xs uppercase text-slate-400">Admit Card No.</p>
              <p className="font-mono text-lg font-bold text-brand">{admit_card_no}</p>
            </div>
            <div>
              <p className="text-xs uppercase text-slate-400">Exam</p>
              <p className="font-semibold text-navy-900">{e.title}</p>
              <Badge className={`mt-1 ${st.cls}`}>{st.label}</Badge>
            </div>
            <div>
              <p className="text-xs uppercase text-slate-400">Duration</p>
              <p className="font-semibold text-navy-900 flex items-center gap-1"><Clock className="h-4 w-4" /> {e.duration_minutes} minutes</p>
              {e.scheduled_start_at && (
                <p className="mt-1 flex items-center gap-1 text-xs text-slate-500">
                  <CalendarClock className="h-3.5 w-3.5" /> {new Date(e.scheduled_start_at).toLocaleString("en-IN")} — {e.scheduled_end_at ? new Date(e.scheduled_end_at).toLocaleString("en-IN") : ""}
                </p>
              )}
            </div>
          </div>

          {e.instructions && (
            <div className="mt-5 rounded-xl bg-amber-50 p-4">
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase text-amber-700"><AlertTriangle className="h-4 w-4" /> Instructions</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{e.instructions}</p>
            </div>
          )}

          {/* Candidate declaration — mandatory before exam start */}
          {!my_attempt?.submitted_at && window_open && (
            <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <input
                type="checkbox"
                checked={declared}
                onChange={(e) => setDeclared(e.target.checked)}
                className="mt-1 h-4 w-4 accent-brand"
              />
              <span className="text-sm text-slate-700">
                <span className="font-semibold text-navy-900">Candidate Declaration:</span>{" "}
                Maine instructions dhyan se padhe hain. Main janta/jaanti hoon ki exam ke dauran
                koi bhi unfair means use karna, copy karna, ya doosre se help lena strictly mana hai.
                Aisi galti par meri entry reject ho sakti hai.
              </span>
            </label>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {my_attempt?.submitted_at ? (
              <p className="text-sm font-medium text-green-700">✓ Exam submitted{e.results_declared_at ? " — result declared" : " — result pending declaration"}</p>
            ) : window_open ? (
              declared ? (
                <Link href={`/live-exams/${id}/exam`}>
                  <Button className="bg-green-600 hover:bg-green-700"><FileBadge className="mr-1 h-4 w-4" /> {my_attempt ? "Resume Exam" : "Start Exam Now"}</Button>
                </Link>
              ) : (
                <p className="text-sm font-medium text-amber-700">⚠ Upar declaration checkbox tick karke hi exam start hoga.</p>
              )
            ) : e.status === "upcoming" ? (
              <p className="text-sm text-slate-500">Exam window open hone pe yahan se start kar sakte ho.</p>
            ) : (
              <p className="text-sm text-slate-500">Exam window closed hai.</p>
            )}
            <Link href="/live-exams"><Button variant="ghost" size="sm">← Back to exams</Button></Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
