import os
import smtplib
from email.message import EmailMessage
from dotenv import load_dotenv
from app.executors.base import BaseExecutor, check_daily_limit

load_dotenv()

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "465"))
SMTP_USER = os.getenv("SMTP_USER") or os.getenv("GMAIL_USER", "")
SMTP_APP_PASSWORD = os.getenv("SMTP_APP_PASSWORD") or os.getenv("GMAIL_APP_PASSWORD", "")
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

            if not recipient or "@" not in recipient:
                return {"status": "FAILED", "message": f"Invalid email recipient: {recipient}"}

            if not SMTP_USER or not SMTP_APP_PASSWORD:
                return {"status": "FAILED", "message": "SMTP_USER or SMTP_APP_PASSWORD missing in environment variables."}

            msg = EmailMessage()
            msg["Subject"] = subject
            msg["From"] = SMTP_USER
            msg["To"] = recipient

            full_body = f"""{body.strip()}

---
GitHub Profile: {GITHUB_URL}
"""
            msg.set_content(full_body)

            # Attach the specific user's uploaded resume PDF
            candidate_paths = []
            if user_id is not None:
                candidate_paths.extend([
                    f"uploads/resume_{user_id}.pdf",
                    f"backend/uploads/resume_{user_id}.pdf",
                ])

            attached_path = next((p for p in candidate_paths if os.path.exists(p)), None)
            if attached_path:
                with open(attached_path, "rb") as f:
                    msg.add_attachment(
                        f.read(),
                        maintype="application",
                        subtype="pdf",
                        filename="Resume.pdf",
                    )
            else:
                print(f"[WARNING] Resume PDF not found for user_id={user_id}. Sending without attachment.")

            if os.getenv("SMTP_DRY_RUN", "false").lower() == "true":
                print(f"[DRY RUN] Would send email to {recipient}")
                return {"status": "SENT", "message": f"Dry run sent to {recipient}"}

            if SMTP_PORT == 465:
                with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=15) as server:
                    server.login(SMTP_USER, SMTP_APP_PASSWORD)
                    server.send_message(msg)
            else:
                with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=15) as server:
                    server.starttls()
                    server.login(SMTP_USER, SMTP_APP_PASSWORD)
                    server.send_message(msg)

            return {
                "status": "SENT",
                "message": f"Successfully emailed {recipient} ({count}/35 today)!",
            }
        except Exception as exc:
            print(f"[EMAIL ERROR] Failed sending to {task.get('apply_target')}: {exc}")
            return {"status": "FAILED", "message": str(exc)}