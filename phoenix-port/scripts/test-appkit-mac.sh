#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
port_root="$(cd "$(dirname "$0")/.." && pwd)"
[[ "$(uname -s)" == Darwin ]] || { echo 'This check requires the macOS SDK.' >&2; exit 1; }
check_dir="$(mktemp -d)"
trap 'rm -rf "$check_dir"' EXIT
node "$port_root/scripts/build.mjs" --dev
node --jitless "$port_root/dist/appkit-smoke.js"
xcrun clang++ -std=c++17 -fobjc-arc -Wall -Wextra -Werror -mmacosx-version-min=13.0 \
    "$port_root/native/VPDraftAdapter.mm" "$port_root/native/VPHostProcess.mm" "$port_root/native/appkit-test.mm" \
    -framework AppKit -framework Foundation -o "$check_dir/appkit-test"
"$check_dir/appkit-test" "$(command -v node)" "$port_root/dist/appkit-host.js" "$check_dir/settings.json"
xcrun clang -std=c11 -Wall -Wextra -Werror -arch arm64 -mmacosx-version-min=13.0 \
    -DVP_NATIVE_INTEGRATION '-DVP_BUILD_ID="00000000000000000000000000000011"' \
    -c "$port_root/native/VPLoader.c" -o "$check_dir/loader.o"
xcrun clang++ -std=c++17 -fobjc-arc -Wall -Wextra -Werror -arch arm64 -mmacosx-version-min=13.0 \
    '-DVP_BUILD_ID="00000000000000000000000000000011"' -dynamiclib "$check_dir/loader.o" \
    "$port_root/native/VPDraftAdapter.mm" "$port_root/native/VPHostProcess.mm" "$port_root/native/VPIntegration.mm" \
    -framework AppKit -framework Foundation -o "$check_dir/libVencordPhoenix.dylib"
codesign --force --sign - --options runtime "$check_dir/libVencordPhoenix.dylib"
codesign --verify --strict "$check_dir/libVencordPhoenix.dylib"
echo 'ARM64 integration library compiled and signed for the local harness.'
