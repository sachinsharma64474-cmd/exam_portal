import Link from "next/link";
import { GraduationCap, Mail, Phone, MapPin } from "lucide-react";

export function Footer() {
  return (
    <footer className="border-t border-slate-200 bg-navy-950 text-slate-300">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 md:grid-cols-4">
        <div>
          <div className="flex items-center gap-2 text-white">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand">
              <GraduationCap className="h-5 w-5" />
            </span>
            <span className="text-lg font-bold">ExamPath MP</span>
          </div>
          <p className="mt-3 text-sm text-slate-400">
            Your Preparation, Your Success. AI-powered learning for Madhya Pradesh government exams.
          </p>
        </div>
        <div>
          <h4 className="mb-3 text-sm font-semibold uppercase tracking-wide text-white">Exams</h4>
          <ul className="space-y-2 text-sm">
            {["MP Patwari", "MPPSC", "MP Police", "MPESB", "MP TET", "SSC", "Railway"].map((e) => (
              <li key={e}><Link href="/exams" className="hover:text-white">{e}</Link></li>
            ))}
          </ul>
        </div>
        <div>
          <h4 className="mb-3 text-sm font-semibold uppercase tracking-wide text-white">Platform</h4>
          <ul className="space-y-2 text-sm">
            <li><Link href="/study-material" className="hover:text-white">Study Material</Link></li>
            <li><Link href="/mock-tests" className="hover:text-white">Mock Tests</Link></li>
            <li><Link href="/pyq" className="hover:text-white">Previous Papers</Link></li>
            <li><Link href="/current-affairs" className="hover:text-white">Current Affairs</Link></li>
            <li><Link href="/ai-assistant" className="hover:text-white">AI Study Assistant</Link></li>
          </ul>
        </div>
        <div>
          <h4 className="mb-3 text-sm font-semibold uppercase tracking-wide text-white">Contact</h4>
          <ul className="space-y-2 text-sm text-slate-400">
            <li className="flex items-center gap-2"><Mail className="h-4 w-4" /> support@exampathmp.in</li>
            <li className="flex items-center gap-2"><Phone className="h-4 w-4" /> +91 90000 00000</li>
            <li className="flex items-center gap-2"><MapPin className="h-4 w-4" /> Bhopal, Madhya Pradesh</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10 py-5 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} ExamPath MP. All rights reserved. | Privacy Policy | Terms of Service | Refund Policy
      </div>
    </footer>
  );
}
