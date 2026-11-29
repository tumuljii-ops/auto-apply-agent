import asyncio
import re
import uuid
from urllib.parse import quote_plus
import httpx
from bs4 import BeautifulSoup
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from google.genai import types
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Application, Job, ResumeChunk, User
from app.db.session import get_db
from app.routers.auth import get_current_user
from app.schemas.job import NormalizedJob, RawTextJobRequest
from app.services.discovery import USER_AGENT, discover_jobs_for_user, matches_candidate_filters
from app.services.ingestion import ExcelJobAdapter, RawTextJobAdapter
from app.services.jd_parser import FALLBACK_MODELS, genai_client, parse_jd_with_cache
from app.services.resume_service import extract_text_from_pdf

router = APIRouter(prefix="/jobs", tags=["Jobs Ingestion"])
EMAIL_SEARCH_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


class PDFExtractedJob(BaseModel):
    company: str
    role: str = "Software / AI Intern & Outreach"
    apply_target: str | None = None
    location: str | None = None
    compensation: str | None = None
    sector: str | None = None
    required_skills: list[str] = []
    description_summary: str = ""


class PDFJobExtractionResult(BaseModel):
    jobs: list[PDFExtractedJob]


class DiscoverJobsRequest(BaseModel):
    role_level: str = "internship"
    degree_track: str = "btech"
    grad_year: str = ""
    custom_query: str | None = None
    location: str = "India"


def _extract_pdf_pages_with_links(file_bytes: bytes) -> list[str]:
    try:
        import fitz
        doc = fitz.open(stream=file_bytes, filetype="pdf")
        pages_out = []
        for page in doc:
            raw_links = [
                (fitz.Rect(lk["from"]), lk["uri"])
                for lk in page.get_links()
                if lk.get("uri") and str(lk.get("uri")).startswith(("http://", "https://", "mailto:"))
            ]
            words = page.get_text("words")
            if not words:
                txt = page.get_text("text").strip()
                if txt:
                    pages_out.append(txt)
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
            rows = []
            for item in enriched_words:
                if not rows or abs(item[1] - rows[-1][0][1]) > 6.5:
                    rows.append([item])
                else:
                    rows[-1].append(item)

            page_lines = []
            for row in rows:
                row.sort(key=lambda t: t[0])
                row_y = sum(t[1] for t in row) / len(row)
                row_uris, tokens = [], []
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
                # Also detect plain-text emails on the row
                plain_emails = EMAIL_SEARCH_RE.findall(line_str)
                clean_uris = [u.replace("mailto:", "") for u in row_uris]
                for em in plain_emails:
                    if em not in clean_uris:
                        clean_uris.insert(0, em)
                if clean_uris:
                    line_str = f"{line_str} | Apply Target: {' '.join(clean_uris)}"
                page_lines.append(line_str)
            joined = "\n".join(page_lines).strip()
            if joined:
                pages_out.append(joined)
        return pages_out
    except Exception:
        fallback = extract_text_from_pdf(file_bytes).strip()
        return [fallback] if fallback else []


def _extract_jobs_from_single_page(page_text: str) -> list[PDFExtractedJob]:
    prompt = (
        "Extract ALL startup/company hiring or contact rows from this PDF page.\n"
        "- If the page is a startup directory or table (e.g., Startup Name, Founder, Email, LinkedIn, Sector), "
        "extract EVERY SINGLE startup row as an item in `jobs`.\n"
        "- If a specific job role is not listed on a startup contact row, set `role` to 'Software / AI Intern & Outreach'.\n"
        "- CRITICAL for `apply_target`: Prefer an email address if present on that row (e.g., founder@company.com), "
        "otherwise copy the exact URL after `| Apply Target:`. Never invent contacts.\n"
        "- Extract `company`, `role`, `location`, `compensation`, `sector`, `required_skills`, and `description_summary`.\n\n"
        f"PAGE TEXT:\n{page_text}"
    )
    models = FALLBACK_MODELS or ["gemini-2.5-flash", "gemini-2.0-flash"]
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
            parsed = response.parsed or PDFJobExtractionResult.model_validate_json(response.text)
            return parsed.jobs
        except Exception:
            continue
    return []


async def _process_and_store_job(job_data: NormalizedJob, db: AsyncSession, pre_parsed_jd: dict | None = None) -> dict:
    result = await db.execute(select(Job).where(Job.jd_hash == job_data.jd_hash))
    existing_job = result.scalar_one_or_none()
    if existing_job:
        updated = False
        if job_data.apply_target and existing_job.apply_target != job_data.apply_target:
            existing_job.apply_target = job_data.apply_target
            updated = True
        if job_data.source_type and existing_job.source_type != job_data.source_type:
            existing_job.source_type = job_data.source_type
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
            "source_type": existing_job.source_type,
            "apply_target": existing_job.apply_target,
            "status": "updated_existing_job" if updated else "deduplicated_from_db",
            "parsed_jd": existing_job.parsed_jd_json,
        }

    if pre_parsed_jd is not None:
        parsed_jd, cache_hit = pre_parsed_jd, False
    else:
        parsed_jd, cache_hit = await parse_jd_with_cache(job_data.raw_jd, job_data.jd_hash)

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
        "source_type": new_job.source_type,
        "apply_target": new_job.apply_target,
        "status": "pdf_table_extracted" if pre_parsed_jd is not None else ("redis_cache_hit" if cache_hit else "llm_parsed_and_cached"),
        "parsed_jd": new_job.parsed_jd_json,
    }


