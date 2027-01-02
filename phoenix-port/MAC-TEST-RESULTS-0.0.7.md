# Mac tester 0.0.7 results

The uploaded January 1, 2027 report contains no failed stages. Its overall
result is **blocked**, exit 2: 11 stages passed and two remain blocked.
The reported source fingerprint matches the local 0.0.7 source.

| Check | Evidence |
| --- | --- |
| Runtime | macOS ARM64 process, Node.js v24.24.0; reported Darwin release 27.2.0 |
| Build and test type checking | Passed |
| Node tests | 45 passed; none failed, skipped or cancelled |
| Python tests | 12 passed |
| Companion and worker smoke test | Passed |
| Xcode command line tool discovery | Passed |
| Signed native harness | Its own probe loaded the bridge dylib and passed both harness and unverified-native modes |
| Harness signing | Local ad hoc signatures verified; hardened runtime and matching Team IDs were not tested |
| Phoenix fixture | Signature, ARM64, bundle ID and version passed; executable pin and hardened runtime did not match |
| Live Phoenix plugins | 0/92 verified; adapter, loader, hooks and exact native plugin UI remain missing |

The nine partial logic ports with passing automated fixtures are
AnonymiseFileNames, CharacterCounter, ClearURLs, NoReplyMention, SendTimestamps,
SilentMessageToggle, SilentTyping, TextReplace and Unindent. These results
exercise synthetic drafts and pinned source comparisons. They do not establish
that those plugins run inside Phoenix. The other 83 milestone implementations
remain blocked. The upstream catalog denominator is 167.

The successful native harness confirms that the 0.0.6 ad hoc signature and
Team ID load error was resolved for this tester. It does not load code into
Discord. It does not verify companion AppKit packaging or Finder launch.

The tester's Phoenix 2.0.102043 executable has SHA-256:

```text
c9319a604ce6bf860b1b5738ddbac38381957613570ef45ef8e221c40060aac2
```

The original executable pin remains:

```text
4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437
```

The report does not establish why this app differs. Its current signature
verifies, but that alone does not establish the original signed fixture.
Do not replace the expected hash or remove the hardened runtime requirement
to turn this result into a pass. Accepting the original fixture and implementing
the live loader/hooks are separate requirements. Repeating the same tests
against the same inputs will not satisfy either.

Report provenance:

```text
Tester ZIP SHA-256:
4685fb3c9108b68e6df7159c0ba74fb65a8dcb90a5ccdf4f20d87bba1eab2c99

Uploaded report ZIP SHA-256:
2a3f6cf346d4b49bdb3a673b39a8f469dcac0fda35aba24b4eecafac9f6b588e

Reported and locally verified source fingerprint:
4bf1ad247d0872d8b75185d69c2949ea91dd78e21b28756f74db4cb1ef85f6f6

Report interval (UTC):
2027-01-01T15:42:56.144Z to 2027-01-01T15:43:05.776Z
```

The report's 45 Node test events, summary, 92 plugin matrix rows and aggregate
statuses were cross-checked. This is analysis of supplied tester evidence,
not a separate Mac execution by the reviewer.
