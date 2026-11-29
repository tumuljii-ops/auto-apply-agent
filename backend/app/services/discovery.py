import asyncio
import json
import re
from urllib.parse import quote_plus

import httpx
from bs4 import BeautifulSoup
from google.genai import types
from pydantic import BaseModel

from app.schemas.job import NormalizedJob
from app.services.ingestion import RawTextJobAdapter
from app.services.jd_parser import FALLBACK_MODELS, genai_client

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

SENIOR_BLOCKLIST = re.compile(
    r"\b(senior|sr\.?|staff|principal|lead|manager|director|head of|vp|architect|iii|iv|5\+ years|4\+ years|3\+ years)\b",
    re.IGNORECASE,
)
INTERN_ALLOWLIST = re.compile(
    r"\b(intern|internship|trainee|apprentice|student|summer 202[67]|winter 202[67])\b",
    re.IGNORECASE,
)
FRESHER_ALLOWLIST = re.compile(
    r"\b(fresher|entry[- ]?level|new grad|graduate|junior|jr\.?|associate|sde[- ]?1|sde[- ]?i|software engineer i|0-1 year|0-2 year)\b",
    re.IGNORECASE,
)

PUBLIC_ASHBY_ORGS = ["notion", "linear", "ramp", "ashby", "vanta", "replit", "perplexity", "elevenlabs", "cursor", "decagon", "langchain", "supabase"]
PUBLIC_GREENHOUSE_ORGS = ["stripe", "cloudflare", "databricks", "scaleai", "figma", "discord", "anthropic", "openai", "razorpay", "postman"]
PUBLIC_LEVER_ORGS = ["mistral", "cohere", "palantir", "plaid", "zoox"]


class UserSearchProfile(BaseModel):
    primary_roles: list[str]
    top_skills: list[str]
    search_queries: list[str]


def matches_role_level(title: str, description: str, role_level: str) -> bool:
    level = (role_level or "all").strip().lower()
    if level in {"all", ""}:
        return True
    combined = f"{title} {description[:500]}"
    if level == "internship":
        if SENIOR_BLOCKLIST.search(title):
            return False
        return bool(INTERN_ALLOWLIST.search(combined))
    if level == "fresher":
        if SENIOR_BLOCKLIST.search(title) or INTERN_ALLOWLIST.search(title):
            return False
        if FRESHER_ALLOWLIST.search(combined):
            return True
        return not bool(SENIOR_BLOCKLIST.search(combined))
    return True


def build_user_search_profile(
    resume_chunks: list[str],
    role_level: str = "internship",
    custom_query: str | None = None,
    location: str = "India",
) -> UserSearchProfile:
    resume_sample = "\n".join(resume_chunks[:10])[:6000]
    level_label = {
        "internship": "Software / AI Internships (undergraduate student)",
        "fresher": "Fresher / Entry-Level / New Grad / SDE-1 roles (0-1 years experience)",
        "all": "Software, AI, and Backend roles",
    }.get(role_level.lower(), "Internships and Entry-Level roles")

    prompt = (
        "Analyze this candidate's resume and generate targeted job search queries.\n"
        f"Target Track: {level_label}\n"
        f"Target Location: {location}\n"
        f"Optional User Keyword Override: {custom_query or 'None'}\n\n"
        "Return `primary_roles`, `top_skills` (top 6), and `search_queries` (3 concise queries).\n\n"
        f"RESUME EXCERPTS:\n{resume_sample}"
    )

    models = FALLBACK_MODELS or ["gemini-2.5-flash", "gemini-2.0-flash"]
    for model_name in models:
        try:
            resp = genai_client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=UserSearchProfile,
                    temperature=0.2,
                ),
            )
            parsed = resp.parsed or UserSearchProfile.model_validate_json(resp.text)
            if custom_query and custom_query.strip():
                suffix = "Intern" if role_level == "internship" else ("Fresher" if role_level == "fresher" else "")
                parsed.search_queries.insert(0, f"{custom_query.strip()} {suffix}".strip())
            return parsed
        except Exception:
            continue

    base_kw = (custom_query or "Software AI Engineer").strip()
    suffix = "Intern" if role_level == "internship" else ("Fresher" if role_level == "fresher" else "")
    return UserSearchProfile(
        primary_roles=[f"{base_kw} {suffix}".strip()],
        top_skills=["Python", "FastAPI", "React", "SQL"],
        search_queries=[f"{base_kw} {suffix} {location}".strip()],
    )


