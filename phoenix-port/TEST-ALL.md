# Run the complete automated test batch

On the tester's Apple silicon Mac, extract the tester ZIP and run this from the
directory containing `phoenix-port`:

```sh
bash phoenix-port/scripts/test-all-mac.sh "/Applications/Discord Development.app"
```

The Mac needs Node.js 24 for ARM64, Python 3 and Xcode Command Line Tools. Use the
original Phoenix 2.0.102043 app. The tester ZIP includes pinned, portable
TypeScript development tools and their licenses, so pnpm and a package download
are unnecessary. A source checkout without those tools uses
`pnpm install --frozen-lockfile --ignore-scripts` automatically when needed.

You can also double-click `phoenix-port/Test-All.command`; it uses that default
app path and waits before closing the terminal window.

The batch runs the development build, test type checking, every Node test file,
the Python auditor and observation-recorder tests, the companion/worker smoke
test, the coverage catalog, the read-only Mac app probe and the independent
signed native bridge harness. Each stage continues after another stage fails
when it can run independently. Tests have time limits. No plugin needs a manual
toggle or separate command.

Version 0.0.7 corrects the standalone bridge's signing modes. Its default ad hoc
mode uses ordinary local development signatures, verifies both files, and
reports `hardenedRuntime=false` and `sameTeamVerified=false`. A supplied Apple
identity uses hardened runtime and requires a matching Team ID on the probe
and its library. This addresses the Team ID load error in the 0.0.6 report.
The January 1, 2027 tester report confirms this ad hoc native harness passes
on Apple silicon. All 45 Node and 12 Python tests passed. The supplied-identity
mode and real Phoenix loading remain unverified. See
[Mac test results](MAC-TEST-RESULTS-0.0.7.md) for the exact scope and blockers.

A validly signed app with a different executable hash or runtime setting is
reported as a blocked pinned fixture. Its observed and expected hashes appear
in `fixture.json`. The original fixture pin is retained. Invalid signatures,
incorrect bundle metadata and failed bridge tests still fail. A changed app
does not prevent the independent bridge test from running.

At the end, send back the ZIP printed after **Send back:**. A new dated report
directory is created under `phoenix-port/reports` for every run. It contains:

- `SUMMARY.md`: results and blockers.
- `report.json`: environment, source fingerprint, stages and plugin results.
- `plugins.csv`: one row for each of the 92 milestone plugins.
- `node-tests.json`: individual automated test names and results.
- Build/Python logs and sanitized fixture evidence when available.

Reports omit test message bodies, private authentication descriptors and test
error values. The batch uses temporary settings and synthetic drafts. It reads
the Phoenix bundle, builds and signs its own probe, and makes local IPC/HTTP
requests. It does not launch or modify Phoenix, log in, or send Discord messages.
The LLDB observation recorder is tested with fixtures; no debugger is attached.

**Current scope:** nine partial logic ports have automated comparisons with
pinned Vencord sources. The other 83 milestone implementations are blocked. All
92 live Phoenix checks and exact native UI checks are blocked by the missing
native integration. A passing logic fixture or signed standalone harness cannot
certify a working Phoenix plugin. There are currently **0/92 verified in Phoenix**.

Exit codes are `0` for a complete pass, `1` for failed/interrupted checks, and `2`
when available checks pass but required work is blocked. Exit `2` is expected
with the current port. Mac-specific checks have not been executed on the Linux
development machine.

Optional arguments:

```sh
# Select a new output directory (existing directories are refused).
bash phoenix-port/scripts/test-all-mac.sh "/path/to/Discord Development.app" \
    --out "$HOME/Desktop/phoenix-test-report"

# Use a signing identity already in the Mac's keychain instead of local ad hoc signing.
bash phoenix-port/scripts/test-all-mac.sh --signing-identity "IDENTITY NAME"

# Development machines without macOS can run the portable batch.
bash phoenix-port/scripts/test-all-mac.sh --portable
```
