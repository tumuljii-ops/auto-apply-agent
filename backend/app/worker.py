import json
import os
import time
import redis

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
QUEUE_NAME = "approved_applications_queue"

r = redis.from_url(REDIS_URL, decode_responses=True)


def run_worker():
    print(f"Worker started! Waiting for approved applications on '{QUEUE_NAME}'...")
    while True:
        # BRPOP waits quietly until a new item arrives in the Redis list (uses 0% CPU while waiting)
        _, raw_task = r.brpop(QUEUE_NAME)
        task = json.loads(raw_task)

        print(f"\n[PICKED UP] Application ID: {task['application_id']}")
        print(f"  Subject : {task['subject']}")
        print("  Sending email... (Phase 4 Gmail sender will plug in right here)")
        time.sleep(1)  # Simulates sending time
        print(f"[DONE] Application {task['application_id']} processed!")


if __name__ == "__main__":
    run_worker()