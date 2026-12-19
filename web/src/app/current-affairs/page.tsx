"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Newspaper } from "lucide-react";

const cats = [
  { value: "", label: "All" },
  { value: "mp", label: "Madhya Pradesh" },
  { value: "national", label: "National" },
  { value: "international", label: "International" },
  { value: "scheme", label: "Govt Schemes" },
  { value: "quiz", label: "Quizzes" },
];

export default function CurrentAffairsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [cat, setCat] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      setLoading(true);
      const supabase = createClient();
      let q = supabase.from("current_affairs").select("*").eq("is_published", true).order("published_on", { ascending: false }).limit(50);
      if (cat) q = q.eq("category", cat);
      const { data } = await q;
      setItems(data || []);
      setLoading(false);
    })();
  }, [cat]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-3xl font-bold text-navy-900">Current Affairs</h1>
      <p className="mt-1 text-slate-500">Daily MP & national updates with publication dates and sources</p>
      <div className="mt-6 flex flex-wrap gap-2">
        {cats.map((c) => (
          <button key={c.value} onClick={() => setCat(c.value)} className={`rounded-full px-4 py-1.5 text-sm font-medium ${cat === c.value ? "bg-navy-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="mt-6 space-y-4">
        {loading && <p className="text-slate-500">Loading…</p>}
        {!loading && items.length === 0 && (
          <Card><CardContent className="p-10 text-center text-sm text-slate-500">No current affairs published yet.</CardContent></Card>
        )}
        {items.map((a) => (
          <Card key={a.id}>
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <Badge className="bg-navy-50 text-navy-700 uppercase">{a.category}</Badge>
                <span className="text-xs text-slate-400">{a.published_on}</span>
              </div>
              <h3 className="mt-2 font-semibold text-navy-900">{a.title_hi || a.title}</h3>
              {a.body && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{a.body}</p>}
              {a.source_url && <a href={a.source_url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-brand hover:underline">Source ↗</a>}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
