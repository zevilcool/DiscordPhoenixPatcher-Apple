#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
    echo "Native gate requires an Apple silicon Mac outside Rosetta." >&2
    exit 2
fi
if [[ $# -lt 1 || $# -gt 3 ]]; then
    echo 'Usage: bash scripts/native-gate.sh NODE_EXECUTABLE [SIGNING_IDENTITY] [REPORT_PATH]' >&2
    exit 2
fi
port_root="$(cd "$(dirname "$0")/.." && pwd)"
runtime_path="$1"
identity="-"
if [[ $# -ge 2 ]]; then identity="$2"; fi
report_path="$port_root/build/native-gate.probe.json"
if [[ $# -eq 3 ]]; then report_path="$3"; fi
gate_dir="$(mktemp -d "$port_root/build-native-gate.XXXXXX")"
trap 'rm -rf "$gate_dir"' EXIT
xcrun clang++ -std=c++17 -fobjc-arc -Wall -Wextra -Werror -Wno-nullability-completeness \
    -arch arm64 -mmacosx-version-min=13.0 -framework Foundation -dynamiclib \
    -install_name '@rpath/libVPBridge.dylib' "$port_root/native/VPBridge.mm" \
    -o "$gate_dir/libVPBridge.dylib"
xcrun clang++ -std=c++17 -fobjc-arc -Wall -Wextra -Werror -Wno-nullability-completeness \
    -arch arm64 -mmacosx-version-min=13.0 -framework Foundation \
    "$port_root/native/main.mm" -L "$gate_dir" -lVPBridge \
    -Wl,-rpath,@executable_path -o "$gate_dir/bridge-probe"
"$runtime_path" "$port_root/scripts/sign-native.mjs" "$gate_dir/libVPBridge.dylib" \
    "$gate_dir/bridge-probe" "$identity" "$gate_dir/signing.json"
"$runtime_path" "$port_root/scripts/native-smoke.mjs" "$gate_dir/bridge-probe" "$gate_dir/signing.json" "$report_path"
