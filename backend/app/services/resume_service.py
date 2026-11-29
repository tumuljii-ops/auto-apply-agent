import io
import re
from pypdf import PdfReader
from app.core.config import settings

from google import genai
from google.genai import types

# Gemini client (ek baar initialize hoga)
client = genai.Client(api_key=settings.GEMINI_API_KEY)

# Common resume section headings (case-insensitive)
SECTION_PATTERN = re.compile(
    r"(?im)^(education|experience|work experience|internships|projects|technical skills|skills|achievements|certifications|publications|leadership|positions of responsibility)\b.*$"
)


def extract_text_from_pdf(file_bytes: bytes) -> str:
    """Uploaded PDF ke raw bytes se clean text nikalta hai."""
    reader = PdfReader(io.BytesIO(file_bytes))
    pages_text = []
    for page in reader.pages:
        text = page.extract_text()
        if text:
            pages_text.append(text.strip())
    return "\n".join(pages_text)


def chunk_text(text: str, max_chunk_size: int = 600, overlap: int = 100) -> list[str]:
    """Hybrid Chunking: Pehle sections mein todta hai, bade sections pe sliding window lagata hai."""
    if not text.strip():
        return []

    matches = list(SECTION_PATTERN.finditer(text))
    sections = []

    if not matches:
        sections.append(("GENERAL", text))
    else:
        if matches[0].start() > 0:
            sections.append(("HEADER", text[: matches[0].start()]))

        for i, match in enumerate(matches):
            title = match.group(1).upper()
            start = match.end()
            end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
            sections.append((title, text[start:end]))

    final_chunks = []
    for title, content in sections:
        clean = " ".join(content.split())
        if not clean:
            continue

        if len(clean) <= max_chunk_size:
            final_chunks.append(f"[{title}] {clean}")
        else:
            start = 0
            while start < len(clean):
                piece = clean[start : start + max_chunk_size]
                final_chunks.append(f"[{title}] {piece}")
                start += max_chunk_size - overlap

    return final_chunks


def generate_embeddings(chunks: list[str]) -> list[list[float]]:
    """Saare chunks ko ek hi batch call mein 768-dim vectors mein convert karta hai."""
    if not chunks:
        return []

    response = client.models.embed_content(
        model="gemini-embedding-001",
        contents=chunks,
        config=types.EmbedContentConfig(output_dimensionality=768),
    )
    return [emb.values for emb in response.embeddings]