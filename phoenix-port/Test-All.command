#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
port_root="$(cd "$(dirname "$0")" && pwd)"
if bash "$port_root/scripts/test-all-mac.sh" "$@"; then result=0; else result=$?; fi
if [[ -t 0 ]]; then read -r -p 'Press Return to close. ' _; fi
exit "$result"
