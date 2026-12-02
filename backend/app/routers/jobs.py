import asyncio
import csv
import hashlib
import io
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
URL_SEARCH_RE = re.compile(r"https?://[^\s<>\"')]+")

INDIA_TERMS = {
    "india", "bengaluru", "bangalore", "hyderabad", "pune", "gurgaon", "gurugram",
    "delhi", "new delhi", "ncr", "noida", "mumbai", "chennai", "kolkata",
    "ahmedabad", "jaipur", "indore", "chandigarh", "kochi", "coimbatore",
}
INTL_TERMS = {
    "us government", "u.s.", "usa", "united states", "san francisco", "new york",
    "seattle", "austin", "boston", "washington, dc", "california", "uk",
    "united kingdom", "london", "germany", "berlin", "europe", "singapore",
    "dubai", "uae", "canada", "toronto", "australia", "japan", "palantir",
}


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


def _matches_strict_location(text: str, location_pref: str) -> bool:
    loc = (location_pref or "").strip().lower()
    if not loc or loc == "all":
        return True
    hay = (text or "").lower()
    mentions_india = any(k in hay for k in INDIA_TERMS)
    mentions_intl = any(k in hay for k in INTL_TERMS) or bool(re.search(r"\b(us|uk|eu)\b", hay))

    if "india" in loc:
        return mentions_india and not mentions_intl
    if "remote" in loc:
        return any(k in hay for k in ("remote", "work from home", "wfh", "anywhere"))
    return True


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
                plain_emails = EMAIL_SEARCH_RE.findall(line_str)
                plain_urls = URL_SEARCH_RE.findall(line_str)
                clean_uris = [u.replace("mailto:", "") for u in row_uris]
                for em in plain_emails:
                    if em not in clean_uris:
                        clean_uris.insert(0, em)
                for u in plain_urls:
                    if u not in clean_uris:
                        clean_uris.append(u)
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


def _fast_parse_structured_pdf_pages(pages: list[str]) -> list[PDFExtractedJob]:
    """Instantly parses table-style PDF rows containing '| Apply Target:' in < 0.1s with zero LLM latency."""
    extracted: list[PDFExtractedJob] = []
    seen_targets: set[str] = set()

    skip_headers = {
        "company",
        "startup name",
        "want iris to apply",
        "curated by iris",
        "tap apply on any role",
        "gurgaon & delhi jobs",
    }

    for page_text in pages:
        for raw_line in page_text.splitlines():
            if "| Apply Target:" not in raw_line:
                continue
            left_part, right_part = raw_line.split("| Apply Target:", 1)
            targets = [t.strip() for t in right_part.strip().split() if t.strip()]
            if not targets:
                continue

            email_target = next((t for t in targets if "@" in t and not t.startswith("http")), None)
            portal_targets = [
                t for t in targets
                if t.startswith(("http://", "https://")) and "irisjobs.live" not in t.lower()
            ]
            chosen_target = email_target or (portal_targets[-1] if portal_targets else targets[0])

            cleaned = re.sub(r"\bApply\s*[-→>]*\b", " ", left_part, flags=re.I)
            cleaned = re.sub(
                r"\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+20\d{2}\b",
                " ",
                cleaned,
                flags=re.I,
            )
            cleaned = re.sub(
                r"\b(?:Software engineering|Data & AI|Sales & marketing|Cloud, DevOps & security|Customer success & operations|Finance & accounting|Product & project management|Design|Consulting|HR & talent|Risk & compliance|Internships & freshers|Hardware & core engineering|Other roles)\b",
                " | ",
                cleaned,
                flags=re.I,
            )
            cleaned = re.sub(r"\s+", " ", cleaned).strip(" |-")

            if not cleaned or any(cleaned.lower().startswith(h) for h in skip_headers):
                continue

            parts = [p.strip(" |-") for p in cleaned.split("|") if p.strip(" |-")]
            if len(parts) >= 2:
                company_name, role_title = parts[0], parts[1]
            else:
                words = cleaned.split()
                if len(words) < 2:
                    continue
                company_name = words[0]
                role_title = " ".join(words[1:])

            dedup_sig = f"{company_name.lower()}|{role_title.lower()}|{chosen_target.lower()}"
            if dedup_sig in seen_targets:
                continue
            seen_targets.add(dedup_sig)

            extracted.append(
                PDFExtractedJob(
                    company=company_name[:120],
                    role=role_title[:160] or "Software / AI Role",
                    apply_target=chosen_target,
                    description_summary=cleaned[:400],
                )
            )
    return extracted


