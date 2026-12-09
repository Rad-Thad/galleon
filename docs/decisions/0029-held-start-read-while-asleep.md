# 0029: The held-Start read is the one timer kept while a game of Galleon's has the screen

- Status: **Accepted** (2026-12-09).
- Deciders: the agent, adopting the safe default of [#579](https://github.com/Rad-Thad/galleon/issues/579) (its option 1) after 72 hours without an answer (CLAUDE.md, "Decisions"). The owner can reverse it, and the acceptance session re-confirms it.
- Settles: what M3-03's device check `focus.suspend` allows in Galleon's renderer while an emulator Galleon started has the screen.

## Context

M3-03 puts Galleon to sleep while something else has the screen: no frame callbacks and no timers, checked on the device by `focus.suspend`. The way back from an emulator that has hung or opened off-screen is holding Start (PLAN.md section 4, "Exit"). Chromium's Gamepad API has no events, so a held button is found only by reading the pad on a timer (`SUSPENDED_POLL_MS`, `src/shared/pad.ts`). Stopping that timer while an emulator runs takes the way back away; keeping it means the check sees one timer while the emulator has the screen.

While a Steam game started from Steam has the screen, the question does not arise: nothing of Galleon's runs then, and the renderer stops everything.

## Decision

1. **The held-Start read stays on while a game of Galleon's has the pad.** It reads the pad once a period and draws nothing.
2. **`focus.suspend` counts it apart.** The read is told apart from every other timer by its period and published as its own metric, `heldStartReads`, never failed on. Any frame callback is `frames-while-away`, and any other interval or timeout is `timers-while-away`, both failures (TESTING.md, the `focus.suspend` paragraph).

## Consequences

- The way back from a hung emulator keeps working while Galleon sleeps behind it, for the cost of one pad read per period.
- The code already follows this decision (`src/renderer/src/input/gamepad.ts`, `src/main/selftestsuspend.ts`); nothing changes with its adoption.
- Options not taken: a native helper reading key state from `/dev/input` (`EVIOCGKEY`), which would let the renderer stop everything at the cost of native code and a question about device node permissions on the Deck; and stopping the read too, which loses the way back under Game Mode, where Steam's own exit ends Galleon with the game. Either can replace this decision by a new ADR.
