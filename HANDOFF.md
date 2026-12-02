# Handoff: a few clicks once, then nothing until the end

A Claude Code cloud agent turns RomMix into **Galleon**, your Argosy-style launcher for the Nova and, on the living-room TV, for the Steam Deck, where it also plays your Jellyfin (Watch), from the public repository [github.com/Rad-Thad/galleon](https://github.com/Rad-Thad/galleon). A small program on the Steam Deck tests every nightly build by itself while nobody is using the Deck, with the TV kept dark. The Nova is tested once, at the start of the acceptance session. You are not asked to test, report or review anything until one acceptance session near the end. Phase 0 is done and passed.

## Done for you by the local Claude session

You only need to say "go ahead" to the Claude session on your Mac. It runs [Appendix A](#appendix-a-commands-the-local-session-runs):

1. Lays this kit on top of the repository, pushes it, and creates the issue labels.
2. Protects `main` (a ruleset with **no bypass**, not even for deploy keys) and creates the `release` environment with you as the approver.
3. Installs the device bridge on the Steam Deck over SSH (through the home server) and registers its deploy key with GitHub, once the bridge's Deck version is out (the agent's first piece of work).
4. Puts on your clipboard, whenever you ask, each thing you paste below.

## What you do (about 20 minutes, once)

1. **Install the Claude GitHub App** (1 minute): <https://github.com/apps/claude> -> **Configure** -> your account -> **Only select repositories** -> `galleon` -> **Save**.
2. **Create the cloud environment** (3 minutes): at <https://claude.ai/code>, environment selector -> **Add environment**. Name `galleon`. Network access **Custom**: keep "include the default allowed domains" ticked and add `nodejs.org`. No environment variables. **Setup script:** ask the Mac's Claude to "copy the setup script", paste, **Save**.
3. **Create the Project** (5 minutes), the main engine, whose work waits out usage limits and carries on: at <https://claude.ai/code>, **Projects** -> **New project**, repository `galleon`, environment `galleon`. For **Instructions**, ask to "copy the project instructions" and paste. Start the first thread with the most autonomous permission mode offered, pasting "the kickoff prompt". (No Projects on your account yet? Skip this step; the Routine below does the work alone.)
4. **Create the heartbeat Routine** (3 minutes): <https://claude.ai/code/routines> -> **New routine**. Name `galleon-heartbeat`, repository `galleon`, environment `galleon`, the strongest model offered. **Prompt:** ask to "copy the routine prompt" and paste. **Connectors:** remove all. **Trigger:** Schedule, **Hourly**. No API trigger and no secrets.
5. **Once, at the Deck** (about 5 minutes, when the Mac's Claude installs the tests there):
   - Restart Steam when asked: Steam button -> **Power** -> **Restart Steam**.
   - Open the address the Mac's Claude shows, in a browser where you are signed in to RomM, and approve. That adds a read-only "Galleon device tests" device; the Deck has no RomMix sign-in to reuse.
   - Watch one short test with the TV in view. The TV should stay dark; press any button and the test stops and the TV wakes.
6. **Once, early: say yes to the Deck's emulators and video player.** A GitHub e-mail asks whether the Mac's Claude may install a few free emulators and the free mpv video player on the Deck. Tell the Mac's Claude "install the Deck's emulators and mpv". This is the one question that needs your answer: until then the tests that need them wait, and so does the week-one milestone the rest of the work waits for.

The repository is public, so GitHub's build machines (including the ARM ones) cost nothing.

## One habit, when it suits you

Leave the Steam Deck **docked, in Game Mode, at Steam's library** when nobody is using it (quit any game or film first). Results then show up automatically. If the Deck is off or away for days, nothing breaks; the features that need it simply wait. The Nova is not needed until the acceptance session.

## What you will see, and when

| When                                       | What                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| From day one                               | Nothing you need to look at. The agent opens and merges its own pull requests.                                                                                                                                                                                                                                                                                            |
| At any hour, when nobody is using the Deck | Usually nothing. The Deck tests Galleon and a few emulators for up to half an hour with the **TV kept dark** and the sound muted. It waits while any game, film or app is in front, and for a few minutes after anyone touched a controller. **Any button, stick or key stops it** and wakes the TV. "Galleon Device Test" entries in Steam do nothing if you start them. |
| Early, once                                | A GitHub e-mail asking whether the Mac's Claude may install a few free emulators and the mpv video player on the Deck. **This one needs your yes** (step 6 above); without it, the work stops at the week-one milestone.                                                                                                                                                  |
| Rarely                                     | A GitHub e-mail with one question (for example which exit button combo you prefer). Answer if you like; after three days the agent takes the safe default the question names.                                                                                                                                                                                             |
| Near the end (weeks away)                  | **One e-mail: "Galleon is ready for your acceptance session."** Open the Claude session on your Mac and say **"start the Galleon acceptance session"**. At most two and a half hours, with the Nova and the Deck, and Galleon is installed for real.                                                                                                                      |

Nothing the agent or the bridge does can change your RomM server, your saves, your RomMix, your emulator settings or your Steam setup beyond the "Galleon Device Test" shortcuts. Every test run checks that.

## Pausing or stopping

| To                                      | Do                                                                                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pause development                       | Pause the Project, and at <https://claude.ai/code/routines> toggle `galleon-heartbeat` off. Turn them on to resume.                                      |
| Stop the agent's current session        | Open the session at claude.ai/code and press **Stop**. The heartbeat starts a new one at the next hour unless it is toggled off (above).                 |
| Stop a test on the Deck right now       | Press any button on the controller. The test stops and the TV wakes.                                                                                     |
| Stop the device tests                   | Ask the Mac's Claude to "stop the Galleon device bridge" (it turns off the Deck's timer). To resume, ask it to "start the Galleon device bridge again".  |
| Remove the tests from the Deck for good | Ask the Mac's Claude to "remove the Galleon device bridge from the Deck". It also turns Steam's debugger off again, after which Steam needs one restart. |
| Cut the Deck off from GitHub            | Ask the Mac's Claude to "remove the Galleon deploy key" (the Deck's; the Nova has none until its run at acceptance).                                     |
| Cut the agent off completely            | github.com -> Settings -> Applications -> Claude -> **Configure** -> remove `galleon`.                                                                   |

