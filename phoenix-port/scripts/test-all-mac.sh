#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
port_root="$(cd "$(dirname "$0")/.." && pwd)"
if ! command -v node >/dev/null 2>&1; then
    echo 'Install Node.js 24 for macOS ARM64, then run this command again.' >&2
    exit 1
fi
exec node "$port_root/scripts/test-all.mjs" "$@"
