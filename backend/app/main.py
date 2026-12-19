import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routers import documents, ai, chat, tests, content, payments, pyq, admin, books, notes_gen, papers, review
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

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "https://*.vercel.app"],
    allow_credentials=True,
    allow_methods=["*"],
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


@app.get("/api/health")
def health():
    return {"status": "ok", "service": "exampath-mp-api"}
