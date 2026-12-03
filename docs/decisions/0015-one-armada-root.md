# 0015: One armadaOS root, honoured only in a self-test

- Status: **Accepted** (2026-12-03).
- Deciders: the agent, under CLAUDE.md ("write ADRs"). The owner can reverse it.
- Serves: M9-02's second acceptance line. Galleon and the self-test read the fixture root "through one override that only tests and the bundle's fixture run set; a test proves the override is ignored outside a self-test".

## Context

Two variables stood a folder of Armada's files in for `/`:

- `GALLEON_ARMADA_ROOT`, honoured only in a self-test (`armadaRoot`).
- `GALLEON_POWER_ROOT`, older. It was read at every launch by the power profile hint (`system:powerHint`). The hint's app tests (`test/app/powerhint.test.ts`) and the `power-hint` screenshot used it to show the hint on a machine that is not armadaOS.

The second variable is the kind of override the acceptance line rules out. A stray `GALLEON_POWER_ROOT` in the environment of a normal launch would have Galleon judge a made-up profile as the player's.

## Decision

1. `GALLEON_POWER_ROOT` is gone. There is one root: `armadaRoot(env, selfTest)`, computed once at start-up and passed to the IPC (`registerIpc(rommix, host)`). In a self-test with `GALLEON_ARMADA_ROOT` set, `system:powerHint` and every self-test power and card read go through it. Everywhere else they read `/`.
2. The hint is proved in three places, none of them at a normal launch on fake files:
   - **When it is due.** `askPowerHint` in `src/main/powerhint.ts` is the whole of `system:powerHint` apart from the read. Unit tests cover once per change to a slow profile, the profile seen being kept, never once dismissed for good, and never off Armada.
   - **That it shows and closes on a real window.** The self-test's `power.hint` app test, on the fixture root, shows the hint on Balanced and not on Performance, captures its panel and closes it with OK. The same check runs on the Nova.
   - **What its buttons do.** `src/renderer/src/PowerHint.test.tsx` renders the hint (`PowerHintFor`, given its settings and a stubbed `system.powerHint`) under happy-dom. It checks the text, that OK closes the hint and saves nothing, and that "Don't show again" closes it and saves `POWER_HINT_NOTICE` beside the other dismissals. Saving the dismissed list without the notice fails that test, which was checked by doing exactly that.
   - **That a normal launch ignores the root.** `test/app/powerhint.test.ts` hands a normal launch a Nova's files on Balanced. It gets no hint, the profile is unknown, and nothing is kept. Honouring the root outside a self-test fails that test, which was checked by doing exactly that.
3. The `power-hint` screen is no longer in `npm run shots:nova`. `power.hint`'s panel capture (`shots/power-hint-balanced.png` in the results) is the picture of it, in CI and on the Nova.

## Consequences

- "Don't show again" is no longer pressed on a real window, only in the render test. What it saves is checked there, and that a saved dismissal is honoured is `askPowerHint`'s unit test. Writing settings to disk is the generic `system:saveSettings`, used by every notice.
- The nightly `idle.cpu` test and the `power.read` and `power.hint` app tests set `GALLEON_ARMADA_ROOT`.
