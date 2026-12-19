// In-memory demo data — used only when NEXT_PUBLIC_DEMO_MODE=true.
// Clearly fake: do NOT use for real users.

export const DEMO_USER = {
  id: "demo-user-0000-0000-000000000001",
  email: "demo@exampathmp.in",
  user_metadata: { full_name: "Demo Student", preferred_language: "hinglish" },
};

const now = new Date().toISOString();
const day = 86400000;

export const seed: Record<string, any[]> = {
  profiles: [
    { id: DEMO_USER.id, email: DEMO_USER.email, full_name: "Demo Student", avatar_url: null, phone: null, preferred_language: "hinglish", target_exam_id: null, study_goal: "Crack MP Patwari 2026", membership: "premium", created_at: now, updated_at: now },
  ],
  user_roles: [{ user_id: DEMO_USER.id, role: "admin" }, { user_id: DEMO_USER.id, role: "student" }],
  exams: [
    { id: "ex-1", slug: "mp-patwari", name: "MP Patwari", name_hi: "एमपी पटवारी", description: "Madhya Pradesh Patwari recruitment exam", is_active: true, created_at: now },
    { id: "ex-2", slug: "mppsc", name: "MPPSC", name_hi: "एमपीपीएससी", description: "Madhya Pradesh Public Service Commission", is_active: true, created_at: now },
    { id: "ex-3", slug: "mppolice", name: "MP Police", name_hi: "एमपी पुलिस", description: "MP Police recruitment", is_active: true, created_at: now },
    { id: "ex-4", slug: "mpesb", name: "MPESB", name_hi: "एमपीईएसबी", description: "MPESB Group exams", is_active: true, created_at: now },
    { id: "ex-5", slug: "mp-tet", name: "MP TET", name_hi: "एमपी टीईटी", description: "MP Teacher Eligibility Test", is_active: true, created_at: now },
    { id: "ex-6", slug: "ssc", name: "SSC", name_hi: "एसएससी", description: "Staff Selection Commission", is_active: true, created_at: now },
    { id: "ex-7", slug: "railway", name: "Railway", name_hi: "रेलवे", description: "Railway recruitment exams", is_active: true, created_at: now },
  ],
  subjects: [
    { id: "sub-1", exam_id: "ex-1", name: "General Knowledge", name_hi: "सामान्य ज्ञान", order_index: 1, created_at: now },
    { id: "sub-2", exam_id: "ex-1", name: "MP General Knowledge", name_hi: "मध्य प्रदेश सामान्य ज्ञान", order_index: 2, created_at: now },
    { id: "sub-3", exam_id: "ex-1", name: "Mathematics", name_hi: "गणित", order_index: 3, created_at: now },
    { id: "sub-4", exam_id: "ex-1", name: "Reasoning", name_hi: "तर्कशक्ति", order_index: 4, created_at: now },
    { id: "sub-5", exam_id: "ex-1", name: "Hindi", name_hi: "हिन्दी", order_index: 5, created_at: now },
    { id: "sub-6", exam_id: "ex-1", name: "English", name_hi: "अंग्रेज़ी", order_index: 6, created_at: now },
    { id: "sub-7", exam_id: "ex-1", name: "Computer Knowledge", name_hi: "कंप्यूटर ज्ञान", order_index: 7, created_at: now },
    { id: "sub-8", exam_id: "ex-1", name: "General Science", name_hi: "सामान्य विज्ञान", order_index: 8, created_at: now },
  ],
  chapters: [
    { id: "ch-1", subject_id: "sub-2", title: "MP Geography", title_hi: "मध्य प्रदेश भूगोल", order_index: 1, created_at: now },
    { id: "ch-2", subject_id: "sub-2", title: "MP History", title_hi: "मध्य प्रदेश इतिहास", order_index: 2, created_at: now },
    { id: "ch-3", subject_id: "sub-2", title: "MP Culture & Dance", title_hi: "मध्य प्रदेश संस्कृति एवं नृत्य", order_index: 3, created_at: now },
    { id: "ch-4", subject_id: "sub-3", title: "Percentages", title_hi: "प्रतिशत", order_index: 1, created_at: now },
    { id: "ch-5", subject_id: "sub-3", title: "Simple & Compound Interest", title_hi: "साधारण एवं चक्रवृद्धि ब्याज", order_index: 2, created_at: now },
    { id: "ch-6", subject_id: "sub-3", title: "Time & Work", title_hi: "समय एवं कार्य", order_index: 3, created_at: now },
    { id: "ch-7", subject_id: "sub-4", title: "Coding-Decoding", title_hi: "कूट भाषा", order_index: 1, created_at: now },
    { id: "ch-8", subject_id: "sub-4", title: "Blood Relations", title_hi: "रक्त संबंध", order_index: 2, created_at: now },
  ],
  study_materials: [
    { id: "mat-1", chapter_id: "ch-1", subject_id: "sub-2", exam_id: "ex-1", title: "MP Geography Complete Notes", title_hi: "मध्य प्रदेश भूगोल संपूर्ण नोट्स", language: "hi", content_type: "notes", body: "मध्य प्रदेश भारत का हृदय कहलाता है।\n\n- राजधानी: भोपाल\n- उच्च न्यायालय: जबलपुर\n- क्षेत्रफल: 3,08,252 वर्ग किमी (दूसरा सबसे बड़ा राज्य)\n-_administered districts: 55\n- प्रमुख नदी: नर्मदा, चंबल, Sonn, बेतवा\n- सर्वाधिक जनसंख्या वाला district: इंदौर\n\n[DEMO CONTENT — placeholder notes for UI preview]", file_url: null, is_premium: false, is_published: true, created_by: DEMO_USER.id, created_at: now, updated_at: now },
    { id: "mat-2", chapter_id: "ch-4", subject_id: "sub-3", exam_id: "ex-1", title: "Percentage Shortcuts", title_hi: "प्रतिशत के शॉर्टकट", language: "hinglish", content_type: "notes", body: "Percentage problems ke liye best shortcuts:\n\n1. x% of y = y% of x (commutative!)\n2. Successive discount: a% + b% - ab/100 %\n3. Population increase: P(1+r/100)^n\n\nExample: 30% of 250 = 250% of 30? No — 30% of 250 = 75. Shortcut: 10% = 25, so 30% = 75.\n\n[DEMO CONTENT]", file_url: null, is_premium: true, is_published: true, created_by: DEMO_USER.id, created_at: now, updated_at: now },
    { id: "mat-3", chapter_id: "ch-2", subject_id: "sub-2", exam_id: "ex-1", title: "MP Modern History", title_hi: "मध्य प्रदेश आधुनिक इतिहास", language: "hi", content_type: "notes", body: "स्वतंत्रता आंदोलन में MP का योगदान:\n\n- 1857 की क्रांति: शहीद_TOPIC — झाँसी की रानी लक्ष्मीबाई का संबंध MP से\n- चंद्रशेखर आज़ाद, proef\n- : Jabalpur was a major freedom struggle center\n\n[DEMO CONTENT — real study material will replace this]", file_url: null, is_premium: false, is_published: true, created_by: DEMO_USER.id, created_at: now, updated_at: now },
  ],
  current_affairs: [
    { id: "ca-1", title: "MP Govt announces new scholarship for OBC students", title_hi: "एमपी सरकार ने ओबीसी छात्रों के लिए नई छात्रवृत्ति की घोषणा की", category: "mp", body: "The Madhya Pradesh government announced increased OBC scholarship amounts effective from the next academic session. Students can apply through the MP Scholarship portal. [DEMO ITEM]", source_url: null, published_on: "2026-12-14", is_published: true, created_by: DEMO_USER.id, created_at: now },
    { id: "ca-2", title: "Railway Recruitment 2026 notification expected soon", title_hi: "रेलवे भर्ती 2026 का नोटिफिकेशन जल्द", category: "national", body: "Railway Recruitment Cells are expected to release notifications for Group D and ALP posts in early 2026. [DEMO ITEM]", source_url: null, published_on: "2026-12-13", is_published: true, created_by: DEMO_USER.id, created_at: now },
    { id: "ca-3", title: "New MPESB Group 2 exam pattern released", title_hi: "नया एमपीईएसबी ग्रुप 2 परीक्षा पैटर्न जारी", category: "mp", body: "MPESB released the revised exam pattern for Group 2 posts — 100 MCQs, 2 hours, negative marking applicable. [DEMO ITEM]", source_url: null, published_on: "2026-12-12", is_published: true, created_by: DEMO_USER.id, created_at: now },
  ],
  mock_tests: [
    { id: "test-1", exam_id: "ex-1", title: "MP Patwari Mini Mock — MP GK", description: "10-question practice test on Madhya Pradesh General Knowledge", test_type: "subject", duration_minutes: 10, total_marks: 10, negative_marking: 0, is_published: true, is_premium: false, created_at: now },
    { id: "test-2", exam_id: "ex-1", title: "Mathematics Chapter Test — Percentages", description: "Chapter-wise test: Percentages & ratios", test_type: "chapter", duration_minutes: 15, total_marks: 10, negative_marking: 0.25, is_published: true, is_premium: false, created_at: now },
    { id: "test-3", exam_id: "ex-1", title: "Full-Length MP Patwari Mock 1", description: "100-question full mock in real exam pattern", test_type: "full", duration_minutes: 120, total_marks: 100, negative_marking: 0.25, is_published: true, is_premium: true, created_at: now },
  ],
  mock_test_questions: [
    { id: "q-1", test_id: "test-1", question_bank_id: null, generated_question_id: null, question_text: "What is the capital of Madhya Pradesh?", options: ["Indore", "Bhopal", "Gwalior", "Jabalpur"], correct_option: 1, explanation: "Bhopal is the capital of MP.", marks: 1, order_index: 1 },
    { id: "q-2", test_id: "test-1", question_bank_id: null, generated_question_id: null, question_text: "Which is the largest district of MP by area?", options: ["Indore", "Mandla", "Bhopal", "Chhindwara"], correct_option: 1, explanation: "Mandla is the largest district by area.", marks: 1, order_index: 2 },
    { id: "q-3", test_id: "test-1", question_bank_id: null, generated_question_id: null, question_text: "The high court of MP is located in?", options: ["Bhopal", "Indore", "Jabalpur", "Gwalior"], correct_option: 2, explanation: "MP High Court is in Jabalpur.", marks: 1, order_index: 3 },
    { id: "q-4", test_id: "test-1", question_bank_id: null, generated_question_id: null, question_text: "Which river is called the lifeline of MP?", options: ["Chambal", "Narmada", "Sone", "Betwa"], correct_option: 1, explanation: "Narmada is the lifeline of MP.", marks: 1, order_index: 4 },
    { id: "q-5", test_id: "test-1", question_bank_id: null, generated_question_id: null, question_text: "Famous 'Khajuraho' temples are in which district?", options: ["Sagar", "Chhatarpur", "Tikamgarh", "Dhar"], correct_option: 1, explanation: "Khajuraho is in Chhatarpur district.", marks: 1, order_index: 5 },
    { id: "q-6", test_id: "test-2", question_bank_id: null, generated_question_id: null, question_text: "30% of 250 = ?", options: ["60", "70", "75", "80"], correct_option: 2, explanation: "10% of 250 = 25, so 30% = 75.", marks: 1, order_index: 1 },
    { id: "q-7", test_id: "test-2", question_bank_id: null, generated_question_id: null, question_text: "A number increased by 20% becomes 144. Original number?", options: ["100", "110", "120", "130"], correct_option: 2, explanation: "144/1.2 = 120.", marks: 1, order_index: 2 },
    { id: "q-8", test_id: "test-2", question_bank_id: null, generated_question_id: null, question_text: "If 40% of a number is 96, the number is?", options: ["200", "220", "240", "260"], correct_option: 2, explanation: "96/0.4 = 240.", marks: 1, order_index: 3 },
    { id: "q-9", test_id: "test-2", question_bank_id: null, generated_question_id: null, question_text: "Successive discount of 10% and 20% equals?", options: ["28%", "30%", "32%", "25%"], correct_option: 0, explanation: "10+20 - (10*20/100) = 30-2 = 28%.", marks: 1, order_index: 4 },
    { id: "q-10", test_id: "test-2", question_bank_id: null, generated_question_id: null, question_text: "Ratio 2:3, if first part is 40, second part is?", options: ["50", "55", "60", "70"], correct_option: 2, explanation: "2 parts = 40 → 1 part = 20 → 3 parts = 60.", marks: 1, order_index: 5 },
  ],
  test_attempts: [],
  student_answers: [],
  question_bank: [
    { id: "qb-1", exam_id: "ex-1", subject_id: "sub-2", topic: "State Capital", question_text: "What is the capital of Madhya Pradesh?", options: ["Indore", "Bhopal", "Gwalior", "Jabalpur"], correct_answer: "Bhopal", explanation: "Bhopal is the capital.", source_reference: "MP GK PYQ 2018", is_verified: true, created_at: now },
    { id: "qb-2", exam_id: "ex-1", subject_id: "sub-2", topic: "Rivers", question_text: "Which is the largest river of Madhya Pradesh?", options: ["Chambal", "Narmada", "Sone", "Betwa"], correct_answer: "Narmada", explanation: "Narmada is the largest river.", source_reference: "MP GK PYQ 2020", is_verified: true, created_at: now },
    { id: "qb-3", exam_id: "ex-1", subject_id: "sub-3", topic: "Percentage", question_text: "What is 25% of 480?", options: ["100", "110", "120", "130"], correct_answer: "120", explanation: "25% = 1/4 → 480/4 = 120.", source_reference: "Maths PYQ 2019", is_verified: true, created_at: now },
  ],
  question_occurrences: [
    { id: "occ-1", question_bank_id: "qb-1", year: 2018, paper_reference: "MP Patwari 2018", page_number: 12, created_at: now },
    { id: "occ-2", question_bank_id: "qb-1", year: 2021, paper_reference: "MP Patwari 2021", page_number: 8, created_at: now },
    { id: "occ-3", question_bank_id: "qb-1", year: 2023, paper_reference: "MP Patwari 2023", page_number: 15, created_at: now },
    { id: "occ-4", question_bank_id: "qb-2", year: 2020, paper_reference: "MP Patwari 2020", page_number: 20, created_at: now },
    { id: "occ-5", question_bank_id: "qb-2", year: 2022, paper_reference: "MP Patwari 2022", page_number: 11, created_at: now },
    { id: "occ-6", question_bank_id: "qb-3", year: 2019, paper_reference: "MP Patwari 2019", page_number: 30, created_at: now },
  ],
  question_groups: [],
  uploaded_documents: [],
  document_pages: [],
  document_chunks: [],
  notes_generations: [
    { id: "gen-demo-1", owner_id: DEMO_USER.id, document_id: "demo-doc-1", exam_id: "ex-1", exam_name: "MP Patwari", language: "hinglish", selected_outputs: ["short", "detailed", "mcq"], status: "completed", stage: "Completed", error: null, created_at: now, updated_at: now },
  ],
  generated_notes: [],
  generated_questions: [],
  topic_analysis: [],
  bookmarks: [],
  chapter_progress: [],
  chat_sessions: [],
  chat_messages: [],
  subscriptions: [],
  payments: [],
  admin_activity: [],
  ai_usage_logs: [],
};
