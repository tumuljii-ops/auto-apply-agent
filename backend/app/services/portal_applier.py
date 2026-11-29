import json
import os
import re
import subprocess
import sys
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


def _run_standalone_browser(apply_url: str, profile: dict, cover_note: str) -> None:
    """Runs Playwright in an isolated child process with zero asyncio loop conflicts."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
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
            ("input[name*='name' i], input[id*='name' i], input[placeholder*='name' i]", profile.get("full_name", "")),
            ("input[type='email'], input[name*='email' i], input[id*='email' i]", profile.get("email", "")),
            ("input[type='tel'], input[name*='phone' i], input[id*='phone' i]", profile.get("phone", "")),
            ("input[name*='linkedin' i], input[id*='linkedin' i], input[placeholder*='linkedin' i]", profile.get("linkedin_url", "")),
            ("input[name*='github' i], input[id*='github' i], input[placeholder*='github' i]", profile.get("github_url", "")),
            ("input[name*='college' i], input[name*='university' i], input[name*='school' i]", profile.get("college", "")),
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

        # Keep browser open until you finish reviewing and close the window
        try:
            page.wait_for_event("close", timeout=0)
        except Exception:
            pass


async def launch_playwright_autofill(apply_url: str, profile: CandidateProfile, cover_note: str) -> dict:
    try:
        import playwright  # noqa: F401
    except ImportError:
        return {"launched": False, "reason": "Playwright not installed — opening link directly in browser tab."}

    payload = json.dumps({
        "apply_url": apply_url,
        "profile": profile.model_dump(),
        "cover_note": cover_note,
    })
    backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    subprocess.Popen(
        [sys.executable, "-m", "app.services.portal_applier", payload],
        cwd=backend_dir,
    )
    return {
        "launched": True,
        "message": "Chromium opened & pre-filled from your resume! Review fields and click Submit.",
    }


if __name__ == "__main__":
    if len(sys.argv) > 1:
        data = json.loads(sys.argv[1])
        _run_standalone_browser(data["apply_url"], data["profile"], data["cover_note"])
