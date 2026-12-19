# Setup Guide

## Prerequisites
- Node.js 20+ (frontend)
- Python 3.11+ (backend)
- Supabase project (free tier works to start)
- OpenAI API key (for AI features)
- Razorpay keys (for payments — optional until launch)
- Tesseract OCR binary (only for scanned-PDF Hindi OCR)

## Supabase setup
1. Create project at supabase.com.
2. Run migrations in order: `0001_init.sql`, `0002_rls.sql`, `0003_seed.sql`, `0004_vector_search.sql`.
   (or `supabase link` + `supabase db push`)
3. Authentication → Providers: enable Email. Set Site URL to your frontend URL.
4. Storage buckets `documents` (private) and `materials` (public) are created by migration.
5. To make a user admin: `insert into user_roles (user_id, role) values ('<uuid>','admin');`

## Backend
```bash
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
# edit .env
uvicorn app.main:app --reload
```
Health check: `GET http://localhost:8000/api/health`

## Frontend
```bash
cd web
npm install
# edit .env.local
npm run dev
```

## Testing the flow
1. Register at /register → lands on /dashboard.
2. Upload a PDF at /upload (premium required — temporarily set `membership='premium'` in profiles for testing).
3. Generate notes/MCQs (requires OPENAI_API_KEY).
4. Chat at /ai-assistant; select the uploaded doc for RAG answers with page refs.
5. Take a mock test — create one via admin API or SQL insert into `mock_tests` + `mock_test_questions`.
