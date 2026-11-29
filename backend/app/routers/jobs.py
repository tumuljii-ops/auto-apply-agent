import asyncio
from urllib.parse import quote_plus
import httpx
from bs4 import BeautifulSoup
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from google.genai import types
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Job, ResumeChunk, User
from app.db.session import get_db
from app.routers.auth import get_current_user
from app.schemas.job import NormalizedJob, RawTextJobRequest
from app.services.discovery import (
    USER_AGENT,
    discover_jobs_for_user,
    matches_role_level,
)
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


class DiscoverJobsRequest(BaseModel):
    role_level: str = "internship"  # "internship" | "fresher" | "all"
    custom_query: str | None = None
    location: str = "India"


def _extract_pdf_text_with_links(file_bytes: bytes) -> str:
    """Extracts PDF text and attaches embedded hyperlink URLs directly to their table row."""
    try:
        import fitz  # PyMuPDF

        doc = fitz.open(stream=file_bytes, filetype="pdf")
        pages_out = []
        for page in doc:
            raw_links = [
                (fitz.Rect(lk["from"]), lk["uri"])
                for lk in page.get_links()
                if lk.get("uri")
                and str(lk.get("uri")).startswith(("http://", "https://", "mailto:"))
            ]
            words = page.get_text("words")
            if not words:
                pages_out.append(page.get_text("text"))
                continue

            enriched_words = []
            for x0, y0, x1, y1, word, _, _, _ in words:
                w_rect = fitz.Rect(x0 - 3, y0 - 3, x1 + 3, y1 + 3)
                attached_uri = None
                for l_rect, uri in raw_links:
                    if w_rect.intersects(l_rect):
                        attached_uri = uri
                        break
                enriched_words.append((x0, (y0 + y1) / 2.0, word, attached_uri))

            enriched_words.sort(key=lambda t: (round(t[1] / 5.0), t[0]))
            rows: list[list[tuple[float, float, str, str | None]]] = []
            for item in enriched_words:
                if not rows or abs(item[1] - rows[-1][0][1]) > 6.5:
                    rows.append([item])
                else:
                    rows[-1].append(item)

            page_lines = []
            for row in rows:
                row.sort(key=lambda t: t[0])
                row_y = sum(t[1] for t in row) / len(row)
                row_uris: list[str] = []
                tokens: list[str] = []
                for _, _, w, uri in row:
                    tokens.append(w)
                    if uri and uri not in row_uris:
                        row_uris.append(uri)

                if not row_uris:
                    for l_rect, uri in raw_links:
                        l_cy = (l_rect.y0 + l_rect.y1) / 2.0
                        if abs(l_cy - row_y) <= 7.0 and uri not in row_uris:
                            row_uris.append(uri)

                line_str = " ".join(tokens)
                if row_uris:
                    clean_uris = [u.replace("mailto:", "") for u in row_uris]
                    line_str = f"{line_str} | Apply URL: {' '.join(clean_uris)}"
                page_lines.append(line_str)

            pages_out.append("\n".join(page_lines))
        return "\n\n".join(pages_out)
    except Exception:
        return extract_text_from_pdf(file_bytes)


