from app.executors.base import BaseExecutor, check_daily_limit
from app.executors.email_sender import EmailExecutor
from app.executors.form_filler import FormFillerExecutor


class LinkedInAssistExecutor(BaseExecutor):
    platform_name = "linkedin"
    daily_limit = 3  # Strictly capped at 3/day

    def execute(self, task: dict) -> dict:
        allowed, count = check_daily_limit(self.platform_name, self.daily_limit)
        if not allowed:
            return {
                "status": "LIMIT_REACHED",
                "message": "Daily LinkedIn limit (3/day) reached. Stopping to keep your account safe.",
            }
        # Pre-fills answers & hands link back to user for the final Submit click
        return {
            "status": "READY_FOR_HUMAN_SUBMIT",
            "message": f"Prepared ({count}/3 today). Open link & click Submit: {task.get('apply_url')}",
        }


# Add any future platform right here (e.g., "google_form", "greenhouse", "lever")
EXECUTORS: dict[str, BaseExecutor] = {
    "email": EmailExecutor(),
    "linkedin": LinkedInAssistExecutor(),
    "web_form": FormFillerExecutor(),  # add this line
}
