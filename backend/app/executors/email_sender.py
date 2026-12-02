import base64
import os
import httpx
from dotenv import load_dotenv
from app.executors.base import BaseExecutor, check_daily_limit

load_dotenv()

BREVO_API_KEY = os.getenv("BREVO_API_KEY", "")
SENDER_EMAIL = os.getenv("SMTP_USER") or os.getenv("GMAIL_USER", "")
DEFAULT_SENDER_NAME = os.getenv("SENDER_NAME", "Tumul Singh")
GITHUB_URL = "https://github.com/tumuljii-ops"


class EmailExecutor(BaseExecutor):
    platform_name = "email"
    daily_limit = 35

    def execute(self, task: dict) -> dict:
        allowed, count = check_daily_limit(self.platform_name, self.daily_limit)
        if not allowed:
            return {
                "status": "LIMIT_REACHED",
                "message": "Daily email limit (35/day) reached.",
            }

        try:
            recipient = task.get("apply_target") or task.get("recipient")
            subject = task.get("subject", "Software / AI Intern Application")
            body = task.get("body", "")
            user_id = task.get("user_id")
            user_email = (task.get("user_email") or "").strip()

            if not recipient or "@" not in recipient:
                return {"status": "FAILED", "message": f"Invalid email recipient: {recipient}"}

            if not BREVO_API_KEY or not SENDER_EMAIL:
                return {
                    "status": "FAILED",
                    "message": "BREVO_API_KEY or SMTP_USER missing in environment variables.",
                }

            # Determine active user's email and display name for BCC and Reply-To
            bcc_target = user_email if "@" in user_email else SENDER_EMAIL
            sender_name = (
                user_email.split("@")[0].replace(".", " ").title()
                if "@" in user_email and user_email.lower() != SENDER_EMAIL.lower()
                else DEFAULT_SENDER_NAME
            )

            clean_body = (body or "").strip()
            if not clean_body:
                role_label = task.get("role", "Software / AI Intern")
                company_label = task.get("company", "your team")
                clean_body = (
                    f"Hi {company_label} Hiring Team,\n\n"
                    f"I am reaching out to express my strong interest in the {role_label} role at {company_label}. "
                    f"I have hands-on experience building full-stack and AI/ML applications and would love the opportunity to contribute to your engineering team.\n\n"
                    f"Please find my resume attached for your consideration. Thank you for your time!\n\n"
                    f"Best regards,\n{sender_name}"
                )

            # Avoid duplicating GitHub link if frontend already appended it
            if "github.com" in clean_body.lower():
                full_body = f"{clean_body}\n"
            else:
                full_body = f"{clean_body}\n\n---\nGitHub Profile: {GITHUB_URL}\n"

            payload: dict = {
                "sender": {"name": sender_name, "email": SENDER_EMAIL},
                "to": [{"email": recipient}],
                "bcc": [{"email": bcc_target}],
                "replyTo": {"email": bcc_target, "name": sender_name},
                "subject": subject,
                "textContent": full_body,
            }

            # Attach the specific user's uploaded resume PDF as base64
            candidate_paths = []
            if user_id is not None:
                candidate_paths.extend([
                    f"uploads/resume_{user_id}.pdf",
                    f"backend/uploads/resume_{user_id}.pdf",
                ])

            attached_path = next((p for p in candidate_paths if os.path.exists(p)), None)
            if attached_path:
                with open(attached_path, "rb") as f:
                    encoded_pdf = base64.b64encode(f.read()).decode("utf-8")
                payload["attachment"] = [
                    {"content": encoded_pdf, "name": "Resume.pdf"}
                ]
            else:
                print(f"[WARNING] Resume PDF not found for user_id={user_id}. Sending without attachment.")

            if os.getenv("SMTP_DRY_RUN", "false").lower() == "true":
                print(f"[DRY RUN] Would send email to {recipient} (BCC: {bcc_target})")
                return {"status": "SENT", "message": f"Dry run sent to {recipient}"}

            response = httpx.post(
                "https://api.brevo.com/v3/smtp/email",
                headers={
                    "accept": "application/json",
                    "api-key": BREVO_API_KEY,
                    "content-type": "application/json",
                },
                json=payload,
                timeout=15.0,
            )

            if response.status_code in (200, 201, 202):
                return {
                    "status": "SENT",
                    "message": f"Successfully emailed {recipient} (BCC sent to {bcc_target})!",
                }
            else:
                err = f"Brevo API {response.status_code}: {response.text}"
                print(f"[EMAIL ERROR] {err}")
                return {"status": "FAILED", "message": err}

        except Exception as exc:
            print(f"[EMAIL ERROR] Failed sending to {task.get('apply_target')}: {exc}")
            return {"status": "FAILED", "message": str(exc)}