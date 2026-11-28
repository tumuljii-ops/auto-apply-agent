import hashlib
import io
import re
from abc import ABC, abstractmethod
import pandas as pd

from app.schemas.job import NormalizedJob

EMAIL_REGEX = re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}")
URL_REGEX = re.compile(r"https?://[^\s]+")


def compute_jd_hash(text: str) -> str:
    """Text ko normalize (lowercase + single space) karke SHA-256 hash banata hai."""
    normalized = " ".join(text.lower().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def extract_target_from_text(text: str) -> str | None:
    """Agar apply_target nahi diya ho, toh JD text se email ya URL auto-detect karta hai."""
    email_match = EMAIL_REGEX.search(text)
    if email_match:
        return email_match.group(0)
    url_match = URL_REGEX.search(text)
    if url_match:
        return url_match.group(0)
    return None


# --- Abstract Base Adapter (Contract) ---
class BaseJobAdapter(ABC):
    @abstractmethod
    def parse(self, data) -> list[NormalizedJob]:
        pass


# --- Adapter 1: Excel / CSV Sheet ---
class ExcelJobAdapter(BaseJobAdapter):
    def __init__(self, filename: str):
        self.filename = filename.lower()

    def parse(self, file_bytes: bytes) -> list[NormalizedJob]:
        buffer = io.BytesIO(file_bytes)
        if self.filename.endswith(".csv"):
            df = pd.read_csv(buffer)
            source = "csv"
        else:
            df = pd.read_excel(buffer)
            source = "excel"

        # Column names ko lowercase + strip karo taaki "Company " aur "company" same treat hon
        df.columns = [str(col).strip().lower() for col in df.columns]
        jobs: list[NormalizedJob] = []

        for _, row in df.iterrows():
            company = str(row.get("company", "Unknown")).strip()
            role = str(row.get("role", "Intern")).strip()
            raw_jd = str(row.get("jd", row.get("description", f"{role} at {company}"))).strip()

            # Email ya Link kisi bhi column naam se utha lo
            target = (
                row.get("apply_target")
                or row.get("email")
                or row.get("apply_link")
                or row.get("link")
            )
            apply_target = str(target).strip() if pd.notna(target) else extract_target_from_text(raw_jd)

            jobs.append(
                NormalizedJob(
                    company=company,
                    role=role,
                    source_type=source,
                    apply_target=apply_target,
                    raw_jd=raw_jd,
                    jd_hash=compute_jd_hash(f"{company}:{role}:{raw_jd}"),
                )
            )
        return jobs


# --- Adapter 2: Raw Pasted Email / JD Text ---
class RawTextJobAdapter(BaseJobAdapter):
    def parse(self, data: dict) -> list[NormalizedJob]:
        company = data.get("company", "Unknown").strip()
        role = data.get("role", "Intern").strip()
        raw_jd = data["raw_jd"].strip()
        apply_target = data.get("apply_target") or extract_target_from_text(raw_jd)

        return [
            NormalizedJob(
                company=company,
                role=role,
                source_type="text",
                apply_target=apply_target,
                raw_jd=raw_jd,
                jd_hash=compute_jd_hash(f"{company}:{role}:{raw_jd}"),
            )
        ]