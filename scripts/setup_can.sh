#!/usr/bin/env bash
set -euo pipefail
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"
if [[ "$(uname -s)" != Linux ]]; then echo "CAN configuration requires Linux." >&2; exit 1; fi
command -v ip >/dev/null || { echo "Install iproute2 first." >&2; exit 1; }
if [[ "${1:-}" == --check ]]; then exec ip -details link show type can; fi
interface="${1:-}"
if [[ ! "$interface" =~ ^[a-zA-Z0-9_-]+$ ]]; then echo "Usage: $0 --check | <CAN_INTERFACE> [BITRATE]" >&2; exit 1; fi
if [[ "$EUID" -ne 0 ]]; then echo "Run with sudo to activate a selected CAN interface." >&2; exit 1; fi
ip link set "$interface" down
ip link set "$interface" type can bitrate "${2:-1000000}"
ip link set "$interface" up
ip -details link show "$interface"
