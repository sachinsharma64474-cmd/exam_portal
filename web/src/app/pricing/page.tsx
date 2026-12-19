import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Check, Crown } from "lucide-react";

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-16">
      <h1 className="text-center text-3xl font-bold text-navy-900">Pricing</h1>
      <p className="mx-auto mt-2 max-w-lg text-center text-slate-500">Your preparation, your success — at a price every student can afford.</p>
      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 p-8">
          <h2 className="text-xl font-bold text-navy-900">Free</h2>
          <p className="mt-2 text-4xl font-extrabold">₹0</p>
          <ul className="mt-6 space-y-3 text-sm text-slate-600">
            {["Basic study material access", "Limited daily quizzes", "Limited AI questions per day", "Basic mock tests", "ExamPath AI chat (limited)"].map((f) => (
              <li key={f} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 text-brand" />{f}</li>
            ))}
          </ul>
          <Link href="/register" className={cn(buttonVariants({ variant: "outline" }), "mt-8 w-full")}>Start Free</Link>
        </div>
        <div className="relative rounded-2xl border-2 border-brand bg-navy-950 p-8 text-white">
          <span className="absolute -top-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-brand px-3 py-1 text-xs font-bold"><Crown className="h-3 w-3" /> BEST VALUE</span>
          <h2 className="text-xl font-bold">Premium</h2>
          <p className="mt-2 text-4xl font-extrabold">₹499<span className="text-base font-normal text-slate-400">/year</span></p>
          <ul className="mt-6 space-y-3 text-sm text-slate-300">
            {["Everything in Free", "Unlimited AI PDF notes & MCQs", "Advanced full-length mock tests", "Higher AI chatbot limits", "Complete PYQ analysis & similar practice", "Detailed performance reports", "Priority support"].map((f) => (
              <li key={f} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 text-sky-300" />{f}</li>
            ))}
          </ul>
          <Link href="/register" className={cn(buttonVariants(), "mt-8 w-full bg-brand hover:bg-brand-dark")}>Go Premium</Link>
          <p className="mt-3 text-center text-xs text-slate-400">Secure payments via Razorpay • UPI, cards, netbanking</p>
        </div>
      </div>
    </div>
  );
}