def _extract_jobs_from_single_page(page_text: str) -> list[PDFExtractedJob]:
    prompt = (
        "Extract ALL startup/company hiring or contact rows from this PDF page.\n"
        "- Extract `company`, `role`, `apply_target` (email or URL after `| Apply Target:`), "
        "`location`, `sector`, `required_skills`, and `description_summary`.\n\n"
        f"PAGE TEXT:\n{page_text[:6000]}"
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


def _resilient_parse_spreadsheet(filename: str, file_bytes: bytes) -> list[NormalizedJob]:
    """Parses .csv and .xlsx (including embedded cell hyperlinks) cleanly."""
    rows_data: list[tuple[list[str], str | None]] = []
    lower = filename.lower()

    if lower.endswith(".csv"):
        for enc in ("utf-8-sig", "utf-8", "latin-1"):
            try:
                text = file_bytes.decode(enc)
                reader = csv.reader(io.StringIO(text))
                for r in reader:
                    cleaned_row = [(c or "").strip() for c in r]
                    if any(cleaned_row):
                        rows_data.append((cleaned_row, None))
                break
            except Exception:
                continue
    else:
        try:
            import openpyxl
            wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
            for sheet in wb.worksheets:
                for row in sheet.iter_rows(values_only=False):
                    cleaned_row: list[str] = []
                    row_hyperlink: str | None = None
                    for cell in row:
                        val = str(cell.value).strip() if cell.value is not None else ""
                        cleaned_row.append(val)
                        if cell.hyperlink and cell.hyperlink.target:
                            hl = str(cell.hyperlink.target).strip().replace("mailto:", "")
                            if hl.startswith(("http://", "https://")) or "@" in hl:
                                row_hyperlink = hl
                    if any(cleaned_row):
                        rows_data.append((cleaned_row, row_hyperlink))
        except Exception:
            try:
                return ExcelJobAdapter(filename).parse(file_bytes)
            except Exception:
                return []

    if not rows_data:
        return []

    first_row = [h.lower() for h in rows_data[0][0]]
    has_header = any(
        k in " ".join(first_row)
        for k in ("company", "role", "title", "email", "link", "apply", "startup", "position", "organization")
    )
    data_rows = rows_data[1:] if has_header else rows_data

    def find_col(keywords: tuple[str, ...]) -> int | None:
        if not has_header:
            return None
        for idx, h in enumerate(first_row):
            if any(k in h for k in keywords):
                return idx
        return None

    c_idx = find_col(("company", "startup", "organization", "org", "firm", "name"))
    r_idx = find_col(("role", "position", "title", "profile", "job", "opening"))
    t_idx = find_col(("apply", "link", "url", "email", "mail", "contact", "portal", "form"))

    results: list[NormalizedJob] = []
    for row, cell_hyperlink in data_rows:
        joined = " | ".join(c for c in row if c)
        if not joined:
            continue

        email_m = EMAIL_SEARCH_RE.search(joined)
        url_m = URL_SEARCH_RE.search(joined)
        explicit_target = (
            row[t_idx].strip()
            if (t_idx is not None and t_idx < len(row) and row[t_idx].strip())
            else None
        )
        target = (
            explicit_target
            if explicit_target and ("@" in explicit_target or explicit_target.startswith("http"))
            else (
                cell_hyperlink
                or (email_m.group(0) if email_m else (url_m.group(0) if url_m else None))
            )
        )

        company = (
            row[c_idx].strip()
            if (c_idx is not None and c_idx < len(row) and row[c_idx].strip())
            else (row[0].strip() if row else "Unknown Company")
        )
        role = (
            row[r_idx].strip()
            if (r_idx is not None and r_idx < len(row) and row[r_idx].strip())
            else (
                row[1].strip()
                if len(row) > 1 and not row[1].startswith("http") and "@" not in row[1]
                else "Software / AI Role"
            )
        )

        if not company or company.lower() in {"company", "startup name", "organization"}:
            continue

        sig = f"{company.lower()}|{role.lower()}|{(target or joined[:120]).lower()}"
        jd_hash = hashlib.sha256(sig.encode("utf-8")).hexdigest()
        results.append(
            NormalizedJob(
                jd_hash=jd_hash,
                company=company[:120],
                role=role[:160],
                source_type="uploaded:excel",
                apply_target=target,
                raw_jd=joined[:2000],
            )
        )
    return results


async def _bulk_store_jobs(
    items: list[tuple[NormalizedJob, dict]],
    db: AsyncSession,
) -> list[dict]:
    """Stores hundreds of jobs in ONE database transaction instead of N separate commits."""
    if not items:
        return []

    hashes = [norm.jd_hash for norm, _ in items]
    existing_rows = (await db.execute(select(Job).where(Job.jd_hash.in_(hashes)))).scalars().all()
    existing_by_hash = {row.jd_hash: row for row in existing_rows}

    stored_out: list[dict] = []
    seen_in_batch: set[str] = set()

    for norm, pre_parsed in items:
        if norm.jd_hash in seen_in_batch:
            continue
        seen_in_batch.add(norm.jd_hash)

        existing = existing_by_hash.get(norm.jd_hash)
        if existing:
            if norm.apply_target and existing.apply_target != norm.apply_target:
                existing.apply_target = norm.apply_target
            stored_out.append({
                "job_id": str(existing.id),
                "company": existing.company,
                "role": existing.role,
                "source_type": existing.source_type,
                "apply_target": existing.apply_target,
                "status": "deduplicated_from_db",
                "parsed_jd": existing.parsed_jd_json,
            })
        else:
            new_job = Job(
                jd_hash=norm.jd_hash,
                company=norm.company,
                role=norm.role,
                source_type=norm.source_type,
                apply_target=norm.apply_target,
                parsed_jd_json=pre_parsed,
            )
            db.add(new_job)
            stored_out.append({
                "job_id": str(new_job.id),
                "company": new_job.company,
                "role": new_job.role,
                "source_type": new_job.source_type,
                "apply_target": new_job.apply_target,
                "status": "bulk_extracted",
                "parsed_jd": pre_parsed,
            })

    await db.commit()
    return stored_out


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
    batch_items = []
    for job_data in normalized_jobs[:60]:
        hay = f"{job_data.company} {job_data.role} {job_data.raw_jd}"
        if not _matches_strict_location(hay, req.location):
            continue
        quick_parsed = {
            "company": job_data.company,
            "role": job_data.role,
            "location": req.location,
            "required_skills": [s for s in profile.top_skills if s.lower() in job_data.raw_jd.lower()][:5] or profile.top_skills[:4],
            "summary": job_data.raw_jd[:600],
        }
        batch_items.append((job_data, quick_parsed))
    stored = await _bulk_store_jobs(batch_items, db)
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
    role_level: str = Query("all"),
    degree_track: str = Query("all"),
    grad_year: str = Query(""),
    custom_keywords: str = Query(""),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Bulletproof extractor for PDF, Excel (.xlsx), and CSV hiring files."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")
    lower_name = file.filename.lower()
    if lower_name.endswith(".xls"):
        raise HTTPException(
            status_code=400,
            detail="Legacy .xls format is not supported. Save the file as .xlsx or .csv and upload again.",
        )
    if not lower_name.endswith((".pdf", ".xlsx", ".csv")):
        raise HTTPException(status_code=400, detail="Only .pdf, .xlsx, or .csv files are supported.")

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(file_bytes) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File exceeds 15 MB limit. Split into smaller sheets.")

    kws = [k.strip().lower() for k in custom_keywords.split(",") if k.strip()]

    if lower_name.endswith(".pdf"):
        pages = await asyncio.to_thread(_extract_pdf_pages_with_links, file_bytes)
        if not pages:
            raise HTTPException(
                status_code=400,
                detail="No readable text found in PDF (it may be a scanned image PDF).",
            )

        extracted_items = _fast_parse_structured_pdf_pages(pages)
        if len(extracted_items) < 2:
            sem = asyncio.Semaphore(4)

            async def bounded_extract(p: str):
                async with sem:
                    return await asyncio.to_thread(_extract_jobs_from_single_page, p)

            try:
                page_batches = await asyncio.wait_for(
                    asyncio.gather(*(bounded_extract(p) for p in pages[:8])),
                    timeout=18.0,
                )
                extracted_items = [item for batch in page_batches for item in batch]
            except Exception:
                extracted_items = []

        # Deterministic regex rescue if LLM returned 0 rows or timed out
        if not extracted_items:
            full_text = "\n".join(pages)
            for idx, line in enumerate(full_text.splitlines()):
                em = EMAIL_SEARCH_RE.search(line)
                um = URL_SEARCH_RE.search(line)
                target = em.group(0) if em else (um.group(0) if um else None)
                if target:
                    label = re.sub(r"https?://\S+|\S+@\S+", "", line).strip(" |-:")
                    company_guess = label[:60] if label else f"Lead #{idx + 1}"
                    extracted_items.append(
                        PDFExtractedJob(
                            company=company_guess,
                            role="Software / AI Role",
                            apply_target=target,
                            description_summary=line[:300],
                        )
                    )

        adapter = RawTextJobAdapter()
        batch_items: list[tuple[NormalizedJob, dict]] = []
        for item in extracted_items:
            if not item.company or item.company.strip().lower() in {
                "startup name",
                "company",
                "get startup bundle for more",
            }:
                continue

            combined_text = (
                f"{item.company} {item.role} {item.sector or ''} {item.description_summary} "
                f"{' '.join(item.required_skills)}"
            ).lower()
            if kws and not any(k in combined_text for k in kws):
                continue

            if role_level not in ("all", "experienced") and not matches_candidate_filters(
                item.role,
                f"{item.sector or ''} {item.description_summary}",
                role_level,
                degree_track,
                "",
            ):
                continue

            rich_jd = (
                f"Company: {item.company} | Role: {item.role} | "
                f"Sector: {item.sector or 'N/A'} | Location: {item.location or 'N/A'}\n"
                f"{item.description_summary}"
            )
            normalized = adapter.parse({
                "company": item.company.strip(),
                "role": (item.role or "Software / AI Intern & Outreach").strip(),
                "apply_target": item.apply_target,
                "raw_jd": rich_jd,
            })[0]
            normalized.source_type = "uploaded:pdf"
            pre_parsed = {
                "company": item.company,
                "role": item.role,
                "location": item.location,
                "compensation": item.compensation,
                "sector": item.sector,
                "required_skills": item.required_skills,
                "summary": item.description_summary,
            }
            batch_items.append((normalized, pre_parsed))

        results = await _bulk_store_jobs(batch_items, db)
        return {"total_processed": len(results), "jobs": results}

    parsed_rows = await asyncio.to_thread(_resilient_parse_spreadsheet, file.filename, file_bytes)
    if not parsed_rows:
        raise HTTPException(
            status_code=400,
            detail="Could not find any company/role rows in this spreadsheet. Check that it is not empty or password-protected.",
        )

    batch_items = []
    for j in parsed_rows:
        combined_excel = f"{j.company} {j.role} {j.raw_jd}".lower()
        if kws and not any(k in combined_excel for k in kws):
            continue
        if role_level not in ("all", "experienced") and not matches_candidate_filters(
            j.role, j.raw_jd, role_level, degree_track, ""
        ):
            continue
        j.source_type = "uploaded:excel"
        batch_items.append(
            (j, {"company": j.company, "role": j.role, "summary": j.raw_jd[:500], "required_skills": []})
        )

    results = await _bulk_store_jobs(batch_items, db)
    return {"total_processed": len(results), "jobs": results}


@router.get("/")
async def list_jobs(
    limit: int = 1000,
    role_level: str = Query("all"),
    degree_track: str = Query("all"),
    grad_year: str = Query(""),
    source_group: str = Query("all"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Job).order_by(Job.created_at.desc()).limit(max(limit, 1000))
    jobs = (await db.execute(stmt)).scalars().all()
    out = []
    for j in jobs:
        src = (j.source_type or "").lower()
        is_online = src.startswith("online:")
        if source_group == "online" and not is_online:
            continue
        if source_group == "uploaded" and is_online:
            continue
        parsed_json = j.parsed_jd_json or {}
        summary = parsed_json.get("summary", "")
        if is_online:
            if not matches_candidate_filters(j.role, summary, role_level, degree_track, grad_year):
                continue
        out.append({
            "job_id": str(j.id),
            "company": j.company,
            "role": j.role,
            "location": parsed_json.get("location", ""),
            "summary": summary,
            "source_type": j.source_type,
            "source_group": "online" if is_online else "uploaded",
            "apply_target": j.apply_target,
            "required_skills": parsed_json.get("required_skills", []),
        })
    return out