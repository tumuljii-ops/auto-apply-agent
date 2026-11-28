from pydantic import BaseModel


class NormalizedJob(BaseModel):
    company: str
    role: str
    source_type: str                 # "excel", "csv", "text", "url"
    apply_target: str | None = None  # HR email ya application URL
    raw_jd: str                      # Poora Job Description text
    jd_hash: str                     # SHA-256 hash (Redis cache & DB dedup ke liye)


class RawTextJobRequest(BaseModel):
    company: str = "Unknown"
    role: str = "Software / AI Intern"
    apply_target: str | None = None
    raw_jd: str