@router.delete("/clear")
async def clear_all_jobs(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await db.execute(delete(Application).where(Application.user_id == current_user.id))
    await db.execute(delete(Job))
    await db.commit()
    return {"status": "cleared"}


@router.post("/{job_id}/find-link")
async def find_missing_apply_link(job_id: str, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    job = await db.get(Job, uuid.UUID(job_id))
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    query = f"{job.company} {job.role} careers apply (site:wellfound.com OR site:jobs.ashbyhq.com OR site:boards.greenhouse.io OR site:linkedin.com/jobs)"
    found_url = None
    async with httpx.AsyncClient(follow_redirects=True) as client:
        try:
            resp = await client.get(f"https://html.duckduckgo.com/html/?q={quote_plus(query)}", headers={"User-Agent": USER_AGENT}, timeout=10.0)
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
async def discover_personalized_jobs(req: DiscoverJobsRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    chunks_res = await db.execute(select(ResumeChunk.chunk_text).where(ResumeChunk.user_id == current_user.id))
    resume_chunks = [row[0] for row in chunks_res.all()]
    if not resume_chunks:
        raise HTTPException(status_code=400, detail="Upload your resume PDF first so the agent can match jobs to your profile.")
    profile, normalized_jobs = await discover_jobs_for_user(
        resume_chunks=resume_chunks,
        role_level=req.role_level,
        custom_query=req.custom_query,
        location=req.location,
        degree_track=req.degree_track,
        grad_year=req.grad_year,
    )
    stored = [await _process_and_store_job(job_data, db) for job_data in normalized_jobs]
    return {
        "role_level": req.role_level,
        "degree_track": req.degree_track,
        "grad_year": req.grad_year,
        "search_queries_used": profile.search_queries,
        "matched_profile_skills": profile.top_skills,
        "total_discovered": len(stored),
        "jobs": stored,
    }


@router.post("/ingest/text", status_code=status.HTTP_201_CREATED)
async def ingest_raw_text(payload: RawTextJobRequest, current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    adapter = RawTextJobAdapter()
    norm = adapter.parse(payload.model_dump())[0]
    norm.source_type = "uploaded:manual"
    return await _process_and_store_job(norm, db)


@router.post("/ingest/file", status_code=status.HTTP_201_CREATED)
async def ingest_excel_or_csv(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Imports ALL rows from the uploaded PDF/Excel/CSV so nothing is silently discarded."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")
    lower_name = file.filename.lower()
    if not lower_name.endswith((".pdf", ".xlsx", ".xls", ".csv")):
        raise HTTPException(status_code=400, detail="Only .pdf, .xlsx, .xls, or .csv files are supported.")
    file_bytes = await file.read()

    if lower_name.endswith(".pdf"):
        pages = _extract_pdf_pages_with_links(file_bytes)
        if not pages:
            raise HTTPException(status_code=400, detail="Could not extract text from PDF.")
        page_batches = await asyncio.gather(*(asyncio.to_thread(_extract_jobs_from_single_page, p) for p in pages))
        extracted_items = [item for batch in page_batches for item in batch]

        adapter = RawTextJobAdapter()
        results = []
        for item in extracted_items:
            if not item.company or item.company.strip().lower() in {"startup name", "company", "get startup bundle for more"}:
                continue
            rich_jd = f"Company: {item.company} | Role: {item.role} | Sector: {item.sector or 'N/A'} | Location: {item.location or 'N/A'}\n{item.description_summary}"
            normalized = adapter.parse({"company": item.company.strip(), "role": (item.role or "Software / AI Intern & Outreach").strip(), "apply_target": item.apply_target, "raw_jd": rich_jd})[0]
            normalized.source_type = "uploaded:pdf"
            pre_parsed = {"company": item.company, "role": item.role, "location": item.location, "compensation": item.compensation, "sector": item.sector, "required_skills": item.required_skills, "summary": item.description_summary}
            results.append(await _process_and_store_job(normalized, db, pre_parsed_jd=pre_parsed))
        return {"total_processed": len(results), "jobs": results}

    adapter = ExcelJobAdapter(file.filename)
    results = []
    for j in adapter.parse(file_bytes):
        j.source_type = "uploaded:excel"
        results.append(await _process_and_store_job(j, db))
    return {"total_processed": len(results), "jobs": results}


@router.get("/")
async def list_jobs(
    limit: int = 300,
    role_level: str = Query("all"),
    degree_track: str = Query("all"),
    grad_year: str = Query(""),
    source_group: str = Query("all"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Job).order_by(Job.created_at.desc()).limit(max(limit, 300))
    jobs = (await db.execute(stmt)).scalars().all()
    out = []
    for j in jobs:
        src = (j.source_type or "").lower()
        is_online = src.startswith("online:")
        if source_group == "online" and not is_online:
            continue
        if source_group == "uploaded" and is_online:
            continue
        # Only apply role_level/degree/batch filters to online jobs or when explicitly filtered
        if is_online:
            summary = (j.parsed_jd_json or {}).get("summary", "")
            if not matches_candidate_filters(j.role, summary, role_level, degree_track, grad_year):
                continue
        out.append({
            "job_id": str(j.id),
            "company": j.company,
            "role": j.role,
            "source_type": j.source_type,
            "source_group": "online" if is_online else "uploaded",
            "apply_target": j.apply_target,
            "required_skills": (j.parsed_jd_json or {}).get("required_skills", []),
        })
    return out
