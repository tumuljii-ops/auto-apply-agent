from google import genai
from playwright.sync_api import sync_playwright
from pydantic import BaseModel

from app.watchers.base import BaseWatcher, is_matching_role


class ExtractedJob(BaseModel):
    title: str
    location: str
    apply_url: str


class ExtractedJobList(BaseModel):
    jobs: list[ExtractedJob]


class CustomPageWatcher(BaseWatcher):
    source_name = "custom"

    def fetch_jobs(
        self,
        company_name: str,
        board_token: str,  # Pass the full career page URL here
        career_stage: str = "internship",
        graduation_year: int | None = None,
        target_roles: list[str] | None = None,
    ) -> list[dict]:
        career_url = board_token

        # 1. Open the website in an invisible browser so all job cards load
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page()
            page.goto(career_url, wait_until="networkidle", timeout=30000)

            page_text = page.inner_text("body")[:12000]
            links = page.eval_on_selector_all(
                "a[href]",
                "els => els.map(e => ({text: e.innerText.trim(), href: e.href})).filter(x => x.text)",
            )
            browser.close()

        # 2. Let Gemini pull out the job titles, locations, and apply links
        client = genai.Client()
        prompt = f"""
        Extract all open job or internship listings from this company career page.
        Company: {company_name}
        Career Page URL: {career_url}

        Visible Page Text:
        {page_text}

        Clickable Links on Page:
        {links[:150]}

        Rules:
        - Only include real job openings found on the page. Never invent jobs.
        - Match each job title to its full apply_url from the links list (or use {career_url} if none is shown).
        - If location is missing, write "Not specified".
        """

        response = client.models.generate_content(
            model="gemini-3.8-flash",
            contents=prompt,
            config={
                "response_mime_type": "application/json",
                "response_schema": ExtractedJobList,
            },
        )

        extracted = ExtractedJobList.model_validate_json(response.text)

        # 3. Keep only jobs matching your stage, graduation year, and roles
        matched = []
        for job in extracted.jobs:
            if is_matching_role(job.title, "", career_stage, graduation_year, target_roles):
                matched.append({
                    "company": company_name,
                    "title": job.title,
                    "location": job.location,
                    "apply_url": job.apply_url,
                    "source": self.source_name,
                })
        return matched
