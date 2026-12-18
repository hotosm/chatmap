import json
import os
from pathlib import Path

SCHEMA_FILE = Path(__file__).parent / "openapi.json"


def schema_text() -> str:
    os.environ.setdefault("HANKO_API_URL", "http://localhost:8002")
    os.environ.setdefault("COOKIE_SECRET", "dev-secret-key-min-32-bytes-long!")

    from main import app

    return json.dumps(app.openapi(), indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    SCHEMA_FILE.write_text(schema_text(), encoding="utf-8")
