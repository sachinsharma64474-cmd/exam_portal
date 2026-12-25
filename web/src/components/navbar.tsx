"use client";

import Link from "next/link";
import { useState } from "react";
import { GraduationCap, Menu, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const links = [
  { href: "/", label: "Home" },
  { href: "/exams", label: "Exams" },
  { href: "/study-material", label: "Study Material" },
  { href: "/mock-tests", label: "Mock Tests" },
  { href: "/live-exams", label: "Live Exams" },
  { href: "/performance", label: "My Performance" },
  { href: "/pyq", label: "Previous Papers" },
  { href: "/pyq-analyzer", label: "PYQ Analyzer" },
  { href: "/current-affairs", label: "Current Affairs" },
  { href: "/ai-assistant", label: "AI Study Assistant" },
  { href: "/generate-notes", label: "Generate Notes" },
];

export function Navbar() {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-50 border-b border-slate-200 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4">
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-navy-800 text-white">
            <GraduationCap className="h-5 w-5" />
          </span>
          <span className="text-lg font-bold text-navy-900">
            ExamPath <span className="text-brand">MP</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-navy-800"
            >
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          <Link href="/login" className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}>Login</Link>
          <Link href="/register" className={cn(buttonVariants({ size: "sm" }))}>Register Free</Link>
        </div>

        <button className="lg:hidden" onClick={() => setOpen(!open)} aria-label="Menu">
          {open ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
        </button>
      </div>
      {open && (
        <nav className="border-t border-slate-200 bg-white px-4 py-3 lg:hidden">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              onClick={() => setOpen(false)}
              className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              {l.label}
            </Link>
          ))}
          <div className="mt-2 flex gap-2 border-t border-slate-100 pt-3">
            <Link href="/login" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "flex-1")}>Login</Link>
            <Link href="/register" className={cn(buttonVariants({ size: "sm" }), "flex-1")}>Register</Link>
          </div>
        </nav>
      )}
    </header>
  );
}
