"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { Send, Plus, Trash2, Copy, Bot, User, RefreshCw, CalendarClock, Dumbbell } from "lucide-react";

type Msg = { role: "user" | "assistant"; content: string; sources?: any[] };
type Session = { id: string; title: string; document_id?: string };

const SUGGESTED = [
  "Patwari exam mein Maths ke important topics kya hain?",
  "Madhya Pradesh ki capital kya hai aur kab establish hui?",
  "7-day study plan banao MP Patwari ke liye",
  "Simple interest ka formula samjhao with example",
];

export default function AIAssistantPage() {
  const router = useRouter();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [language, setLanguage] = useState("hinglish");
  const [docId, setDocId] = useState<string | null>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<"chat" | "plan" | "practice">("chat");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push("/login"); return; }
      const [{ data: sess }, { data: d }] = await Promise.all([
        supabase.from("chat_sessions").select("id,title,document_id").eq("user_id", user.id).order("updated_at", { ascending: false }).limit(30),
        supabase.from("uploaded_documents").select("id,title,status").eq("owner_id", user.id).eq("status", "completed"),
      ]);
      setSessions(sess || []);
      setDocs(d || []);
    })();
  }, [router]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  async function loadSession(id: string) {
    setSessionId(id);
    const res = await apiFetch<any>(`/api/chat/sessions/${id}/messages`);
    setMessages((res.messages || []).map((m: any) => ({ role: m.role, content: m.content, sources: m.sources })));
  }

  function newChat() {
    setSessionId(null);
    setMessages([]);
  }

  async function deleteSession(id: string) {
    await apiFetch(`/api/chat/sessions/${id}`, { method: "DELETE" }).catch(() => {});
    setSessions((s) => s.filter((x) => x.id !== id));
    if (sessionId === id) newChat();
  }

  async function send(text?: string) {
    const msg = (text ?? input).trim();
    if (!msg || loading) return;
    setInput("");
    setMessages((m) => [...m, { role: "user", content: msg }]);
    setLoading(true);
    try {
      const res = await apiFetch<any>("/api/chat", {
        method: "POST",
        body: JSON.stringify({ session_id: sessionId, message: msg, document_id: docId, language }),
      });
      setSessionId(res.session_id);
      setMessages((m) => [...m, { role: "assistant", content: res.answer, sources: res.sources }]);
      setSessions((s) => {
        const exists = s.find((x) => x.id === res.session_id);
        if (exists) return s;
        return [{ id: res.session_id, title: msg.slice(0, 60), document_id: docId || undefined }, ...s];
      });
    } catch (e: any) {
      setMessages((m) => [...m, { role: "assistant", content: `Error: ${e.message}` }]);
    }
    setLoading(false);
  }

  async function runPlan() {
    const exam = prompt("Enter exam name (e.g. MP Patwari):", "MP Patwari");
    if (!exam) return;
    const hours = Number(prompt("Study hours per day?", "4") || 4);
    const type = prompt("Plan type: 7, 30 or 60 days?", "30") || "30";
    setLoading(true);
    try {
      const res = await apiFetch<any>("/api/chat/plan", {
        method: "POST",
        body: JSON.stringify({ exam_name: exam, hours_per_day: hours, plan_type: type, language }),
      });
      const text = (res.days || []).map((d: any) => `Day ${d.day}: ${d.focus}\n${(d.tasks || []).map((t: string) => `• ${t}`).join("\n")}`).join("\n\n");
      setMessages((m) => [...m, { role: "user", content: `Create ${type}-day plan for ${exam}` }, { role: "assistant", content: text || "Could not generate plan." }]);
    } catch (e: any) {
      setMessages((m) => [...m, { role: "assistant", content: `Error: ${e.message}` }]);
    }
    setLoading(false);
  }

  async function runPractice() {
    const subject = prompt("Subject (leave blank for general):", "") || undefined;
    setLoading(true);
    try {
      const res = await apiFetch<any>("/api/chat/practice-question", {
        method: "POST",
        body: JSON.stringify({ subject, count: 1, language }),
      });
      const q = res.question;
      if (!q) throw new Error("No question generated");
      setMessages((m) => [...m, {
        role: "assistant",
        content: `📝 Practice Question:\n\n${q}\n\nOptions:\n${(res.options || []).map((o: string, i: number) => `${String.fromCharCode(65 + i)}. ${o}`).join("\n")}\n\nReply with your answer (A/B/C/D) and I'll check it!`,
      }]);
      // stash for checking — simple approach: next user message checked via check-answer is skipped; store in state
      setPendingPractice({ question: q, options: res.options, correct_option: res.correct_option, explanation: res.explanation });
    } catch (e: any) {
      setMessages((m) => [...m, { role: "assistant", content: `Error: ${e.message}` }]);
    }
    setLoading(false);
  }

  const [pendingPractice, setPendingPractice] = useState<any>(null);

  // Intercept answers to practice questions
  async function handleSend() {
    const msg = input.trim();
    if (pendingPractice && /^[a-d]$/i.test(msg)) {
      setInput("");
      const idx = msg.toUpperCase().charCodeAt(0) - 65;
      setMessages((m) => [...m, { role: "user", content: msg.toUpperCase() }]);
      setLoading(true);
      try {
        const res = await apiFetch<any>("/api/chat/check-answer", {
          method: "POST",
          body: JSON.stringify({
            question: pendingPractice.question, options: pendingPractice.options,
            correct_option: pendingPractice.correct_option, student_answer: idx,
            explanation: pendingPractice.explanation, language,
          }),
        });
        setMessages((m) => [...m, { role: "assistant", content: `${res.correct ? "✅ Correct!" : "❌ Not quite."}\n\n${res.feedback}` }]);
      } catch (e: any) {
        setMessages((m) => [...m, { role: "assistant", content: `Error: ${e.message}` }]);
      }
      setPendingPractice(null);
      setLoading(false);
      return;
    }
    send();
  }

  return (
    <div className="mx-auto flex h-[calc(100vh-4rem)] max-w-7xl gap-4 px-4 py-4">
      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col rounded-2xl border border-slate-200 bg-white md:flex">
        <div className="border-b border-slate-100 p-3">
          <Button size="sm" className="w-full" onClick={newChat}><Plus className="h-4 w-4" /> New Chat</Button>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {sessions.map((s) => (
            <div key={s.id} className={cn("group flex items-center gap-1 rounded-lg px-2 py-2 text-sm", sessionId === s.id ? "bg-navy-50 text-navy-800" : "text-slate-600 hover:bg-slate-50")}>
              <button className="flex-1 truncate text-left" onClick={() => loadSession(s.id)}>{s.title}</button>
              <button onClick={() => deleteSession(s.id)} className="hidden text-slate-300 hover:text-red-500 group-hover:block"><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
          ))}
        </div>
      </aside>

      {/* Chat */}
      <div className="flex flex-1 flex-col rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
          <Badge className="bg-navy-800 text-white"><Bot className="mr-1 h-3 w-3" /> ExamPath AI</Badge>
          <select value={language} onChange={(e) => setLanguage(e.target.value)} className="h-8 rounded-lg border border-slate-300 px-2 text-xs">
            <option value="hinglish">Hinglish</option>
            <option value="hi">हिन्दी</option>
            <option value="en">English</option>
          </select>
          <select value={docId || ""} onChange={(e) => setDocId(e.target.value || null)} className="h-8 max-w-[180px] rounded-lg border border-slate-300 px-2 text-xs">
            <option value="">General (no PDF)</option>
            {docs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
          </select>
          <div className="ml-auto flex gap-1">
            <Button size="sm" variant={mode === "plan" ? "default" : "outline"} onClick={() => { setMode("plan"); runPlan(); }}><CalendarClock className="h-3.5 w-3.5" /></Button>
            <Button size="sm" variant={mode === "practice" ? "default" : "outline"} onClick={() => { setMode("practice"); runPractice(); }}><Dumbbell className="h-3.5 w-3.5" /></Button>
          </div>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <Bot className="h-12 w-12 text-brand" />
              <h2 className="mt-3 text-xl font-bold text-navy-900">Namaste! I'm ExamPath AI</h2>
              <p className="mt-1 max-w-md text-sm text-slate-500">Your personal teacher for MP Patwari, MPPSC, Police & more. Ask doubts, practice, or plan your study.</p>
              <div className="mt-5 grid gap-2 sm:grid-cols-2">
                {SUGGESTED.map((s) => (
                  <button key={s} onClick={() => send(s)} className="rounded-xl border border-slate-200 p-3 text-left text-sm text-slate-600 transition hover:border-brand hover:text-navy-900">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={cn("flex gap-3", m.role === "user" ? "flex-row-reverse" : "")}>
              <span className={cn("mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", m.role === "user" ? "bg-brand text-white" : "bg-navy-100 text-navy-800")}>
                {m.role === "user" ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
              </span>
              <div className={cn("group max-w-[80%] rounded-2xl px-4 py-2.5 text-sm", m.role === "user" ? "bg-brand text-white" : "bg-slate-100 text-slate-800")}>
                <p className="whitespace-pre-wrap">{m.content}</p>
                {m.sources && m.sources.length > 0 && (
                  <div className="mt-2 border-t border-slate-200/60 pt-2">
                    <p className="text-[10px] font-semibold uppercase text-slate-400">Sources</p>
                    {m.sources.map((s, j) => <p key={j} className="text-[11px] text-slate-500">p.{s.page}: {s.snippet}…</p>)}
                  </div>
                )}
                {m.role === "assistant" && (
                  <button onClick={() => navigator.clipboard.writeText(m.content)} className="mt-1 hidden text-slate-400 hover:text-slate-600 group-hover:inline"><Copy className="h-3.5 w-3.5" /></button>
                )}
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-100 text-navy-800"><Bot className="h-4 w-4" /></span>
              <div className="flex items-center gap-1.5 rounded-2xl bg-slate-100 px-4 py-3">
                {[0, 1, 2].map((i) => <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${i * 150}ms` }} />)}
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <div className="border-t border-slate-100 p-3">
          <div className="flex gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSend()}
              placeholder={pendingPractice ? "Type A, B, C or D for your answer…" : "Ask ExamPath AI anything…"}
              className="h-11 flex-1 rounded-xl border border-slate-300 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
            />
            <Button onClick={handleSend} disabled={loading || !input.trim()} className="h-11 px-5">
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <p className="mt-1.5 text-center text-[11px] text-slate-400">AI answers are for learning — verify important facts independently.</p>
        </div>
      </div>
    </div>
  );
}
