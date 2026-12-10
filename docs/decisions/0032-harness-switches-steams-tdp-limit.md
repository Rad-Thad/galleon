# 0032: The Deck's harness switches Steam's TDP limit off for a run and back on after

- Status: **Accepted** (2026-12-10). Decision 1 amended by [ADR 0033](0033-steam-tdp-lifted-for-the-profile-in-force.md): the limit is also lifted for the profile in force each time the app asks for a level.
- Deciders: the owner, in a Claude Code session on 2026-12-10: "the deck is available for testing at anytime, and I give the harness permission to change the power limit its not that big of a deal".
- Supersedes: decisions 1 and 3 of [ADR 0017](0017-deck-power-levels-at-acceptance.md). Decision 2 (G1-4 at the limit Steam holds) stays as the fallback for a run where the switch could not be made.
- Amends: rail 6 in CLAUDE.md and decision 5 of [ADR 0012](0012-deck-bridge-any-hour-never-in-the-way.md) ("Steam is left alone beyond the test shortcuts"), for this one setting.

## Context

`power.deck-profile` (M9-04) sets the self-test's two power levels through steamos-manager. Steam's own TDP setting in Quick Access → Performance applies again over any limit set that way, so while it is on, neither level takes and the check fails as `level-not-applied` (#747). On 2026-12-08 the owner switched Steam's limit off and a run passed (`9ed426a@deck`), but Steam held 6 W again from 8689b0b's run on. ADR 0017 kept the harness away from that setting because rail 6 lets the tests touch Steam only for the two test shortcuts, and moved the two-level measurement to an attended step at the acceptance session.

## Decision

1. On the Deck, before the app starts, the harness reads Steam's performance state through its CEF debugger (the same one the test shortcuts use). When Steam holds a TDP limit for the profile in force, the harness switches it off and records the profile and the limit it found in `steam-tdp.json`, beside the power profile's record (`test/device/steamtdp.py`, called by `powerprofile.py record --steam-cef`).
2. Every change is sent with Steam's `skip_storage_update`. Steam applies it but does not save it, so the owner's saved setting never changes, and a Steam restart brings it back even if the put-back never ran.
3. After the run, `powerprofile.py restore` switches Steam's limit on again at the recorded value before it puts the steamos-manager limit back. `run.sh --cleanup` does the same after a stopped run. `power.deck-profile` fails as `limit-not-restored` when the run switched Steam's limit off and could not switch it back on, as it does when the limit read after the run differs from the one read before.
4. Nothing else in Steam is touched. When Steam does not answer, the run goes on as before: the levels do not take, `grid.scroll@held` measures G1-4 at the limit Steam holds (ADR 0017 decision 2), and `power.deck-profile` reports `steamLimit: unavailable`.
5. The attended two-level step in M9-05 (ADR 0017 decision 3) is no longer needed once a Deck run passes `power.deck-profile` with `steamLimit: lifted`.

## Consequences

- M9-04 can pass from unattended nightlies, and `grid.scroll@performance` and `grid.scroll@balanced` get data on the Deck.
- The CEF calls (`SteamClient.System.Perf.RegisterForStateChanges` and `UpdateSettings`, with the field numbers in `steamtdp.FIELDS`) are proven in CI only against a fake Steam. The first Deck nightly after this merges shows whether the real Steam accepts them; its harness.log names what failed if not.
