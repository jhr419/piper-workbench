#!/usr/bin/env bash
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"
prepare_backend
if [[ ! -f "$PROJECT_ROOT/frontend/dist/index.html" ]]; then
  prepare_frontend
  npm --prefix "$PROJECT_ROOT/frontend" run build
fi
exec "$VENV_DIR/bin/python" -m backend.main "$@"
