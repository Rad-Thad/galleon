# Galleon device bridge

The bridge is how Galleon gets tested on real hardware without the owner. It runs **on the test device itself**: the Steam Deck, docked to the living-room TV (ADR 0011, ADR 0012), and the Retroid Pocket Nova once, at the acceptance session. A systemd user timer starts it every hour. When the device is idle, charging and in Game Mode inside its time window, it downloads the newest `nightly` pre-release (published after every merge to `main` and on the nightly schedule), runs that nightly's own device tests, and pushes the sanitised results, with the device they came from, to the `device-results` branch of the repository. The cloud agent reads that branch at the start of every session.

No computer has to be awake for any of this. The owner's Mac is used once per device, by the local Claude session, to install the bridge over SSH and register its deploy key.

## Device profiles

The bridge detects which device it runs on (`PROFILE=auto`) and takes that device's defaults; any key in the config file overrides them.

| Profile   | Detected by                                         | What changes from the plain defaults                                                                                                                                                                                  |
| --------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deck`    | x86_64 with Valve hardware, or a SteamOS/Bazzite OS | Any hour; Game Mode is any `gamescope-session-plus@*.service`; also busy when a Watch player or a PC emulator runs; waits for a quiet spell before a run; keeps the screen dark during a run; any input stops the run |
| `nova`    | aarch64                                             | Nothing: the bridge as it has always run on armadaOS                                                                                                                                                                  |
| `generic` | anything else                                       | Nothing                                                                                                                                                                                                               |

The AppImage is chosen by the machine's architecture (`ASSET_APPIMAGE=auto`): `Galleon-x86_64.AppImage` on the Deck, `Galleon-arm64.AppImage` on the Nova. `galleon-device-bridge profile` prints the profile in use, and `doctor` prints it with the AppImage.

The full contract (what `run.sh` must do, the `summary.json` format, the check catalogue) is in [docs/PLAN.md, "The device bridge"](../../docs/PLAN.md#5-the-device-bridge-hardware-in-the-loop) and [docs/TESTING.md](../../docs/TESTING.md). This file covers the bridge program itself.

## Files

| File                                            | Installed to                             | Purpose                                                             |
| ----------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------- |
| `galleon_device_bridge.py`                      | `~/.local/lib/galleon-device-bridge/`    | The bridge: preconditions, download, run, sanitise, publish         |
| `galleon-device-bridge`                         | `~/.local/bin/`                          | Entry point                                                         |
| `systemd/galleon-device-bridge.{service,timer}` | `~/.config/systemd/user/`                | Hourly oneshot, `Persistent=true`, up to 10 minutes of random delay |
| `config.example`                                | `~/.config/galleon-device-bridge/config` | Settings (created on first install with the repository filled in)   |
| `install.sh`                                    | (run from a copy of this folder)         | Install, update, uninstall                                          |
| `VERSION.json`                                  | beside the Python file                   | Bridge version; must equal `BRIDGE_VERSION` (a unit test checks)    |
| `test_galleon_device_bridge.py`                 | not installed                            | Unit tests: `python3 -m unittest discover -s tools/device-bridge`   |
| `contrib/macos-nudge.plist.template`            | not installed                            | Optional Mac alternative, see the end of this file                  |

Python 3 standard library, POSIX `sh`, `git` and `ssh` only. Nothing is written outside `~/.local`, `~/.config` and `~/galleon-device-tests`; the system folders are read-only on both devices and nothing here needs root.

## Install (done once per device by the local Claude session)

On the device, from a copy of this folder (for example `git archive HEAD tools/device-bridge` unpacked into `/tmp/gdb`):

```sh
sh /tmp/gdb/tools/device-bridge/install.sh --repo Rad-Thad/galleon --no-enable
```

It copies the files, writes the config, creates `~/.config/galleon-device-bridge/deploy_key` (ed25519, mode 0600), pins GitHub's published ed25519 host key in `known_hosts`, and prints the public key with the title to register it under, `Galleon device bridge (Deck)` or `(Nova)` by the profile. `--no-enable` leaves the hourly timer off, so nothing runs unattended before the setup is checked; without it the timer starts at once. On the Mac, register the key **with write access** (the device is reached however the owner's SSH setup reaches it):

```sh
ssh <device> cat .config/galleon-device-bridge/deploy_key.pub > /tmp/galleon-bridge.pub
gh repo deploy-key add /tmp/galleon-bridge.pub --repo Rad-Thad/galleon --allow-write --title "Galleon device bridge (Deck)"
rm /tmp/galleon-bridge.pub
```

Then on the device: `~/.local/bin/galleon-device-bridge doctor` (the full path, since `~/.local/bin` may not be on the PATH of a non-interactive SSH session). Every line should be `OK`, `INFO` or an understood `WARN` (for example "no nightly release published yet" before the first nightly).

The `main` ruleset must have an **empty bypass list**. Deploy keys are a bypass option in rulesets; never add them. With that, the key can write `device-results` but can never change `main`.

If `doctor` says the sign-in cannot be imported (stock RomMix's credentials are keyring-encrypted, or there is no RomMix sign-in), run `galleon-device-bridge pair-readonly` once and have the owner approve the code it shows in a browser signed in to RomM. That creates a separate, read-only RomM device used only by the tests.

### On the Deck, before the timer goes on

1. `galleon-device-bridge watch-input --seconds 60`, with a person at the Deck: press A, the Steam button, the Quick Access (...) button and move a stick. Each must print a line; this is the only way to know the input the bridge stops a run for reaches it. The touchscreen is not watched (its nodes are not readable by the desktop user, an accepted gap, ADR 0012).
2. One attended run with `PUBLISH=0` in the config: `galleon-device-bridge run --now --force`. The TV goes dark while it runs and comes back after; the staged results are in `~/.local/state/galleon-device-bridge/staging/<sha>/`.
3. Set `PUBLISH=1`, then `systemctl --user enable --now galleon-device-bridge.timer`.

## What one run does

1. Takes a lock, so a timer firing during a long run does nothing.
2. Checks, in order, and stops with a logged reason at the first failure:
   - local time inside `WINDOW` (equal ends such as `00:00-00:00` mean any hour, which is what the Deck's profile and the Nova's config use; `run --now` skips only this check)
   - Game Mode active: `systemctl --user is-active` on `SESSION_UNIT`, or, when the unit has a `*` (the Deck's profile), any active unit matching it
   - on the charger (`/sys/class/power_supply/*/online` or a battery status of Charging/Full) and battery at or above `MIN_BATTERY`
   - nothing playing: no process whose exact `comm` is in `BUSY_PROCESSES`. Galleon and Steam's `reaper` for Galleon do not count when Galleon's own `$XDG_RUNTIME_DIR/galleon/state.json` says `"idle": true` and is recent. With `FOREGROUND_CHECK=1` (the Deck; the Nova names any Steam title as `reaper`, as bridge 1 did), Steam titles are told apart by the AppId on their `reaper`'s command line (read for exact-name `reaper` processes only): the bridge's own test shortcuts (`shortcut.json` and `target.json` in the test root, by AppId or game id) do not count, and any other title, or a `reaper` with no AppId, skips the run as `busy: steam app <id> running`.
   - at least `MIN_FREE_MB` free under `~/galleon-device-tests`
   - the network answers, and the `nightly` pre-release (public API, no token) carries `build-info.json`, this machine's AppImage, `galleon-device-tests.tar.gz` and `SHA256SUMS`
   - its commit differs from the last one tested (`--force` tests it again)
3. Downloads the AppImage and the bundle to `~/galleon-device-tests/<sha>/`, verifies both against `SHA256SUMS`, and unpacks the bundle (refusing links, devices and paths that leave the folder).
4. Checks nothing started playing during the download. With `QUIET_SECONDS` above 0 (the Deck), it then waits that long and skips the run if anyone uses the device meanwhile ("someone used the device", counted in `status.json`), so a person browsing Steam's library never has a test started under them. With `DARK_SCREEN=1` (the Deck) it puts the screen to sleep (below). Then it runs `bundle/run.sh` in its own process group with:

   | Variable                      | Value                                                          |
   | ----------------------------- | -------------------------------------------------------------- |
   | `GALLEON_APPIMAGE`            | the verified AppImage                                          |
   | `RESULTS_DIR`                 | `~/galleon-device-tests/<sha>/results` (empty, `logs/` exists) |
   | `DEVICE_TEST_BUDGET_SECONDS`  | `BUDGET_SECONDS` (default 1800)                                |
   | `GALLEON_SHA`                 | the commit                                                     |
   | `GALLEON_TEST_DIR`            | `~/galleon-device-tests/<sha>`                                 |
   | `GALLEON_TEST_ROOT`           | `~/galleon-device-tests`                                       |
   | `GALLEON_BRIDGE_VERSION`      | the bridge version                                             |
   | `GALLEON_READONLY_TOKEN_FILE` | where `pair-readonly` stores its token, if it was ever run     |
   | `GALLEON_DEVICE_PROFILE`      | `deck`, `nova` or `generic`                                    |
   | `GALLEON_SCREEN_DARK`         | `1` when the bridge put the screen to sleep for this run       |
   | `GALLEON_SCREEN_RELEASE`      | a file run.sh creates to have the screen handed back           |
   | `GALLEON_SCREEN_WAKES`        | `1` when handing it back wakes it (it was awake before)        |

   The hard limit is `BUDGET_SECONDS + GRACE_SECONDS`. Past it the bridge hands the screen back, sends SIGTERM, then SIGKILL, to the process group it started (never anything else), then runs `run.sh --cleanup`, which knows how to stop Galleon and put everything back. With `ABORT_ON_INPUT=1` (the Deck), any input from a person during the run does the same at once, after first waking the screen. So does the bridge's own SIGTERM or SIGHUP (`systemctl --user stop galleon-device-bridge.service`, a logout): the unit's `TimeoutStopSec` leaves room for the cleanup before systemd kills what is left. A stop signal that cuts a cleanup already under way short has it run again, since further signals are ignored by then. While run.sh runs, `cleanup-pending` in the state folder names its test folder, until run.sh ends by itself or its `--cleanup` has run to the end; a bridge killed before then (SIGKILL, a power cut) leaves it, and the next `run` first runs that bundle's `run.sh --cleanup`, if the bundle is still there. That cleanup waits while anything but Galleon is in use, so it never runs while someone plays. While it waits, or when it cannot finish (it times out or cannot start), the run is skipped as `cleanup pending` and the marker kept, so it is tried again before anything new starts. A run whose sound record (`$TEST_ROOT/audio.json`) outlived it, because its restore could not find the sink (a TV's sink is gone while the screen sleeps), leaves `audio-pending` in the state folder, and every later `run`, before any skip, runs that bundle's `audio.py restore` again until the record is gone; it never holds up a run. Input stops the run whenever it comes, after run.sh has asked for the screen back (`GALLEON_SCREEN_RELEASE`) too: the screen is woken first (also one handed back asleep by the rule below), the run is cleaned up, and nothing is published or marked tested.

5. Exit codes from `run.sh`: `0` results written; `10` skipped (published once per build with its reason, not marked tested); `20` someone pressed a button and the test stopped itself (not published, retried later; where the bridge watches input, counted as `aborted-by-user` in `status.json`, as is a run the bridge stopped for input); anything else is published as an error.
6. Sanitises `RESULTS_DIR` into a staging folder (below), adds `bridge.json` (with `"device": {"profile", "machine"}`, which the index entry carries too, so runs are compared per device), and pushes the run's folder plus `results/index.json` and `results/latest.json` to `device-results`. The folder is `results/<sha>/` on the Nova, as bridge 1 wrote it, and `results/<sha>@<profile>/` on any other device (`results/<sha>@deck/`), so the Deck's and the Nova's runs of the same nightly both stay; the index has one entry per commit and device. Only then is the commit recorded as tested.
7. Publishes any new problem reports the owner saved in Galleon (Settings -> System -> Report a problem) under `reports/<time>/`.
8. Keeps the newest `KEEP_RUNS` (3) test folders and the newest `KEEP_PUBLISHED` (60) result folders on the branch.
9. Once a day at most, even when it did not test anything, writes its status: when it last ran, the last commit tested, and how often each skip reason happened. The Nova's bridge writes `bridge/status.json`, and any other device's writes `bridge/status@<profile>.json` (the Deck's is `bridge/status@deck.json`), so each device is seen, or missed, on its own. Such a device also counts the runs a person stopped (`aborted-by-user`) among `bridge/status.json`'s skip reasons, as `aborted-by-user@<profile>` (ADR 0012), replacing its own earlier count and touching nothing else there; the Nova's bridge keeps those counts when it writes the file.

## The dark screen and the input watch (the Deck)

**Dark screen** (`DARK_SCREEN=1`). For the run the bridge runs `gamescopectl <convar> 1` for each of `DARK_SCREEN_CONVARS` (the external and the internal screen), as the desktop user. A missing or failing `gamescopectl` is logged and the run goes on. Something may wake the screen during the run: Steam, which lights it when it launches the app and when it returns to the library, or the owner's screen-idle daemon, which sleeps both screens after its own idle time and can wake them again when the sleep itself trips a jack switch it takes for input. So the bridge reads the kernel's DPMS state of each connected external connector (`/sys/class/drm/*-DP-N` and `*-HDMI-A-N`, the same state run.sh measures) about once a second and puts a lit screen back to sleep at its next look once `DARK_SCREEN_MIN_REASSERT_SECONDS` have passed since the last sleep; the first of a run is logged and the count at the end. Each re-sleep in a row that does not take (the screen never read Off in between) doubles that wait, up to `LIT_RESLEEP_MAX_SECONDS` in the bridge, so a screen gamescope cannot sleep is asked less and less often but never left lit for long; reading Off starts again from the shortest wait. The internal panel is not watched this way, also with no external screen connected, since its DPMS state may never read Off. The bridge also puts the screen back to sleep at once when the daemon writes `/run/deck-screen-idle.state` and it reads `awake` (the daemon's sleep can be over before the bridge looks, so a write counts, not only a change it saw), and at the latest every `DARK_SCREEN_REASSERT_SECONDS`. Afterwards (or when run.sh asks through `GALLEON_SCREEN_RELEASE`, once the app has quit) it wakes the screen, unless the daemon had it asleep before the run, still does, and no one touched the device: the daemon then still counts it as asleep and wakes it on the next input. A screen the daemon counts as awake is never left asleep, since nothing would wake it. On input it wakes the screen before anything else. The screen counts as handed back, and `screen-dark` goes, only once `gamescopectl` took the wake for every convar; a wake cut short by a stop signal, or refused, is tried again before the bridge goes, and by the next `run` while the marker stays. While the screen is asleep, `screen-dark` in the state folder says so; a bridge killed mid-run (SIGKILL, the out-of-memory killer) leaves it behind, and the next `run` wakes the screen first, unless the daemon by then has it asleep itself. run.sh reports `deck.screen-dark` from the kernel's DPMS state of the external connector, not from the bridge's word.

**Input** (`ABORT_ON_INPUT=1`, `QUIET_SECONDS`). Every `/dev/input/event*` node the desktop user can open, found again every few seconds for a pad plugged in later, and with `INPUT_HIDRAW=1` the Deck controller's `hidraw` nodes (`INPUT_HIDRAW_IDS`), whose reports carry the buttons Steam Input keeps off the readable evdev nodes. A key or button down, a stick or trigger moved past a margin from where it rested, a hat pressed, or a trackpad or mouse moved counts. Switches (the lid, the jacks a screen's sleep toggles), LEDs, sounds and power-management events never count, and neither does the Deck controller's gyro. Devices whose name matches `INPUT_IGNORE` (the lid, the Video Bus, HDMI/DP and headset jacks, the PC speaker, motion sensors) or that call themselves accelerometers are not opened. Device names go to the local log only, never to the results: a Bluetooth pad can carry a person's name. A watcher that can read no input device, or with `INPUT_HIDRAW=1` not the Deck controller (after an update changed the nodes' permissions, say), would never see a person, so the run is skipped as `input not watchable`. Just before the screen goes dark the busy check is made again, for a title started during the quiet wait without touching the device. `galleon-device-bridge watch-input` prints each input as it comes, for the attended check above.

## Sanitising

Everything `run.sh` wrote is treated as unsafe until checked, even though `run.sh` sanitises too:

- Only `.json .log .txt .csv .tsv .md` and `.png` files are published; links and every other type are dropped and listed in `bridge.json`.
- Text is trimmed to its last 1 MB and redacted (the device's default host name, its distribution's or its model's name, such as `bazzite`, `galileo` or `jupiter`, is left readable: it names no one): RomM tokens (`rmm_...`), bearer and basic credentials, values of token, password, cookie, `user_code` and `device_code` fields, URL hosts other than GitHub, localhost and a short allow-list, IPv4 and IPv6 addresses, MAC addresses, e-mail addresses, `.local`/`.lan`/`.home` names, Wi-Fi network names, Steam account ids in `userdata/<id>`, home-folder user names, and every literal this device knows: its hostname, the RomM host and user name from Galleon's or RomMix's settings, and the lines of `~/.config/galleon-device-bridge/redact`.
- After redaction the text is scanned again. A file that still contains a literal, a token, a non-loopback IPv4 address or an e-mail address is withheld, not published. If `summary.json` itself is withheld, a minimal one with status `withheld` is published instead.
- PNG files keep only their image chunks (`IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB pHYs sBIT`); text and EXIF chunks are removed. Pixels cannot be checked, so Galleon's self-test runs in privacy mode, which never draws the server address or account name.
- At most 80 files and 25 MB per run.

## Self-update

The bundle carries `bridge/`, a copy of this folder from the same commit. After a run whose `harness.run` and `safety.owner-state` checks passed, if that copy's `VERSION.json` is newer, the bridge runs its `install.sh --update`. The previous copy is kept until the new one has started once, and is put back if it does not. Config, key and state are never touched by an update. `SELF_UPDATE=0` turns this off. Bundle code already runs on the device as this user, so this adds nothing it could not already do.

Whoever changes this folder bumps `BRIDGE_VERSION` and `VERSION.json` together, and raises `minBridge` in the bundle's `bundle.json` only when `run.sh` needs the new bridge. A bundle that needs a newer bridge than the one installed is published once as an error saying so.

## Commands

```sh
galleon-device-bridge run [--now] [--force]   # what the timer runs
galleon-device-bridge doctor                  # check the setup; exit 1 on any FAIL
galleon-device-bridge status                  # last run, last skip reason, next timer
galleon-device-bridge prune                   # keep only the newest test folders
galleon-device-bridge pair-readonly [--server URL]
galleon-device-bridge watch-input [--seconds N]   # print each input that would stop a run
galleon-device-bridge profile                 # deck, nova or generic
journalctl --user -u galleon-device-bridge    # its log (also ~/.local/state/galleon-device-bridge/bridge.log)
sh install.sh --uninstall [--purge]
```

`doctor` also prints the profile and AppImage, the Game Mode unit it found, the Steam titles running and whether the test shortcuts' AppIds are known, the dark screen's readiness (`gamescopectl`, the external connector's state, the screen-idle daemon's state) and how many input devices it can watch. It asks `armada-power` only on the Nova.

Set `PUBLISH=0` in the config to try a run without pushing anything; the staged results stay in `~/.local/state/galleon-device-bridge/staging/<sha>/`.

## For the owner

**The Deck.** Leave it docked and in Game Mode as it is. A test starts only when nothing has been played or touched for a few minutes, and only while no game, app or video player is open. During a test, at any hour, the TV stays dark and the sound is muted; pressing any button on the Deck, moving a stick or touching a trackpad stops the test within a second and gives you the screen back. You will also see a **Galleon Device Test** entry in your Steam library; starting it yourself does nothing.

**The Nova** (at the acceptance session). Leave it **on its charger, in Game Mode, at Steam's library** (quit any game, RomMix or ES-DE first), with Steam's **Settings -> Power -> Sleep when plugged in** set to **Never**. During the test the screen shows Galleon and its emulators, with sound muted; pressing any button stops it straight away.

If a device is away or asleep for days, nothing breaks; the features that need it simply wait.

## Optional: nudging from a Mac

Not part of the default setup. If a Mac is awake anyway, `contrib/macos-nudge.plist.template` is a launchd job that asks the device over SSH to run `galleon-device-bridge run --now` once a night. The device's charger and idle checks still apply, and nothing depends on it.
