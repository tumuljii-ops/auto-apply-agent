from pathlib import Path
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parents[2] / ".env")
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routers import applications, auth, jobs, resume

from dotenv import load_dotenv

load_dotenv()

app = FastAPI(title="Auto-Apply AI Agent API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://auto-apply-agent-silk.vercel.app",
    ],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(resume.router)
app.include_router(jobs.router)
app.include_router(applications.router)


@app.get("/health")
async def health_check():
    return {"status": "ok", "message": "Auto-Apply Backend is live!"}
