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
[[ "$(uname -m)" == arm64 ]] || { echo 'The bundled runtime check requires Apple silicon.' >&2; exit 1; }
python3 "$port_root/scripts/prepare-native-payload.py" --output "$check_dir/native-payload" --cache "$check_dir/node.tar.gz"
python3 - "$check_dir/empty.plist" <<'PY'
from pathlib import Path
import plistlib
import sys
Path(sys.argv[1]).write_bytes(plistlib.dumps({}))
PY
codesign --force --sign - --options runtime --entitlements "$check_dir/empty.plist" "$check_dir/native-payload/node"
codesign --verify --strict "$check_dir/native-payload/node"
python3 - "$check_dir/native-payload/node" <<'PY'
import plistlib
import subprocess
import sys
result = subprocess.run(['/usr/bin/codesign', '--display', '--entitlements', ':-', sys.argv[1]], check=True, capture_output=True)
assert not result.stdout.strip() or plistlib.loads(result.stdout) == {}, 'Unexpected runtime entitlements'
PY
env -i HOME="$check_dir" PATH=/usr/bin:/bin LANG=en_US.UTF-8 "$check_dir/native-payload/node" \
    --jitless "$check_dir/native-payload/port/dist/appkit-smoke.js"
"$check_dir/appkit-test" "$check_dir/native-payload/node" "$check_dir/native-payload/port/dist/appkit-host.js" "$check_dir/signed-settings.json"
echo 'Bundled ARM64 runtime passed without JIT or entitlement exceptions.'
