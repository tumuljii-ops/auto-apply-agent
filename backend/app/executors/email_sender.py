import base64
import os
from pathlib import Path
import httpx
from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from app.executors.base import BaseExecutor, check_daily_limit

load_dotenv()

BREVO_API_KEY = os.getenv("BREVO_API_KEY", "")
SENDER_EMAIL = os.getenv("SMTP_USER") or os.getenv("GMAIL_USER", "")
DEFAULT_SENDER_NAME = os.getenv("SENDER_NAME", "Tumul Singh")
GITHUB_URL = "https://github.com/tumuljii-ops"


def _load_resume_bytes_from_db(user_id) -> tuple[bytes | None, str | None]:
    """Fetches resume_pdf bytes from PostgreSQL and restores uploads/resume_{user_id}.pdf if missing on disk."""
    db_url = os.getenv("DATABASE_URL", "")
    if not db_url or user_id is None:
        return None, None
    sync_url = (
        db_url.replace("postgresql+asyncpg://", "postgresql://")
        .replace("postgres://", "postgresql://")
    )
    try:
        engine = create_engine(sync_url)
        with engine.connect() as conn:
            row = conn.execute(
                text("SELECT resume_pdf, resume_filename FROM users WHERE id::text = :uid"),
                {"uid": str(user_id)},
            ).fetchone()
        engine.dispose()
        if row and row[0]:
            pdf_bytes = bytes(row[0])
            filename = row[1] or "Resume.pdf"
            Path("uploads").mkdir(parents=True, exist_ok=True)
            Path(f"uploads/resume_{user_id}.pdf").write_bytes(pdf_bytes)
            return pdf_bytes, filename
    except Exception as exc:
        print(f"[WARNING] DB resume lookup failed for user_id={user_id}: {exc}")
    return None, None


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

            # Attach the specific user's uploaded resume PDF (disk first, PostgreSQL fallback)
            candidate_paths = []
            if user_id is not None:
                candidate_paths.extend([
                    f"uploads/resume_{user_id}.pdf",
                    f"backend/uploads/resume_{user_id}.pdf",
                ])

            pdf_bytes = None
            attachment_name = "Resume.pdf"
            attached_path = next((p for p in candidate_paths if os.path.exists(p)), None)
            if attached_path:
                with open(attached_path, "rb") as f:
                    pdf_bytes = f.read()
            else:
                pdf_bytes, db_filename = _load_resume_bytes_from_db(user_id)
                if db_filename:
                    attachment_name = db_filename

            if pdf_bytes:
                encoded_pdf = base64.b64encode(pdf_bytes).decode("utf-8")
                payload["attachment"] = [
                    {"content": encoded_pdf, "name": attachment_name}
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