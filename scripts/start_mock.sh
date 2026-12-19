#!/usr/bin/env bash
set -euo pipefail
export PIPER_MOCK=1
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/start.sh" "$@"
