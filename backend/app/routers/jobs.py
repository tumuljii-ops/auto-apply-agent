from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Job, User
from app.db.session import get_db
from app.routers.auth import get_current_user
from app.schemas.job import NormalizedJob, RawTextJobRequest
from app.services.ingestion import ExcelJobAdapter, RawTextJobAdapter
from app.services.jd_parser import parse_jd_with_cache

from app.services.resume_service import extract_text_from_pdf

router = APIRouter(prefix="/jobs", tags=["Jobs Ingestion"])


async def _process_and_store_job(job_data: NormalizedJob, db: AsyncSession) -> dict:
    """Shared helper: DB dedup -> Redis Cache -> Gemini Parse -> Save to Postgres."""
    # Layer 1: Check PostgreSQL by jd_hash
    result = await db.execute(select(Job).where(Job.jd_hash == job_data.jd_hash))
    existing_job = result.scalar_one_or_none()
    if existing_job:
        return {
            "job_id": str(existing_job.id),
            "company": existing_job.company,
            "role": existing_job.role,
            "apply_target": existing_job.apply_target,
            "status": "deduplicated_from_db",
            "parsed_jd": existing_job.parsed_jd_json,
        }

    # Layer 2: Redis Cache-Aside + Gemini Structured Output
    parsed_jd, cache_hit = await parse_jd_with_cache(job_data.raw_jd, job_data.jd_hash)

    # Layer 3: Save new normalized job to PostgreSQL
    new_job = Job(
        jd_hash=job_data.jd_hash,
        company=job_data.company,
        role=job_data.role,
        source_type=job_data.source_type,
        apply_target=job_data.apply_target,
        parsed_jd_json=parsed_jd,
    )
    db.add(new_job)
    await db.commit()
    await db.refresh(new_job)

    return {
        "job_id": str(new_job.id),
        "company": new_job.company,
        "role": new_job.role,
        "apply_target": new_job.apply_target,
        "status": "redis_cache_hit" if cache_hit else "llm_parsed_and_cached",
        "parsed_jd": new_job.parsed_jd_json,
    }


@router.post("/ingest/text", status_code=status.HTTP_201_CREATED)
async def ingest_raw_text(
    payload: RawTextJobRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Pasted JD / forwarded email text ko normalize, parse aur DB mein save karta hai."""
    adapter = RawTextJobAdapter()
    normalized_jobs = adapter.parse(payload.model_dump())
    result = await _process_and_store_job(normalized_jobs[0], db)
    return result


@router.post("/ingest/file", status_code=status.HTTP_201_CREATED)
async def ingest_excel_or_csv(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """PDF, Excel (.xlsx/.xls), ya CSV file se jobs ingest karta hai."""
    if not file.filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Missing filename.",
        )

    lower_name = file.filename.lower()
    if not lower_name.endswith((".pdf", ".xlsx", ".xls", ".csv")):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only .pdf, .xlsx, .xls, or .csv files are supported.",
        )

    file_bytes = await file.read()

    # 1. Handle Single JD PDF
    if lower_name.endswith(".pdf"):
        raw_text = extract_text_from_pdf(file_bytes)
        if not raw_text.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Could not extract text from PDF. Make sure it is not a scanned image.",
            )

        clean_title = (
            file.filename.rsplit(".", 1)[0]
            .replace("_", " ")
            .replace("-", " ")
            .strip()
        )
        adapter = RawTextJobAdapter()
        normalized_jobs = adapter.parse(
            {
                "company": clean_title or "PDF Job",
                "role": "Software / AI Role",
                "apply_target": None,
                "raw_jd": raw_text,
            }
        )
        res = await _process_and_store_job(normalized_jobs[0], db)

        # Enrich company/role if Gemini extracted them in parsed_jd_json
        parsed = res.get("parsed_jd") or {}
        extracted_company = parsed.get("company")
        extracted_role = parsed.get("role") or parsed.get("job_title")
        if extracted_company or extracted_role:
            job_obj = await db.get(Job, res["job_id"])
            if job_obj:
                if extracted_company and extracted_company.lower() != "unknown":
                    job_obj.company = extracted_company
                    res["company"] = extracted_company
                if extracted_role and extracted_role.lower() != "unknown":
                    job_obj.role = extracted_role
                    res["role"] = extracted_role
                await db.commit()

        return {
            "total_processed": 1,
            "jobs": [res],
        }

    # 2. Handle Bulk Excel / CSV Sheets
    adapter = ExcelJobAdapter(file.filename)
    normalized_jobs = adapter.parse(file_bytes)

    if not normalized_jobs:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No job rows found in the uploaded file.",
        )

    results = []
    for job_data in normalized_jobs:
        res = await _process_and_store_job(job_data, db)
        results.append(res)

    return {
        "total_processed": len(results),
        "jobs": results,
    }


@router.get("/")
async def list_jobs(
    limit: int = 20,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Ingested jobs ki list dekhne ke liye."""
    stmt = select(Job).order_by(Job.created_at.desc()).limit(limit)
    jobs = (await db.execute(stmt)).scalars().all()
    return [
        {
            "job_id": str(j.id),
            "company": j.company,
            "role": j.role,
            "source_type": j.source_type,
            "apply_target": j.apply_target,
            "required_skills": j.parsed_jd_json.get("required_skills", []),
        }
        for j in jobs
    ]