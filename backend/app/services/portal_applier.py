import json
import os
import re
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path
from google.genai import types
from pydantic import BaseModel

from app.services.jd_parser import FALLBACK_MODELS, genai_client

DEFAULT_GITHUB = "https://github.com/tumuljii-ops"

STEALTH_INIT_JS = """
Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
window.chrome = window.chrome || { runtime: {} };
"""


class CandidateProfile(BaseModel):
    full_name: str = ""
    email: str = ""
    phone: str = ""
    linkedin_url: str = ""
    github_url: str = DEFAULT_GITHUB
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
            if not profile.github_url:
                profile.github_url = DEFAULT_GITHUB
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
        github_url=gh_match.group(0) if gh_match else DEFAULT_GITHUB,
    )


def _inject_copilot_hud(page, filled_count: int, resume_attached: bool, cover_note: str) -> None:
    """Renders a sleek floating Auto-Apply AI helper pill in the bottom-right corner."""
    try:
        status_text = (
            f"Pre-filled {filled_count} field(s)"
            if filled_count > 0
            else "Ready — click Apply or paste pitch"
        )
        if resume_attached:
            status_text += " • Resume.pdf ✓"

        page.evaluate(
            """([statusText, pitch]) => {
                if (!document.body || document.getElementById('aa-copilot-hud')) return;
                const hud = document.createElement('div');
                hud.id = 'aa-copilot-hud';
                hud.style.cssText = `
                    position: fixed; bottom: 20px; right: 20px; z-index: 2147483647;
                    background: #0f172a; color: #f8fafc; padding: 12px 16px;
                    border-radius: 14px; box-shadow: 0 10px 25px rgba(0,0,0,0.28);
                    font-family: system-ui, -apple-system, sans-serif; font-size: 12px;
                    display: flex; align-items: center; gap: 10px; border: 1px solid #334155;
                `;
                hud.innerHTML = `
                    <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#10b981;"></span>
                    <div>
                        <div style="font-weight:600;color:#fff;">Auto-Apply AI</div>
                        <div style="color:#94a3b8;font-size:11px;">${statusText}</div>
                    </div>
                    <button id="aa-copy-pitch" style="
                        background:#0d9488;color:#fff;border:none;border-radius:8px;
                        padding:6px 10px;font-size:11px;font-weight:600;cursor:pointer;margin-left:6px;
                    ">Copy Pitch</button>
                `;
                document.body.appendChild(hud);
                document.getElementById('aa-copy-pitch').onclick = () => {
                    navigator.clipboard.writeText(pitch);
                    const btn = document.getElementById('aa-copy-pitch');
                    btn.innerText = 'Copied ✓';
                    setTimeout(() => btn.innerText = 'Copy Pitch', 2000);
                };
            }""",
            [status_text, cover_note],
        )
    except Exception:
        pass


def _fill_google_form(page, profile: dict, cover_note: str) -> int:
    filled = 0
    items = page.locator("div[role='listitem']")
    count = items.count()

    question_map = [
        (re.compile(r"\b(full\s*name|your\s*name|candidate\s*name|^name)\b", re.I), profile.get("full_name", "")),
        (re.compile(r"\b(e-?mail|email\s*address)\b", re.I), profile.get("email", "")),
        (re.compile(r"\b(phone|mobile|whatsapp|contact\s*no|contact\s*number)\b", re.I), profile.get("phone", "")),
        (re.compile(r"\b(github|git\s*hub|code\s*profile|repo)\b", re.I), profile.get("github_url") or DEFAULT_GITHUB),
        (re.compile(r"\b(linkedin|linked\s*in)\b", re.I), profile.get("linkedin_url", "")),
        (re.compile(r"\b(portfolio|website|personal\s*site)\b", re.I), profile.get("portfolio_url") or profile.get("github_url") or DEFAULT_GITHUB),
        (re.compile(r"\b(college|university|institute|institution|school)\b", re.I), profile.get("college", "")),
        (re.compile(r"\b(graduation|passing\s*year|batch|grad\s*year)\b", re.I), profile.get("graduation_year", "")),
        (re.compile(r"\b(why|cover|pitch|about\s*yourself|project|experience|note|anything\s*else)\b", re.I), cover_note),
    ]

    for i in range(count):
        block = items.nth(i)
        try:
            label_text = block.inner_text(timeout=700)[:300]
        except Exception:
            continue

        matched_val = ""
        for pattern, val in question_map:
            if val and pattern.search(label_text):
                matched_val = val
                break
        if not matched_val:
            continue

        text_input = block.locator("input[type='text'], input[type='email'], input[type='url'], input[type='tel'], textarea").first
        try:
            if text_input.count() > 0 and text_input.is_visible():
                current_val = text_input.input_value(timeout=400).strip()
                if not current_val:
                    text_input.fill(matched_val, timeout=1200)
                    filled += 1
        except Exception:
            continue

    return filled


