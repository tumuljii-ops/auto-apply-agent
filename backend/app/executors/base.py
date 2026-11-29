import os
from datetime import date
import redis

redis_client = redis.from_url(
    os.getenv("REDIS_URL", "redis://localhost:6379/0"),
    decode_responses=True,
)


def check_daily_limit(platform: str, max_per_day: int) -> tuple[bool, int]:
    """
    Checks if today's limit for a platform is reached.
    Returns (allowed: bool, current_count: int).
    """
    today = date.today().isoformat()
    key = f"daily_limit:{platform}:{today}"
    current = int(redis_client.get(key) or 0)

    if current >= max_per_day:
        return False, current

    new_count = redis_client.incr(key)
    redis_client.expire(key, 86400)  # Auto-reset after 24 hours
    return True, new_count


class BaseExecutor:
    platform_name: str = "base"
    daily_limit: int = 10

    def execute(self, task: dict) -> dict:
        raise NotImplementedError("Each platform must implement execute()")
