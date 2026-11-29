import os
import smtplib
from email.message import EmailMessage
from pathlib import Path
from app.executors.base import BaseExecutor, check_daily_limit


class EmailExecutor(BaseExecutor):
    platform_name = "email"
    daily_limit = 25  # Safe daily limit for cold emails

    def execute(self, task: dict) -> dict:
        allowed, count = check_daily_limit(self.platform_name, self.daily_limit)
        if not allowed:
            return {
                "status": "LIMIT_REACHED",
                "message": f"Daily email limit ({self.daily_limit}) reached. Try again tomorrow.",
            }

        gmail_user = os.getenv("GMAIL_USER")
        gmail_pass = os.getenv("GMAIL_APP_PASSWORD")
        if not gmail_user or not gmail_pass:
            raise RuntimeError("Missing GMAIL_USER or GMAIL_APP_PASSWORD in .env")

        recipient = task.get("recipient_email")
        if not recipient:
            return {"status": "FAILED", "message": "No recipient email provided."}

        msg = EmailMessage()
        msg["Subject"] = task["subject"]
        msg["From"] = gmail_user
        msg["To"] = recipient
        msg.set_content(task["body"])

        # Attach resume PDF if path is provided
        resume_path = task.get("resume_path")
        if resume_path and Path(resume_path).exists():
            with open(resume_path, "rb") as f:
                msg.add_attachment(
                    f.read(),
                    maintype="application",
                    subtype="pdf",
                    filename=Path(resume_path).name,
                )

        with smtplib.SMTP_SSL("smtp.gmail.com", 465) as smtp:
            smtp.login(gmail_user, gmail_pass)
            smtp.send_message(msg)

        return {
            "status": "SENT",
            "message": f"Email sent to {recipient} ({count}/{self.daily_limit} today).",
        }
