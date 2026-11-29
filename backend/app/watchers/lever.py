from app.watchers.base import BaseWatcher, fetch_json, is_matching_role


class LeverWatcher(BaseWatcher):
    source_name = "lever"

    def fetch_jobs(
        self,
        company_name: str,
        board_token: str,
        career_stage: str = "internship",
        graduation_year: int | None = None,
        target_roles: list[str] | None = None,
    ) -> list[dict]:
        url = f"https://api.lever.co/v0/postings/{board_token}?mode=json"
        data = fetch_json(url)
        if not isinstance(data, list):
            return []

        matched = []
        for job in data:
            title = job.get("text", "")
            desc = job.get("descriptionPlain", "")
            if is_matching_role(title, desc, career_stage, graduation_year, target_roles):
                matched.append({
                    "company": company_name,
                    "title": title,
                    "location": (job.get("categories") or {}).get("location", "Not specified"),
                    "apply_url": job.get("applyUrl", ""),
                    "source": self.source_name,
                })
        return matched
