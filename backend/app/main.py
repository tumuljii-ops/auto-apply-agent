from fastapi import FastAPI
from app.routers import auth, resume,jobs,applications

app = FastAPI(title="Auto-Apply AI Agent API", version="0.1.0")

app.include_router(auth.router)
app.include_router(resume.router)
app.include_router(jobs.router)
app.include_router(applications.router)


@app.get("/health")
async def health_check():
    return {"status": "ok", "message": "Auto-Apply Backend is live!"}
