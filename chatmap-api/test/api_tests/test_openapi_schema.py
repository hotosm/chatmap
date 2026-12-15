import os
from pathlib import Path

os.environ.setdefault("HANKO_API_URL", "http://localhost:8002")
os.environ.setdefault("COOKIE_SECRET", "dev-secret-key-min-32-bytes-long!")

from export_openapi import SCHEMA_FILE, schema_text


def test_the_schema_in_the_repository_is_the_one_the_api_describes_today():
    stored = Path(SCHEMA_FILE).read_text(encoding="utf-8")

    assert stored == schema_text(), "Run `python export_openapi.py` in chatmap-api and commit openapi.json"
