from pathlib import Path
import asyncio
import json
import logging
import os
import random
import re
import signal
import smtplib
import socket
import uuid
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import parseaddr

import redis
from dotenv import load_dotenv
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.models import Application, Job

load_dotenv(Path(__file__).resolve().parent.parent / ".env")
load_dotenv()

# ---------------------------------------------------------------------------
# Logging Configuration
# ---------------------------------------------------------------------------
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
log = logging.getLogger("auto-apply-worker")

# ---------------------------------------------------------------------------
# Environment & Safety Guardrails
# ---------------------------------------------------------------------------
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
DATABASE_URL = os.getenv("DATABASE_URL", "")

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "").strip()
SMTP_APP_PASSWORD = os.getenv("SMTP_APP_PASSWORD", "").strip()
SMTP_TIMEOUT = int(os.getenv("SMTP_TIMEOUT", "30"))

DRY_RUN = os.getenv("SMTP_DRY_RUN", "true").lower() == "true"
DRY_RUN_DELAY = float(os.getenv("DRY_RUN_DELAY_SECONDS", "10"))
LIVE_MIN_DELAY = float(os.getenv("LIVE_MIN_DELAY_SECONDS", "35"))
LIVE_MAX_DELAY = float(os.getenv("LIVE_MAX_DELAY_SECONDS", "65"))
MAX_DAILY_EMAILS = int(os.getenv("MAX_DAILY_EMAILS", "35"))
MAX_RETRIES = int(os.getenv("WORKER_MAX_RETRIES", "3"))

QUEUE_MAIN = "approved_applications_queue"
QUEUE_PROCESSING = "approved_applications_processing"
QUEUE_DLQ = "approved_applications_dlq"

EMAIL_REGEX = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")

if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is missing in backend/.env")

redis_client = redis.from_url(
    REDIS_URL,
    decode_responses=True,
    socket_connect_timeout=10,
    socket_timeout=15,
    retry_on_timeout=True,
)

engine = create_async_engine(
    DATABASE_URL,
    echo=False,
    pool_pre_ping=True,
    pool_recycle=1800,
)
SessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

shutdown_event = asyncio.Event()


# ---------------------------------------------------------------------------
# Helper Utilities
# ---------------------------------------------------------------------------
def is_valid_email(value: str) -> bool:
    if not value or value.lower().startswith(("http://", "https://")):
        return False
    _, addr = parseaddr(value.strip())
    return bool(EMAIL_REGEX.match(addr))


def extract_clean_email(value: str) -> str:
    _, addr = parseaddr(value.strip())
    return addr


def daily_counter_key() -> str:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return f"auto_apply:daily_sent:{today}"


def get_daily_sent_count() -> int:
    val = redis_client.get(daily_counter_key())
    return int(val) if val else 0


def increment_daily_sent_count() -> int:
    key = daily_counter_key()
    count = redis_client.incr(key)
    if count == 1:
        redis_client.expire(key, 172800)  # Auto-clean after 48 hours
    return count


def recover_in_flight_jobs() -> int:
    """Requeues any unfinished jobs left in processing if the worker restarted mid-run."""
    recovered = 0
    while True:
        item = redis_client.rpoplpush(QUEUE_PROCESSING, QUEUE_MAIN)
        if not item:
            break
        recovered += 1
    return recovered


