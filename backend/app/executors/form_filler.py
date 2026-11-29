import json
from pathlib import Path
from google import genai
from playwright.sync_api import sync_playwright
from pydantic import BaseModel

from app.executors.base import BaseExecutor, check_daily_limit


class FieldAnswer(BaseModel):
    selector: str
    value: str


class FormPlan(BaseModel):
    answers: list[FieldAnswer]


class FormFillerExecutor(BaseExecutor):
    platform_name = "web_form"
    daily_limit = 15  # Safe daily limit for form applications

    def execute(self, task: dict) -> dict:
        allowed, count = check_daily_limit(self.platform_name, self.daily_limit)
        if not allowed:
            return {
                "status": "LIMIT_REACHED",
                "message": f"Daily web form limit ({self.daily_limit}) reached. Try again tomorrow.",
            }

        apply_url = task.get("apply_url")
        if not apply_url:
            return {"status": "FAILED", "message": "No application URL provided."}

        user_profile = task.get("user_profile", {})
        resume_path = task.get("resume_path")

        # Open a visible browser window so you can watch it fill and click Submit
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=False)
            page = browser.new_page()
            page.goto(apply_url, wait_until="networkidle", timeout=30000)

            # 1. Find all text boxes on the form
            fields = page.eval_on_selector_all(
                "input[type='text'], input[type='email'], input[type='tel'], input[type='url'], textarea",
                """els => els.map((el, idx) => {
                    el.setAttribute('data-agent-idx', idx);
                    const label = el.labels?.[0]?.innerText || el.placeholder || el.name || el.getAttribute('aria-label') || '';
                    return { idx, label: label.trim() };
                }).filter(f => f.label)""",
            )

            # 2. Match each box to your profile details using Gemini
            client = genai.Client()
            prompt = f"""
            Match these form questions to the applicant's details.
            Applicant Profile: {json.dumps(user_profile)}
            Tailored Pitch / Cover Note: {task.get('body', '')}

            Form Fields:
            {json.dumps(fields)}

            Rules:
            - Return the exact selector `[data-agent-idx="<idx>"]` and the value to type.
            - Never invent information not present in the Applicant Profile or Tailored Pitch.
            - Skip any field if you do not have the exact answer.
            """

            plan_res = client.models.generate_content(
                model="gemini-3.8-flash",
                contents=prompt,
                config={
                    "response_mime_type": "application/json",
                    "response_schema": FormPlan,
                },
            )
            plan = FormPlan.model_validate_json(plan_res.text)

            # 3. Type answers into every matched box
            for item in plan.answers:
                try:
                    page.fill(item.selector, item.value)
                except Exception:
                    pass

            # 4. Upload resume PDF if the form has a file upload button
            if resume_path and Path(resume_path).exists():
                file_input = page.query_selector("input[type='file']")
                if file_input:
                    file_input.set_input_files(resume_path)

            # Pause so you can glance over the filled form and click Submit yourself
            page.pause()
            browser.close()

        return {
            "status": "FORM_FILLED",
            "message": f"Filled form at {apply_url} ({count}/{self.daily_limit} today).",
        }
