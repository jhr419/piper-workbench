#!/usr/bin/env bash
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"
VENV_DIR="${VENV_DIR:-$PROJECT_ROOT/.venv}"
PYTHON_BIN="${PYTHON_BIN:-python3}"
prepare_backend() {
  if [[ ! -x "$VENV_DIR/bin/python" ]]; then "$PYTHON_BIN" -m venv "$VENV_DIR"; fi
  if ! "$VENV_DIR/bin/python" -c 'import fastapi, uvicorn, numpy, scipy, PIL, cv2, dotenv, pydantic, piper_control' 2>/dev/null; then
    "$VENV_DIR/bin/python" -m pip install -r "$PROJECT_ROOT/backend/requirements.txt"
  fi
}
prepare_frontend() {
  if [[ ! -d "$PROJECT_ROOT/frontend/node_modules" ]]; then npm --prefix "$PROJECT_ROOT/frontend" ci; fi
}
