import asyncio
import re
from google.genai import types
from pydantic import BaseModel
from app.services.jd_parser import FALLBACK_MODELS, genai_client


class CandidateProfile(BaseModel):
    full_name: str = ""
    email: str = ""
    phone: str = ""
    linkedin_url: str = ""
    github_url: str = ""
    portfolio_url: str = ""
    college: str = ""
    graduation_year: str = ""


def extract_candidate_profile(resume_chunks: list[str], fallback_email: str = "") -> CandidateProfile:
    full_text = "\n".join(resume_chunks)[:8000]
    prompt = (
        "Extract the candidate's personal & contact details from the resume text below. "
        "Leave any missing field as an empty string.\n\n"
        f"RESUME TEXT:\n{full_text}"
    )
    models = FALLBACK_MODELS or ["gemini-2.5-flash", "gemini-2.0-flash"]
    for model_name in models:
        try:
            resp = genai_client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=CandidateProfile,
                    temperature=0.0,
                ),
            )
            profile = resp.parsed or CandidateProfile.model_validate_json(resp.text)
            if not profile.email and fallback_email:
                profile.email = fallback_email
            return profile
        except Exception:
            continue

    email_match = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", full_text)
    phone_match = re.search(r"(?:\+?91[-\s]?)?[6-9]\d{9}", full_text)
    li_match = re.search(r"https?://(?:www\.)?linkedin\.com/in/[A-Za-z0-9_-]+/?", full_text)
    gh_match = re.search(r"https?://(?:www\.)?github\.com/[A-Za-z0-9_-]+/?", full_text)
    return CandidateProfile(
        email=email_match.group(0) if email_match else fallback_email,
        phone=phone_match.group(0) if phone_match else "",
        linkedin_url=li_match.group(0) if li_match else "",
        github_url=gh_match.group(0) if gh_match else "",
    )


def _sync_browser_autofill(apply_url: str, profile: CandidateProfile, cover_note: str) -> None:
    from playwright.sync_api import sync_playwright

    pw = sync_playwright().start()
    browser = pw.chromium.launch(headless=False)
    context = browser.new_context(viewport={"width": 1280, "height": 850})
    page = context.new_page()
    page.goto(apply_url, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(2000)

    for btn_text in ["Apply for this job", "Apply Now", "Apply"]:
        btn = page.get_by_role("button", name=re.compile(btn_text, re.I)).first
        if btn.count() > 0:
            try:
                btn.click(timeout=3000)
                page.wait_for_timeout(1500)
                break
            except Exception:
                pass
        lnk = page.get_by_role("link", name=re.compile(btn_text, re.I)).first
        if lnk.count() > 0:
            try:
                lnk.click(timeout=3000)
                page.wait_for_timeout(1500)
                break
            except Exception:
                pass

    field_rules = [
        ("input[name*='name' i], input[id*='name' i], input[placeholder*='name' i]", profile.full_name),
        ("input[type='email'], input[name*='email' i], input[id*='email' i]", profile.email),
        ("input[type='tel'], input[name*='phone' i], input[id*='phone' i]", profile.phone),
        ("input[name*='linkedin' i], input[id*='linkedin' i], input[placeholder*='linkedin' i]", profile.linkedin_url),
        ("input[name*='github' i], input[id*='github' i], input[placeholder*='github' i]", profile.github_url),
        ("input[name*='college' i], input[name*='university' i], input[name*='school' i]", profile.college),
        ("textarea", cover_note),
    ]
    for selector, value in field_rules:
        if not value:
            continue
        loc = page.locator(selector).first
        try:
            if loc.count() > 0 and loc.is_visible():
                loc.fill(value, timeout=2000)
        except Exception:
            continue


async def launch_playwright_autofill(apply_url: str, profile: CandidateProfile, cover_note: str) -> dict:
    try:
        import playwright  # noqa: F401
    except ImportError:
        return {"launched": False, "reason": "Opening portal link directly in your browser tab."}

    asyncio.create_task(asyncio.to_thread(_sync_browser_autofill, apply_url, profile, cover_note))
    return {
        "launched": True,
        "message": "Chromium opened & auto-filled from your resume! Review fields and click Submit.",
    }
