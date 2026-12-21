import Link from "next/link";
import {
  Search, Sparkles, FileText, ClipboardList, BookOpen, Newspaper,
  Star, ArrowRight, BrainCircuit, Upload, MessageSquareText, BarChart3,
} from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const examIcons: Record<string, string> = {
  "mp-patwari": "🧑‍🌾",
  mppsc: "🏛️",
  mppolice: "👮",
  mpesb: "📋",
  "mp-tet": "🎓",
  ssc: "📝",
  railway: "🚂",
};

export default async function HomePage() {
  const supabase = createClient();
  const { data: exams } = await supabase.from("exams").select("*").eq("is_active", true);
  const { data: affairs } = await supabase
    .from("current_affairs")
    .select("id,title,title_hi,category,published_on")
    .eq("is_published", true)
    .order("published_on", { ascending: false })
    .limit(6);

  return (
    <div>
      {/* HERO */}
      <section className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800 text-white">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 animate-float rounded-full bg-brand/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-20 h-96 w-96 animate-float rounded-full bg-brand/10 blur-3xl [animation-delay:2.5s]" />
        <div className="relative mx-auto max-w-7xl px-4 py-20 text-center md:py-28">
          <p className="animate-fade-up mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-medium text-brand-200">
            <Sparkles className="h-3.5 w-3.5" /> AI-Powered • Hindi + English
          </p>
          <h1 className="animate-fade-up delay-1 mx-auto max-w-3xl text-4xl font-extrabold leading-tight tracking-tight md:text-6xl">
            Prepare Smart. Crack Your{" "}
            <span className="animate-gradient bg-gradient-to-r from-sky-300 via-brand to-sky-300 bg-clip-text text-transparent">
              Government Exam.
            </span>
          </h1>
          <p className="animate-fade-up delay-2 mx-auto mt-5 max-w-2xl text-lg text-slate-300">
            Smart notes, previous-year analysis, mock tests and ExamPath AI — everything a Madhya
            Pradesh aspirant needs, in Hindi, English or Hinglish.
          </p>

          {/* Search */}
          <form action="/study-material" method="get" className="animate-fade-up delay-3 mx-auto mt-8 flex max-w-xl gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                name="q"
                placeholder="Search exams, subjects, topics… (e.g. Patwari Maths)"
                className="h-12 w-full rounded-xl border border-white/10 bg-white/10 pl-11 pr-4 text-sm text-white placeholder:text-slate-400 backdrop-blur focus:outline-none focus:ring-2 focus:ring-brand"
              />
            </div>
            <button className="h-12 rounded-xl bg-brand px-6 text-sm font-semibold text-white hover:bg-brand-dark">
              Search
            </button>
          </form>

          <div className="animate-fade-up delay-4 mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link href="/register" className={cn(buttonVariants({ size: "lg" }), "bg-white text-navy-900 hover:bg-slate-100")}>
              Start Free <ArrowRight className="h-4 w-4" />
            </Link>
            <Link href="/mock-tests" className={cn(buttonVariants({ size: "lg", variant: "outline" }), "border-white/20 bg-white/5 text-white hover:bg-white/10")}>
              Try Free Mock Test
            </Link>
          </div>
        </div>
      </section>

      {/* POPULAR EXAMS */}
      <section className="mx-auto max-w-7xl px-4 py-16">
        <div className="mb-8 flex items-end justify-between">
          <div>
            <h2 className="text-2xl font-bold text-navy-900 md:text-3xl">Popular Exams</h2>
            <p className="mt-1 text-slate-500">Targeted preparation for Madhya Pradesh & national exams</p>
          </div>
          <Link href="/exams" className="hidden text-sm font-medium text-brand hover:underline sm:block">
            View all exams →
          </Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(exams || []).slice(0, 8).map((e, i) => (
            <Link key={e.id} href={`/exams/${e.slug}`} className={`hover-lift animate-fade-up group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-brand/40 ${["", "delay-1", "delay-2", "delay-3"][i % 4]}`}>
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-navy-50 text-xl">
                {examIcons[e.slug] || "📚"}
              </div>
              <h3 className="font-semibold text-navy-900 group-hover:text-brand">{e.name_hi || e.name}</h3>
              <p className="text-sm text-slate-500">{e.name}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* AI ASSISTANT */}
      <section className="border-y border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-16 md:grid-cols-2">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-brand/10 px-3 py-1 text-xs font-semibold text-brand">
              <BrainCircuit className="h-4 w-4" /> ExamPath AI
            </div>
            <h2 className="text-2xl font-bold text-navy-900 md:text-3xl">
              Your personal AI teacher, available 24/7
            </h2>
            <p className="mt-3 text-slate-600">
              Ask doubts in Hindi or English, upload PDFs and chat with your books, generate MCQs,
              and get a personalised study plan — powered by RAG over real study material.
            </p>
            <ul className="mt-5 space-y-2.5 text-sm text-slate-600">
              {[
                "Doubt solving with step-by-step explanations",
                "Chat with your uploaded PDF — answers with page references",
                "AI-generated practice questions & study plans",
                "Performance-based recommendations",
              ].map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <span className="mt-0.5 text-brand">✓</span> {f}
                </li>
              ))}
            </ul>
            <Link href="/ai-assistant" className={cn(buttonVariants(), "mt-6")}>
              Meet ExamPath AI <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5">
            <div className="space-y-3">
              <div className="max-w-[80%] rounded-2xl rounded-tl-sm bg-white p-3 text-sm shadow-sm">
               fraction_decimal_que_1 kaise solve karu?
              </div>
              <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-navy-800 p-3 text-sm text-white">
                Chalo step-by-step samajhte hain! Pehle fraction ko decimal mein badalte hain: 3/4 = 0.75.
                Fir comparison ke liye decimal values compare karte hain. [p.12 source]
              </div>
              <div className="max-w-[70%] rounded-2xl rounded-tl-sm bg-white p-3 text-sm shadow-sm">
                aur ek practice question do
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURES GRID */}
      <section className="mx-auto max-w-7xl px-4 py-16">
        <h2 className="mb-8 text-center text-2xl font-bold text-navy-900 md:text-3xl">Everything You Need</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: FileText, title: "Smart PDF Notes", desc: "Upload any PDF → short notes, detailed notes, revision sheets & MCQs in Hindi/English." },
            { icon: ClipboardList, title: "Mock Tests", desc: "Chapter, subject & full-length tests with timer, negative marking & instant analytics." },
            { icon: BookOpen, title: "PYQ Analyzer", desc: "Repeated questions detected from verified previous-year papers — exact, similar & same-concept." },
            { icon: BarChart3, title: "Performance Dashboard", desc: "Subject-wise analytics, accuracy trends, weak areas & smart recommendations." },
            { icon: Upload, title: "AI PDF Upload", desc: "PyMuPDF extraction + OCR for scanned books, chunked & embedded for RAG search." },
            { icon: MessageSquareText, title: "ExamPath AI Chat", desc: "24/7 doubt solver, chat-with-PDF, study planner (7/30/60 days) & practice mode." },
            { icon: Newspaper, title: "Current Affairs", desc: "Daily & monthly MP/national news, government schemes & quizzes." },
            { icon: Sparkles, title: "Free Mock Tests", desc: "Try real exam-pattern tests before you pay — no card required." },
          ].map((f) => (
            <div key={f.title} className="hover-lift animate-fade-up rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <f.icon className="mb-3 h-6 w-6 text-brand" />
              <h3 className="font-semibold text-navy-900">{f.title}</h3>
              <p className="mt-1.5 text-sm text-slate-500">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* CURRENT AFFAIRS */}
      <section className="bg-navy-950 py-16 text-white">
        <div className="mx-auto max-w-7xl px-4">
          <div className="mb-8 flex items-end justify-between">
            <div>
              <h2 className="text-2xl font-bold md:text-3xl">Latest Current Affairs</h2>
              <p className="mt-1 text-slate-400">Daily updates for MP & national exams</p>
            </div>
            <Link href="/current-affairs" className="text-sm font-medium text-sky-300 hover:underline">
              View all →
            </Link>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {(affairs || []).length === 0 && (
              <p className="col-span-full rounded-xl border border-white/10 bg-white/5 p-6 text-sm text-slate-400">
                Current affairs will appear here once published by the admin panel.
              </p>
            )}
            {(affairs || []).map((a) => (
              <Link key={a.id} href="/current-affairs" className="rounded-2xl border border-white/10 bg-white/5 p-5 transition hover:bg-white/10">
                <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
                  <span className="rounded-full bg-brand/20 px-2.5 py-0.5 font-medium uppercase">{a.category}</span>
                  <span>{a.published_on}</span>
                </div>
                <h3 className="font-medium leading-snug">{a.title_hi || a.title}</h3>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* TESTIMONIALS */}
      <section className="mx-auto max-w-7xl px-4 py-16">
        <h2 className="mb-8 text-center text-2xl font-bold text-navy-900 md:text-3xl">Loved by Aspirants</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {[
            { name: "Rahul Verma", exam: "MP Patwari 2024", text: "AI notes ne pura syllabus itna aasaan kar diya. PYQ analyzer se repeated questions pakke ho gaye." },
            { name: "Priya Sharma", exam: "MPPSC Prelims", text: "ExamPath AI se roz doubt clear karta hoon. Hinglish support bohot useful hai." },
            { name: "Amit Singh", exam: "MP Police Constable", text: "Mock tests real exam jaisa feel dete hain. Score analysis se weak subjects pakde." },
          ].map((t) => (
            <div key={t.name} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="mb-3 flex gap-1 text-amber-400">
                {Array.from({ length: 5 }).map((_, i) => <Star key={i} className="h-4 w-4 fill-current" />)}
              </div>
              <p className="text-sm text-slate-600">“{t.text}”</p>
              <div className="mt-4">
                <p className="text-sm font-semibold text-navy-900">{t.name}</p>
                <p className="text-xs text-slate-500">{t.exam}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* PRICING */}
      <section className="border-t border-slate-200 bg-white py-16">
        <div className="mx-auto max-w-5xl px-4">
          <h2 className="text-center text-2xl font-bold text-navy-900 md:text-3xl">Simple, Affordable Pricing</h2>
          <p className="mx-auto mt-2 max-w-xl text-center text-slate-500">Start free. Upgrade when you're ready.</p>
          <div className="mt-10 grid gap-6 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 p-7">
              <h3 className="text-lg font-bold text-navy-900">Free</h3>
              <p className="mt-1 text-3xl font-extrabold">₹0<span className="text-sm font-normal text-slate-500">/forever</span></p>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-600">
                {["Basic study material", "Limited daily quizzes", "Limited AI questions", "Basic mock tests", "Community support"].map((f) => (
                  <li key={f} className="flex gap-2"><span className="text-brand">✓</span>{f}</li>
                ))}
              </ul>
              <Link href="/register" className={cn(buttonVariants({ variant: "outline" }), "mt-6 w-full")}>Get Started</Link>
            </div>
            <div className="relative rounded-2xl border-2 border-brand bg-navy-950 p-7 text-white">
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-brand px-3 py-1 text-xs font-bold">MOST POPULAR</span>
              <h3 className="text-lg font-bold">Premium</h3>
              <p className="mt-1 text-3xl font-extrabold">₹499<span className="text-sm font-normal text-slate-400">/year</span></p>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-300">
                {["Everything in Free", "Advanced full-length mock tests", "Complete AI PDF analysis & notes", "Higher AI chatbot limits", "Premium question banks & PYQ analysis", "Detailed performance reports", "Priority support"].map((f) => (
                  <li key={f} className="flex gap-2"><span className="text-sky-300">✓</span>{f}</li>
                ))}
              </ul>
              <Link href="/register" className={cn(buttonVariants(), "mt-6 w-full bg-brand hover:bg-brand-dark")}>Go Premium</Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