def _extract_jobs_from_pdf_text(raw_text: str) -> list[PDFExtractedJob]:
    """Splits a single JD or a multi-row startup table into individual jobs."""
    prompt = (
        "Extract ALL job openings from the document below.\n"
        "- If the document is a table or directory of multiple startups/companies hiring, "
        "extract EVERY SINGLE company row as a separate item in `jobs`. Do NOT merge companies.\n"
        "- If the document is a single job description, return 1 item in `jobs`.\n"
        "- CRITICAL for `apply_target`: Look for `| Apply URL: https://...` on that company's row "
        "or an HR email address, and copy the exact URL or email into `apply_target`. "
        "Never invent a URL; if none exists on that row, set `apply_target` to null.\n"
        "- Also extract: `company`, `role`, `location`, `compensation`, `sector`, "
        "`required_skills`, and a concise 1-2 sentence `description_summary`.\n\n"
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
        updated = False
        if job_data.apply_target and existing_job.apply_target != job_data.apply_target:
            existing_job.apply_target = job_data.apply_target
            updated = True
        if pre_parsed_jd is not None:
            existing_job.parsed_jd_json = pre_parsed_jd
            updated = True
        if updated:
            await db.commit()
            await db.refresh(existing_job)
        return {
            "job_id": str(existing_job.id),
            "company": existing_job.company,
            "role": existing_job.role,
            "apply_target": existing_job.apply_target,
            "status": "updated_existing_job" if updated else "deduplicated_from_db",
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


@router.post("/{job_id}/find-link")
async def find_missing_apply_link(
    job_id: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Searches public job boards for a direct apply URL when a PDF/row lacked a link."""
    import uuid

    job = await db.get(Job, uuid.UUID(job_id))
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")

    query = f"{job.company} {job.role} careers apply (site:wellfound.com OR site:jobs.ashbyhq.com OR site:boards.greenhouse.io OR site:linkedin.com/jobs)"
    found_url = None
    async with httpx.AsyncClient(follow_redirects=True) as client:
        try:
            resp = await client.get(
                f"https://html.duckduckgo.com/html/?q={quote_plus(query)}",
                headers={"User-Agent": USER_AGENT},
                timeout=10.0,
            )
            if resp.status_code == 200:
                soup = BeautifulSoup(resp.text, "html.parser")
                a = soup.select_one(".result__a")
                if a and a.get("href", "").startswith("http"):
                    found_url = a.get("href")
        except Exception:
            pass

    if not found_url:
        found_url = f"https://www.google.com/search?q={quote_plus(f'{job.company} {job.role} apply')}"

    job.apply_target = found_url
    await db.commit()
    return {"job_id": str(job.id), "apply_target": found_url}


@router.post("/discover", status_code=status.HTTP_201_CREATED)
async def discover_personalized_jobs(
    req: DiscoverJobsRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Fetches live internships/jobs tailored to the logged-in user's resume."""
    chunks_res = await db.execute(
        select(ResumeChunk.chunk_text).where(ResumeChunk.user_id == current_user.id)
    )
    resume_chunks = [row[0] for row in chunks_res.all()]
    if not resume_chunks:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload your resume PDF first so the agent can match jobs to your profile.",
        )

    profile, normalized_jobs = await discover_jobs_for_user(
        resume_chunks=resume_chunks,
        role_level=req.role_level,
        custom_query=req.custom_query,
        location=req.location,
    )

    stored = []
    for job_data in normalized_jobs:
        res = await _process_and_store_job(job_data, db)
        stored.append(res)

    return {
        "role_level": req.role_level,
        "search_queries_used": profile.search_queries,
        "matched_profile_skills": profile.top_skills,
        "total_discovered": len(stored),
        "jobs": stored,
    }


@router.post("/ingest/text", status_code=status.HTTP_201_CREATED)
async def ingest_raw_text(
    payload: RawTextJobRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    adapter = RawTextJobAdapter()
    normalized_jobs = adapter.parse(payload.model_dump())
    return await _process_and_store_job(normalized_jobs[0], db)


@router.post("/ingest/file", status_code=status.HTTP_201_CREATED)
async def ingest_excel_or_csv(
    file: UploadFile = File(...),
    role_level: str = Query("all"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")

    lower_name = file.filename.lower()
    if not lower_name.endswith((".pdf", ".xlsx", ".xls", ".csv")):
        raise HTTPException(
            status_code=400,
            detail="Only .pdf, .xlsx, .xls, or .csv files are supported.",
        )

    file_bytes = await file.read()

    if lower_name.endswith(".pdf"):
        raw_text = _extract_pdf_text_with_links(file_bytes)
        if not raw_text.strip():
            raise HTTPException(
                status_code=400, detail="Could not extract text from PDF."
            )

        extracted_items = await asyncio.to_thread(_extract_jobs_from_pdf_text, raw_text)
        adapter = RawTextJobAdapter()
        results = []
        for item in extracted_items:
            if not matches_role_level(item.role, item.description_summary, role_level):
                continue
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

        return {"total_processed": len(results), "jobs": results}

    adapter = ExcelJobAdapter(file.filename)
    normalized_jobs = adapter.parse(file_bytes)
    results = []
    for job_data in normalized_jobs:
        if not matches_role_level(job_data.role, job_data.raw_jd, role_level):
            continue
        res = await _process_and_store_job(job_data, db)
        results.append(res)

    return {"total_processed": len(results), "jobs": results}


@router.get("/")
async def list_jobs(
    limit: int = 200,
    role_level: str = Query("all"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Job).order_by(Job.created_at.desc()).limit(max(limit, 200))
    jobs = (await db.execute(stmt)).scalars().all()
    filtered = []
    for j in jobs:
        summary = (j.parsed_jd_json or {}).get("summary", "")
        if not matches_role_level(j.role, summary, role_level):
            continue
        filtered.append(
            {
                "job_id": str(j.id),
                "company": j.company,
                "role": j.role,
                "source_type": j.source_type,
                "apply_target": j.apply_target,
                "required_skills": (j.parsed_jd_json or {}).get("required_skills", []),
            }
        )
    return filtered