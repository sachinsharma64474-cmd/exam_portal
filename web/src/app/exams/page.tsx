import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const icons: Record<string, string> = {
  "mp-patwari": "🧑‍🌾", mppsc: "🏛️", mppolice: "👮", mpesb: "📋",
  "mp-tet": "🎓", ssc: "📝", railway: "🚂",
};

export default async function ExamsPage() {
  const supabase = createClient();
  const { data: exams } = await supabase.from("exams").select("*").eq("is_active", true);

  return (
    <div className="mx-auto max-w-7xl px-4 py-10">
      <h1 className="text-3xl font-bold text-navy-900">Exams</h1>
      <p className="mt-1 text-slate-500">Choose your target exam to start preparation</p>
      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {(exams || []).map((e) => (
          <Link key={e.id} href={`/exams/${e.slug}`}>
            <Card className="h-full transition hover:-translate-y-1 hover:shadow-lg">
              <CardContent className="p-6">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-navy-50 text-2xl">
                  {icons[e.slug] || "📚"}
                </div>
                <h2 className="text-lg font-bold text-navy-900">{e.name_hi || e.name}</h2>
                <p className="text-sm text-slate-500">{e.name}</p>
                <p className="mt-2 line-clamp-2 text-sm text-slate-600">{e.description}</p>
                <span className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-4")}>View Syllabus →</span>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