---

## Appendix A: commands the local session runs

For the local Claude session on the Mac, with `gh` signed in as the owner. The Deck is reached through the home server, since the Mac's own key is not on the Deck. In these commands `$HOP` is the home server's SSH name and `$DECK` the Deck's SSH name from there. Both are in the Mac's Claude's own notes and are never written into this repository. Set them first, and check that `ssh "$HOP" "ssh $DECK true"` works. `ssh nova` is needed only for A3b. Stop and report at the first error.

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

**A3. Install the device bridge on the Steam Deck** ([ADR 0011](docs/decisions/0011-device-tests-on-the-deck.md), [ADR 0012](docs/decisions/0012-deck-bridge-any-hour-never-in-the-way.md)). **Only after M9-01 has merged and a `nightly` carries bridge version 2.** The bridge on `main` before that is version 1, built for the Nova: it looks for the wrong Game Mode unit on the Deck, keeps the Nova's night window, and neither darkens the TV nor stops on input, so every run would skip and the checks below could not hold. Version 2's `deck` profile holds ADR 0012's defaults, and its `config.example` leaves the keys a profile owns commented out, so the config below sets only the repository and publishing. Everything goes through the home server; never write the Deck's or the server's address anywhere in the repository. The config is written before the install with publishing off, so the first run can be watched before anything is pushed:

