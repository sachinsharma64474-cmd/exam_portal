import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routers import documents, ai, chat, tests, content, payments, pyq, admin, books, notes_gen, papers, review, live_exams, performance, predictor, admin_ops, pyq_analyzer
from app.config import get_settings


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Start persistent job worker only when Supabase is configured
    task = None
    s = get_settings()
    if s.supabase_url and s.supabase_service_role_key:
        from app.services import jobs
        from app.deps import get_supabase
        task = asyncio.create_task(jobs.worker_loop(get_supabase))
    yield
    if task:
        task.cancel()


app = FastAPI(title="ExamPath MP API", version="0.1.0", lifespan=lifespan)

settings = get_settings()
_cors_origins = ["http://localhost:3000", "http://127.0.0.1:3000", settings.frontend_url]
_cors_origins += [o.strip() for o in settings.cors_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    # NOTE: Starlette does NOT support "*" inside allow_origins entries —
    # "https://*.vercel.app" there is invalid and silently matches nothing.
    # Vercel preview/production domains for THIS project are matched via regex.
    allow_origins=[o for o in _cors_origins if o],
    allow_origin_regex=r"^https://exam-path[a-z0-9-]*\.vercel\.app$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(documents.router)
app.include_router(ai.router)
app.include_router(chat.router)
app.include_router(tests.router)
app.include_router(content.router)
app.include_router(payments.router)
app.include_router(pyq.router)
app.include_router(admin.router)
app.include_router(books.router)
app.include_router(notes_gen.router)
app.include_router(papers.router)
app.include_router(review.router)
app.include_router(live_exams.router)
app.include_router(performance.router)
app.include_router(predictor.router)
app.include_router(admin_ops.router)
app.include_router(pyq_analyzer.router)


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "exampath-mp-api"}
