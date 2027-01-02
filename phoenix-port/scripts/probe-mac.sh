#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
    echo "This probe requires macOS on Apple silicon (run outside Rosetta)." >&2
    exit 2
fi
if [[ $# -lt 1 || $# -gt 2 ]]; then
    echo 'Usage: bash scripts/probe-mac.sh "/Applications/Discord Development.app" [report.probe.json]' >&2
    exit 2
fi
port_root="$(cd "$(dirname "$0")/.." && pwd)"
report_path="$port_root/build/mac.probe.json"
if [[ $# -eq 2 ]]; then report_path="$2"; fi
mkdir -p "$port_root/build" "$(dirname "$report_path")"
xcrun swift "$port_root/scripts/probe-mac.swift" "$1" "$report_path"
xcrun clang++ -std=c++17 -fobjc-arc -Wall -Wextra -Werror -Wno-nullability-completeness \
    -arch arm64 -mmacosx-version-min=13.0 -framework Foundation \
    "$port_root/native/VPBridge.mm" "$port_root/native/main.mm" \
    -o "$port_root/build/bridge-probe"
echo "Report: $report_path"
echo "Built transport harness: $port_root/build/bridge-probe"
echo "Phoenix native hooks are still unverified. The app was not modified."