def send_email_smtp(to_email: str, subject: str, body: str, user_id: str | None = None) -> None:
    from pathlib import Path
    github_url = os.getenv("GITHUB_URL", "https://github.com/tumuljii-ops").strip()
    clean_body = body.strip()
    if github_url and "github.com" not in clean_body.lower():
        clean_body = f"{clean_body}\n\nGitHub: {github_url}"

    if DRY_RUN:
        log.info("[DRY RUN] Simulated email -> To: %s | Subject: %s", to_email, subject)
        return

    if not SMTP_USER or not SMTP_APP_PASSWORD:
        raise RuntimeError(
            "SMTP_USER and SMTP_APP_PASSWORD must be configured when SMTP_DRY_RUN=false."
        )

    msg = EmailMessage()
    msg["From"] = SMTP_USER
    msg["To"] = to_email
    msg["Subject"] = subject.strip()
    msg.set_content(clean_body)

    base_dir = Path(__file__).resolve().parent / "uploads"
    candidates = []
    if user_id:
        candidates.append(base_dir / f"resume_{user_id}.pdf")
    candidates.append(base_dir / "latest_resume.pdf")

    attached_file = next((p for p in candidates if p.exists()), None)
    if attached_file:
        msg.add_attachment(
            attached_file.read_bytes(),
            maintype="application",
            subtype="pdf",
            filename="Resume.pdf",
        )
        log.info("ATTACHED PDF: %s -> %s", attached_file.name, to_email)
    else:
        raise FileNotFoundError(
            f"Resume PDF missing in {base_dir}! Upload your resume in 'My Resume' first."
        )

    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=SMTP_TIMEOUT) as server:
        server.ehlo()
        server.starttls()
        server.ehlo()
        server.login(SMTP_USER, SMTP_APP_PASSWORD)
        server.send_message(msg)


# ---------------------------------------------------------------------------
# Core Queue Consumer Logic
# ---------------------------------------------------------------------------
async def process_payload(raw_payload: str) -> None:
    try:
        item = json.loads(raw_payload)
        app_id = uuid.UUID(str(item["application_id"]))
        subject = str(item.get("subject", "")).strip()
        body = str(item.get("body", "")).strip()
        attempts = int(item.get("_attempts", 0))
    except Exception as exc:
        log.error("Corrupt payload moved to DLQ: %s | Error: %s", raw_payload[:200], exc)
        redis_client.lpush(QUEUE_DLQ, raw_payload)
        redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
        return

    if not subject or not body:
        log.error("Empty subject/body for application %s — moved to DLQ.", app_id)
        redis_client.lpush(QUEUE_DLQ, raw_payload)
        redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
        return

    async with SessionLocal() as db:
        app_row = await db.get(Application, app_id)
        if not app_row:
            log.warning("Application %s not found in DB — acknowledging & skipping.", app_id)
            redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
            return

        # Idempotency guard: never send twice if already finalized
        if app_row.status in {"SENT", "PORTAL_READY", "REJECTED"}:
            log.info(
                "Skipping %s — already finalized with status=%s.",
                app_id,
                app_row.status,
            )
            redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
            return

        job = await db.get(Job, app_row.job_id)
        company = job.company if job else "Unknown"
        target = (job.apply_target or "").strip() if job else ""

        # Case 1: Valid Email Target -> Send via SMTP with daily cap + human jitter
        if is_valid_email(target):
            recipient = extract_clean_email(target)

            if not DRY_RUN and get_daily_sent_count() >= MAX_DAILY_EMAILS:
                log.warning(
                    "Daily limit (%d/%d) reached. Requeueing %s and pausing 15 minutes...",
                    get_daily_sent_count(),
                    MAX_DAILY_EMAILS,
                    company,
                )
                redis_client.lpush(QUEUE_MAIN, raw_payload)
                redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
                await asyncio.sleep(900)
                return

            try:
                await asyncio.to_thread(send_email_smtp, recipient, subject, body, str(app_row.user_id))
            except smtplib.SMTPAuthenticationError as auth_err:
                log.critical(
                    "SMTP Authentication failed (check 16-char App Password): %s. "
                    "Requeueing %s and pausing 5 minutes.",
                    auth_err,
                    company,
                )
                redis_client.lpush(QUEUE_MAIN, raw_payload)
                redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
                await asyncio.sleep(300)
                return
            except smtplib.SMTPResponseException as smtp_err:
                # 4xx = temporary throttling; 550 5.4.5 = daily quota exceeded
                if smtp_err.smtp_code in {421, 450, 451, 452} or (
                    smtp_err.smtp_code == 550 and b"limit" in (smtp_err.smtp_error or b"").lower()
                ):
                    log.warning(
                        "Provider rate/quota limit (%s) for %s. Requeueing and cooling down 10 min...",
                        smtp_err.smtp_code,
                        company,
                    )
                    redis_client.lpush(QUEUE_MAIN, raw_payload)
                    redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
                    await asyncio.sleep(600)
                    return
                raise
            except (TimeoutError, ConnectionError, socket.timeout, smtplib.SMTPException) as net_err:
                if attempts + 1 < MAX_RETRIES:
                    item["_attempts"] = attempts + 1
                    backoff = (2 ** attempts) * 15
                    log.warning(
                        "Transient SMTP error for %s (%s). Retry %d/%d in %ds...",
                        company,
                        net_err,
                        attempts + 1,
                        MAX_RETRIES,
                        backoff,
                    )
                    redis_client.lpush(QUEUE_MAIN, json.dumps(item))
                    redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
                    await asyncio.sleep(backoff)
                    return
                log.error("Max retries exceeded for %s — moving to DLQ.", company)
                app_row.status = "FAILED"
                await db.commit()
                redis_client.lpush(QUEUE_DLQ, json.dumps(item))
                redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
                return

            app_row.status = "SENT"
            await db.commit()
            redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)

            if not DRY_RUN:
                sent_today = increment_daily_sent_count()
                delay = random.uniform(LIVE_MIN_DELAY, LIVE_MAX_DELAY)
                log.info(
                    "[SENT] %s -> %s (Today: %d/%d) | Next send in %.1fs",
                    company,
                    recipient,
                    sent_today,
                    MAX_DAILY_EMAILS,
                    delay,
                )
            else:
                delay = DRY_RUN_DELAY
                log.info(
                    "[DRY-RUN SENT] %s -> %s | Next item in %.1fs",
                    company,
                    recipient,
                    delay,
                )

            if not shutdown_event.is_set():
                await asyncio.sleep(delay)

        # Case 2: Portal URL (Wellfound, Ashby, Greenhouse, etc.)
        elif target.startswith(("http://", "https://")):
            app_row.status = "PORTAL_READY"
            await db.commit()
            redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
            log.info("[PORTAL_READY] %s -> Open link to submit: %s", company, target)

        # Case 3: No Email or URL provided in JD
        else:
            app_row.status = "PORTAL_READY"
            await db.commit()
            redis_client.lrem(QUEUE_PROCESSING, 1, raw_payload)
            log.warning(
                "[NO_TARGET] %s has no email or URL (target=%r) — marked PORTAL_READY.",
                company,
                target,
            )


