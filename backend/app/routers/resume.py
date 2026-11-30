from pathlib import Path
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import ResumeChunk, User
from app.db.session import get_db
from app.routers.auth import get_current_user
from app.services.resume_service import (
    chunk_text,
    extract_text_from_pdf,
    generate_embeddings,
)

router = APIRouter(prefix="/resume", tags=["Resume & RAG"])


@router.get("/status")
async def get_resume_status(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    count = await db.scalar(
        select(func.count())
        .select_from(ResumeChunk)
        .where(ResumeChunk.user_id == current_user.id)
    )
    pdf_path = Path("uploads") / f"resume_{current_user.id}.pdf"
    if not pdf_path.exists():
        pdf_path = Path("uploads") / "latest_resume.pdf"

    return {
        "has_resume": (count or 0) > 0,
        "total_chunks": count or 0,
        "file_attached": pdf_path.exists(),
        "file_size_kb": round(pdf_path.stat().st_size / 1024, 1) if pdf_path.exists() else 0,
    }


@router.get("/file")
async def get_resume_file(current_user: User = Depends(get_current_user)):
    for fname in (f"resume_{current_user.id}.pdf", "latest_resume.pdf"):
        p = Path("uploads") / fname
        if p.exists():
            return FileResponse(p, media_type="application/pdf", filename="Resume.pdf")
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Resume PDF not found on disk. Re-upload in My Resume.",
    )


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_resume(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    # 1. Basic validation: sirf PDF allow karo
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only PDF files are supported.",
        )

    # 2. File ke raw bytes RAM mein read karo & overwrite old PDF on disk
    file_bytes = await file.read()
    upload_dir = Path("uploads")
    upload_dir.mkdir(parents=True, exist_ok=True)
    (upload_dir / f"resume_{current_user.id}.pdf").write_bytes(file_bytes)
    (upload_dir / "latest_resume.pdf").write_bytes(file_bytes)

    raw_text = extract_text_from_pdf(file_bytes)
    if not raw_text.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not extract text from PDF. Make sure it is not a scanned image.",
        )

    # 3. Hybrid Chunking + Batch Embeddings
    chunks = chunk_text(raw_text)
    vectors = generate_embeddings(chunks)

    # 4. Purane chunks delete karo aur naye chunks bulk-insert karo (Single Transaction)
    await db.execute(delete(ResumeChunk).where(ResumeChunk.user_id == current_user.id))

    new_rows = [
        ResumeChunk(
            user_id=current_user.id,
            chunk_text=text,
            embedding=vec,
        )
        for text, vec in zip(chunks, vectors)
    ]
    db.add_all(new_rows)
    await db.commit()

    return {
        "message": "Resume processed and indexed successfully!",
        "total_chunks": len(new_rows),
        "preview": [c[:100] + "..." for c in chunks[:3]],
    }


@router.get("/search")
async def search_resume(
    query: str,
    top_k: int = 3,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Test endpoint: JD ya skill query dekar pgvector HNSW semantic search verify karo."""
    query_vector = generate_embeddings([query])[0]

    distance = ResumeChunk.embedding.cosine_distance(query_vector).label("distance")
    stmt = (
        select(ResumeChunk.chunk_text, distance)
        .where(ResumeChunk.user_id == current_user.id)
        .order_by(distance)
        .limit(top_k)
    )
    rows = (await db.execute(stmt)).all()

    return {
        "query": query,
        "matches": [
            {
                "similarity_score": round(1 - row.distance, 4),
                "chunk_text": row.chunk_text,
            }
            for row in rows
        ],
    }


@router.delete("/")
async def delete_resume(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await db.execute(delete(ResumeChunk).where(ResumeChunk.user_id == current_user.id))
    await db.commit()
    for fname in (f"resume_{current_user.id}.pdf", "latest_resume.pdf"):
        p = Path("uploads") / fname
        if p.exists():
            p.unlink()
    return {"status": "deleted", "message": "Old resume deleted cleanly."}