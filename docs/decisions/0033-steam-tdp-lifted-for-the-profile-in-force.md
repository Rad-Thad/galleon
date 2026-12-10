# 0033: Steam's TDP limit is lifted for the profile in force while the app runs

- Status: **Accepted** (2026-12-10).
- Deciders: the agent, within the owner's permission in [ADR 0032](0032-harness-switches-steams-tdp-limit.md) to change the power limit for a run.
- Amends: decision 1 of [ADR 0032](0032-harness-switches-steams-tdp-limit.md) (when the harness reads and switches Steam's limit).

## Context

ADR 0032 switches Steam's TDP limit off before the app starts, for the profile then in force. The Deck's first run with it (`871d1ff@deck`) read Steam's state at the library as holding no limit (`steamLimit: not-held`); the field numbers it reads match Steam's published `CMsgSystemPerfState` and `CMsgSystemPerfSettingsPerApp`. Yet the limit was 6 W before the run, and neither level took (`seenWatts` `performance:6 balanced:6`), with `set-tdp-limit` exiting 0 each time. The app starts through its Steam shortcut, and Steam then applies that shortcut's own performance profile when per-game profiles are on. A limit held there is out of sight before the app starts and in force all the while it runs.

## Decision

1. The harness reads Steam's profile in force again each time the app asks for a level (`powerprofile.py answer --steam-cef`), and switches its limit off the same way when it holds one, unsaved. Only a run with a power record to put back does so.
2. The Steam record (`steam-tdp.json`) lists every profile switched off, with its limit. The restore and `run.sh --cleanup` switch each on again; the profile in force afterwards is read back, and a game's profile, out of force once the app has quit, takes the update unread. A record of one profile alone, from an earlier bundle's stopped run, is still put back.
3. harness.log names the profile in force at each read (`default` or `game <gameid>`), whether its limit is on and at what, so the next run shows which profile holds the limit even if the switch fails.

## Consequences

- The next Deck nightly shows whether the shortcut's profile held the limit: `Steam's profile in force: game …, limit on (6 W)` in harness.log, and `power.deck-profile` passing with `steamLimit: lifted`.
- If it reads `default, limit off` throughout and the levels still do not take, Steam's per-app limit is not what holds 6 W, and the next look is at what else sets the GPU's cap (`power1_cap` in power-facts.txt).
