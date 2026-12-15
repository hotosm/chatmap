import json
from pathlib import Path

SCHEMA_FILE = Path(__file__).parent / "openapi.json"


def schema_text() -> str:
    from main import app

    return json.dumps(app.openapi(), indent=2, ensure_ascii=False) + "\n"


if __name__ == "__main__":
    SCHEMA_FILE.write_text(schema_text(), encoding="utf-8")
