
import json
import os
import time
import redis
from dotenv import load_dotenv
from app.executors import EXECUTORS

load_dotenv()

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
QUEUE_NAME = "approved_applications_queue"


def create_redis_client() -> redis.Redis:
    return redis.from_url(
        REDIS_URL,
        decode_responses=True,
        socket_keepalive=True,
        socket_timeout=20,
        socket_connect_timeout=10,
        retry_on_timeout=True,
        health_check_interval=15,
    )


def run_worker():
    print(f"Worker started! Loaded plugins: {list(EXECUTORS.keys())}")
    r = create_redis_client()

    while True:
        try:
            # Poll with a 10s timeout instead of blocking forever so Windows sleep/wake never hangs the socket
            item = r.brpop(QUEUE_NAME, timeout=10)
            if not item:
                continue

            _, raw_task = item
            try:
                task = json.loads(raw_task)
            except json.JSONDecodeError as err:
                print(f"[ERROR] Invalid JSON task payload skipped: {err}")
                continue

            app_id = task.get("application_id", "unknown")
            platform = task.get("platform", "email")
            executor = EXECUTORS.get(platform)

            print(f"\n[PICKED UP] App {app_id} -> Platform: {platform}")
            if not executor:
                print(f"[SKIPPED] No plugin found for platform '{platform}'")
                continue

            try:
                result = executor.execute(task)
                print(f"[{result.get('status', 'DONE')}] {result.get('message', '')}")
            except Exception as exec_err:
                print(f"[FAILED] App {app_id} execution error: {exec_err}")

        except redis.exceptions.RedisError as redis_err:
            print(f"[REDIS RECONNECT] {redis_err} — reconnecting in 3s...")
            time.sleep(3)
            try:
                r.close()
            except Exception:
                pass
            r = create_redis_client()

        except KeyboardInterrupt:
            print("\nWorker stopped cleanly.")
            break

        except Exception as err:
            print(f"[WORKER ERROR] Unexpected error: {err} — continuing in 3s...")
            time.sleep(3)


if __name__ == "__main__":
    run_worker()