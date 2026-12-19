# ExamPath MP — AI-Powered Government Exam Preparation Platform

> "Your Preparation, Your Success." — AI-powered prep for MP Patwari, MPPSC, MP Police, MPESB, MP TET, SSC & Railway.

## Architecture

```
pat/
├── web/                  # Next.js 14 (App Router) + TypeScript + Tailwind frontend
│   └── src/
│       ├── app/          # pages: home, auth, dashboard, exams, study-material,
│       │                 #   mock-tests (+runner+results), pyq, current-affairs,
│       │                 #   ai-assistant, upload (AI notes), admin, settings, pricing
│       ├── components/   # ui primitives + navbar/footer/dashboard charts
│       └── lib/          # supabase clients, api helper, utils
├── backend/              # FastAPI (Python) REST API
│   └── app/
│       ├── routers/      # documents, ai, chat, tests, content, payments, pyq, admin
│       └── services/     # pdf (PyMuPDF+OCR), ai (OpenAI), dedup (PYQ grouping)
├── supabase/migrations/  # PostgreSQL schema, RLS policies, pgvector search, seed data
└── docs/                 # setup guides
```

## Tech stack

- **Frontend:** Next.js App Router, React, TypeScript, Tailwind CSS, lucide-react, recharts, Supabase JS
- **Backend:** FastAPI, supabase-py, OpenAI SDK, PyMuPDF, pytesseract (OCR), razorpay
- **DB/Auth/Storage:** Supabase (Postgres + pgvector + Auth + Storage), full RLS
- **AI:** OpenAI chat + embeddings, RAG over uploaded PDFs, JSON-mode structured outputs
- **Payments:** Razorpay (orders, signature verification, webhook)

## Quick start

### 1. Database
```bash
# Link & push migrations (Supabase CLI)
supabase link --project-ref <your-project-ref>
supabase db push
```
Or run the SQL files in `supabase/migrations/` in order via the Supabase SQL editor.
Enable Google/GitHub OAuth or email auth in Supabase Dashboard → Authentication.

### 2. Backend
```bash
cd backend
python -m venv .venv && .venv\Scripts\activate   # Windows
pip install -r requirements.txt
copy .env.example .env   # fill in keys
uvicorn app.main:app --reload --port 8000
```

### 3. Frontend
```bash
cd web
npm install
copy .env.example .env.local   # fill in NEXT_PUBLIC_* vars
npm run dev                    # http://localhost:3000
```

## Environment variables

See `web/.env.example` and `backend/.env.example`. **Never commit `.env` files.**
Server-side secrets (`SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `RAZORPAY_*`) live only in `backend/.env`.

## Feature status

| Module | Status |
|---|---|
| Auth (email signup/login/reset) | ✅ implemented (Supabase Auth) |
| Homepage, exams, study material browsing | ✅ |
| Student dashboard + performance chart | ✅ |
| PDF upload → extract → chunks → embeddings | ✅ (needs OpenAI key for embeddings; keyword fallback works without) |
| AI short/detailed/revision notes, topic analysis, MCQ gen | ✅ endpoints implemented — require `OPENAI_API_KEY` |
| ExamPath AI chat + RAG "chat with PDF" | ✅ — requires `OPENAI_API_KEY` |
| Study planner (7/30/60-day) + practice mode | ✅ — requires `OPENAI_API_KEY` |
| Mock test engine (palette, timer, auto-submit, scoring) | ✅ server-side scoring |
| PYQ analyzer (verified frequency, similar-practice) | ✅ import endpoint + UI; dedup job in `services/dedup.py` |
| Current affairs | ✅ schema + UI; content published via admin |
| Admin dashboard | ✅ overview/students/jobs/AI usage/billing tabs |
| Razorpay premium | ✅ order + verify + webhook; set keys in `.env` |
| Hindi OCR | ⚠️ requires `tesseract` binary + `hin` traineddata installed |

## Security notes

- All AI endpoints require a valid Supabase JWT (`Authorization: Bearer`).
- RLS policies restrict documents, chats, attempts, bookmarks to owners; admins via `is_admin()`.
- API keys never reach the browser; uploads validated (PDF only, size limit).
- Prompt-injection guard prepended to document text sent to the model.
- Daily AI quotas per membership tier (`DAILY_AI_QUOTA_*`).

## Production deployment

- **Frontend:** Vercel — set `NEXT_PUBLIC_*` env vars.
- **Backend:** Render / Railway / Fly.io — set all `backend/.env` vars, run `uvicorn app.main:app`.
- **Supabase:** managed Postgres; run migrations; configure auth redirect URLs.
- **Razorpay:** set webhook URL to `https://<api>/api/payments/webhook`.
