from app.watchers.base import BaseWatcher, fetch_json, is_matching_role


class GreenhouseWatcher(BaseWatcher):
    source_name = "greenhouse"

    def fetch_jobs(
        self,
        company_name: str,
        board_token: str,
        career_stage: str = "internship",
        graduation_year: int | None = None,
        target_roles: list[str] | None = None,
    ) -> list[dict]:
        url = f"https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true"
        data = fetch_json(url)
        matched = []

        for job in data.get("jobs", []):
            title = job.get("title", "")
            desc = job.get("content", "")
            if is_matching_role(title, desc, career_stage, graduation_year, target_roles):
                matched.append({
                    "company": company_name,
                    "title": title,
                    "location": (job.get("location") or {}).get("name", "Not specified"),
                    "apply_url": job.get("absolute_url", ""),
                    "source": self.source_name,
                })
        return matched