def _attach_resume_if_present(page, resume_path: str) -> bool:
    if not resume_path or not os.path.exists(resume_path):
        return False
    file_inputs = page.locator("input[type='file']")
    count = file_inputs.count()
    for i in range(count):
        try:
            file_inputs.nth(i).set_input_files(resume_path, timeout=2500)
            return True
        except Exception:
            continue
    return False


def _autofill_page(page, profile: dict, cover_note: str, resume_path: str) -> None:
    """Fills fields, attaches Resume.pdf, injects the floating HUD pill, and scrolls cleanly."""
    try:
        page.wait_for_timeout(1000)
        filled_count = 0
        if "docs.google.com/forms" in page.url.lower():
            filled_count = _fill_google_form(page, profile, cover_note)
        else:
            field_rules = [
                ("input[name*='name' i], input[id*='name' i], input[placeholder*='name' i]", profile.get("full_name", "")),
                ("input[type='email'], input[name*='email' i], input[id*='email' i]", profile.get("email", "")),
                ("input[type='tel'], input[name*='phone' i], input[id*='phone' i]", profile.get("phone", "")),
                ("input[name*='linkedin' i], input[id*='linkedin' i], input[placeholder*='linkedin' i]", profile.get("linkedin_url", "")),
                ("input[name*='github' i], input[id*='github' i], input[placeholder*='github' i]", profile.get("github_url") or DEFAULT_GITHUB),
                ("input[name*='college' i], input[name*='university' i], input[name*='school' i]", profile.get("college", "")),
                ("textarea", cover_note),
            ]
            for selector, value in field_rules:
                if not value:
                    continue
                loc = page.locator(selector).first
                try:
                    if loc.count() > 0 and loc.is_visible():
                        current_val = loc.input_value(timeout=400).strip()
                        if not current_val:
                            loc.fill(value, timeout=1500)
                            filled_count += 1
                except Exception:
                    continue

        attached = _attach_resume_if_present(page, resume_path)
        _inject_copilot_hud(page, filled_count, attached, cover_note)

        if filled_count > 0 or attached:
            submit_btn = page.locator(
                "div[role='button']:has-text('Submit'), div[role='button']:has-text('Next'), button[type='submit']"
            ).first
            if submit_btn.count() > 0 and submit_btn.is_visible():
                submit_btn.scroll_into_view_if_needed(timeout=1500)
    except Exception:
        pass


def _is_waf_blocked(page) -> bool:
    try:
        body = page.inner_text("body", timeout=1500).lower()
        return any(
            phrase in body
            for phrase in [
                "access is temporarily restricted",
                "detected unusual activity",
                "use of developer or inspection tools",
                "verify you are human",
            ]
        )
    except Exception:
        return False


