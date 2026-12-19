#!/usr/bin/env bash
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"
prepare_backend
prepare_frontend
HOST_VALUE="$("$VENV_DIR/bin/python" -c 'from backend.config import HOST; print(HOST)')"
PORT_VALUE="$("$VENV_DIR/bin/python" -c 'from backend.config import PORT; print(PORT)')"
backend_pid= frontend_pid=
cleanup() {
  trap - EXIT INT TERM
  [[ -z "$backend_pid" ]] || kill "$backend_pid" 2>/dev/null || true
  [[ -z "$frontend_pid" ]] || kill "$frontend_pid" 2>/dev/null || true
  wait || true
}
trap cleanup EXIT INT TERM
"$VENV_DIR/bin/python" -m uvicorn backend.main:app --reload --host "$HOST_VALUE" --port "$PORT_VALUE" &
backend_pid=$!
# Run Vite directly so cleanup owns the server process.
(cd "$PROJECT_ROOT/frontend" && exec node node_modules/vite/bin/vite.js --host 0.0.0.0) &
frontend_pid=$!
while kill -0 "$backend_pid" 2>/dev/null && kill -0 "$frontend_pid" 2>/dev/null; do sleep 0.2; done
