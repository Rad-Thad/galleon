# 0013: The heartbeat works continuously

- Status: **Accepted** (2026-12-02).
- Deciders: the owner, in a session on 2026-12-02.
- Amends: [ADR 0003](0003-autonomous-verification.md) (point 9, cadence), and the owner's decision of 2026-10-08 in the routine prompt.

## Context

Until now the hourly `galleon-heartbeat` routine stopped starting new units 35 minutes after it fired, and CLAUDE.md said "one feature per session". In practice that meant about one unit of work an hour, with the rest of each hour idle. The owner wants the agent to work continuously while there is eligible work; the hourly firing exists to keep that going, not to set its pace.

## Decision

1. **A run keeps working.** A heartbeat run (and a Project thread) takes one unit at a time to the definition of done and then goes straight on to the next eligible unit. It stops only when nothing is eligible, when it reaches a usage limit, or when the lock shows another run is active. There is no time cap.
2. **The hourly firing is a restart, not a pace.** When a run is already working, the next firing sees the lock, reads the device results and stops without writing. When the previous run has stopped, the next firing picks the work up: within about an hour after a normal stop, and within about two and a half hours after a run died while holding the lock (90 minutes until the lock is stale, then up to an hour until the next firing). A run stopped by a usage limit resumes when the limit resets, since the routine shares the account's limits.
3. **One lock for the whole run** (CLAUDE.md, session ritual step 3). The lock is a single open issue titled `Agent run lock`, not the per-feature claims. A run names itself and comments `held by <run>` when it starts, at least every 45 minutes and before each push while it works, and `released by <run>` when it stops. Another run is active while the newest `held by` is less than 90 minutes old (the old lock was any claim updated in 3 hours). Two runs that start together both re-read after commenting; the later one comments `backing off` and stops. A `held by` over 90 minutes old is taken over; the run that held it, if it is still alive (a thread waiting out a usage limit, say), reads the lock before every write and stops at once, writing nothing, when it is no longer the holder. Each unit's tracking issue still carries the `agent-working` label while it is worked on, to show which feature is taken. Each run re-reads the device results before each unit, so a failed safety check or a regression still preempts feature work during a long run.
4. **Each unit is still finished completely** before the next starts: evaluator PASS, both CI `build` legs green, merged if it qualifies, a `docs/PROGRESS.md` entry, the unit's `agent-working` label removed. Near a usage limit a run finishes or parks the current unit cleanly rather than starting another. PR scope does not change: one feature per pull request, or up to three tightly related ones.

## Consequences

- More units per day and more usage. The owner chose this knowingly; the rails, the evaluator and the CI gate are unchanged.
- The routine prompt in `docs/KICKOFF-PROMPT.md` and the saved prompt of the live routine say this; the live one is updated when the heartbeat is switched back on.
- The lock is a rule the agent follows, not a mechanism: GitHub does not enforce it. Its safeguard is that every run reads the lock before each write and stops the moment it is not the holder.
- A Project thread that waits out a usage limit longer than 90 minutes loses the lock to the heartbeat and stops; the heartbeat then carries the work on. Over time the heartbeat may be the main engine. That is acceptable: it now works continuously too.
- "Nothing is eligible" no longer ends a run while stack-independent work from later milestones exists (CLAUDE.md, picking).
