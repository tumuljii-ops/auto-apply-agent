from app.watchers.base import BaseWatcher
from app.watchers.greenhouse import GreenhouseWatcher
from app.watchers.lever import LeverWatcher
from app.watchers.custom_page import CustomPageWatcher

# Plug in new job boards right here later (e.g., "carrerlift", "hiredoor")
WATCHERS: dict[str, BaseWatcher] = {
    "greenhouse": GreenhouseWatcher(),
    "lever": LeverWatcher(),
    "custom": CustomPageWatcher(),
}

# Add as many companies as you want to track!
# Tip: Look at a company's careers URL:
#   boards.greenhouse.io/<token>  -> platform: "greenhouse"
#   jobs.lever.co/<token>         -> platform: "lever"
COMPANY_WATCHLIST = [
    {"company": "Stripe", "platform": "greenhouse", "token": "stripe"},
    {"company": "Figma", "platform": "greenhouse", "token": "figma"},
    {"company": "Databricks", "platform": "greenhouse", "token": "databricks"},
    {"company": "Postman", "platform": "greenhouse", "token": "postman"},
]


def scan_watchlist(
    user_companies: list[dict] | None = None,
    career_stage: str = "internship",
    graduation_year: int | None = None,
    target_roles: list[str] | None = None,
) -> list[dict]:
    targets = user_companies if user_companies else DEFAULT_COMPANY_WATCHLIST
    found_jobs = []

    for item in targets:
        watcher = WATCHERS.get(item["platform"])
        if not watcher:
            continue
        try:
            jobs = watcher.fetch_jobs(
                item["company"],
                item["token"],
                career_stage=career_stage,
                graduation_year=graduation_year,
                target_roles=target_roles,
            )
            found_jobs.extend(jobs)
        except Exception as e:
            print(f"[WARNING] Could not check {item['company']}: {e}")

    return found_jobs