```bash
SRC=$(mktemp -d)/$NAME && git clone -q "https://github.com/$OWNER/$NAME" "$SRC"
git -C "$SRC" archive HEAD tools/device-bridge | ssh "$HOP" "ssh $DECK 'rm -rf /tmp/gdb && mkdir -p /tmp/gdb && tar -C /tmp/gdb -xf -'"
ssh "$HOP" "ssh $DECK 'mkdir -p ~/.config/galleon-device-bridge && chmod 700 ~/.config/galleon-device-bridge && sed -e s#^REPO=.*#REPO=$OWNER/$NAME# -e s#^PUBLISH=.*#PUBLISH=0# /tmp/gdb/tools/device-bridge/config.example > ~/.config/galleon-device-bridge/config'"
ssh "$HOP" "ssh $DECK 'sh /tmp/gdb/tools/device-bridge/install.sh --repo $OWNER/$NAME'"
ssh "$HOP" "ssh $DECK cat .config/galleon-device-bridge/deploy_key.pub" > /tmp/galleon-bridge-deck.pub
gh repo deploy-key add /tmp/galleon-bridge-deck.pub --repo "$OWNER/$NAME" --allow-write --title "Galleon device bridge (Deck)"
rm /tmp/galleon-bridge-deck.pub
ssh "$HOP" "ssh $DECK '~/.local/bin/galleon-device-bridge doctor'"
```

Then, once, with the owner's agreement (given on 2026-12-01, ADR 0012):

- Turn on Steam's CEF debugger, which the test shortcuts need: `ssh "$HOP" "ssh $DECK 'touch ~/.local/share/Steam/.cef-enable-remote-debugging'"`, then ask the owner to restart Steam once (Steam button -> **Power** -> **Restart Steam**). Turn nothing else on in Steam.
- Pair read-only with RomM, since the Deck has no RomMix sign-in to import: `ssh -t "$HOP" "ssh -t $DECK '~/.local/bin/galleon-device-bridge pair-readonly'"`, and ask the owner to approve the code it prints.
- Watch one run with the TV in view: `ssh "$HOP" "ssh $DECK '~/.local/bin/galleon-device-bridge run --now --force'"`. The TV should stay dark and the run should stop at once when the owner presses a button. Then set `PUBLISH=1` in `~/.config/galleon-device-bridge/config` on the Deck.
- When the owner says yes to the agent's `needs-human` question about the Deck's emulators and mpv ([ADR 0010](docs/decisions/0010-steam-deck-tv-and-watch.md), [ADR 0011](docs/decisions/0011-device-tests-on-the-deck.md)), and not before: install mpv for the desktop user with `ssh "$HOP" "ssh $DECK 'flatpak install --user -y flathub io.mpv.Mpv'"`, and the emulators that issue names the same way (Flatpaks, `--user`). Then say so on the issue and close it. Until then the `watch.*`, `launch.*` and `exit.*` checks skip on the Deck with their reasons.

Every `doctor` line should be `OK`, `INFO`, or a `WARN` you understand. If the Deck is asleep or away, do A3 the next time `ssh "$HOP" "ssh $DECK true"` works; nothing else waits for it.

**A3b. The Nova's one run, at the start of the acceptance session** (M9-05; `docs/ACCEPTANCE.md` says when). The Nova on its charger, in Game Mode, at Steam's library:

```bash
set -euo pipefail
OWNER=Rad-Thad NAME=galleon
SRC=$(mktemp -d)/$NAME && git clone -q "https://github.com/$OWNER/$NAME" "$SRC"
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

**A5. Later, on request:** stop the device tests with `ssh "$HOP" "ssh $DECK 'systemctl --user disable --now galleon-device-bridge.timer'"`, and start them again with `ssh "$HOP" "ssh $DECK 'systemctl --user enable --now galleon-device-bridge.timer'"`. To remove the bridge from the Deck for good, copy the folder over as in A3 and run `ssh "$HOP" "ssh $DECK 'sh /tmp/gdb/tools/device-bridge/install.sh --uninstall --purge && rm -f ~/.local/share/Steam/.cef-enable-remote-debugging'"`, ask the owner to restart Steam once, and delete the Deck's key as below; remove a deploy key (the Deck's, or the Nova's after A3b) with `gh repo deploy-key list --repo "$OWNER/$NAME"` then `gh repo deploy-key delete <id> --repo "$OWNER/$NAME"`. For the acceptance session, read `docs/ACCEPTANCE.md` on `main` and follow it.
