# 0030: A frame-time limit of 16.7 ms is read as one refresh of the display measured

- Status: **Accepted** (2026-12-09).
- Deciders: the owner, answering [#617](https://github.com/Rad-Thad/galleon/issues/617) with its option 2 before the safe default's date.
- Settles: how `grid.scroll`'s p95 limit (Gate 1's G1-4, M4-04, M4-34) is read on a display that refreshes slower than 60 times a second, such as the Deck's TV.

## Context

G1-4 asks for a grid scroll with p95 frame time at or under 16.7 ms: one refresh at 60 Hz. The Deck's TV refreshes at 59.855 Hz (`displayHz`), so each of its refreshes lasts 16.71 ms. A scroll that never misses a refresh still has frames that long, and its p95, rounded to a tenth, reads 16.8 ms; the same page at rest reads 16.8 ms too. On that display the figure as written fails whatever the app does. PLAN.md section 9 and ADR 0017 keep the numbers; this decision is about how one of them is read.

## Decision

1. **The p95 limit is the larger of the figure and one refresh of the display measured**, rounded up to the next tenth of a millisecond (`p95LimitMs`, `src/main/selftestscroll.ts`). At 60 Hz and faster the figure stands as written; on the Deck's TV the limit is 16.8 ms. The limit a check was judged by goes into its `thresholds`.
2. **Dropped frames are unchanged:** a frame over 1.5 refreshes is dropped, and the dropped limits (5% for Gate 1, 3% for M4-04) stay. A missed refresh is a frame of at least two refreshes, so this reading cannot pass a scroll that misses refreshes at its 95th percentile.
3. When M1-20 writes `gate1.mjs`, it reads G1-4 the same way.

## Consequences

- `grid.scroll@held` on the Deck's TV is judged against 16.8 ms from the next nightly on; its p95 of 16.8 ms passes, provided dropped frames stay within the limit.
- Options not taken: reading 16.7 ms as written on every display (the safe default), which shuts Gate 1 on the Deck for a reason no optimisation can change; and waiting for more runs, which only delays the same question.
