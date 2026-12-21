# Production Deployment Guide — Exam Portal (PAT)

> Ye guide aapko step-by-step batati hai ki is project ko production pe kaise deploy karein.
> Target audience: beginner jo basic computer use kar sakta hai par pehli baar full-stack deploy kar raha hai.
> Language: simple Hinglish.

**Golden rule:** Jo cheez maine live verify nahi ki hai, use "verified" nahi bolunga. Har step ke baad khud verify karo. Agar kuch fail ho to exact error mujhe dikhao.

---

## Table of Contents

1. [Project Overview](#1-project-overview)
2. [Deployment Architecture](#2-deployment-architecture)
3. [Prerequisites](#3-prerequisites)
4. [Database Backup](#4-database-backup)
5. [Migration Verification](#5-migration-verification)
6. [Manual Migration Application](#6-manual-migration-application)
7. [Render Backend Deployment](#7-render-backend-deployment)
8. [Backend Environment Variables](#8-backend-environment-variables)
9. [Vercel Frontend Deployment](#9-vercel-frontend-deployment)
10. [Demo Authentication Shutdown](#10-demo-authentication-shutdown)
11. [Razorpay Test Mode](#11-razorpay-test-mode)
12. [Webhook Configuration](#12-webhook-configuration)
13. [Refund Testing](#13-refund-testing)
14. [End-to-End Testing](#14-end-to-end-testing)
15. [Security Verification](#15-security-verification)
16. [Production Go-Live](#16-production-go-live)
17. [Troubleshooting](#17-troubleshooting)
18. [Rollback and Recovery](#18-rollback-and-recovery)
19. [Final Deployment Checklist](#19-final-deployment-checklist)

---

## 1. Project Overview

Ye project ke 4 hisse hain:

| Hissa | Technology | Kahan deploy hoga |
|---|---|---|
| Frontend (web app) | Next.js 14 (`web/` folder) | Vercel — already live at `https://exam-path-wine.vercel.app` |
| Backend API | FastAPI + Python (`backend/` folder) | Render (abhi deploy nahi hua) |
| Database + Auth | Supabase (Postgres + Auth + Storage) | Supabase cloud (already exists) |
| Payments | Razorpay | Razorpay dashboard + backend integration |

**IMPORTANT:** Repo mein `vercel.json`, `render.yaml`, `Dockerfile`, ya `Procfile` **nahi hai** — isliye Render aur Vercel settings manually dashboard se configure karni hongi (Step 7 aur 9 mein exact settings di hain).

Local setup ke liye pehle `docs/SETUP.md` padho. Ye guide usi ka production wala hissa hai.

---

## 2. Deployment Architecture

```
Browser → Vercel (Next.js frontend)
              │  NEXT_PUBLIC_API_URL
              ▼
        Render (FastAPI backend, uvicorn)
              │  service-role key
              ▼
        Supabase (Postgres + Auth + Storage)
              ▲
        Razorpay webhook → POST /api/payments/webhook (backend)
```

- Frontend ko Supabase se **direct** auth ke liye `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` chahiye.
- Backend ko Supabase **service role key** chahiye (server-side only, kabhi frontend mein nahi).
- Razorpay webhook seedha backend URL pe aata hai — isliye backend pehle deploy hona chahiye, phir webhook configure karna chahiye.

---

## 3. Prerequisites

Ek baar ye sab ready rakho:

- [ ] GitHub repo: `sachinsharma64474-cmd/exam_portal` (already pushed)
- [ ] Supabase project — Dashboard se URL, **anon key**, aur **service role key** (Settings → API)
- [ ] OpenAI API key (`sk-...`)
- [ ] Razorpay account — **test mode keys** se shuru karo
- [ ] Vercel account — team `coding-with-fun1` (already used)
- [ ] Render account — render.com (free tier chalega, par free tier sleep hota hai)
- [ ] Git Bash ya terminal (SQL copy-paste ke liye)

> **WARNING:** `SUPABASE_SERVICE_ROLE_KEY` aur `RAZORPAY_KEY_SECRET` SECRET hain. Inhe kahin commit mat karo, WhatsApp/email pe mat bhejo, aur frontend env vars mein mat daalo.

---

## 4. Database Backup

**IMPORTANT:** Migration se pehle backup lo — rollback easy ho jayega.

### Option A — Supabase Dashboard (sabse easy)

1. Supabase Dashboard → apna project → left sidebar **Database**
2. **Backups** section (paid plans pe hota hai) — agar free plan hai to Option B use karo.

### Option B — pg_dump (agar PostgreSQL client installed hai)

```bash
pg_dump "postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres" > backup_$(date +%Y%m%d).sql
```

> Connection string Supabase Dashboard → **Project Settings → Database → Connection string** se milegi. `<password>` database password hai (project banate waqt jo rakha tha).

### Option C — Manual snapshot (free plan ke liye kaafi)

Supabase Dashboard → **Table Editor** → har important table ka data dekh sakte ho, par full backup nahi. Isliye kam se kam ye tables ka CSV export kar lo:

- `profiles`, `payments`, `subscriptions`, `book_chapters`, `uploaded_documents`

Table Editor → table kholo → right side **Export** → CSV.

---

## 5. Migration Verification

Repo mein 13 migrations hain (`supabase/migrations/0001` se `0013` tak). Pehle check karo kaunsi already apply hui hain — **kuch bhi blindly rerun mat karo**.

### 5a. Kaunsi migrations applied hain — check karo

Supabase Dashboard → project → **SQL Editor** → **New query** → ye paste karke **Run**:

```sql
-- Table-level check: NULL = migration apply nahi hui
select
  to_regclass('public.book_chapters')          as book_chapters,          -- 0001/0007
  to_regclass('public.book_chapter_progress')  as chapter_progress,       -- 0008
  to_regclass('public.webhook_events')         as webhook_events,         -- 0010
  to_regclass('public.refunds')                as refunds;                -- 0010
```

Column-level check:

```sql
-- 0008 applied? (column exist kare to row aayegi)
select column_name from information_schema.columns
where table_schema='public' and table_name='book_chapters' and column_name='owner_id';

-- 0009 applied? (payments me paid_at column)
select column_name from information_schema.columns
where table_schema='public' and table_name='payments' and column_name='paid_at';
```

Function/trigger check (0009 ka membership guard):

```sql
select tgname from pg_trigger
where tgname = 'profiles_guard_membership';
```

### 5b. Expected result samjho

| Check | Aaya to matlab |
|---|---|
| `book_chapter_progress` row aayi | 0008 applied |
| `webhook_events` + `refunds` rows aayi | 0010 applied |
| `profiles_guard_membership` trigger mila | 0009 applied |
| Sab NULL | wo migration pending hai |

> **NOTE:** 0001–0007 pehle se applied maani ja rahi hain kyunki app pehle chal rahi thi. Agar 5a mein `book_chapters` bhi NULL aaye to **ruko aur mujhe batao** — pura schema missing hai, alag problem hai.

---

## 6. Manual Migration Application

### Migration order (verified from file contents)

| Order | File | Kya karti hai | Dependencies |
|---|---|---|---|
| 1 | `supabase/migrations/0008_chapter_notes.sql` | `book_chapters.owner_id` + backfill, chapter notes columns, `book_chapter_progress` table, `pg_trgm` search index | 0001–0007 (already applied) |
| 2 | `supabase/migrations/0009_security_hardening.sql` | membership guard trigger, RLS tightening, `payments` ke naye columns (`razorpay_signature`, `paid_at`, `subscription_id`) | 0008 se independent, par order maintain karo |
| 3 | `supabase/migrations/0010_webhook_refunds.sql` | `webhook_events` + `refunds` tables, admin-read RLS | **zaroori: 0010 webhook ke bina payment webhook 500 dega** |
| 4 | `supabase/migrations/0011_live_exams.sql` | `mock_tests.exam_mode/scheduled_at/live_at/results_declared_at`, `test_attempts.admit_card_no` | Live exams ke bina `exam_mode` column missing error dega |
| 5 | `supabase/migrations/0012_exam_intelligence.sql` | `timer_adjustments`, `ai_predictions`, `ai_generated_questions` | Timer control/AI features ke liye |
| 6 | `supabase/migrations/0013_session_conflict.sql` | `test_attempts.session_token/session_seen_at` | Session conflict detection ke liye (optional par recommended) |

### 6a. Pehle 0008 se pehle ek safety check

0008 `book_chapters.owner_id` ko `NOT NULL` karta hai — agar koi `book_chapters` row aisi hai jiska `document_id` kisi `uploaded_documents` se match nahi karta, to migration fail hogi.

SQL Editor mein ye chalao:

```sql
select bc.id, bc.document_id
from public.book_chapters bc
left join public.uploaded_documents d on d.id = bc.document_id
where d.id is null;
```

- **Koi row nahi aayi** → safe, aage badho.
- **Rows aayi** → pehle mujhe batao, cleanup SQL dunga. Delete karne se pehle confirm karna.

### 6b. Apply karo (ek-ek karke)

Har migration ke liye:

1. VS Code mein file kholo: `supabase/migrations/0008_chapter_notes.sql`
2. **Poora content copy** (Ctrl+A → Ctrl+C)
3. Supabase Dashboard → **SQL Editor** → **New query**
4. Paste → **Run** (bottom-right button)
5. Result green "Success" aana chahiye. Error aaye to **aage mat badho** — error mujhe dikhao.

Phir 0009, phir 0010 — same tarike se, isi order mein.

### 6c. Apply hone ke baad verify karo

```sql
-- Tables ab exist karni chahiye
select
  to_regclass('public.book_chapter_progress'),
  to_regclass('public.webhook_events'),
  to_regclass('public.refunds');

-- Naye columns
select column_name from information_schema.columns
where table_schema='public' and table_name='payments'
  and column_name in ('razorpay_signature','paid_at','subscription_id');

-- RLS policies (security hardening verify)
select tablename, policyname from pg_policies
where tablename in ('test_attempts','student_answers','profiles','mock_tests',
                    'mock_test_questions','paper_submissions','generated_notes',
                    'generated_questions','notes_generations','chat_messages',
                    'chat_sessions','student_feedback','webhook_events','refunds')
order by tablename, policyname;
```

**Expected policies (0009+0010 ke baad):**
- `test_attempts` → sirf `attempts_select_own` (koi owner/all policy nahi)
- `student_answers` → sirf `answers_select_own`
- `mock_test_questions` → `mtq_read` (published + premium gated)
- `paper_submissions` → `papers_own`, `papers_insert` (koi `papers_update_own` nahi — self-verify band)
- `generated_notes` → `gn_select`, `gn_insert`, `gn_delete` (UPDATE nahi — immutable)
- `chat_messages` → `messages_select` only
- `webhook_events`, `refunds` → sirf `*_admin_read` policies

### 6d. Failed migration handle karna

| Situation | Kya karo |
|---|---|
| "already exists" error | Migration partially applied hai. Pehle check query chalao (Step 5a). Jo objects ban gaye wo skip karo, baaki manually complete karo — **poora file dobara mat chalao** |
| Orphan rows error (0008) | Cleanup pending — mujhe batao |
| Partial execution (kuch statements chale, beech mein fail) | SQL Editor ne jo tak chala diya wo committed hai. Check queries se dekho kya bana, missing parts manually chalao |
| Rollback chahiye | Backup (Step 4) se restore. 0008/0009/0010 me koi `DROP TABLE` ya data delete nahi hai — sirf policies/triggers/columns add hue, to rollback = policies wapas purani state mein (purani policies migration files 0001–0007 mein hain) |

---

## 7. Render Backend Deployment

### 7a. Service banao

1. [render.com](https://render.com) → sign up/login (GitHub se connect karo)
2. Dashboard → **New → Web Service**
3. **Connect a repository** → `sachinsharma64474-cmd/exam_portal` authorize karo
4. Configure:

| Setting | Value |
|---|---|
| Name | `exam-path-api` (koi bhi) |
| Region | Singapore (India ke sabse paas) ya closest |
| **Root Directory** | `backend` ← **IMPORTANT** |
| **Runtime** | Python 3 |
| **Build Command** | `pip install -r requirements.txt` |
| **Start Command** | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| Instance Type | Free (test ke liye) / Starter ($7/mo, no sleep) |

> Render auto-detect Python kar lega, par **Root Directory `backend` hona zaroori hai** — warna `requirements.txt` nahi milega.

5. **Environment Variables** → Step 8 ki table ke hisaab se sab add karo → **Create Web Service**
6. Deploy hone mein 3–5 min lagenge. Build logs (top-right **Logs**) mein errors dekho.

### 7b. Verify backend

Deploy complete hone pe Render ek URL dega, jaise `https://exam-path-api.onrender.com`. Browser mein kholo:

```
https://<your-backend-url>/api/health
```

**VERIFIED expected output:**
```json
{"status":"ok","service":"exampath-mp-api"}
```

Ye URL note karo — Step 9 mein `NEXT_PUBLIC_API_URL` banega.

### 7c. Render logs dekhna

Dashboard → service → **Logs** tab → runtime logs (uvicorn requests, errors) yahan dikhenge. Build logs deploy ke time **Events/Logs** mein milte hain.

---

## 8. Backend Environment Variables

Render Dashboard → service → **Environment** → har variable alag se add karo.

Repo se verified (`backend/app/config.py` + `.env.example`):

| Variable | Purpose | Required | Example / Source |
|---|---|---|---|
| `SUPABASE_URL` | Supabase project URL | ✅ | `https://abcdefgh.supabase.co` (Dashboard → Settings → API) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side DB access (bypasses RLS) | ✅ | `eyJ...` service_role key — **SECRET** |
| `SUPABASE_ANON_KEY` | Public anon key | ✅ | `eyJ...` anon/public key |
| `OPENAI_API_KEY` | AI notes/chat features | ✅ | `sk-...` (platform.openai.com) |
| `OPENAI_MODEL` | Model name | optional | default `gpt-4o-mini` |
| `EMBEDDING_MODEL` | Embedding model | optional | default `text-embedding-3-small` |
| `RAZORPAY_KEY_ID` | Razorpay API key | payments ke liye | `rzp_test_xxxxx` |
| `RAZORPAY_KEY_SECRET` | Razorpay secret | payments ke liye | test secret — **SECRET** |
| `RAZORPAY_WEBHOOK_SECRET` | Webhook signature secret | payments ke liye | Step 12 mein banega — **SECRET** |
| `FRONTEND_URL` | Allowed CORS origin | ✅ | `https://exam-path-wine.vercel.app` |
| `CORS_ORIGINS` | Extra origins (comma-sep) | optional | custom domain ho to |
| `REFUND_REVOKE_THRESHOLD_PCT` | Refund revocation threshold | optional | `100` (default) |
| `MAX_PDF_MB` | Upload size limit | optional | default `25` |
| `MAX_PDF_PAGES` | PDF page limit | optional | default `500` |
| `DAILY_AI_QUOTA_FREE` | Free user daily AI limit | optional | default `20` |
| `DAILY_AI_QUOTA_PREMIUM` | Premium user daily AI limit | optional | default `500` |

### `REFUND_REVOKE_THRESHOLD_PCT` — actual behavior (code se verified)

`backend/app/routers/payments.py` mein logic:

```python
threshold_pct = max(1, min(int(settings.refund_revoke_threshold_pct or 100), 100))
reached = amount > 0 and total * 100 >= amount * threshold_pct
```

- `total` = `refunds` table mein **saare processed/refunded refunds ka sum** (cumulative, multiple partial refunds julte hain)
- `amount` = original payment ka `amount_paise`
- Threshold **clamp** hota hai 1–100 ke beech (0 ya 200 dene pe bhi 1 ya 100 ban jayega)
- `100` → tabhi revoke jab cumulative refund ≥ payment amount (poora refund)
- `50` → cumulative refund ≥ 50% hote hi revoke
- Boundary: exactly 50% pe bhi revoke hoga (`>=` hai, `>` nahi)
- Revocation sirf tab hoti hai jab user ki **koi aur active subscription na ho** (`_revoke_premium` check karta hai)
- Har decision `audit_logs` mein likha jata hai

> Env vars change karne ke baad Render **auto-redeploy** karta hai. Hamesha redeploy complete hone ka wait karo.

---

## 9. Vercel Frontend Deployment

Project already exist karta hai: `coding-with-fun1/exam-path`. Frontend code `web/` folder mein hai — **repo root pe `package.json` nahi hai**, isliye Vercel mein **Root Directory = `web`** set hona chahiye.

### 9a. Settings verify karo (Vercel Dashboard → project → Settings)

| Setting | Value |
|---|---|
| Framework Preset | Next.js |
| **Root Directory** | `web` |
| Build Command | `npm run build` (default) |
| Output Directory | `.next` (auto) |
| Install Command | `npm install` (default) |

### 9b. Environment Variables (Settings → Environment Variables)

| Variable | Production | Preview |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `https://<your-backend>.onrender.com` | same (ya preview backend) |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project>.supabase.co` | same |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key | same |
| `NEXT_PUBLIC_DEMO_MODE` | Step 10 ke hisaab se | `true` allowed for preview |
| `DEMO_AUTH_BYPASS` | Step 10 ke hisaab se | `true` only for demo previews |

> `NEXT_PUBLIC_*` vars **build-time** pe embed hote hain — env change ke baad **redeploy zaroori hai**, warna purani value chalegi.

### 9c. Redeploy

Vercel Dashboard → **Deployments** → latest deployment → `...` menu → **Redeploy**.

Verify: `https://exam-path-wine.vercel.app` kholo.

---

## 10. Demo Authentication Shutdown

**IMPORTANT:** Demo mode do alag env vars se control hota hai — dono ko samajhna zaroori hai (verified `web/src/middleware.ts` se):

1. `NEXT_PUBLIC_DEMO_MODE=true` → middleware demo-mode branch mein jata hai
2. `DEMO_AUTH_BYPASS=true` (**server-only**, `NEXT_PUBLIC_` prefix NAHI) → demo cookie `ep_demo_auth=1` se bypass allow hota hai

Agar `NEXT_PUBLIC_DEMO_MODE=true` hai par `DEMO_AUTH_BYPASS` set nahi → **koi bhi demo login nahi kar payega** (safe fail).

### Safe production sequence

- [ ] **Step 1:** Backend deploy ho chuka hai + `/api/health` OK
- [ ] **Step 2:** Vercel env mein `NEXT_PUBLIC_API_URL` = real backend URL set karo
- [ ] **Step 3:** `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY` sahi hain verify karo
- [ ] **Step 4:** Supabase Dashboard → **Authentication → URL Configuration** → **Site URL** = `https://exam-path-wine.vercel.app`; **Redirect URLs** mein add karo:
  - `https://exam-path-wine.vercel.app/**`
  - `http://localhost:3000/**` (local dev ke liye)
- [ ] **Step 5:** Vercel env mein `NEXT_PUBLIC_DEMO_MODE` = `false` karo
- [ ] **Step 6:** Vercel env se `DEMO_AUTH_BYPASS` **delete** karo
- [ ] **Step 7:** Redeploy
- [ ] **Step 8:** Verify — `/login` kholo, purana demo login try karo → **kaam nahi karna chahiye**; real email/password login → dashboard khulna chahiye

> **WARNING:** Sirf `NEXT_PUBLIC_DEMO_MODE=false` karna kaafi nahi hai agar `DEMO_AUTH_BYPASS=true` pada rahe — middleware check karta hai `NEXT_PUBLIC_DEMO_MODE === "true" && DEMO_AUTH_BYPASS === "true"`, dono true hone pe hi demo branch chalta hai. Safe rehne ke liye **dono off/remove** karo.
>
> Preview deployments ke liye demo mode rakha ja sakta hai (`NEXT_PUBLIC_DEMO_MODE=true` + `DEMO_AUTH_BYPASS=true` sirf Preview environment pe) — taaki team bina backend ke UI dekh sake.

---

## 11. Razorpay Test Mode

### 11a. Keys banao

1. [dashboard.razorpay.com](https://dashboard.razorpay.com) → login
2. Top-right **Test Mode** toggle ON rakho (yellow banner aayega)
3. Settings (gear icon) → **API Keys** → **Generate Key** → `Key ID` (`rzp_test_...`) + `Key Secret` copy karo
4. Ye dono Render env vars mein daalo (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`)
5. Redeploy hone do

**Test vs Live:** `rzp_test_` = fake money (test cards), `rzp_live_` = real money. **Go-live tak test hi rakho.** Live keys kabhi commit/frontend mein mat daalo.

### 11b. Test card details (test mode)

- Card number: `4111 1111 1111 1111`
- Expiry: koi future date (e.g. `12/30`)
- CVV: koi 3 digit (e.g. `123`)
- UPI: test mode mein `success@razorpay` type test flows available hain

---

## 12. Webhook Configuration

Backend code verified — ye events handle hote hain (`payments.py` `_dispatch_event`):

| Event | Kya hota hai |
|---|---|
| `payment.captured` | Payment `paid` mark + premium activate (idempotent) |
| `payment.failed` | Payment `failed` mark |
| `refund.processed` | Refund record + threshold check → shayad premium revoke |
| `refund.failed` | Refund row `failed` mark |

### 12a. Webhook banao

1. Razorpay Dashboard → Settings → **Webhooks** → **+ Add New Webhook**
2. Fill:

| Field | Value |
|---|---|
| Webhook URL | `https://<your-backend>.onrender.com/api/payments/webhook` |
| Secret | strong random string banao: `openssl rand -hex 32` (Git Bash) ya kisi password generator se |
| Active Events | **`payment.captured`**, **`refund.processed`**, **`refund.failed`** select karo (aur chaaho to `payment.failed` bhi) |
| Active | ON |

3. **Create Webhook**
4. Wahi secret Render env `RAZORPAY_WEBHOOK_SECRET` mein daalo → auto-redeploy

> **IMPORTANT:** Razorpay dashboard ka secret aur Render env var **exactly same string** honi chahiye — warna signature fail hoga.

### 12b. Signature kaise kaam karta hai (verified code)

- Razorpay har webhook ke saath `x-razorpay-signature` header bhejta hai = `HMAC-SHA256(raw_body, webhook_secret)`
- Backend `_verify_webhook_signature()` same calculation karke `hmac.compare_digest` se compare karta hai
- Secret missing → `503`; signature galat → `400`; valid → process
- **Frontend kabhi payment/refund status nahi bhej sakta** — sirf Razorpay-signed webhooks trust hote hain

### 12c. Idempotency (duplicate delivery)

- Har event ka key `event_type:entity_id` banta hai → `webhook_events.event_key UNIQUE`
- Same event dobara aaye → `{"ok":true,"duplicate":true}` return, kuch re-process nahi hota
- `refunds.razorpay_refund_id UNIQUE` — same refund dobara record nahi hota
- Isliye Razorpay ki retries safe hain

### 12d. Webhook test kaise karein

1. Razorpay Dashboard → Webhooks → apna webhook → **Test** / recent deliveries dekho
2. Backend Logs (Render) mein webhook request dikhegi
3. Ya manually test payment karke dekho (Step 13)

---

## 13. Refund Testing

Razorpay Dashboard → **Payments** → test payment dhundo → **Refund** → amount daalo → process. Har refund ke baad `refund.processed` webhook fire hoga.

**DB verify queries (Supabase SQL Editor):**

```sql
-- Refunds record
select * from public.refunds order by created_at desc;

-- Webhook events (idempotency)
select event_key, event_type, created_at from public.webhook_events order by created_at desc;

-- Audit trail
select action, entity_type, entity_id, payload, created_at
from public.audit_logs
where action like '%refund%' or action like '%payment%'
order by created_at desc;

-- User entitlement
select membership from public.profiles where id = '<user-uuid>';
select id, status, current_period_end from public.subscriptions where user_id = '<user-uuid>';
select id, status from public.payments where user_id = '<user-uuid>' order by created_at desc;
```

### Test matrix

| # | Scenario | Setup | Expected API | Expected DB | Expected entitlement |
|---|---|---|---|---|---|
| 1 | **Full refund** | ₹499 payment → full refund | webhook `handled:"refunded"` | `refunds` 1 row, `payments.status='refunded'`, `subscriptions.status='refunded'`, `webhook_events` 1 row | `membership='free'` (agar koi aur active sub na ho) |
| 2 | **Partial refund** | ₹100 refund | `handled:"partial_refund"` | `payments.status='partially_refunded'`, refund row | `membership='premium'` **rahega** |
| 3 | **Cumulative → threshold** | Pehle ₹100, phir ₹399 (same payment) | dusre pe `refunded` | `payments.status='refunded'` | `membership='free'` (total 499 ≥ 100%) |
| 4 | **Threshold boundary** | `REFUND_REVOKE_THRESHOLD_PCT=50` set → ₹249.50 refund | `refunded` | `payments.status='refunded'` | `membership='free'` — exactly 50% pe bhi revoke (`>=`) |
| 5 | **Duplicate webhook** | Razorpay se same `refund.processed` resend | `{"duplicate":true}` | `refunds`/`webhook_events` mein duplicate nahi | unchanged |
| 6 | **Invalid signature** | curl se fake webhook (galat secret) | `400 Invalid signature` | kuch nahi badlega | unchanged |
| 7 | **Unknown payment** | Refund entity jiska `payment_id` hamare `payments` table mein nahi | `handled:"unknown_payment"` | `refunds` row nahi banegi; `audit_logs` mein `refund_unknown_payment` | **koi user affect nahi** |
| 8 | **Failed refund** | Razorpay dashboard se refund fail karao (test mode) | `handled:"refund_failed"` | `refunds.status='failed'` | unchanged |
| 9 | **payment.captured** | Test payment complete | `handled:"captured"` | `payments.status='paid'`, premium activate | `membership='premium'` |
| 10 | **payment.failed** | Failed test payment | `handled:"failed"` | `payments.status='failed'` | unchanged |

> **NOTE:** Rows 1–10 source code se verified hain (`payments.py`, migration 0010). Live Razorpay se end-to-end **abhi tak verify nahi hua** — Step 13 ke tests live mein karne hain.

**Manual invalid-signature test (curl):**

```bash
curl -X POST https://<your-backend>.onrender.com/api/payments/webhook \
  -H "Content-Type: application/json" \
  -H "x-razorpay-signature: invalidsignature" \
  -d '{"event":"refund.processed","payload":{"refund":{"entity":{"id":"rfnd_fake","payment_id":"pay_fake","amount":100,"status":"processed"}}}}'
```

Expected: `{"detail":"Invalid signature"}` — aur DB mein kuch nahi badlega.

---

## 14. End-to-End Testing

### Student checklist

- [ ] `/register` → email confirm → `/dashboard` khulta hai
- [ ] `/login` → logout → re-login round-trip
- [ ] `/upload` (premium account) → PDF upload → status `completed` → chapters detect
- [ ] `/generate-notes` → chapter select → notes generate → search kaam kare → PDF export (clean + notebook styles)
- [ ] `/mock-tests` → test start → kuch answers → **~30 sec wait → autosave** → tab band karo → reopen → **resume with correct remaining time** → submit → result page sahi score
- [ ] Free account se premium test start → **403 error**
- [ ] `/settings` → Upgrade → Razorpay checkout → test card → premium active
- [ ] Premium test → PYQ pages access

### Admin checklist

- [ ] Admin role account se `/admin` khule; normal user ko 403
- [ ] `/api/admin/overview` stats sahi (ai_calls_today = aaj ka count)
- [ ] Paper submission review: pending → verify/reject → audit log entry
- [ ] PYQ search → correct answer mark → audit trail

> Admin role dene ke liye: Supabase SQL Editor → `insert into user_roles (user_id, role) values ('<uuid>','admin');`

### Exam engine checklist

- [ ] Unpublished test list mein nahi dikhe; direct API se 404
- [ ] Same test dobara start → resume ho, duplicate attempt nahi
- [ ] Timer expire → auto-submit; late submit → `expired: true`
- [ ] Tampered `selected_option=99` → 400
- [ ] Submit ke baad dobara submit → "Already submitted"

### Payment checklist

- [ ] Create order → checkout → verify → premium active
- [ ] Same payment dobara verify → duplicate subscription nahi
- [ ] Webhook `payment.captured` resend → idempotent
- [ ] Full refund → premium revoke; partial → premium bana rahe; cumulative → threshold pe revoke

### Security checklist

- [ ] Demo login disabled hai (Step 10 verify)
- [ ] Bina login `/dashboard` → `/login` redirect
- [ ] `/api/admin/*` bina admin token → 403
- [ ] Webhook bina valid signature → 400
- [ ] Frontend bundle mein `service_role` / secrets nahi (DevTools → Sources → search `service_role`)
- [ ] Supabase client se `profiles.membership='premium'` update → **trigger error**
- [ ] Supabase client se `test_attempts.score` update → **denied**
- [ ] CORS: random site se API call fail; sirf `exam-path*.vercel.app` + `FRONTEND_URL` allowed

---

## 15. Security Verification

Deploy ke baad ye spot-checks karo:

| Check | Kaise | Expected |
|---|---|---|
| No secrets in frontend | Browser DevTools → Sources → search `service_role`, `razorpay_key_secret`, `sk-` | kuch nahi mila |
| RLS membership guard | Supabase client se `update profiles set membership='premium'` | trigger exception |
| Attempts tamper-proof | PostgREST se `test_attempts` update | permission denied |
| Admin routes | `curl https://<backend>/api/admin/overview` bina token | 401/403 |
| Webhook auth | Bina signature webhook call | 400 |
| CORS restricted | Random origin se browser call | blocked |
| HTTPS | Dono URLs `https://` | haan |

---

## 16. Production Go-Live

> **IMPORTANT:** Test-mode success ka matlab live-mode ready nahi hai. Ye alag step hai.

### Test mode → Live mode switch

1. Razorpay Dashboard → **Test Mode OFF** → live keys generate karo (`rzp_live_...`)
2. Render env update: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` → live values
3. **Webhook URL same rahega** — Razorpay live mode mein bhi same webhook config use hota hai (check karo webhook live events pe active hai)
4. `REFUND_REVOKE_THRESHOLD_PCT` final value set karo (default `100`)
5. Redeploy
6. **Ek real chhota payment** se verify karo (apna card se ₹1 test — Razorpay live mein minimum amount hota hai; refund process verify karo)

### Go-live checklist

**Database**
- [ ] Backup complete (Step 4)
- [ ] Migrations 0008, 0009, 0010 applied + verified (Step 6c)
- [ ] `pg_policies` mein naye policies dikh rahe hain
- [ ] Orphan `book_chapters` rows cleaned

**Backend (Render)**
- [ ] `/api/health` → `{"status":"ok"}`
- [ ] Saare env vars set
- [ ] Runtime logs clean (koi repeated errors nahi)
- [ ] Rate limiting kaam kar raha (same endpoint 20x hit → 429)

**Frontend (Vercel)**
- [ ] `NEXT_PUBLIC_API_URL` = real backend
- [ ] `NEXT_PUBLIC_DEMO_MODE=false`, `DEMO_AUTH_BYPASS` removed
- [ ] Redeploy done, real login kaam karta hai
- [ ] `npm run build` clean tha (Vercel build logs mein verify)

**Payments**
- [ ] Test mode mein payment + full/partial refund verify kiya
- [ ] Webhook 3+ events configured, deliveries successful
- [ ] `webhook_events` table mein events record ho rahe hain
- [ ] Live keys switch kiya + live payment verify kiya

**Security**
- [ ] Koi secret frontend/commit mein nahi
- [ ] Admin sirf trusted users ko
- [ ] CORS restricted
- [ ] `.env*` gitignored

**Ops**
- [ ] Render plan decide kiya (free = sleep, paid = stable)
- [ ] Supabase backups/monitoring on
- [ ] Error logs dekhne ka plan (Render logs / Sentry)
- [ ] Rollback plan ready (Step 18)

---

## 17. Troubleshooting

| Problem | Possible Cause | Diagnose | Solution |
|---|---|---|---|
| Render build fail — `requirements.txt not found` | Root Directory `backend` nahi hai | Build logs mein path dekho | Settings → Root Directory = `backend` |
| Render build fail — Python version | Old Python | Build logs | `runtime.txt` nahi hai — Render latest Python use karta hai; `pip install` errors check karo |
| Backend start fail / crash | Missing env var | Render Logs → traceback | Step 8 table se missing var add karo, redeploy |
| `/api/health` 404/timeout | Deploy incomplete ya free-tier cold start | Logs + wait 30s retry | Cold start ~50s hota hai free tier pe; paid plan better |
| Supabase connection error | `SUPABASE_URL`/keys galat | Backend logs mein auth error | Dashboard → Settings → API se exact values copy karo |
| CORS error browser mein | `FRONTEND_URL` galat/ya domain mismatch | Browser console → CORS | `FRONTEND_URL=https://exam-path-wine.vercel.app` exactly (no trailing slash); regex `exam-path*.vercel.app` already allowed |
| Frontend "API URL" error | `NEXT_PUBLIC_API_URL` localhost ya purana | Vercel env check | Real backend URL set + **redeploy** (NEXT_PUBLIC build-time embed hota hai) |
| Login fail production mein | Supabase Site URL/redirect wrong | Supabase → Auth → URL Config | Site URL + redirect URLs Step 10d mein add karo |
| Demo login abhi bhi chal raha | `DEMO_AUTH_BYPASS` delete nahi hua | Vercel env check | Dono vars off/remove + redeploy |
| Webhook 400 Invalid signature | Secret mismatch | Compare dashboard vs Render env | Dono same string honi chahiye; whitespace mat daalo |
| Webhook 503 | `RAZORPAY_WEBHOOK_SECRET` missing | Render env check | Add karo + redeploy |
| Webhook received par kuch nahi hua | `webhook_events`/`refunds` table missing | Step 5a query | Migration 0010 apply karo |
| Refund ke baad premium nahi gaya | Threshold nahi pahuncha / doosri active sub | `refunds` sum + `subscriptions` check | Partial refund ne threshold cross nahi kiya = sahi behavior; check `REFUND_REVOKE_THRESHOLD_PCT` |
| Duplicate refund process | `webhook_events` insert fail | `webhook_events` table check | Migration 0010 verify; handlers idempotent hain anyway |
| Migration 0008 fail | Orphan `book_chapters` rows | Step 6a query | Orphans cleanup pehle |
| Vercel build fail | Root Directory `web` nahi | Build logs | Settings → Root Directory = `web` |
| Vercel env change ke baad purana data | `NEXT_PUBLIC_*` build-time | Redeploy | Deployments → Redeploy |

---

## 18. Rollback and Recovery

### Database rollback

- Migrations 0008–0010 **additive** hain — `DROP TABLE` ya data delete nahi karte
- Rollback chahiye to:
  1. Backup se restore (Step 4), **ya**
  2. Manually reverse: `drop table refunds, webhook_events;` + `alter table payments drop column ...` — **sirf tab jab zaroori ho, aur backup ke baad**
- Policy rollback: purani policies 0001–0007 files mein hain — wo dobara run karne se pehle naye objects manually hatane padenge

### Backend rollback

- Render → service → **Events/Deploys** → previous successful deploy → **Rollback** (Render manual rollback support karta hai) ya git se purana commit push karo
- Env vars galat set ho gaye to fix karke redeploy — env change auto-redeploy trigger karta hai

### Frontend rollback

- Vercel → Deployments → previous → `...` → **Promote to Production**
- Env var galat ho to fix + redeploy

### Payment issue rollback

- Razorpay webhook disable kar sakte ho dashboard se (Active OFF) — payment verify endpoint alag se kaam karta rahega
- Premium revoke galti se ho jaye to admin SQL se `profiles.membership='premium'` restore + `subscriptions` row fix (service-role/admin only — RLS isliye allow karta hai)

---

## 19. Final Deployment Checklist

```
DATABASE
[ ] Backup liya (Step 4)
[ ] 0008, 0009, 0010 applied + verify queries pass (Step 6c)
[ ] RLS policies sahi hain
[ ] Orphan rows clean

BACKEND (Render)
[ ] Deploy success + /api/health OK
[ ] Saare env vars (Step 8)
[ ] Logs clean
[ ] Rate limit 429 verify

FRONTEND (Vercel)
[ ] Root Directory = web, Framework = Next.js
[ ] NEXT_PUBLIC_API_URL = real backend
[ ] DEMO_MODE=false, DEMO_AUTH_BYPASS removed
[ ] Redeploy + real login works

PAYMENTS
[ ] Razorpay test keys set
[ ] Webhook URL + secret + 3-4 events
[ ] Test payment captured
[ ] Full/partial/cumulative refund tested
[ ] Duplicate + invalid signature tested
[ ] webhook_events recording
[ ] Live keys switch + live payment verify (go-live pe)

SECURITY
[ ] No secrets in frontend bundle
[ ] Admin restricted
[ ] CORS restricted
[ ] RLS verified
[ ] .env gitignored

OPS
[ ] Render plan chosen
[ ] Supabase backup/monitoring on
[ ] Rollback plan ready
[ ] E2E checklist (Step 14) pass
```

---

## Quick Reference — Sabse common commands

```bash
# Backend health check (deploy ke baad)
curl https://<backend>/api/health

# Webhook manual test (invalid signature — should 400)
curl -X POST https://<backend>/api/payments/webhook \
  -H "x-razorpay-signature: bad" -H "Content-Type: application/json" \
  -d '{"event":"refund.processed","payload":{"refund":{"entity":{"id":"rfnd_x","payment_id":"pay_x","amount":1,"status":"processed"}}}}'

# Local dev (unchanged)
cd backend && .venv\Scripts\activate && uvicorn app.main:app --reload   # :8000
cd web && npm run dev                                                  # :3000
```

**Koi step atke to exact error/screenshot dikhao — main debug kar dunga.**