async def preflight_checks() -> None:
    await asyncio.to_thread(redis_client.ping)
    async with engine.connect() as conn:
        await conn.execute(text("SELECT 1"))
    if not DRY_RUN and (not SMTP_USER or not SMTP_APP_PASSWORD):
        raise RuntimeError(
            "SMTP_DRY_RUN is false, but SMTP_USER or SMTP_APP_PASSWORD is empty in .env"
        )


async def main() -> None:
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, shutdown_event.set)
        except NotImplementedError:
            # Windows fallback handled via KeyboardInterrupt
            pass

    await preflight_checks()
    recovered = await asyncio.to_thread(recover_in_flight_jobs)
    if recovered:
        log.info("Recovered %d unfinished job(s) back into %s.", recovered, QUEUE_MAIN)

    log.info(
        "Worker ready | DRY_RUN=%s | Daily Cap=%d | Delay=%s",
        DRY_RUN,
        MAX_DAILY_EMAILS,
        f"{DRY_RUN_DELAY}s" if DRY_RUN else f"{LIVE_MIN_DELAY}-{LIVE_MAX_DELAY}s jitter",
    )

    while not shutdown_event.is_set():
        try:
            raw_payload = await asyncio.to_thread(
                redis_client.brpoplpush, QUEUE_MAIN, QUEUE_PROCESSING, 3
            )
        except redis.RedisError as r_err:
            log.error("Redis connection issue (%s) — retrying in 5s...", r_err)
            await asyncio.sleep(5)
            continue

        if not raw_payload:
            continue

        try:
            await process_payload(raw_payload)
        except Exception as exc:
            log.exception("Unexpected worker error: %s", exc)
            await asyncio.sleep(5)

    await engine.dispose()
    log.info("Worker shut down cleanly.")


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        log.info("Shutdown signal received — exiting cleanly.")