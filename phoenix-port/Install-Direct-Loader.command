#!/bin/bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -u
port_root="$(cd "$(dirname "$0")" && pwd)" || exit 1
python3 "$port_root/scripts/direct_loader.py" --interactive --launch "$@"
status=$?
if [[ -t 0 ]]; then
    read -r -p 'Press Return to close this window. ' reply
fi
exit "$status"
