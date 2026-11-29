import json
import urllib.request
from datetime import date

DEFAULT_ROLES = [
    "software", "backend", "frontend", "fullstack", "full stack",
    "ai", "ml", "machine learning", "data", "systems",
    "python", "cloud", "devops", "engineer", "developer",
]


def is_matching_role(
    title: str,
    description: str = "",
    career_stage: str = "internship",
    graduation_year: int | None = None,
    target_roles: list[str] | None = None,
) -> bool:
    """Automatically adapts to any graduation year, career stage, and role list."""
    title_lower = title.lower()
    text_lower = f"{title} {description}".lower()

    # 1. Build year tags dynamically (never hardcode a year!)
    current_year = date.today().year
    if graduation_year:
        year_tags = [str(graduation_year)]
    else:
        # Automatically covers current batch + next 2 batches (e.g., 2026, 2027, 2028 -> shifts to 2029 next year)
        year_tags = [str(current_year), str(current_year + 1), str(current_year + 2)]

    # 2. Match career stage (internship vs full-time grad)
    if career_stage == "internship":
        stage_words = ["intern", "internship", "student", "summer"] + year_tags
    else:
        stage_words = ["new grad", "graduate", "fresher", "entry level", "sde-1", "sde 1", "associate"] + year_tags

    # 3. Match whatever roles the user picked
    role_words = [r.lower() for r in target_roles] if target_roles else DEFAULT_ROLES

    has_stage_match = any(word in title_lower or word in text_lower for word in stage_words)
    has_role_match = any(word in title_lower for word in role_words)
    return has_stage_match and has_role_match


def fetch_json(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


class BaseWatcher:
    source_name: str = "base"

    def fetch_jobs(
        self,
        company_name: str,
        board_token: str,
        career_stage: str = "internship",
        graduation_year: int | None = None,
        target_roles: list[str] | None = None,
    ) -> list[dict]:
        raise NotImplementedError("Each job source must implement fetch_jobs()")
