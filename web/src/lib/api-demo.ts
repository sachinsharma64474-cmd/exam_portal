// Demo-mode API responses — used only when NEXT_PUBLIC_DEMO_MODE=true.
// Returns canned data so every UI flow is clickable without a backend.
import { seed } from "./supabase/mock-data";

const attempts = new Map<string, { test_id: string; answers: any[] }>();
let attN = 0;

export async function demoApi(path: string, options: RequestInit = {}): Promise<any> {
  const method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body as string) : null;
  const pathname = path.split("?")[0];
  const delay = () => new Promise((r) => setTimeout(r, 400 + Math.random() * 600));

  // ---- mock tests ----
  let m = pathname.match(/^\/api\/tests\/([^/]+)\/attempts$/);
  if (m && method === "POST") {
    await delay();
    const id = `demo-att-${++attN}`;
    attempts.set(id, { test_id: m[1], answers: [] });
    return { attempt_id: id, started_at: new Date().toISOString() };
  }
  m = pathname.match(/^\/api\/tests\/attempts\/([^/]+)\/answers$/);
  if (m && method === "POST") {
    await delay();
    const a = attempts.get(m[1]);
    if (a) a.answers = body?.answers || [];
    return { saved: body?.answers?.length || 0 };
  }
  m = pathname.match(/^\/api\/tests\/attempts\/([^/]+)\/submit$/);
  if (m && method === "POST") {
    await delay();
    const a = attempts.get(m[1]);
    const test = seed.mock_tests.find((t) => t.id === a?.test_id);
    const qs = seed.mock_test_questions.filter((q) => q.test_id === a?.test_id);
    const neg = test?.negative_marking || 0;
    let score = 0, correct = 0, incorrect = 0, unattempted = 0;
    const detailed: any[] = [];
    for (const q of qs) {
      const ans = (a?.answers || []).find((x: any) => x.question_id === q.id);
      const sel = ans?.selected_option ?? null;
      const isCorrect = sel !== null && sel === q.correct_option;
      if (sel === null) unattempted++; else if (isCorrect) { correct++; score += q.marks; } else { incorrect++; score -= neg; }
      detailed.push({ ...ans, id: q.id + "-ans", question_text: q.question_text, options: q.options, correct_option: q.correct_option, explanation: q.explanation, is_correct: isCorrect, selected_option: sel });
    }
    const attempted = correct + incorrect;
    return {
      score: Math.round(score * 100) / 100, total_marks: qs.reduce((s, q) => s + q.marks, 0),
      accuracy: attempted ? Math.round((correct / attempted) * 1000) / 10 : 0,
      time_taken_seconds: 300, total_questions: qs.length, correct, incorrect, unattempted,
      _detailed: detailed,
    };
  }
  m = pathname.match(/^\/api\/tests\/attempts\/([^/]+)\/result$/);
  if (m && method === "GET") {
    await delay();
    const a = attempts.get(m[1]);
    const test = seed.mock_tests.find((t) => t.id === a?.test_id);
    const qs = seed.mock_test_questions.filter((q) => q.test_id === a?.test_id);
    const neg = test?.negative_marking || 0;
    let score = 0, correct = 0, incorrect = 0, unattempted = 0;
    const detailed: any[] = [];
    for (const q of qs) {
      const ans = (a?.answers || []).find((x: any) => x.question_id === q.id);
      const sel = ans?.selected_option ?? null;
      const isCorrect = sel !== null && sel === q.correct_option;
      if (sel === null) unattempted++; else if (isCorrect) { correct++; score += q.marks; } else { incorrect++; score -= neg; }
      detailed.push({ ...ans, id: q.id + "-ans", question_text: q.question_text, options: q.options, correct_option: q.correct_option, explanation: q.explanation, is_correct: isCorrect, selected_option: sel });
    }
    const attempted = correct + incorrect;
    return {
      attempt: { id: m[1], score, total_marks: qs.length, accuracy: attempted ? (correct / attempted) * 100 : 0, submitted_at: new Date().toISOString(), time_taken_seconds: 300 },
      answers: detailed,
    };
  }
  if (pathname === "/api/tests/my-attempts") { await delay(); return { attempts: [] }; }
  if (pathname === "/api/tests" && method === "GET") { await delay(); return { tests: seed.mock_tests.filter(t => t.is_published) }; }

  // ---- documents / AI ----
  if (pathname === "/api/documents" && method === "GET") {
    await delay();
    return { documents: [{ id: "demo-doc-1", title: "Demo Book", original_filename: "demo.pdf", page_count: 40, status: "completed", created_at: new Date().toISOString() }], page: 1, page_size: 50, total: 1, has_more: false };
  }
  if (pathname === "/api/documents/upload" && method === "POST") {
    await delay();
    throw new Error("Demo mode: PDF upload needs a real backend + Supabase.");
  }
  // chapters
  const dc = pathname.match(/^\/api\/documents\/([^/]+)\/chapters$/);
  if (dc && method === "GET") {
    await delay();
    const status = { short: "generated", detailed: "generated", topics: "generated", pyq: "available", mcq: "generated", revision: "pending", onepager: "pending", flashcards: "generated" };
    const chapters = [
      { id: "ch-1", document_id: dc[1], chapter_index: 1, title: "Chapter 1 — Introduction", start_page: 1, end_page: 10, topics: [], syllabus_match: { matched_topics: ["Geography"], coverage: "matched" }, note_status: status, generated_note_types: ["short", "detailed", "topics", "mcq", "flashcards"], latest_generation_id: "demo-gen-1", latest_generation_status: "completed", progress: { completed: false, last_opened_at: null } },
      { id: "ch-2", document_id: dc[1], chapter_index: 2, title: "Chapter 2 — Geography", start_page: 11, end_page: 25, topics: [], syllabus_match: { matched_topics: ["Geography"], coverage: "matched" }, note_status: { ...status, short: "pending", detailed: "pending", topics: "pending", mcq: "pending", flashcards: "pending" }, generated_note_types: [], latest_generation_id: null, latest_generation_status: null, progress: { completed: false, last_opened_at: null } },
      { id: "ch-3", document_id: dc[1], chapter_index: 3, title: "Chapter 3 — History", start_page: 26, end_page: 40, topics: [], syllabus_match: { matched_topics: [], coverage: "none" }, note_status: { ...status, short: "pending", detailed: "pending", topics: "pending", mcq: "pending", flashcards: "pending" }, generated_note_types: [], latest_generation_id: null, latest_generation_status: null, progress: { completed: true, completed_at: new Date().toISOString(), last_opened_at: new Date().toISOString() } },
    ];
    return {
      document: { id: dc[1], title: "Demo Book", page_count: 40 },
      chapters,
      page: 1,
      page_size: 50,
      total: chapters.length,
      has_more: false,
      syllabus: { exam_id: "ex-1", version: 1, status: "published", topics: ["Geography", "History", "Polity"], matched_topics: ["Geography"], uncovered_topics: ["History", "Polity"], matched_chapter_count: 2, unmatched_chapter_count: 1, coverage_scope: "chapter_title_and_topic_match_only", complete_coverage: false },
    };
  }
  if (dc && method === "POST") {
    await delay();
    return { chapter: { id: `ch-${Date.now()}`, document_id: dc[1], chapter_index: body?.chapter_index || 4, title: body?.title || "New chapter", start_page: body?.start_page || 41, end_page: body?.end_page || 50, topics: [], syllabus_match: {}, note_status: {}, progress: { completed: false } } };
  }
  const dcp = pathname.match(/^\/api\/documents\/([^/]+)\/chapters\/([^/]+)$/);
  if (dcp && method === "PATCH") {
    await delay();
    return { chapter: { id: dcp[2], document_id: dcp[1], chapter_index: 1, title: body?.title || "Corrected chapter", start_page: body?.start_page || 1, end_page: body?.end_page || 10 } };
  }
  const dcpp = pathname.match(/^\/api\/documents\/([^/]+)\/chapters\/([^/]+)\/progress$/);
  if (dcpp && method === "POST") {
    await delay();
    return { progress: { completed: body?.action === "complete", completed_at: body?.action === "complete" ? new Date().toISOString() : null, last_opened_at: new Date().toISOString() }, chapter_id: dcpp[2], document_id: dcpp[1] };
  }
  const dr = pathname.match(/^\/api\/documents\/([^/]+)\/chapters\/(\d+)\/regenerate$/);
  if (dr && method === "POST") {
    await delay();
    return { generation_id: "demo-ch-gen-1", status: "completed" };
  }
  // search
  if (pathname === "/api/documents/search" && method === "GET") {
    await delay();
    const q = new URLSearchParams(new URL(`http://localhost${path}`)?.search || "").get("q") || "";
    const note = { type: "note", note_type: "short", note_key: "short", title: "Short Notes (Demo)", snippet: "...Demo notes content about Geography...", document_id: "demo-doc-1", chapter_id: "ch-2", chapter_title: "Chapter 2 — Geography", chapter_index: 2, generation_id: "demo-gen-1", location: "chapters[0].summary" };
    const chapter = { type: "chapter", chapter_id: "ch-2", document_id: "demo-doc-1", chapter_index: 2, title: "Chapter 2 — Geography", snippet: "Chapter 2 — Geography", location: "chapter_title" };
    const match = (s: string) => !q || s.toLowerCase().includes(q.toLowerCase());
    return {
      results: match(note.snippet) ? [note] : [],
      chapter_results: match(chapter.title) ? [chapter] : [],
      page_results: [],
      pyq_results: [],
      page: 1,
      page_size: 20,
      notes_total: match(note.snippet) ? 1 : 0,
      has_more: false,
    };
  }

  // ---- AI notes ----
  if (pathname.startsWith("/api/ai/notes/") || pathname === "/api/ai/topic-analysis" || pathname === "/api/ai/generate-mcqs") {
    await delay();
    return {
      id: "demo-note-1",
      content: {
        title: "Demo Notes (AI not connected)",
        chapters: [{ heading: "Chapter 1 — Demo", summary: "This is placeholder output. Connect OPENAI_API_KEY + Supabase to generate real AI notes.", bullets: ["Upload works end-to-end in production", "Notes include page references", "MCQs include explanations"], key_facts: ["Set NEXT_PUBLIC_DEMO_MODE=false and configure .env files"] }],
        topics: [
          { topic: "State Geography", priority: "high", reasoning: "Frequently asked in MP exams" },
          { topic: "History Dates", priority: "medium", reasoning: "Moderate weightage" },
          { topic: "Culture", priority: "low", reasoning: "Occasional questions" },
        ],
        questions: [
          { question: "Demo MCQ: Capital of MP?", options: ["Indore", "Bhopal", "Gwalior", "Jabalpur"], correct_option: 1, explanation: "Bhopal is the capital.", difficulty: "easy", source_page: 1 },
        ],
      },
      topics: [
        { topic: "State Geography", priority: "high", reasoning: "Frequently asked in MP exams" },
        { topic: "History Dates", priority: "medium", reasoning: "Moderate weightage" },
      ],
      questions: [
        { question: "Demo MCQ: Capital of MP?", options: ["Indore", "Bhopal", "Gwalior", "Jabalpur"], correct_option: 1, explanation: "Bhopal is the capital.", difficulty: "easy", source_page: 1 },
      ],
    };
  }

  // ---- chat ----
  if (pathname === "/api/chat" && method === "POST") {
    await delay();
    const sid = body?.session_id || `demo-sess-${Date.now()}`;
    const answer = `[DEMO MODE — AI not connected]\n\nAapne pucha: "${body?.message}"\n\nReal ExamPath AI answers need OPENAI_API_KEY in backend/.env. Is demo mein main aapko structure samjha sakta hoon:\n\n• Doubt solving (math, reasoning, GK)\n• PDF ke saath chat (page references ke saath)\n• 7/30/60-day study plans\n• Practice MCQs with instant feedback\n\nSetup ke liye docs/SETUP.md dekhein.`;
    return { session_id: sid, answer, sources: [] };
  }
  if (pathname === "/api/chat/sessions" && method === "GET") { await delay(); return { sessions: [] }; }
  if (pathname.startsWith("/api/chat/sessions/") && pathname.endsWith("/messages")) { await delay(); return { messages: [] }; }
  if (pathname === "/api/chat/plan" && method === "POST") {
    await delay();
    return { days: Array.from({ length: 7 }, (_, i) => ({ day: i + 1, focus: ["GK & MP GK", "Maths basics", "Reasoning", "Hindi", "English", "Revision", "Full mock test"][i], tasks: ["Read one chapter", "Solve 20 PYQs", "Revise notes"], hours: body?.hours_per_day || 4 })) };
  }
  if (pathname === "/api/chat/practice-question" && method === "POST") {
    await delay();
    return { question: "What is the capital of Madhya Pradesh?", options: ["Indore", "Bhopal", "Gwalior", "Jabalpur"], correct_option: 1, explanation: "Bhopal is the capital of MP." };
  }
  if (pathname === "/api/chat/check-answer" && method === "POST") {
    await delay();
    const correct = body?.student_answer === body?.correct_option;
    return { correct, feedback: correct ? "Sahi jawab! Bhopal MP ki capital hai. ✅" : "Ghalat — sahi answer Bhopal hai. MP GK yaad rakhein!" };
  }

  // ---- PYQ ----
  if (pathname.startsWith("/api/pyq/frequent")) {
    await delay();
    return {
      questions: seed.question_bank.map((q) => ({
        ...q,
        years: Array.from(new Set(seed.question_occurrences.filter((o) => o.question_bank_id === q.id).map((o) => o.year))),
        occurrences: seed.question_occurrences.filter((o) => o.question_bank_id === q.id),
        frequency: new Set(seed.question_occurrences.filter((o) => o.question_bank_id === q.id).map((o) => o.year)).size,
        repetition_type: "exact",
      })),
    };
  }
  if (pathname === "/api/pyq/similar-practice" && method === "POST") {
    await delay();
    return { questions: [{ question: "Similar practice (demo): Which city is known as the 'City of Lakes' in MP?", options: ["Bhopal", "Indore", "Gwalior", "Ujjain"], correct_option: 0, explanation: "Bhopal is famous for its lakes." }] };
  }

  // ---- smart notes generation ----
  if (pathname === "/api/ai/generate" && method === "POST") {
    await delay();
    const chapterId = body?.chapter_id || null;
    return { generation_id: chapterId ? `demo-ch-gen-${chapterId}` : "demo-gen-1", status: "processing", chapter_id: chapterId };
  }
  const cn = pathname.match(/^\/api\/ai\/chapter\/([^/]+)\/notes$/);
  if (cn && method === "GET") {
    await delay();
    const params = new URLSearchParams(new URL(`http://localhost${path}`)?.search || "");
    const noteKey = params.get("note_key") || "short";
    const mk = (type: string, title: string, content: any) => ({ id: `cn-${type}`, note_type: type, title, language: "hinglish", content, generation_id: `demo-ch-gen-${cn[1]}`, book_chapter_id: cn[1], created_at: new Date().toISOString() });
    const contents: Record<string, any> = {
      short: { title: "Chapter Short Notes", chapters: [{ heading: "Key points", summary: "Demo chapter short notes.", bullets: ["Point 1", "Point 2"], key_facts: ["Fact A"] }] },
      detailed: { title: "Chapter Detailed Notes", sections: [{ topic: "Topic 1", explanation: "Detailed chapter explanation.", examples: ["Example"], key_concepts: ["Concept"], facts: ["Fact"] }] },
      topics: { topics: [{ topic: "Chapter Topic", priority: "high", reasoning: "Demo topic analysis" }] },
      mcq: { questions: [{ question: "Chapter MCQ?", options: ["A", "B", "C", "D"], correct_option: 1, explanation: "B", difficulty: "easy", topic: "Demo", source_page: 1 }] },
      revision: { complete_revision: "Demo revision", one_page_sheet: "", formulas: ["E=mc²"], flashcards: [] },
      onepager: { one_page_sheet: "Demo one-pager", formulas: ["E=mc²"] },
      flashcards: { flashcards: [{ front: "Q?", back: "A" }] },
    };
    const noteType = noteKey === "onepager" || noteKey === "revision" ? "revision" : noteKey;
    const title = noteKey === "onepager" ? "One-Page Revision Sheet (Demo)" : noteKey === "revision" ? "Complete Revision Notes (Demo)" : `${noteKey} (Demo)`;
    return {
      chapter: { id: cn[1], document_id: "demo-doc-1", chapter_index: 2, title: "Chapter 2 — Geography" },
      note_key: noteKey,
      notes: contents[noteKey] ? [mk(noteType, title, contents[noteKey])] : [],
      generation_id: `demo-ch-gen-${cn[1]}`,
      generation_status: "completed",
      available_note_keys: Object.keys(contents),
      page: 1,
      page_size: 5,
      total: contents[noteKey] ? 1 : 0,
      has_more: false,
    };
  }
  m = pathname.match(/^\/api\/ai\/generations\/([^/]+)$/);
  if (m && method === "GET") {
    await delay();
    const chapterId = m[1].startsWith("demo-ch-gen-") ? m[1].slice("demo-ch-gen-".length) : null;
    const outputs: string[] = ["short", "detailed", "topics", "mcq", "revision", "onepager", "flashcards"];
    const mk = (type: string, title: string, content: any) => ({ id: `n-${type}`, note_type: type, title, language: "hinglish", content, book_chapter_id: chapterId, created_at: new Date().toISOString() });
    const notes: any[] = [];
    if (outputs.includes("short")) notes.push(mk("short", "Short Notes (Demo)", { title: "Short Notes", chapters: [{ heading: "Chapter 1 — Demo", summary: "Demo short notes. Connect OPENAI_API_KEY for real AI notes.", bullets: ["Point 1", "Point 2"], key_facts: ["Fact A"] }] }));
    if (outputs.includes("detailed")) notes.push(mk("detailed", "Detailed Notes (Demo)", { title: "Detailed Notes", sections: [{ topic: "Topic 1", explanation: "Detailed explanation goes here in production.", examples: ["Ex 1"], key_concepts: ["Concept"], facts: ["Fact"] }] }));
    if (outputs.includes("topics")) notes.push(mk("topics", "Important Topics (Demo)", { topics: [{ topic: "Demo Topic", priority: "high", reasoning: "Demo analysis" }] }));
    if (outputs.includes("mcq")) notes.push(mk("mcq", "Practice MCQs (Demo)", { questions: [{ question: "Capital of MP?", options: ["Indore", "Bhopal", "Gwalior", "Jabalpur"], correct_option: 1, explanation: "Bhopal.", difficulty: "easy", topic: "MP GK", source_page: 1 }] }));
    if (outputs.includes("revision")) notes.push(mk("revision", "Complete Revision Notes (Demo)", { complete_revision: "Demo revision content.", one_page_sheet: "", formulas: ["a²+b²"], flashcards: [] }));
    if (outputs.includes("onepager")) notes.push(mk("revision", "One-Page Revision Sheet (Demo)", { one_page_sheet: "Demo one-pager.", formulas: [] }));
    if (outputs.includes("flashcards")) notes.push(mk("flashcards", "Flashcards (Demo)", { flashcards: [{ front: "Capital of MP?", back: "Bhopal" }, { front: "Largest MP river?", back: "Narmada" }] }));
    return { generation: { id: m[1], document_id: "demo-doc-1", book_chapter_id: chapterId, status: "completed", stage: "Completed", exam_name: chapterId ? "Demo Exam — Chapter" : "Demo Exam", language: "hinglish" }, notes };
  }
  if (m && method === "DELETE") { await delay(); return { deleted: true }; }
  if (pathname === "/api/ai/generations" && method === "GET") { await delay(); return { generations: [{ id: "demo-gen-1", document_id: "demo-doc-1", exam_name: "MP Patwari", language: "hinglish", selected_outputs: ["short"], status: "completed", stage: "Completed", created_at: new Date().toISOString() }] }; }

  // ---- books (internet search) ----
  if (pathname.startsWith("/api/books/search") && method === "GET") {
    await delay();
    return {
      results: [
        { source: "archive.org", identifier: "demo-indian-polity", title: "Indian Polity (Demo)", author: "M. Laxmikanth", year: 2020, url: "#", license: "public" },
        { source: "archive.org", identifier: "demo-gk-book", title: "General Knowledge Guide (Demo)", author: "Demo Author", year: 2019, url: "#", license: "public" },
      ],
    };
  }
  if (pathname === "/api/books/import" && method === "POST") {
    await delay();
    return { document_id: "demo-doc-1", title: body?.title || "Imported Book (Demo)", pages: 12, source_url: "#", format: "text" };
  }

  // ---- admin ----
  if (pathname === "/api/admin/dashboard" && method === "GET") {
    await delay();
    return {
      papers: { total: 3, pending: 1, processing: 0, verified: 1, needs_review: 1, rejected: 0 },
      research_jobs: { pending: 0, processing: 0, completed: 2, failed: 1 },
      questions: 3, verified_questions: 2, findings_review: 4,
      recent_activity: [{ id: "a1", actor_id: null, action: "paper_auto_verified", entity_type: "paper_submission", entity_id: "demo-sub-1", payload: {}, created_at: new Date().toISOString() }],
      recent_jobs: [{ id: "j1", job_type: "pyq_search", status: "failed", error: "timeout", items_found: 0, items_verified: 0, created_at: new Date().toISOString() }],
    };
  }
  if (pathname === "/api/admin/overview" && method === "GET") { await delay(); return { students: 128, documents: 45, tests: 3, attempts: 512, questions: 3, ai_calls_today: 89 }; }
  if (pathname === "/api/admin/students" && method === "GET") { await delay(); return { students: [{ id: "u1", email: "demo@exampath.mp", full_name: "Demo User", membership: "premium", preferred_language: "hinglish", created_at: new Date().toISOString() }] }; }
  if (pathname === "/api/admin/jobs" && method === "GET") { await delay(); return { documents: [] }; }
  if (pathname === "/api/admin/ai-usage" && method === "GET") { await delay(); return { logs: [], by_feature: { notes: { calls: 12, cost: 0.004 } } }; }
  if (pathname === "/api/admin/subscriptions" && method === "GET") { await delay(); return { subscriptions: [] }; }
  if (pathname === "/api/admin/audit" && method === "GET") { await delay(); return { logs: [{ id: "a1", action: "paper_verify", entity_type: "paper_submission", created_at: new Date().toISOString() }] }; }

  // admin paper queue
  const ap = pathname.match(/^\/api\/admin\/papers(?:\?(.*))?$/);
  if (ap && method === "GET") { await delay(); return { papers: [{ id: "demo-sub-1", user_id: "u1", exam_name: "MP Patwari", year: 2022, shift: "Morning", file_name: "patwari-2022.pdf", status: "needs_review", detected_exam: "MP Patwari", detected_year: 2022, created_at: new Date().toISOString() }], total: 1, page: 1, page_size: 25 }; }
  const apd = pathname.match(/^\/api\/admin\/papers\/([^/]+)$/);
  if (apd && method === "GET") {
    await delay();
    return {
      submission: { id: apd[1], user_id: "u1", exam_name: "MP Patwari", year: 2022, file_name: "patwari-2022.pdf", status: "needs_review", detected_exam: "MP Patwari", detected_year: 2022, storage_path: null, extracted_questions: [{ text: "Capital of MP?", options: ["Indore", "Bhopal"] }] },
      verifications: [{ id: "v1", checks: { extraction: { passed: true, weight: 3, detail: "12 pages, 8400 chars" }, exam_detected: { passed: true, weight: 1.5, detail: "MP Patwari" }, not_duplicate: { passed: true, weight: 2, detail: "0 duplicate signals" }, official_source_match: { passed: false, weight: 1, detail: "no verified source record" }, ai_extraction: { passed: true, weight: 1.5, detail: "14 questions parsed" } }, confidence: 0.82, status: "needs_review", admin_notes: null, created_at: new Date().toISOString() }],
      pdf_url: null,
    };
  }
  const apr = pathname.match(/^\/api\/admin\/papers\/([^/]+)\/review$/);
  if (apr && method === "POST") { await delay(); return { status: "verified" }; }
  if (apd && method === "DELETE") { await delay(); return { deleted: true }; }

  // admin research
  if (pathname === "/api/admin/research/jobs" && method === "GET") {
    await delay();
    return {
      jobs: [{ id: "j1", job_type: "pyq_search", exam_id: null, status: "failed", schedule: "daily", params: { query: "MP Patwari PYQ" }, result: null, error: "timeout", items_found: 0, items_verified: 0, attempts: 3, created_at: new Date().toISOString() }],
      sources: [{ id: "s1", name: "MPESB Official", base_url: "https://mppsc.mp.gov.in", source_type: "official_site", allowed_use: "metadata_only", is_active: true, last_crawled_at: null }],
    };
  }
  if (pathname === "/api/admin/research/jobs" && method === "POST") { await delay(); return { id: "j-new", status: "pending" }; }
  const rj = pathname.match(/^\/api\/admin\/research\/jobs\/([^/]+)\/retry$/);
  if (rj && method === "POST") { await delay(); return { status: "pending" }; }
  if (/^\/api\/admin\/research\/findings(\?|$)/.test(path) && method === "GET") {
    await delay();
    return { findings: [{ id: "f1", job_id: "j1", finding_type: "pyq", title: "MP Patwari 2021 Paper (Demo)", url: "https://example.com/paper", exam_name_detected: "MP Patwari", year_detected: 2021, verification_status: "needs_review", created_at: new Date().toISOString() }] };
  }
  const rf = pathname.match(/^\/api\/admin\/research\/findings\/([^/]+)\/review$/);
  if (rf && method === "POST") { await delay(); return { status: "verified" }; }
  if (pathname === "/api/admin/research/sources" && method === "POST") { await delay(); return { id: "s-new" }; }

  // admin PYQ management
  const aq = pathname.match(/^\/api\/admin\/questions(?:\?(.*))?$/);
  if (aq && method === "GET") {
    await delay();
    return { questions: [{ id: "q1", exam_id: "ex-1", topic: "MP GK", question_text: "Capital of Madhya Pradesh?", correct_answer: "Bhopal", verification_status: "verified", is_verified: true, shift: null, source_url: null, created_at: new Date().toISOString() }], total: 1, page: 1 };
  }
  const aqd = pathname.match(/^\/api\/admin\/questions\/([^/]+)$/);
  if (aqd && method === "GET" && !aqd[1].includes("correct")) {
    await delay();
    return {
      question: { id: aqd[1], question_text: "Capital of Madhya Pradesh?", options: ["Indore", "Bhopal"], correct_answer: "Bhopal", explanation: "Bhopal is the capital.", verification_status: "verified", is_verified: true, topic: "MP GK" },
      occurrences: [{ id: "o1", year: 2018, paper_reference: "MP Patwari 2018", page_number: 4, exam_id: "ex-1" }, { id: "o2", year: 2021, paper_reference: "MP Patwari 2021", page_number: 2, exam_id: "ex-1" }],
      groups: [], exams: { "ex-1": { id: "ex-1", name: "MP Patwari", name_hi: "एमपी पटवारी" } },
    };
  }
  const aqc = pathname.match(/^\/api\/admin\/questions\/([^/]+)\/correct$/);
  if (aqc && method === "POST") { await delay(); return { updated: true }; }

  // ---- community paper uploads ----
  if (pathname === "/api/papers/mine" && method === "GET") {
    await delay();
    return { submissions: [{ id: "demo-sub-1", exam_name: "MP Patwari", year: 2022, shift: "Morning", file_name: "patwari-2022.pdf", status: "needs_review", detected_exam: "MP Patwari", detected_year: 2022, created_at: new Date().toISOString() }] };
  }
  const pm = pathname.match(/^\/api\/papers\/([^/]+)$/);
  if (pm && method === "DELETE") { await delay(); return { deleted: true }; }
  if (pathname === "/api/papers/upload" && method === "POST") { await delay(); return { submission_id: "demo-sub-new", status: "processing" }; }

  // ---- payments ----
  if (pathname === "/api/payments/create-order" && method === "POST") {
    await delay();
    throw new Error("Demo mode: payments need Razorpay keys + real backend.");
  }

  throw new Error(`Demo mode: ${method} ${path} is not mocked. Configure real backend for this feature.`);
}
