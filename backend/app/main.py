from fastapi import FastAPI
from app.routers import auth

app = FastAPI(title="Auto-Apply AI Agent API", version="0.1.0")

app.include_router(auth.router)


@app.get("/health")
async def health_check():
    return {"status": "ok", "message": "Auto-Apply Backend is live!"}
