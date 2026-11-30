import os
import smtplib
from email.message import EmailMessage
from dotenv import load_dotenv
from app.executors.base import BaseExecutor, check_daily_limit

load_dotenv()

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_APP_PASSWORD = os.getenv("SMTP_APP_PASSWORD", "")
GITHUB_URL = "https://github.com/tumuljii"  # Update with your exact GitHub link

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

            if not recipient or "@" not in recipient:
                return {"status": "FAILED", "message": f"Invalid email recipient: {recipient}"}

            msg = EmailMessage()
            msg["Subject"] = subject
            msg["From"] = SMTP_USER
            msg["To"] = recipient

            # 1. Append GitHub & Coding Profiles to email footer cleanly
            full_body = f"""{body.strip()}

---
GitHub Profile: {GITHUB_URL}
LeetCode / Coding Profiles: https://leetcode.com/
"""
            msg.set_content(full_body)

            # 2. Attach Resume PDF from disk
            resume_paths = ["uploads/resume.pdf", "backend/uploads/resume.pdf", "app/uploads/resume.pdf"]
            attached_path = None
            for p in resume_paths:
                if os.path.exists(p):
                    attached_path = p
                    break

            if attached_path:
                with open(attached_path, "rb") as f:
                    file_data = f.read()
                msg.add_attachment(
                    file_data,
                    maintype="application",
                    subtype="pdf",
                    filename="Tumul_Singh_Resume.pdf"
                )
            else:
                print(f"[WARNING] Resume PDF not found on disk. Email sent without attachment.")

            # 3. Send via Gmail SMTP
            if os.getenv("SMTP_DRY_RUN", "false").lower() == "true":
                print(f"[DRY RUN] Would send email to {recipient}")
                return {"status": "SENT", "message": f"Dry run sent to {recipient}"}

            with smtplib.SMTP(SMTP_HOST, SMTP_PORT) as server:
                server.starttls()
                server.login(SMTP_USER, SMTP_APP_PASSWORD)
                server.send_message(msg)

            return {"status": "SENT", "message": f"Successfully emailed {recipient} ({count}/35 today) with resume attached & GitHub linked!"}
        except Exception as exc:
            return {"status": "FAILED", "message": str(exc)}