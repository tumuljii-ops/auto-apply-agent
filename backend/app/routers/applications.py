import asyncio
import json
import os
import uuid
import redis
from fastapi import APIRouter, Depends, HTTPException
from langgraph.types import Command
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from agents.crag import crag_graph
from app.db.models import Application, Job, ResumeChunk, User
from app.db.session import get_db
from app.routers.auth import get_current_user

router = APIRouter(prefix="/applications", tags=["Applications"])
redis_client = redis.from_url(
    os.getenv("REDIS_URL", "redis://localhost:6379/0"), decode_responses=True
)


class StartApplicationRequest(BaseModel):
    job_id: uuid.UUID
    user_id: uuid.UUID | None = None


class DecisionRequest(BaseModel):
    approved: bool
    edited_subject: str | None = None
    edited_body: str | None = None


@router.get("/")
async def list_applications(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = (
        select(Application, Job)
        .join(Job, Application.job_id == Job.id)
        .where(Application.user_id == current_user.id)
    )
    rows = (await db.execute(stmt)).all()
    return [
        {
            "application_id": str(app.id),
            "job_id": str(app.job_id),
            "company": job.company,
            "role": job.role,
            "apply_target": job.apply_target,
            "match_score": app.match_score,
            "status": app.status,
        }
        for app, job in rows
    ]


@router.post("/start")
async def start_application(
    req: StartApplicationRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    effective_user_id = req.user_id or current_user.id

    existing = await db.execute(
        select(Application).where(
            Application.user_id == effective_user_id,
            Application.job_id == req.job_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=409,
            detail="You already started an application for this job.",
        )

    job = await db.get(Job, req.job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")

    chunks_result = await db.execute(
        select(ResumeChunk.chunk_text).where(ResumeChunk.user_id == effective_user_id)
    )
    raw_chunks = [row[0] for row in chunks_result.all()]
    if not raw_chunks:
        raise HTTPException(
            status_code=400,
            detail="No resume chunks found. Upload your PDF resume first.",
        )

    app_id = uuid.uuid4()
    thread_id = f"app-{app_id}"
    idempotency_key = f"{effective_user_id}:{req.job_id}"

    app_row = Application(
        id=app_id,
        user_id=effective_user_id,
        job_id=req.job_id,
        idempotency_key=idempotency_key,
        thread_id=thread_id,
        status="PENDING_APPROVAL",
    )
    db.add(app_row)
    await db.commit()
    await db.refresh(app_row)

    required_skills = (job.parsed_jd_json or {}).get("required_skills", [])
    config = {"configurable": {"thread_id": thread_id}}

    try:
        paused = await asyncio.to_thread(
            crag_graph.invoke,
            {
                "job_title": job.role,
                "company": job.company,
                "required_skills": required_skills,
                "raw_chunks": raw_chunks,
                "verified_chunks": [],
                "dropped_count": 0,
                "matched_skills": [],
                "missing_skills": [],
                "match_score": 0,
                "email_subject": "",
                "email_body": "",
                "approval_status": "PENDING",
            },
            config,
        )
    except Exception as exc:
        await db.delete(app_row)
        await db.commit()
        raise HTTPException(status_code=500, detail=f"CRAG pipeline error: {exc}")

    draft_payload = paused["__interrupt__"][0].value
    score = (
        draft_payload.get("match_score")
        if isinstance(draft_payload, dict)
        else paused.get("match_score")
    )
    if score is not None:
        app_row.match_score = float(score)
        await db.commit()

    return {
        "application_id": str(app_row.id),
        "status": app_row.status,
        "draft": draft_payload,
    }


@router.post("/{application_id}/decision")
async def decide_application(
    application_id: uuid.UUID,
    req: DecisionRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    app_row = await db.get(Application, application_id)
    if not app_row or app_row.user_id != current_user.id:
        raise HTTPException(status_code=404, detail="Application not found.")

    if app_row.status != "PENDING_APPROVAL":
        raise HTTPException(
            status_code=400,
            detail=f"Application is already {app_row.status}.",
        )

    config = {"configurable": {"thread_id": app_row.thread_id or f"app-{app_row.id}"}}
    try:
        resumed = await asyncio.to_thread(
            crag_graph.invoke,
            Command(
                resume={
                    "approved": req.approved,
                    "edited_subject": req.edited_subject,
                    "edited_body": req.edited_body,
                }
            ),
            config,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"CRAG resume error: {exc}")

    app_row.status = resumed["approval_status"]
    await db.commit()

    if app_row.status == "APPROVED":
        redis_client.lpush(
            "approved_applications_queue",
            json.dumps(
                {
                    "application_id": str(app_row.id),
                    "subject": resumed["email_subject"],
                    "body": resumed["email_body"],
                }
            ),
        )

    return {
        "application_id": str(app_row.id),
        "final_status": app_row.status,
        "final_subject": resumed["email_subject"],
        "final_body": resumed["email_body"],
    }