import json
import os
import redis
from dotenv import load_dotenv
from app.executors import EXECUTORS

load_dotenv()

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
QUEUE_NAME = "approved_applications_queue"

r = redis.from_url(REDIS_URL, decode_responses=True)


def run_worker():
    print(f"Worker started! Loaded plugins: {list(EXECUTORS.keys())}")
    while True:
        _, raw_task = r.brpop(QUEUE_NAME)
        task = json.loads(raw_task)

        platform = task.get("platform", "email")
        executor = EXECUTORS.get(platform)

        print(f"\n[PICKED UP] App {task['application_id']} -> Platform: {platform}")
        if not executor:
            print(f"[SKIPPED] No plugin found for platform '{platform}'")
            continue

        result = executor.execute(task)
        print(f"[{result['status']}] {result['message']}")


if __name__ == "__main__":
    run_worker()