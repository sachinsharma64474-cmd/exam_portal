"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import PapersTab from "@/components/admin/papers-tab";
import ResearchTab from "@/components/admin/research-tab";
import PyqTab from "@/components/admin/pyq-tab";
import ExamsTab from "@/components/admin/exams-tab";
import AiReviewTab from "@/components/admin/ai-review-tab";
import OpsTab from "@/components/admin/ops-tab";
import { Users, FileText, ClipboardList, Bot, CreditCard, ShieldAlert, FileSearch, Globe, HelpCircle, ScrollText, GraduationCap } from "lucide-react";

type Tab = "overview" | "exams" | "aireview" | "operations" | "papers" | "research" | "pyqs" | "students" | "jobs" | "ai" | "billing" | "activity";

export default function AdminPage() {
  const router = useRouter();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [data, setData] = useState<any>({});

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", user.id);
      // NOTE: this is UX gating only — every admin API re-verifies the role server-side.
      if (!roles?.some((r: any) => r.role === "admin" || r.role === "content_manager")) {
        setAllowed(false);
        return;
      }
      setAllowed(true);
      await load("overview");
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function load(t: Tab) {
    setTab(t);
    if (t === "papers" || t === "research" || t === "pyqs" || t === "exams" || t === "aireview") return; // self-loading tabs
    try {
      if (t === "overview") {
        const [dash, ov] = await Promise.all([
          apiFetch<any>("/api/admin/dashboard").catch(() => null),
          apiFetch<any>("/api/admin/overview").catch(() => null),
        ]);
        setData({ dashboard: dash, overview: ov });
      }
      else if (t === "students") setData({ students: (await apiFetch<any>("/api/admin/students")).students });
      else if (t === "jobs") setData({ jobs: (await apiFetch<any>("/api/admin/jobs")).documents });
      else if (t === "ai") setData(await apiFetch("/api/admin/ai-usage"));
      else if (t === "billing") setData({ subs: (await apiFetch<any>("/api/admin/subscriptions")).subscriptions });
      else if (t === "activity") setData(await apiFetch("/api/admin/audit?limit=100"));
    } catch (e: any) {
      setData({ error: e.message });
    }
  }

  if (allowed === null) return <div className="p-10 text-center text-slate-500">Loading…</div>;
  if (!allowed) return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <ShieldAlert className="mx-auto h-12 w-12 text-red-400" />
      <h1 className="mt-3 text-xl font-bold text-navy-900">Access Denied</h1>
      <p className="mt-1 text-sm text-slate-500">This area is restricted to administrators.</p>
    </div>
  );

  const tabs: { k: Tab; l: string; icon: any }[] = [
    { k: "overview", l: "Overview", icon: ClipboardList },
    { k: "exams", l: "Live Exams", icon: GraduationCap },
    { k: "aireview", l: "AI Review", icon: Bot },
    { k: "operations", l: "Operations", icon: Users },
    { k: "papers", l: "Paper Review", icon: FileSearch },
    { k: "research", l: "Research", icon: Globe },
    { k: "pyqs", l: "PYQ Bank", icon: HelpCircle },
    { k: "students", l: "Students", icon: Users },
    { k: "jobs", l: "PDF Jobs", icon: FileText },
    { k: "ai", l: "AI Usage", icon: Bot },
    { k: "billing", l: "Billing", icon: CreditCard },
    { k: "activity", l: "Audit Log", icon: ScrollText },
  ];

  const dash = data.dashboard;
  const PAPER_STATUSES = ["pending", "processing", "verified", "needs_review", "rejected"];

  return (
    <div className="mx-auto max-w-7xl px-4 py-8">
      <h1 className="text-2xl font-bold text-navy-900">Admin Dashboard</h1>
      <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
        {tabs.map((t) => (
          <button key={t.k} onClick={() => load(t.k)} className={`flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-medium whitespace-nowrap ${tab === t.k ? "bg-navy-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
            <t.icon className="h-4 w-4" /> {t.l}
          </button>
        ))}
      </div>

      <div className="mt-6">
        {data.error && <p className="rounded-lg bg-red-50 p-4 text-sm text-red-600">{data.error} — is the API backend running?</p>}

        {tab === "exams" && <ExamsTab />}
        {tab === "aireview" && <AiReviewTab />}
        {tab === "operations" && <OpsTab />}
        {tab === "papers" && <PapersTab />}
        {tab === "research" && <ResearchTab />}
        {tab === "pyqs" && <PyqTab />}

        {tab === "overview" && dash && (
          <div className="space-y-6">
            <div>
              <h2 className="mb-2 text-sm font-semibold uppercase text-slate-400">Paper submissions</h2>
              <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
                <Card><CardContent className="p-4"><p className="text-2xl font-bold">{dash.papers.total}</p><p className="text-xs text-slate-500">Total papers</p></CardContent></Card>
                {PAPER_STATUSES.map((s) => (
                  <Card key={s}><CardContent className="p-4">
                    <p className="text-2xl font-bold">{dash.papers[s]}</p>
                    <p className="text-xs capitalize text-slate-500">{s.replace(/_/g, " ")}</p>
                  </CardContent></Card>
                ))}
              </div>
            </div>
            <div>
              <h2 className="mb-2 text-sm font-semibold uppercase text-slate-400">Research & questions</h2>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card><CardContent className="p-4"><p className="text-2xl font-bold">{dash.questions}</p><p className="text-xs text-slate-500">Questions in bank</p></CardContent></Card>
                <Card><CardContent className="p-4"><p className="text-2xl font-bold">{dash.verified_questions}</p><p className="text-xs text-slate-500">Verified</p></CardContent></Card>
                <Card><CardContent className="p-4"><p className="text-2xl font-bold">{dash.findings_review}</p><p className="text-xs text-slate-500">Findings in review</p></CardContent></Card>
                <Card><CardContent className="p-4"><p className="text-2xl font-bold">{(dash.research_jobs.failed || 0)}</p><p className="text-xs text-slate-500">Failed jobs</p></CardContent></Card>
              </div>
            </div>
            {data.overview && (
              <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
                {Object.entries(data.overview).map(([k, v]) => (
                  <Card key={k}><CardContent className="p-4"><p className="text-xl font-bold text-navy-900">{String(v)}</p><p className="text-xs capitalize text-slate-500">{k.replace(/_/g, " ")}</p></CardContent></Card>
                ))}
              </div>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              <Card><CardContent className="p-4">
                <h3 className="font-bold text-navy-900">Recent activity</h3>
                <div className="mt-2 space-y-1">
                  {(dash.recent_activity || []).map((a: any) => (
                    <p key={a.id} className="text-xs text-slate-600">• {a.action} — {a.entity_type} ({new Date(a.created_at).toLocaleString("en-IN")})</p>
                  ))}
                  {!(dash.recent_activity || []).length && <p className="text-xs text-slate-400">No activity yet.</p>}
                </div>
              </CardContent></Card>
              <Card><CardContent className="p-4">
                <h3 className="font-bold text-navy-900">Recent research jobs</h3>
                <div className="mt-2 space-y-1">
                  {(dash.recent_jobs || []).map((j: any) => (
                    <p key={j.id} className="text-xs text-slate-600">• {j.job_type} — <Badge className="text-[10px]">{j.status}</Badge> {j.items_found} found{j.error ? ` • ${j.error.slice(0, 50)}` : ""}</p>
                  ))}
                  {!(dash.recent_jobs || []).length && <p className="text-xs text-slate-400">No jobs yet.</p>}
                </div>
              </CardContent></Card>
            </div>
          </div>
        )}

        {tab === "students" && (
          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="p-3">Name</th><th className="p-3">Email</th><th className="p-3">Plan</th><th className="p-3">Language</th><th className="p-3">Joined</th></tr>
              </thead>
              <tbody>
                {(data.students || []).map((s: any) => (
                  <tr key={s.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">{s.full_name}</td>
                    <td className="p-3 text-slate-500">{s.email}</td>
                    <td className="p-3"><Badge className={s.membership === "premium" ? "bg-amber-100 text-amber-700" : "bg-slate-100"}>{s.membership}</Badge></td>
                    <td className="p-3">{s.preferred_language}</td>
                    <td className="p-3 text-slate-400">{new Date(s.created_at).toLocaleDateString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        )}

        {tab === "jobs" && (
          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="p-3">Document</th><th className="p-3">Pages</th><th className="p-3">Status</th><th className="p-3">Error</th><th className="p-3">Uploaded</th></tr>
              </thead>
              <tbody>
                {(data.jobs || []).map((j: any) => (
                  <tr key={j.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">{j.title}</td>
                    <td className="p-3">{j.page_count ?? "—"}</td>
                    <td className="p-3"><Badge className={j.status === "completed" ? "bg-green-100 text-green-700" : j.status === "failed" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}>{j.status}</Badge></td>
                    <td className="max-w-[200px] truncate p-3 text-xs text-slate-400">{j.error || "—"}</td>
                    <td className="p-3 text-slate-400">{new Date(j.created_at).toLocaleDateString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        )}

        {tab === "ai" && data.by_feature && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries(data.by_feature).map(([f, v]: [string, any]) => (
              <Card key={f}><CardContent className="p-5"><p className="text-lg font-bold text-navy-900">{v.calls}</p><p className="text-xs text-slate-500">{f} • ${v.cost.toFixed(4)}</p></CardContent></Card>
            ))}
          </div>
        )}

        {tab === "billing" && (
          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="p-3">User</th><th className="p-3">Tier</th><th className="p-3">Status</th><th className="p-3">Razorpay ID</th><th className="p-3">Created</th></tr>
              </thead>
              <tbody>
                {(data.subs || []).map((s: any) => (
                  <tr key={s.id} className="border-b last:border-0">
                    <td className="p-3 font-mono text-xs">{s.user_id.slice(0, 8)}…</td>
                    <td className="p-3">{s.tier}</td>
                    <td className="p-3"><Badge className={s.status === "active" ? "bg-green-100 text-green-700" : "bg-slate-100"}>{s.status}</Badge></td>
                    <td className="p-3 text-xs text-slate-400">{s.razorpay_subscription_id || "—"}</td>
                    <td className="p-3 text-slate-400">{new Date(s.created_at).toLocaleDateString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent></Card>
        )}

        {tab === "activity" && (
          <Card><CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="p-3">Action</th><th className="p-3">Entity</th><th className="p-3">ID</th><th className="p-3">When</th></tr>
              </thead>
              <tbody>
                {(data.logs || []).map((l: any) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="p-3 font-medium">{l.action}</td>
                    <td className="p-3">{l.entity_type}</td>
                    <td className="p-3 font-mono text-xs text-slate-400">{l.entity_id ? String(l.entity_id).slice(0, 8) + "…" : "—"}</td>
                    <td className="p-3 text-slate-400">{new Date(l.created_at).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
                {!(data.logs || []).length && <tr><td colSpan={4} className="p-8 text-center text-slate-400">No audit entries yet.</td></tr>}
              </tbody>
            </table>
          </CardContent></Card>
        )}
      </div>
    </div>
  );
}
