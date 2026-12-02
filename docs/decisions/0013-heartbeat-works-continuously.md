# 0013: The heartbeat works continuously

- Status: **Accepted** (2026-12-02).
- Deciders: the owner, in a session on 2026-12-02.
- Amends: [ADR 0003](0003-autonomous-verification.md) (point 9, cadence), and the owner's decision of 2026-10-08 in the routine prompt.

## Context

Until now the hourly `galleon-heartbeat` routine stopped starting new units 35 minutes after it fired, and CLAUDE.md said "one feature per session". In practice that meant about one unit of work an hour, with the rest of each hour idle. The owner wants the agent to work continuously while there is eligible work; the hourly firing exists to keep that going, not to set its pace.

## Decision

1. **A run keeps working.** A heartbeat run (and a Project thread) takes one unit at a time to the definition of done and then goes straight on to the next eligible unit. It stops only when nothing is eligible, when it reaches a usage limit, or when the lock shows another run is active. There is no time cap.
2. **The hourly firing is a restart, not a pace.** When a run is already working, the next firing sees the lock, reads the device results and stops without writing. When the previous run has stopped (nothing eligible, a usage limit, a crash), the next firing picks the work up. So work is never idle for more than about an hour while something is eligible.
3. **The lock stays fresh while a run works.** The `agent-working` lock counts as active when an open claim was updated in the last **90 minutes** (it was 3 hours). A working run comments on its claim at least every 45 minutes and each time it pushes, and it opens the next unit's claim before it releases the previous one, so the lock never lapses between units. A run that died leaves a stale claim for at most 90 minutes; the next run closes it and continues.
4. **Each unit is still finished completely** before the next starts: evaluator PASS, both CI `build` legs green, merged if it qualifies, a `docs/PROGRESS.md` entry, the claim released. Near a usage limit a run finishes or parks the current unit cleanly rather than starting another. PR scope does not change: one feature per pull request, or up to three tightly related ones.

## Consequences

- More units per day and more usage. The owner chose this knowingly; the rails, the evaluator and the CI gate are unchanged.
- The routine prompt in `docs/KICKOFF-PROMPT.md` and the saved prompt of the live routine say this; the live one is updated when the heartbeat is switched back on.
- If the lock rule fails and two runs overlap, each claims a different unit (a claimed unit is not free), so the worst case is two pull requests at once, not two on the same feature.
