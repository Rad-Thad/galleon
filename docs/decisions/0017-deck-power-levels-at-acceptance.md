# 0017: On the Deck, G1-4 is measured at the limit Steam holds; the two levels at acceptance

- Status: **Accepted** (2026-12-06). Decisions 1 and 3 superseded by [ADR 0032](0032-harness-switches-steams-tdp-limit.md): the harness switches Steam's TDP limit off for a run and back on after.
- Deciders: the agent, adopting the safe default of [#468](https://github.com/Rad-Thad/galleon/issues/468) (its option 1) after 72 hours without an answer (CLAUDE.md, "Decisions"). The owner can reverse it, and the acceptance session re-confirms it.
- Amends: [ADR 0011](0011-device-tests-on-the-deck.md) (decision 5, how G1-4 is measured on the Deck) and PLAN.md section 9 ("On the Deck").

## Context

Gate 1's G1-4 measures grid scrolling at two power levels. On the Deck, M9-04 maps the self-test's `performance` and `balanced` to TDP limits set through steamos-manager. Every Deck run so far shows the set never taking: `steamosctl set-tdp-limit` exits 0, but `get-tdp-limit` and the GPU's own caps in sysfs stay at 6 W, and `power.deck-profile` fails as `level-not-applied`. The facts the run collects (`logs/power-facts.txt`) show no performance profiles, the GPU level `auto`, and no power tool running besides Steam and steamos-manager. So the limit is almost certainly Steam's own TDP setting in its Quick Access menu, which Steam applies again over any change. Because the level is never applied, both `grid.scroll@*` checks skip as `profile-not-set`, and G1-4 has no data on the Deck.

Rail 6 lets the tests touch Steam only for the two test shortcuts, so the harness may not switch that setting off, and asking the owner to keep it off would change how their Deck runs games. A G1-4 with no data is not a pass (PLAN.md section 9), so leaving it unmeasured until the acceptance session would hold Gate 1, and with it the M4 and M9 screens the session needs, shut for good.

## Decision

1. Unattended Deck runs keep the owner's setting. Nothing about Steam's power settings is touched. `power.deck-profile` keeps failing as `level-not-applied`, with the evidence in its metrics, and M9-04 stays READY-FOR-DEVICE.
2. **G1-4 on the Deck is measured at the limit Steam holds.** When neither level can be applied on the Deck, the self-test scrolls the grid once at the limit in force and judges it against Performance's numbers (p95 at or under 16.7 ms, dropped frames at or under 5%), the stricter row. The held limit is no higher than either level, so a pass there is one the two levels would be expected to give too. The limit in force is recorded with the measurement. The numbers in PLAN.md section 9 do not change. Until the self-test does this, G1-4 has no data on the Deck and Gate 1 cannot pass; that change is the next work under M9-04.
3. **The two levels are measured once, attended, at the acceptance session**, inside the Nova's device run (M9-05): once the Deck items done during that run are finished, the owner switches Steam's TDP limit off in Quick Access, the local Claude session starts one Deck run with the bridge's `run --now --force` (the TV goes dark while it runs), and the owner puts the limit back once its results are published. M9-05's steps in `docs/acceptance-plan.json`, written when M9-05 is ready for the session, carry it, inside M9-05's time: a separate step would take the plan over the session's limit (ADR 0010). Those steps also say what the bridge needs even with `--now`: nothing else in front, the controller left alone for the quiet spell after the owner last touched it (switching the limit counts), and that any input stops the run. Its results are judged by the normal device rules; a G1-4 failure there reopens Gate 1 for the Deck with the optimisation rounds of PLAN.md section 9, as a Nova failure does for the Nova. M4 work already merged stays.

## Consequences

- `power.deck-profile` failing on the Deck as `level-not-applied` is expected and is not a regression or a reason to stop feature work.
- Gate 1 can pass from unattended Deck nightlies once the self-test measures the scroll at the held limit (decision 2).
- The acceptance session does not grow: the Deck's run happens inside M9-05's time.
- Options not taken: the owner switching Steam's limit off for good (changes how their games run), and letting the harness change Steam's setting (needs rail 6 changed). Either can replace this decision by a new ADR.