async def _fetch_carrerlift_jobs(client: httpx.AsyncClient, queries: list[str], location: str, role_level: str) -> list[dict]:
    results = []
    mcp_url = "https://www.carrerlift.in/api/mcp"
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": USER_AGENT}
    job_type = "internship" if role_level == "internship" else ("fresher" if role_level == "fresher" else "")

    for q in queries[:2]:
        payload = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {
                "name": "search_jobs",
                "arguments": {"keyword": q, "city": location if location.lower() != "india" else "", "job_type": job_type},
            },
        }
        try:
            resp = await client.post(mcp_url, json=payload, headers=headers, timeout=10.0)
            if resp.status_code != 200:
                continue
            text = resp.text
            data_obj = None
            for line in text.splitlines():
                if line.startswith("data:"):
                    data_obj = json.loads(line[5:].strip())
                    break
            if data_obj is None and text.strip().startswith("{"):
                data_obj = json.loads(text)

            for block in (data_obj or {}).get("result", {}).get("content", []):
                raw_txt = block.get("text", "")
                if not raw_txt:
                    continue
                try:
                    parsed_items = json.loads(raw_txt)
                    items = parsed_items if isinstance(parsed_items, list) else parsed_items.get("jobs", [])
                    for it in items[:15]:
                        title = str(it.get("title") or it.get("role") or "")
                        company = str(it.get("company") or "Startup")
                        desc = str(it.get("description") or it.get("summary") or title)
                        url = str(it.get("apply_url") or it.get("url") or "https://www.carrerlift.in")
                        if title and matches_role_level(title, desc, role_level):
                            results.append({"company": company, "role": title, "apply_target": url, "raw_jd": f"Company: {company}\nRole: {title}\nSource: Carrerlift\n{desc}"})
                except Exception:
                    continue
        except Exception:
            continue
    return results


async def _fetch_linkedin_guest_jobs(client: httpx.AsyncClient, queries: list[str], location: str, role_level: str) -> list[dict]:
    results = []
    search_url = "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search"
    headers = {"User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.9"}

    for q in queries[:2]:
        params = {"keywords": q, "location": location or "India", "f_TPR": "r604800", "start": 0}
        if role_level == "internship":
            params["f_JT"] = "I"
            params["f_E"] = "1"
        elif role_level == "fresher":
            params["f_E"] = "2"

        try:
            resp = await client.get(search_url, params=params, headers=headers, timeout=10.0)
            if resp.status_code != 200:
                continue
            soup = BeautifulSoup(resp.text, "html.parser")
            for card in soup.select("li"):
                title_el = card.select_one("[class*=_title]")
                comp_el = card.select_one("[class*=_subtitle]")
                loc_el = card.select_one("[class*=_location]")
                link_el = card.select_one("a[class*=_full-link]") or card.select_one("a[href]")
                if not title_el or not comp_el:
                    continue
                title = title_el.get_text(strip=True)
                company = comp_el.get_text(strip=True)
                loc = loc_el.get_text(strip=True) if loc_el else location
                href = (link_el.get("href") or "").split("?")[0] if link_el else ""
                if not matches_role_level(title, loc, role_level):
                    continue
                results.append({
                    "company": company,
                    "role": title,
                    "apply_target": href or None,
                    "raw_jd": f"Company: {company} | Role: {title} | Location: {loc} | Source: LinkedIn\nPublic LinkedIn posting for {title} at {company} ({loc}).",
                })
            await asyncio.sleep(1.0)
        except Exception:
            continue
    return results


async def _fetch_ats_boards(client: httpx.AsyncClient, top_skills: list[str], role_level: str) -> list[dict]:
    results = []
    skill_tokens = {s.lower() for s in top_skills} | {"software", "engineer", "ai", "ml", "backend", "full", "data", "python", "react"}

    async def poll_ashby(org: str):
        slug = org.strip().lower()
        try:
            r = await client.get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}", timeout=8.0)
            if r.status_code != 200:
                return
            for job in r.json().get("jobs", []):
                title = job.get("title", "")
                desc = job.get("descriptionPlain", "")[:1500]
                loc = job.get("location", "")
                apply_url = job.get("applyUrl") or job.get("jobUrl")
                if matches_role_level(title, desc, role_level) and any(tok in f"{title} {desc[:400]}".lower() for tok in skill_tokens):
                    results.append({"company": slug.capitalize(), "role": title, "apply_target": apply_url, "raw_jd": f"Company: {slug.capitalize()} | Role: {title} | Location: {loc}\n{desc}"})
        except Exception:
            pass

    async def poll_greenhouse(org: str):
        slug = org.strip().lower()
        try:
            r = await client.get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true", timeout=8.0)
            if r.status_code != 200:
                return
            for job in r.json().get("jobs", []):
                title = job.get("title", "")
                loc = (job.get("location") or {}).get("name", "")
                apply_url = job.get("absolute_url")
                if matches_role_level(title, loc, role_level) and any(tok in title.lower() for tok in skill_tokens):
                    results.append({"company": slug.capitalize(), "role": title, "apply_target": apply_url, "raw_jd": f"Company: {slug.capitalize()} | Role: {title} | Location: {loc}"})
        except Exception:
            pass

    async def poll_lever(org: str):
        slug = org.strip().lower()
        try:
            r = await client.get(f"https://api.lever.co/v0/postings/{slug}?mode=json", timeout=8.0)
            if r.status_code != 200:
                return
            for job in r.json():
                title = job.get("text", "")
                loc = (job.get("categories") or {}).get("location", "")
                desc = job.get("descriptionPlain", "")[:1200]
                apply_url = job.get("applyUrl") or job.get("hostedUrl")
                if matches_role_level(title, desc, role_level) and any(tok in f"{title} {desc[:400]}".lower() for tok in skill_tokens):
                    results.append({"company": slug.capitalize(), "role": title, "apply_target": apply_url, "raw_jd": f"Company: {slug.capitalize()} | Role: {title} | Location: {loc}\n{desc}"})
        except Exception:
            pass

    await asyncio.gather(*(poll_ashby(o) for o in PUBLIC_ASHBY_ORGS), *(poll_greenhouse(o) for o in PUBLIC_GREENHOUSE_ORGS), *(poll_lever(o) for o in PUBLIC_LEVER_ORGS))
    return results


