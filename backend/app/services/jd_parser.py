from pathlib import Path
from dotenv import load_dotenv
load_dotenv(Path(__file__).resolve().parents[2] / ".env")
import json
import redis.asyncio as aioredis
from google import genai
from google.genai import errors, types
from pydantic import BaseModel

from app.core.config import settings

# 1. Async Redis Client
redis_client = aioredis.from_url(settings.REDIS_URL, decode_responses=True)

from dotenv import load_dotenv

load_dotenv()

# 2. Gemini Client
genai_client = genai.Client(
    http_options=types.HttpOptions(
        retry_options=types.HttpRetryOptions(
            attempts=2,
            initial_delay=1.0,
            max_delay=3.0,
        )
    )
)

# 3. Fallback Chain (Less-busy fast models first)
FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.8-flash",
]

class ParsedJD(BaseModel):
    required_skills: list[str]
    preferred_skills: list[str]
    experience_level: str  # e.g., "Intern", "Fresher", "1-3 years"
    summary: str


async def parse_jd_with_cache(raw_jd: str, jd_hash: str) -> tuple[dict, bool]:
    """
    Cache-Aside Pattern + Model Fallback Chain:
    - Pehle Redis check karta hai.
    - Miss hone par fallback models se structured JSON extract karke Redis mein 24h ke liye cache karta hai.
    """
    cache_key = f"jd_cache:{jd_hash}"

    # Step 1: Check Redis Cache
    cached = await redis_client.get(cache_key)
    if cached:
        return json.loads(cached), True  # Cache HIT!

    # Step 2: Cache MISS -> Call Gemini with automatic fallback
    prompt = f"""
    Extract structured job requirements from the following Job Description.
    Be strictly factual; do not invent skills not mentioned in the text.

    Job Description:
    {raw_jd}
    """

    last_error = None
    parsed_data = None

    for model_name in FALLBACK_MODELS:
        try:
            response = genai_client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ParsedJD,
                    temperature=0.0,
                ),
            )
            parsed_data = json.loads(response.text)
            break
        except (errors.ServerError, errors.ClientError) as e:
            last_error = e
            continue

    if parsed_data is None:
        raise RuntimeError(f"All fallback Gemini models failed. Last error: {last_error}")

    # Step 3: Save to Redis with 24-hour TTL (86400 seconds)
    await redis_client.set(cache_key, json.dumps(parsed_data), ex=86400)
    return parsed_data, False  # Cache MISS (now cached)