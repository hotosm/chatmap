#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$ROOT_DIR/compose.dev.yml"

BUILD=true
NO_CACHE=false
KEEP_SESSIONS=false
DOWN_ONLY=false
FOLLOW_LOGS=false

usage() {
  cat <<'EOF'
Usage: ./reset-dev.sh [options]

Resets the development stack (compose.dev.yml) from scratch:
  1. Stops and removes ChatMap containers, networks, and volumes
     (DB, Hanko DB/config, SeaweedFS S3, node_modules, and .venv).
  2. Clears local persisted directories (./media, ./data, and ./sessions).
  3. Rebuilds and starts all services with fresh migrations.

Options:
  --no-build       Skip rebuilding images before starting (faster)
  --no-cache       Rebuild images without cache (build --no-cache)
  --keep-sessions  Keep ./sessions (linked WhatsApp devices)
  --down-only      Only stop and clean containers, volumes, and local data
  -f, --logs       Follow logs after starting (docker compose logs -f)
  -h, --help       Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-build)
      BUILD=false
      shift
      ;;
    --no-cache)
      BUILD=true
      NO_CACHE=true
      shift
      ;;
    --keep-sessions)
      KEEP_SESSIONS=true
      shift
      ;;
    --down-only)
      DOWN_ONLY=true
      shift
      ;;
    -f|--logs)
      FOLLOW_LOGS=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if ! docker info >/dev/null 2>&1; then
  echo "Error: Docker is not running or you do not have permission to access it." >&2
  exit 1
fi

cd "$ROOT_DIR"

compose() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

clean_host_dir() {
  local dir="$1"
  if [[ -d "$dir" ]]; then
    # Use alpine so files created as root inside containers can be removed without sudo
    docker run --rm -v "$dir:/target" alpine:latest sh -c 'find /target -mindepth 1 -delete'
  else
    mkdir -p "$dir"
  fi
}

wait_for_http() {
  local name="$1"
  local url="$2"
  local timeout="${3:-60}"
  local elapsed=0

  printf "  Waiting for %s (%s)..." "$name" "$url"
  while (( elapsed < timeout )); do
    if curl -fsS -o /dev/null "$url" 2>/dev/null; then
      echo " OK (${elapsed}s)"
      return 0
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done

  echo " still starting (timeout ${timeout}s; check logs with: docker compose -f compose.dev.yml logs -f)"
  return 1
}

echo "==> 1/4 Stopping ChatMap containers and removing volumes..."
compose down --volumes --remove-orphans

echo "==> 2/4 Clearing local data (media, data$( [[ "$KEEP_SESSIONS" == false ]] && echo ", sessions" ))..."
clean_host_dir "$ROOT_DIR/media"
clean_host_dir "$ROOT_DIR/data"
if [[ "$KEEP_SESSIONS" == false ]]; then
  clean_host_dir "$ROOT_DIR/sessions"
else
  echo "    (Keeping ./sessions due to --keep-sessions)"
fi

if [[ "$DOWN_ONLY" == true ]]; then
  echo "==> Done: environment cleaned (--down-only)."
  exit 0
fi

echo "==> 3/4 Starting services from scratch..."
if [[ "$NO_CACHE" == true ]]; then
  compose build --no-cache
  compose up -d --force-recreate
elif [[ "$BUILD" == true ]]; then
  compose up -d --build --force-recreate
else
  compose up -d --force-recreate
fi

if [[ "$FOLLOW_LOGS" == true ]]; then
  echo "==> 4/4 Following logs (Ctrl+C to exit)..."
  exec compose logs -f
fi

echo "==> 4/4 Checking main services..."
wait_for_http "API" "http://localhost:8000/openapi.json" 60 || true
wait_for_http "Hanko" "http://localhost:8002/health/ready" 60 || true
wait_for_http "MailHog" "http://localhost:8025" 30 || true
wait_for_http "UI (Vite)" "http://localhost:5173" 120 || true

echo ""
compose ps
echo ""
echo "ChatMap started from scratch:"
echo "  - UI:         http://localhost:5173"
echo "  - API:        http://localhost:8000 (docs: http://localhost:8000/docs)"
echo "  - Connector:  http://localhost:8001"
echo "  - Hanko Auth: http://localhost:8002"
echo "  - MailHog:    http://localhost:8025"
echo "  - S3:         http://localhost:8333"
echo "  - Postgres:   localhost:5432"
echo "  - Redis:      localhost:6380"
echo ""
echo "To follow logs: docker compose -f compose.dev.yml logs -f"
