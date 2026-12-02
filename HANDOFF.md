# Handoff: a few clicks once, then nothing until the end

A Claude Code cloud agent turns RomMix into **Galleon**, your Argosy-style launcher for the Nova and, on the living-room TV, for the Steam Deck, where it also plays your Jellyfin (Watch), from the public repository [github.com/Rad-Thad/galleon](https://github.com/Rad-Thad/galleon). A small program on the Steam Deck tests every nightly build by itself while nobody is using the Deck, with the TV kept dark. The Nova is tested once, at the start of the acceptance session. You are not asked to test, report or review anything until one acceptance session near the end. Phase 0 is done and passed.

## Done for you by the local Claude session

You only need to say "go ahead" to the Claude session on your Mac. It runs [Appendix A](#appendix-a-commands-the-local-session-runs):

1. Lays this kit on top of the repository, pushes it, and creates the issue labels.
2. Protects `main` (a ruleset with **no bypass**, not even for deploy keys) and creates the `release` environment with you as the approver.
3. Installs the device bridge on the Steam Deck over SSH (through the home server) and registers its deploy key with GitHub.
4. Puts on your clipboard, whenever you ask, each thing you paste below.

## What you do (about 15 minutes, once)

1. **Install the Claude GitHub App** (1 minute): <https://github.com/apps/claude> -> **Configure** -> your account -> **Only select repositories** -> `galleon` -> **Save**.
2. **Create the cloud environment** (3 minutes): at <https://claude.ai/code>, environment selector -> **Add environment**. Name `galleon`. Network access **Custom**: keep "include the default allowed domains" ticked and add `nodejs.org`. No environment variables. **Setup script:** ask the Mac's Claude to "copy the setup script", paste, **Save**.
3. **Create the Project** (5 minutes), the main engine, whose work waits out usage limits and carries on: at <https://claude.ai/code>, **Projects** -> **New project**, repository `galleon`, environment `galleon`. For **Instructions**, ask to "copy the project instructions" and paste. Start the first thread with the most autonomous permission mode offered, pasting "the kickoff prompt". (No Projects on your account yet? Skip this step; the Routine below does the work alone.)
4. **Create the heartbeat Routine** (3 minutes): <https://claude.ai/code/routines> -> **New routine**. Name `galleon-heartbeat`, repository `galleon`, environment `galleon`, the strongest model offered. **Prompt:** ask to "copy the routine prompt" and paste. **Connectors:** remove all. **Trigger:** Schedule, **Hourly**. No API trigger and no secrets.
5. **Maybe, once:** if the Mac's Claude says it could not reuse your RomMix sign-in for the tests, open the address it shows in a browser where you are signed in to RomM and approve. That adds a read-only "Galleon device tests" device.

The repository is public, so GitHub's build machines (including the ARM ones) cost nothing.

## One habit, when it suits you

Leave the Steam Deck **docked, in Game Mode, at Steam's library** when nobody is using it (quit any game or film first). Results then show up automatically. If the Deck is off or away for days, nothing breaks; the features that need it simply wait. The Nova is not needed until the acceptance session.

## What you will see, and when

| When                                       | What                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| From day one                               | Nothing you need to look at. The agent opens and merges its own pull requests.                                                                                                                                                                                                                                                                                            |
| At any hour, when nobody is using the Deck | Usually nothing. The Deck tests Galleon and a few emulators for up to half an hour with the **TV kept dark** and the sound muted. It waits while any game, film or app is in front, and for a few minutes after anyone touched a controller. **Any button, stick or key stops it** and wakes the TV. "Galleon Device Test" entries in Steam do nothing if you start them. |
| Rarely                                     | A GitHub e-mail with one question (for example which exit button combo you prefer). Answer if you like; after three days the agent takes the safe default the question names.                                                                                                                                                                                             |
| Near the end (weeks away)                  | **One e-mail: "Galleon is ready for your acceptance session."** Open the Claude session on your Mac and say **"start the Galleon acceptance session"**. At most two and a half hours, with the Nova and the Deck, and Galleon is installed for real.                                                                                                                      |

Nothing the agent or the bridge does can change your RomM server, your saves, your RomMix, your emulator settings or your Steam setup beyond the "Galleon Device Test" shortcuts. Every test run checks that.

## Pausing or stopping

| To                           | Do                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Pause development            | Pause the Project, and at <https://claude.ai/code/routines> toggle `galleon-heartbeat` off. Turn them on to resume.  |
| Stop a run in progress       | Open the session at claude.ai/code and press **Stop**.                                                               |
| Stop the device tests        | Ask the Mac's Claude to "stop the Galleon device bridge" (it disables the Deck's timer).                             |
| Cut the Deck off from GitHub | Ask the Mac's Claude to "remove the Galleon deploy key" (the Deck's; the Nova has none until its run at acceptance). |
| Cut the agent off completely | github.com -> Settings -> Applications -> Claude -> **Configure** -> remove `galleon`.                               |

