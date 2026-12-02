# 0013: The heartbeat works continuously

- Status: **Accepted** (2026-12-02).
- Deciders: the owner, in a session on 2026-12-02.
- Amends: [ADR 0003](0003-autonomous-verification.md) (point 9, cadence), and the owner's decision of 2026-10-08 in the routine prompt.

## Context

Until now the hourly `galleon-heartbeat` routine stopped starting new units 35 minutes after it fired, and CLAUDE.md said "one feature per session". In practice that meant about one unit of work an hour, with the rest of each hour idle. The owner wants the agent to work continuously while there is eligible work; the hourly firing exists to keep that going, not to set its pace.

## Decision

1. **A run keeps working.** A heartbeat run (and a Project thread) takes one unit at a time to the definition of done and then goes straight on to the next eligible unit. It stops only when nothing is eligible, when it reaches a usage limit, or when the lock shows another run is active. There is no time cap.
2. **The hourly firing is a restart, not a pace.** When a run is already working, the next firing sees the lock, reads the device results and stops without writing. When the previous run has stopped (nothing eligible, a usage limit, a crash), the next firing picks the work up. So a run that stops normally leaves work idle for at most about an hour; one that dies with a fresh claim, for at most about two and a half hours (90 minutes of lock, then up to an hour until the next firing).
3. **The lock stays fresh while a run works** (CLAUDE.md, session ritual step 3). Another run is active when an open `agent-working` claim was commented on, or its pull request's branch pushed to, in the last **90 minutes** (it was 3 hours). A working run names itself in every claim comment and comments at least every 45 minutes and at each push. Releasing a claim removes its label; tracking issues stay open. Between units the run labels the next unit's claim before it unlabels the previous one, or keeps the label when the next unit is part of the same feature, so the lock never lapses. Two runs that start together both re-check right after claiming, and the later claim backs off. A claim silent for 90 minutes is taken over by the next run, which continues that unit from its branch; a run that resumes after a long wait reads its claim before each push or merge and stops if it was taken over. Each run also re-reads the device results before each unit, so a failed safety check or a regression still preempts feature work during a long run.
4. **Each unit is still finished completely** before the next starts: evaluator PASS, both CI `build` legs green, merged if it qualifies, a `docs/PROGRESS.md` entry, the claim handed on or released. Near a usage limit a run finishes or parks the current unit cleanly rather than starting another. PR scope does not change: one feature per pull request, or up to three tightly related ones.

## Consequences

- More units per day and more usage. The owner chose this knowingly; the rails, the evaluator and the CI gate are unchanged.
- The routine prompt in `docs/KICKOFF-PROMPT.md` and the saved prompt of the live routine say this; the live one is updated when the heartbeat is switched back on.
- The lock is a rule the agent follows, not a mechanism. If it fails anyway, the claim re-check and the takeover comment make the later run stop before it pushes, so two runs do not merge competing changes to the same feature.
