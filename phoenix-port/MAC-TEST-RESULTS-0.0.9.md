# Direct loader 0.0.9 Mac report

Supplied report ZIP SHA-256:
07d7f8e69cc77abe3b18a800483f224565c8145aa4135c9ce12069c8a76156bb

The report records a successful manual Finder launch of the copied app and a
matching native bootstrap. The user confirmed that its window stayed open for
at least 30 seconds. The screenshot shows Phoenix displaying No Access for an
account without rollout access. Version 0.0.9 did not include the main patcher's
client rollout patch.

| Check | Supplied evidence |
| --- | --- |
| Original fixture | Executable hash matches the pinned 2.0.102043 ARM64 build |
| Signing | Build report records hardened runtime and the same signing team |
| Automatic launch | Failed; preserved in initial-launch-attempt.json |
| Manual launch | Finder launch and matching process path recorded |
| Bootstrap | Matching build ID and native macOS-library mode; bootstrapObserved=true |
| Window | User confirmed it remained open for at least 30 seconds |
| Client access | Blocked by No Access screen |
| Plugin hooks | Unverified, no capabilities, zero verified plugins |

This is evidence for loader startup, not plugin integration or client access.
The original report and the updated manual-launch record are both retained in
the supplied ZIP. The signing records are reported by that Mac; they have not
been independently reproduced in this Linux workspace.

Version 0.0.10 adds the existing patcher's client rollout evaluator changes
before re-signing, validates their exact input and output bytes, and collects a
report after manual Finder launch if automatic launch fails. That release still
needs a Mac test confirming whether the No Access screen is gone after sign-in.
