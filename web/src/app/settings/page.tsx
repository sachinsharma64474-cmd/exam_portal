"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Crown, CheckCircle2 } from "lucide-react";

export default function SettingsPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<any>(null);
  const [email, setEmail] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      setEmail(user.email || "");
      const { data } = await supabase.from("profiles").select("*").eq("id", user.id).single();
      setProfile(data);
    })();
  }, [router]);

  async function save() {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    await supabase.from("profiles").update({
      full_name: profile.full_name,
      preferred_language: profile.preferred_language,
      study_goal: profile.study_goal,
      phone: profile.phone,
    }).eq("id", user.id);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function upgrade() {
    // Razorpay checkout — loads checkout.js dynamically
    const { apiFetch } = await import("@/lib/api");
    try {
      const order = await apiFetch<any>("/api/payments/create-order", { method: "POST" });
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => {
        // @ts-ignore
        const rzp = new window.Razorpay({
          key: order.key_id,
          amount: order.amount,
          currency: order.currency,
          order_id: order.order_id,
          name: "ExamPath MP Premium",
          description: "1 year premium",
          handler: async (resp: any) => {
            await apiFetch("/api/payments/verify", {
              method: "POST",
              body: JSON.stringify({
                razorpay_order_id: resp.razorpay_order_id,
                razorpay_payment_id: resp.razorpay_payment_id,
                razorpay_signature: resp.razorpay_signature,
              }),
            });
            alert("Premium activated! 🎉");
            location.reload();
          },
        });
        rzp.open();
      };
      document.body.appendChild(script);
    } catch (e: any) {
      alert(e.message);
    }
  }

  if (!profile) return <div className="p-10 text-center text-slate-500">Loading…</div>;

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <h1 className="text-2xl font-bold text-navy-900">Profile & Settings</h1>
      <div className="mt-6 space-y-6">
        <Card>
          <CardHeader><CardTitle className="text-base">Personal Details</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Full Name</label>
              <Input value={profile.full_name || ""} onChange={(e) => setProfile({ ...profile, full_name: e.target.value })} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Email (login)</label>
              <Input value={email} disabled className="bg-slate-50" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Phone</label>
              <Input value={profile.phone || ""} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} placeholder="+91 …" />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Preferred Language</label>
              <div className="grid grid-cols-3 gap-2">
                {[["hi", "हिन्दी"], ["en", "English"], ["hinglish", "Hinglish"]].map(([v, l]) => (
                  <button key={v} onClick={() => setProfile({ ...profile, preferred_language: v })} className={`rounded-xl border px-3 py-2 text-sm font-medium ${profile.preferred_language === v ? "border-brand bg-brand/10 text-brand" : "border-slate-300 text-slate-600"}`}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium text-slate-700">Study Goal</label>
              <Input value={profile.study_goal || ""} onChange={(e) => setProfile({ ...profile, study_goal: e.target.value })} placeholder="e.g. Crack MP Patwari 2026" />
            </div>
            <Button onClick={save}>{saved ? <><CheckCircle2 className="h-4 w-4" /> Saved</> : "Save Profile"}</Button>
          </CardContent>
        </Card>

        <Card className={profile.membership === "premium" ? "border-amber-300" : ""}>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Crown className={`h-5 w-5 ${profile.membership === "premium" ? "text-amber-500" : "text-slate-400"}`} />
              Membership: <span className="capitalize">{profile.membership}</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {profile.membership === "premium" ? (
              <p className="text-sm text-green-700">You have full premium access. Thank you for supporting ExamPath MP! 🙏</p>
            ) : (
              <div>
                <p className="text-sm text-slate-600">Unlock AI PDF analysis, unlimited chat, advanced mock tests & more.</p>
                <Button className="mt-3" onClick={upgrade}>Upgrade to Premium — ₹499/year</Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