def _navigate_and_fill(context, page, apply_url: str, profile: dict, cover_note: str, resume_path: str) -> None:
    try:
        context.add_init_script(STEALTH_INIT_JS)
    except Exception:
        pass

    def on_new_page(new_p):
        try:
            new_p.wait_for_load_state("domcontentloaded", timeout=12000)
            if "accounts.google.com/gsi" in new_p.url:
                new_p.close()
                return
            _autofill_page(new_p, profile, cover_note, resume_path)
        except Exception:
            pass

    context.on("page", on_new_page)
    page.goto(apply_url, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(1200)

    if "linkedin.com" in page.url.lower():
        dismiss_btn = page.locator("button[aria-label='Dismiss'], button.modal__dismiss").first
        try:
            if dismiss_btn.count() > 0 and dismiss_btn.is_visible():
                dismiss_btn.click(timeout=1200)
                page.wait_for_timeout(500)
        except Exception:
            pass

    for btn_text in ["Apply for this job", "Apply Now", "Apply"]:
        btn = page.get_by_role("button", name=re.compile(btn_text, re.I)).first
        if btn.count() > 0 and btn.is_visible():
            try:
                btn.click(timeout=2000)
                page.wait_for_timeout(1200)
                break
            except Exception:
                pass
        lnk = page.get_by_role("link", name=re.compile(btn_text, re.I)).first
        if lnk.count() > 0 and lnk.is_visible():
            href = (lnk.get_attribute("href") or "").strip()
            if href and not href.startswith(("#", "javascript:")):
                try:
                    lnk.click(timeout=2000)
                    page.wait_for_timeout(1200)
                    break
                except Exception:
                    pass

    _autofill_page(page, profile, cover_note, resume_path)


def _run_standalone_browser(apply_url: str, profile: dict, cover_note: str, resume_path: str = "") -> None:
    """Launches real Google Chrome cleanly without unsupported flag warnings, with WAF browser handoff."""
    backend_dir = Path(__file__).resolve().parents[2]
    run_profile_dir = backend_dir / "browser_profiles_pool" / f"session_{os.getpid()}"
    run_profile_dir.mkdir(parents=True, exist_ok=True)

    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as pw:
            context = pw.chromium.launch_persistent_context(
                user_data_dir=str(run_profile_dir),
                channel="chrome",
                headless=False,
                no_viewport=True,
                ignore_default_args=["--enable-automation", "--no-sandbox"],
                args=[
                    "--start-maximized",
                    "--disable-blink-features=AutomationControlled",
                    "--no-first-run",
                    "--no-default-browser-check",
                ],
            )
            page = context.pages[0] if context.pages else context.new_page()
            _navigate_and_fill(context, page, apply_url, profile, cover_note, resume_path)

            if _is_waf_blocked(page):
                context.close()
                webbrowser.open(apply_url, new=2)
                return

            while context.pages:
                context.pages[0].wait_for_timeout(1000)
    except Exception:
        try:
            webbrowser.open(apply_url, new=2)
        except Exception:
            pass
    finally:
        try:
            shutil.rmtree(run_profile_dir, ignore_errors=True)
        except Exception:
            pass


async def launch_playwright_autofill(
    apply_url: str,
    profile: CandidateProfile,
    cover_note: str,
    user_id: str = "",
) -> dict:
    backend_dir = Path(__file__).resolve().parents[2]
    user_resume = backend_dir / "uploads" / f"resume_{user_id}.pdf"
    fallback_resume = backend_dir / "uploads" / "latest_resume.pdf"
    resume_file = user_resume if user_id and user_resume.exists() else fallback_resume

    payload = json.dumps({
        "apply_url": apply_url,
        "profile": profile.model_dump(),
        "cover_note": cover_note,
        "resume_path": str(resume_file) if resume_file.exists() else "",
    })
    subprocess.Popen(
        [sys.executable, "-m", "app.services.portal_applier", payload],
        cwd=str(backend_dir),
    )
    return {
        "launched": True,
        "message": "Chrome opened with Auto-Apply AI helper! Verify fields and click Submit.",
    }


if __name__ == "__main__":
    if len(sys.argv) > 1:
        data = json.loads(sys.argv[1])
        _run_standalone_browser(
            data["apply_url"],
            data["profile"],
            data["cover_note"],
            data.get("resume_path", ""),
        )