async def _fetch_remote_boards(client: httpx.AsyncClient, top_skills: list[str], role_level: str) -> list[dict]:
    results = []
    skill_tokens = {s.lower() for s in top_skills} | {"software", "engineer", "ai", "ml", "backend", "developer", "python", "react"}

    async def poll_remotive():
        try:
            r = await client.get("https://remotive.com/api/remote-jobs?category=software-dev&limit=40", timeout=8.0)
            if r.status_code != 200:
                return
            for job in r.json().get("jobs", []):
                title = job.get("title", "")
                company = job.get("company_name", "Startup")
                url = job.get("url")
                desc = BeautifulSoup(job.get("description", "")[:1500], "html.parser").get_text(" ", strip=True)
                if matches_role_level(title, desc, role_level) and any(tok in f"{title} {desc[:300]}".lower() for tok in skill_tokens):
                    results.append({"company": company, "role": title, "apply_target": url, "raw_jd": f"Company: {company} | Role: {title} | Source: Remotive\n{desc}"})
        except Exception:
            pass

    async def poll_arbeitnow():
        try:
            r = await client.get("https://www.arbeitnow.com/api/job-board-api", timeout=8.0)
            if r.status_code != 200:
                return
            for job in r.json().get("data", [])[:50]:
                title = job.get("title", "")
                company = job.get("company_name", "Startup")
                url = job.get("url")
                desc = BeautifulSoup(job.get("description", "")[:1500], "html.parser").get_text(" ", strip=True)
                if matches_role_level(title, desc, role_level) and any(tok in f"{title} {desc[:300]}".lower() for tok in skill_tokens):
                    results.append({"company": company, "role": title, "apply_target": url, "raw_jd": f"Company: {company} | Role: {title} | Source: Arbeitnow\n{desc}"})
        except Exception:
            pass

    await asyncio.gather(poll_remotive(), poll_arbeitnow())
    return results


async def _fetch_web_search_jobs(client: httpx.AsyncClient, queries: list[str], role_level: str) -> list[dict]:
    results = []
    for q in queries[:2]:
        dork = f"{q} (site:wellfound.com/jobs OR site:jobs.ashbyhq.com OR site:boards.greenhouse.io OR site:internshala.com OR site:unstop.com)"
        try:
            resp = await client.get(f"https://html.duckduckgo.com/html/?q={quote_plus(dork)}", headers={"User-Agent": USER_AGENT}, timeout=10.0)
            if resp.status_code == 200:
                soup = BeautifulSoup(resp.text, "html.parser")
                for res in soup.select(".result")[:10]:
                    a = res.select_one(".result__a")
                    snip = res.select_one(".result__snippet")
                    if not a:
                        continue
                    title = a.get_text(strip=True)
                    link = a.get("href", "")
                    snippet = snip.get_text(strip=True) if snip else ""
                    if matches_role_level(title, snippet, role_level):
                        results.append({
                            "company": title.split("-")[-1].strip()[:60] or "Startup",
                            "role": title.split("-")[0].strip()[:80],
                            "apply_target": link,
                            "raw_jd": f"{title}\n{snippet}\nApply URL: {link}",
                        })
        except Exception:
            continue
    return results


async def discover_jobs_for_user(
    resume_chunks: list[str],
    role_level: str = "internship",
    custom_query: str | None = None,
    location: str = "India",
) -> tuple[UserSearchProfile, list[NormalizedJob]]:
    profile = await asyncio.to_thread(build_user_search_profile, resume_chunks, role_level, custom_query, location)
    async with httpx.AsyncClient(follow_redirects=True) as client:
        batches = await asyncio.gather(
            _fetch_carrerlift_jobs(client, profile.search_queries, location, role_level),
            _fetch_linkedin_guest_jobs(client, profile.search_queries, location, role_level),
            _fetch_ats_boards(client, profile.top_skills, role_level),
            _fetch_remote_boards(client, profile.top_skills, role_level),
            _fetch_web_search_jobs(client, profile.search_queries, role_level),
        )
    adapter = RawTextJobAdapter()
    seen_hashes: set[str] = set()
    normalized_list: list[NormalizedJob] = []
    for batch in batches:
        for raw_item in batch:
            norm = adapter.parse(raw_item)[0]
            if norm.jd_hash not in seen_hashes:
                seen_hashes.add(norm.jd_hash)
                normalized_list.append(norm)
    return profile, normalized_list
