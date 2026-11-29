import asyncio
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from google.genai import types
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Job, User
from app.db.session import get_db
from app.routers.auth import get_current_user
from app.schemas.job import NormalizedJob, RawTextJobRequest
from app.services.ingestion import ExcelJobAdapter, RawTextJobAdapter
from app.services.jd_parser import FALLBACK_MODELS, genai_client, parse_jd_with_cache
from app.services.resume_service import extract_text_from_pdf

router = APIRouter(prefix="/jobs", tags=["Jobs Ingestion"])


class PDFExtractedJob(BaseModel):
    company: str
    role: str
    apply_target: str | None = None
    location: str | None = None
    compensation: str | None = None
    sector: str | None = None
    required_skills: list[str] = []
    description_summary: str = ""


class PDFJobExtractionResult(BaseModel):
    jobs: list[PDFExtractedJob]


def _extract_pdf_text_with_links(file_bytes: bytes) -> str:
    """Extracts PDF text while attaching embedded hyperlink URLs inline to their row."""
    try:
        import fitz  # PyMuPDF

        doc = fitz.open(stream=file_bytes, filetype="pdf")
        pages_out = []
        for page in doc:
            links = [
                (fitz.Rect(lk["from"]) + (-2, -2, 2, 2), lk["uri"])
                for lk in page.get_links()
                if lk.get("uri")
            ]
            words = page.get_text("words")
            if not words:
                pages_out.append(page.get_text("text"))
                continue

            used_uris = set()
            lines: dict[tuple[int, int], list[str]] = {}
            for x0, y0, x1, y1, word, block_no, line_no, _ in words:
                cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
                matched_uri = None
                for rect, uri in links:
                    if rect.contains((cx, cy)) and uri not in used_uris:
                        matched_uri = uri
                        used_uris.add(uri)
                        break
                token = f"{word} ({matched_uri})" if matched_uri else word
                lines.setdefault((block_no, line_no), []).append(token)

            page_lines = [" ".join(tokens) for _, tokens in sorted(lines.items())]
            pages_out.append("\n".join(page_lines))
        return "\n\n".join(pages_out)
    except Exception:
        return extract_text_from_pdf(file_bytes)


def _extract_jobs_from_pdf_text(raw_text: str) -> list[PDFExtractedJob]:
    """Uses Gemini structured output to split a single JD or a 100-row hiring table into individual jobs."""
    prompt = (
        "Extract ALL job openings from the document below.\n"
        "- If the document is a table or directory of multiple startups/companies hiring "
        "(e.g., 50 or 100 rows), extract EVERY SINGLE company row as a separate item in `jobs`. "
        "Do NOT merge multiple companies into one job and do NOT skip rows.\n"
        "- If the document is a single job description, return 1 item in `jobs`.\n"
        "- For each item, extract: `company`, `role` (open roles), `apply_target` (the exact URL "
        "in parentheses next to Apply or HR email if present, else null), `location`, `compensation`, "
        "`sector`, `required_skills` (explicitly listed or strongly implied by the role/sector), "
        "and a concise 1-2 sentence `description_summary`.\n\n"
        f"DOCUMENT TEXT:\n{raw_text}"
    )

    models = FALLBACK_MODELS or ["gemini-2.5-flash", "gemini-2.0-flash"]
    last_err = None
    for model_name in models:
        try:
            response = genai_client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=PDFJobExtractionResult,
                    temperature=0.1,
                ),
            )
            parsed = response.parsed or PDFJobExtractionResult.model_validate_json(
                response.text
            )
            return parsed.jobs
        except Exception as exc:
            last_err = exc
            continue

    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail=f"Failed to extract jobs from PDF: {last_err}",
    )


async def _process_and_store_job(
    job_data: NormalizedJob,
    db: AsyncSession,
    pre_parsed_jd: dict | None = None,
) -> dict:
    """Shared helper: DB dedup -> Redis Cache / Gemini Parse -> Save to Postgres."""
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

    if pre_parsed_jd is not None:
        parsed_jd = pre_parsed_jd
        cache_hit = False
    else:
        parsed_jd, cache_hit = await parse_jd_with_cache(
            job_data.raw_jd, job_data.jd_hash
        )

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
        "status": "pdf_table_extracted"
        if pre_parsed_jd is not None
        else ("redis_cache_hit" if cache_hit else "llm_parsed_and_cached"),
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
    """PDF (single JD ya multi-startup table), Excel (.xlsx/.xls), ya CSV se jobs ingest karta hai."""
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

    # 1. Handle PDF (Single JD or Multi-Row Startup Hiring Sheet)
    if lower_name.endswith(".pdf"):
        raw_text = _extract_pdf_text_with_links(file_bytes)
        if not raw_text.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Could not extract text from PDF. Make sure it is not a scanned image.",
            )

        extracted_items = await asyncio.to_thread(_extract_jobs_from_pdf_text, raw_text)
        if not extracted_items:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No job openings could be extracted from this PDF.",
            )

        adapter = RawTextJobAdapter()
        results = []
        for item in extracted_items:
            rich_jd = (
                f"Company: {item.company} | Role: {item.role} | "
                f"Sector: {item.sector or 'N/A'} | Location: {item.location or 'N/A'} | "
                f"Compensation: {item.compensation or 'N/A'}\n"
                f"{item.description_summary}"
            )
            normalized = adapter.parse(
                {
                    "company": item.company.strip() or "Unknown",
                    "role": item.role.strip() or "Software / AI Role",
                    "apply_target": item.apply_target,
                    "raw_jd": rich_jd,
                }
            )[0]
            pre_parsed = {
                "company": item.company,
                "role": item.role,
                "location": item.location,
                "compensation": item.compensation,
                "sector": item.sector,
                "required_skills": item.required_skills,
                "summary": item.description_summary,
            }
            res = await _process_and_store_job(normalized, db, pre_parsed_jd=pre_parsed)
            results.append(res)

        return {
            "total_processed": len(results),
            "jobs": results,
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
    limit: int = 100,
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
            "required_skills": (j.parsed_jd_json or {}).get("required_skills", []),
        }
        for j in jobs
    ]