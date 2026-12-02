import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    LargeBinary,
    String,
    Text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from pgvector.sqlalchemy import Vector
from app.db.session import Base


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email = Column(String(255), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    gmail_oauth_token = Column(Text, nullable=True)  # Baad mein Gmail API ke liye
    byok_api_key = Column(Text, nullable=True)       # Friends apni API key daal sakein
    resume_pdf = Column(LargeBinary, nullable=True)
    resume_filename = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class ResumeChunk(Base):
    __tablename__ = "resume_chunks"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    chunk_text = Column(Text, nullable=False)
    # 768 dimensions (Gemini text-embedding-004 / HuggingFace standard)
    embedding = Column(Vector(768), nullable=False)

    __table_args__ = (
        # Scaling Pattern #3: HNSW Index for fast cosine similarity search
        Index(
            "ix_resume_chunks_embedding_hnsw",
            embedding,
            postgresql_using="hnsw",
            postgresql_with={"m": 16, "ef_construction": 64},
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
    )


class Job(Base):
    __tablename__ = "jobs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    jd_hash = Column(String(64), unique=True, index=True, nullable=False)  # SHA-256 hash
    company = Column(String(255), nullable=False)
    role = Column(String(255), nullable=False)
    source_type = Column(String(50), nullable=False)  # excel, email, url
    apply_target = Column(Text, nullable=True)        # HR email ya portal URL
    parsed_jd_json = Column(JSONB, nullable=False)    # Structured skills, referral info, etc.
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class Application(Base):
    __tablename__ = "applications"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    job_id = Column(UUID(as_uuid=True), ForeignKey("jobs.id", ondelete="CASCADE"), nullable=False)
    # Scaling Pattern #2: Idempotency Key ("user_id:job_id")
    idempotency_key = Column(String(255), unique=True, index=True, nullable=False)
    match_score = Column(Float, nullable=True)
    missing_skills = Column(JSONB, nullable=True)     # e.g., ["Kubernetes", "Kafka"]
    status = Column(String(50), default="QUEUED")     # QUEUED, PENDING_APPROVAL, LOW_MATCH_WARNING, APPLIED, SKIPPED
    thread_id = Column(String(255), nullable=True)    # LangGraph HITL checkpoint ID
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))