---

## Appendix A: commands the local session runs

For the local Claude session on the Mac, with `gh` signed in as the owner and `ssh dev 'ssh deck true'` working (the Deck is reached through the home server; the Mac's own key is not on the Deck). `ssh nova` is needed only for A3b. Stop and report at the first error.

**A1. Lay the kit on the repository** (`main` is RomMix v0.20.0, commit `ea787b98`, with RomMix's tags not pushed):

```bash
set -euo pipefail
OWNER=Rad-Thad NAME=galleon KIT=~/projects/romm-launcher-handoff
WORK=$(mktemp -d)/$NAME
git clone "https://github.com/$OWNER/$NAME" "$WORK" && cd "$WORK"
test "$(git rev-parse HEAD)" = ea787b98c32ce6efcd0c0448c0dac5aed074f3af   # RomMix v0.20.0, untouched
rsync -a --exclude '.DS_Store' "$KIT"/ ./
git rm -r -q --ignore-unmatch .claude/skills .agents skills-lock.json \
  .github/FUNDING.yml .github/workflows/pages.yml .github/ISSUE_TEMPLATE/emulator.yml
# Fill the placeholders everywhere except this file and features.json, which quote them on purpose.
files=$(grep -rl --exclude-dir=.git --exclude=HANDOFF.md --exclude=features.json -e '__GH_OWNER__' -e '__REPO__' . || true)
[ -z "$files" ] || printf '%s\n' "$files" | xargs sed -i '' -e "s/__GH_OWNER__/$OWNER/g" -e "s/__REPO__/$NAME/g"
! grep -rn --exclude-dir=.git --exclude=HANDOFF.md --exclude=features.json -e '__GH_OWNER__' -e '__REPO__' .
npx --yes prettier@3.9.9 --check .
git add -A
git commit -m "docs: add the autonomous development kit on top of RomMix v0.20.0"
git push origin main   # the only direct push to main; the ruleset below forbids the next one
ruby -ryaml -e 'YAML.load_file(".github/labels.yml").each { |l| puts [l["name"], l["color"], l["description"]].join("\t") }' |
  while IFS=$'\t' read -r n c d; do gh label create "$n" --repo "$OWNER/$NAME" --color "$c" --description "$d" --force; done
```

**A2. Protect `main` and create the `release` environment** (the two check names already exist from the first CI run):

```bash
gh api -X POST "repos/$OWNER/$NAME/rulesets" --input - <<'JSON'
{
  "name": "protect main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "pull_request", "parameters": { "required_approving_review_count": 0, "dismiss_stale_reviews_on_push": false, "require_code_owner_review": false, "require_last_push_approval": false, "required_review_thread_resolution": false } },
    { "type": "required_status_checks", "parameters": { "strict_required_status_checks_policy": false, "required_status_checks": [ { "context": "build (ubuntu-24.04, x64)" }, { "context": "build (ubuntu-24.04-arm, arm64)" } ] } }
  ]
}
JSON
ME=$(gh api user --jq .id)
gh api -X PUT "repos/$OWNER/$NAME/environments/release" --input - <<JSON
{ "reviewers": [ { "type": "User", "id": $ME } ] }
JSON
```

The bypass list must stay empty: the agent acts as the owner, and deploy keys are a bypass option. Never add either.

**A3. Install the device bridge on the Steam Deck** ([ADR 0011](docs/decisions/0011-device-tests-on-the-deck.md), [ADR 0012](docs/decisions/0012-deck-bridge-any-hour-never-in-the-way.md)). Everything goes through the home server; never write the Deck's or the server's address anywhere in the repository. The config is written before the install with publishing off, so the first run can be watched before anything is pushed:

```bash
SRC=$(mktemp -d)/$NAME && git clone -q "https://github.com/$OWNER/$NAME" "$SRC"
git -C "$SRC" archive HEAD tools/device-bridge | ssh dev 'ssh deck "rm -rf /tmp/gdb && mkdir -p /tmp/gdb && tar -C /tmp/gdb -xf -"'
ssh dev "ssh deck 'mkdir -p ~/.config/galleon-device-bridge && chmod 700 ~/.config/galleon-device-bridge && sed -e s#^REPO=.*#REPO=$OWNER/$NAME# -e s#^PUBLISH=.*#PUBLISH=0# /tmp/gdb/tools/device-bridge/config.example > ~/.config/galleon-device-bridge/config'"
ssh dev "ssh deck 'sh /tmp/gdb/tools/device-bridge/install.sh --repo $OWNER/$NAME'"
ssh dev 'ssh deck cat .config/galleon-device-bridge/deploy_key.pub' > /tmp/galleon-bridge-deck.pub
gh repo deploy-key add /tmp/galleon-bridge-deck.pub --repo "$OWNER/$NAME" --allow-write --title "Galleon device bridge (Deck)"
rm /tmp/galleon-bridge-deck.pub
ssh dev 'ssh deck "~/.local/bin/galleon-device-bridge doctor"'
```

Then, once, with the owner's agreement (given on 2026-12-01, ADR 0012):

- Turn on Steam's CEF debugger, which the test shortcuts need: `ssh dev 'ssh deck "touch ~/.local/share/Steam/.cef-enable-remote-debugging"'`, then restart Steam once (the owner can do it from Steam's power menu). Turn nothing else on in Steam.
- Pair read-only with RomM, since the Deck has no RomMix sign-in to import: `ssh -t dev 'ssh -t deck "~/.local/bin/galleon-device-bridge pair-readonly"'`, and ask the owner to approve the code it prints.
- Watch one run with the TV in view: `ssh dev 'ssh deck "~/.local/bin/galleon-device-bridge run --now --force"'`. The TV should stay dark and the run should stop at once when the owner presses a button. Then set `PUBLISH=1` in `~/.config/galleon-device-bridge/config` on the Deck.

Every `doctor` line should be `OK`, `INFO`, or a `WARN` you understand. If the Deck is asleep or away, do A3 the next time `ssh dev 'ssh deck true'` works; nothing else waits for it.

**A3b. The Nova's one run, at the start of the acceptance session** (M9-05; `docs/ACCEPTANCE.md` says when). The Nova on its charger, in Game Mode, at Steam's library:

```bash
scp -r "$SRC/tools/device-bridge" nova:/tmp/galleon-device-bridge
ssh nova "sh /tmp/galleon-device-bridge/install.sh --repo $OWNER/$NAME"
ssh nova cat .config/galleon-device-bridge/deploy_key.pub > /tmp/galleon-bridge.pub
gh repo deploy-key add /tmp/galleon-bridge.pub --repo "$OWNER/$NAME" --allow-write --title "Galleon device bridge (Nova)"
rm /tmp/galleon-bridge.pub
ssh nova '~/.local/bin/galleon-device-bridge doctor'
ssh nova '~/.local/bin/galleon-device-bridge run --now --force'
ssh nova 'systemctl --user disable --now galleon-device-bridge.timer'
```

Then delete the Nova's key again (A5). If the sign-in cannot be imported, run `ssh -t nova '~/.local/bin/galleon-device-bridge pair-readonly'` and ask the owner to approve the code it prints.

**A4. What the owner pastes** (one at a time, when asked):

```bash
pbcopy < "$KIT/docs/cloud-environment-setup.sh"                                    # "the setup script"
part() { awk -v n="$1" '$0 ~ "END " n {f=0} f; $0 ~ "BEGIN " n {f=1}' "$KIT/docs/KICKOFF-PROMPT.md"; }
part project-instructions | pbcopy                                                 # "the project instructions"
part kickoff | pbcopy                                                              # "the kickoff prompt"
part routine | pbcopy                                                              # "the routine prompt"
```

**A5. Later, on request:** stop the device tests with `ssh dev 'ssh deck "systemctl --user disable --now galleon-device-bridge.timer"'`; remove a deploy key (the Deck's, or the Nova's after A3b) with `gh repo deploy-key list --repo "$OWNER/$NAME"` then `gh repo deploy-key delete <id> --repo "$OWNER/$NAME"`. For the acceptance session, read `docs/ACCEPTANCE.md` on `main` and follow it.
