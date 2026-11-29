import uuid
from fastapi import APIRouter, Depends, HTTPException
from langgraph.types import Command
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import json
import os
import redis

from app.agents.crag import crag_graph
from app.db.session import get_db
from app.db.models import Application, Job, ResumeChunk

router = APIRouter(prefix="/applications", tags=["Applications"])
redis_client = redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379/0"), decode_responses=True)


class StartApplicationRequest(BaseModel):
    user_id: uuid.UUID
    job_id: uuid.UUID


class DecisionRequest(BaseModel):
    approved: bool
    edited_subject: str | None = None
    edited_body: str | None = None


@router.post("/start")
async def start_application(
    req: StartApplicationRequest,
    db: AsyncSession = Depends(get_db),
):
    # 1. Stop duplicate applications for the same user + job
    existing = await db.execute(
        select(Application).where(
            Application.user_id == req.user_id,
            Application.job_id == req.job_id,
        )
    )
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=409,
            detail="You already started an application for this job.",
        )

    # 2. Fetch the job from Postgres
    job = await db.get(Job, req.job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")

    # 3. Fetch the user's resume chunks from Postgres
    chunks_result = await db.execute(
        select(ResumeChunk.content).where(ResumeChunk.user_id == req.user_id)
    )
    raw_chunks = [row[0] for row in chunks_result.all()]
    if not raw_chunks:
        raise HTTPException(
            status_code=400,
            detail="No resume chunks found for this user. Upload a resume first.",
        )

    # 4. Create a new Application row so we get a unique ID
    app_row = Application(
        user_id=req.user_id,
        job_id=req.job_id,
        status="PENDING_APPROVAL",
    )
    db.add(app_row)
    await db.commit()
    await db.refresh(app_row)

    # 5. Run the AI graph -> it will PAUSE at human_approval
    required_skills = (job.parsed_requirements or {}).get("required_skills", [])
    config = {"configurable": {"thread_id": f"app-{app_row.id}"}}

    paused = crag_graph.invoke(
        {
            "job_title": job.title,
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
        config=config,
    )

    draft_payload = paused["__interrupt__"][0].value

    return {
        "application_id": str(app_row.id),
        "status": app_row.status,
        "draft": draft_payload,
    }


@router.post("/{application_id}/decision")
async def decide_application(
    application_id: uuid.UUID,
    req: DecisionRequest,
    db: AsyncSession = Depends(get_db),
):
    # 1. Make sure the application exists
    app_row = await db.get(Application, application_id)
    if not app_row:
        raise HTTPException(status_code=404, detail="Application not found.")

    if app_row.status != "PENDING_APPROVAL":
        raise HTTPException(
            status_code=400,
            detail=f"Application is already {app_row.status}.",
        )

    # 2. Wake up the paused graph with the user's decision
    config = {"configurable": {"thread_id": f"app-{app_row.id}"}}
    resumed = crag_graph.invoke(
        Command(
            resume={
                "approved": req.approved,
                "edited_subject": req.edited_subject,
                "edited_body": req.edited_body,
            }
        ),
        config=config,
    )

    # 3. Save final status in Postgres
    app_row.status = resumed["approval_status"]
    await db.commit()
    
    if app_row.status == "APPROVED":
        redis_client.lpush(
        "approved_applications_queue",
        json.dumps({
            "application_id": str(app_row.id),
            "subject": resumed["email_subject"],
            "body": resumed["email_body"],
        }),
        )

    return {
        "application_id": str(app_row.id),
        "final_status": app_row.status,
        "final_subject": resumed["email_subject"],
        "final_body": resumed["email_body"],
    }