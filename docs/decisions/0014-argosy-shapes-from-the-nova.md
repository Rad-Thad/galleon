# 0014: `argosy.shapes` is decided by the Nova's run

- Status: **Accepted** (2026-12-02).
- Deciders: the agent, under CLAUDE.md ("write ADRs"); the owner can reverse it, and the acceptance session re-confirms it.
- Amends: [ADR 0011](0011-device-tests-on-the-deck.md) (the list of checks a Deck run cannot decide).

## Context

M2-02's device acceptance line reads "the report from the Nova covers every system the owner has Argosy saves for". The check reads the owner's server with the device's own sign-in: on the Nova that is stock RomMix's, imported (M1-30); on the Deck it is the bridge's read-only token. Every Deck run so far (324a52c, 79ef69b, 28a8026) failed `argosy.shapes` with "the server could not be read": `GET /api/devices`, the step that finds which devices are Argosy's, answers 403 to that token. The script works as written; the Deck's sign-in is not allowed to list devices.

Two ways round it need someone else: a token with more scopes is a change on the owner's server and a credential the agent may not ask for (rail 1), and finding Argosy's saves without the device list would guess at what the acceptance names. Meanwhile each Deck run reports a failure that no change in the repository can fix.

## Decision

1. `argosy.shapes` joins the checks a Deck run cannot decide (docs/TESTING.md, "armadaOS-only checks"; `ARMADA_ONLY_CHECKS`). Only a Nova run flips or reverts M2-02 through it, as its acceptance line already says.
2. The Deck still runs it while `test/device/harness-request.json` lists it: it reads by GET only and records the 403 as before, which shows whether the Deck's sign-in ever changes. Its result there neither passes nor fails the feature.
3. The check is decided by the Nova's one device run at the start of the acceptance session (M9-05), like the other checks on that list. M2-02 is READY-FOR-DEVICE and blocks nothing meanwhile.

## Consequences

- A Deck run's `argosy.shapes` failure stops reading as a bug to fix. If the Nova's run also cannot list devices, that is a bug then, found at acceptance.
- M2-02 waits for the Nova's run the way ADR 0011 defers the other checks on the list, including for M8-07's invitation condition.
- The list is no longer only about armadaOS itself: it is the checks a Deck run cannot decide. TESTING.md's section says so.
- M9-02's drift test ("a check id in TESTING.md's armadaOS-only list implemented by the self-test or run.sh but no fixture scenario covers it" fails) now covers `argosy.shapes` too. M9-02 meets it with a fixture scenario that runs run.sh's `argosy.shapes` step with the fixture root's stock RomMix sign-in (its `RAW1` `credentials.bin`, M9-02's first acceptance line) against the fake server, seeded with an Argosy device and its saves. The CI proof against Docker RomM 5.2.0 seeded as an Argosy device (M2-02's first acceptance line) stays as it is.
