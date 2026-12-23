# Resume Galleon with omp

Read [CLAUDE.md](CLAUDE.md) first. Its rails, picking order and definition of done apply. Read [CONTRIBUTING.md](CONTRIBUTING.md) for locations and style. This is one autonomous run under [ADR 0013](docs/decisions/0013-heartbeat-works-continuously.md), not `local-owner` or a second scheduler. Leave the cloud routine alone.

## Start one coordinator

1. Use a clean `Rad-Thad/galleon` checkout with full main history. On the Mac, `export PATH="$(brew --prefix node@24)/bin:$PATH"`. Check `gh api user --jq .login` (read-only unless `Rad-Thad`: the lock is per login). Run the manual's status, log and progress ritual.
2. `git fetch -q origin main device-results` must succeed. Read `node scripts/agent/device-results.mjs --summary --no-fetch` against current main before picking work. Inspect main's Release and Nightly runs, open issues, PRs and claims.
3. Name the run once: `RUN=$(node scripts/agent/lock.mjs name)`. Run `node scripts/agent/lock.mjs acquire --run "$RUN"`. On any failure stop read-only. Only the coordinator holds the lock. Refresh at least every 45 minutes, after pauses and before each push. Prefix **each** non-lock remote write in the same shell with `node scripts/agent/lock.mjs check --run "$RUN" &&`. On failed refresh, check or release stop immediately without further writes.
4. Install with `npm ci`. Refresh the refs, summary and GitHub state under the lock. Take one unit per the manual, respecting its 24-hour owner and 90-minute stale-claim rules. Label the tracking issue `agent-working` and comment `claimed by <run>`. Branch `claude/<unit>-<run>` from `origin/main`.

## Divide the work, not the lock

- Pin the base SHA. Give workers the issue, feature and acceptance lines, evidence paths, allowed files and stop conditions. Dispatch independent work together in one task batch. Start with two read-only scouts: one traces the latest Deck measurements through the harness and bridge; the other reconciles `node scripts/agent/next.mjs` with features, progress, issues and skips. Ask for paths, evidence, blockers and the next safe action.
- Only the coordinator applies fresh evidence (`node scripts/agent/device-results.mjs --apply --no-fetch --no-issues`), records proposed markers once in a dated progress entry and files deduplicated reports or regressions separately. Stop feature work for safety failures or red main. A skip never passes. Check M1-20 separately against `deviceChecks`, `ARMADA_ONLY_CHECKS` in `scripts/agent/features-check.mjs` and latest per-device outcomes: each dependency must pass or be ready with only Nova-only checks left (ADR 0011).
- For independent implementation and fixture work, agree on the interface and observable outcomes first. Assign disjoint files. Keep dependent or overlapping work with the coordinator. Workers stop on conflicts or safety concerns; they never commit, write GitHub, contact devices, edit shared evidence or acceptance data, or run shared builds. Integrate complete results once.

## Review, merge and repeat

Keep hooks enabled. On Linux use `scripts/agent/init.sh` and `scripts/agent/check.sh` as in the manual. On macOS the [pre-commit hook](.husky/pre-commit) runs portable tests and the build. Also run the affected portable suites, `node scripts/agent/features-check.mjs --base origin/main` and `PR_BODY="$BODY" PR_AUTHOR=Rad-Thad node scripts/agent/pr-body.mjs`. Use the PR template. Distinguish local evidence from the Linux steps in `.github/workflows/release.yml`; any uncovered gate blocks merge.

Push only the unit branch. Open against `main` with `Evaluator: pending`. Give a fresh non-author the [evaluator rubric](.claude/agents/evaluator.md), feature IDs (or `none` and why), base and head SHAs, PR body and evidence. Require independent portable checks and inspection of Linux results. Quote the verdict and `node scripts/agent/ci-times.mjs <pr>` times in the PR; carry times into the next entry. Fix failures and repeat review after any diff change.

Merge only our own PR after `Evaluator: PASS`. Recheck the base and reviewed head; if main moved, integrate without rewriting history, revalidate and review again. Require `success` for both `build (ubuntu-24.04, x64)` and `build (ubuntu-24.04-arm, arm64)` from that head's check runs. Squash via the lock-checked merge API with `sha` set to the reviewed head; require `merged: true`.

Remove the claim, leaving device tracking open until proved. Fetch both refs and repeat intake and picking while eligible work remains. Check the published nightly's `build-info.json` and bridge status; don't force a run or wait holding the lock. If blocked, park only verified work on the branch, note the missing check on the issue and unclaim. Stop workers, leave a clean tree and run `node scripts/agent/lock.mjs release --run "$RUN"` last.
