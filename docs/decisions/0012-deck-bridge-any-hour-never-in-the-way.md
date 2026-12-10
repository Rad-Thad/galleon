# 0012: The Deck's device bridge runs at any hour for now, and never gets in the way

- Status: **Accepted** (2026-12-01).
- Deciders: the owner, in a session on 2026-12-01.
- Amends: [ADR 0004](0004-device-tests-any-hour.md) (any hour, and "any button press aborts", for the Deck).
- Settles: the Deck's schedule, how a run stays out of the owner's way on a shared living-room TV, and the owner-approved setup changes on the Deck and the repository.

## Context

The Nova was a handheld: a test run lit its own small screen, and pressing any button handed it back. The Deck is docked to the living-room TV, which other people watch and play on. A test run there must never light the TV, take it over mid-film or start under someone browsing Steam's library. The Deck's controller is the built-in one, a Steam Input virtual pad and, docked, possibly keyboards or pads plugged into the dock; Steam consumes some of their buttons before an app sees them.

The Deck also runs the owner's own root daemon `deck-screen-idle.service` ([DEVICE-FACTS.md](../DEVICE-FACTS.md), "Steam Deck (Bazzite)"). After ten idle minutes it puts both screens to sleep through `gamescopectl`, and wakes them on input. On 2026-12-01 it was seen to flap: about 100 ms after sleeping the screens it counts the DisplayPort jack's switch event as input and wakes them again, every ten minutes. It also wakes both screens whenever it starts or stops.

## Decision

1. **Any hour, until Galleon is in use on both devices.** The Deck's bridge runs with `WINDOW=00:00-00:00`, at any hour of any day. This is **temporary**: once Galleon is in daily use on both the Nova and the Deck, the agent opens a `needs-human` issue proposing a quiet-hours window, with the safe default `01:00-07:00`, and the bridge drops back to it.
2. **It waits while anything else is in front.** A run does not start, and is re-checked just before it launches anything, while:
   - Steam's `reaper` runs any AppId other than the bridge's own test shortcuts (read from `shortcut.json` and `target.json` in the test root, in both the appid and the game-id form), or a `reaper` with no AppId;
   - a non-Steam player or emulator runs, matched by its exact `comm` (mpv among them), or anything else in `BUSY_PROCESSES`;
   - anyone used an input device in the last few minutes (the quiet period before a start, `QUIET_SECONDS`).
3. **The TV stays dark during a run.** The bridge puts the screens to sleep with `gamescopectl drm_sleep_external_screen 1` and `drm_sleep_internal_screen 1` before it starts the bundle, re-asserts that at once when `/run/deck-screen-idle.state` turns `awake` during a run and at least every minute anyway, and restores the screens at the end: awake, unless the daemon had them asleep before the run and nobody touched anything. `run.sh` records whether it worked as the device check `deck.screen-dark`. Whether gamescope's screenshots still capture the app while the screens sleep is for the first attended run to show.
4. **Any input stops the run.** The bridge watches every readable `/dev/input/event*` node and the Deck controller's hidraw reports, separately from Galleon's own gamepad abort. A key or button press, a stick or trackpad past a dead zone, or a mouse moving stops the run within about a second: the bridge wakes the screens first, then stops everything the run started and cleans up. Switch, LED, sound, force-feedback and power events, and devices named like a lid switch, video bus, HDMI or DisplayPort jack, headphone jack, PC speaker or motion sensor, are ignored, so the daemon's flapping and the bridge's own darkening never count as input. A run stopped this way publishes nothing, is not marked tested, and counts in `bridge/status.json`'s skip reasons.
5. **Steam is left alone beyond the test shortcuts.** The bridge and the bundle add their two shortcuts and touch nothing else in Steam: no settings, no other shortcut, no installs. The one exception is Steam's TDP limit, switched off for a run and back on after ([ADR 0032](0032-harness-switches-steams-tdp-limit.md)).
6. **Setup changes the owner approved on 2026-12-01,** made by the local Claude session:
   - Steam's CEF remote debugging is turned on on the Deck (`~/.local/share/Steam/.cef-enable-remote-debugging`, then one Steam restart), so the test shortcut is added and started exactly as on armadaOS. Nothing else is turned on in Steam.
   - The Deck pairs read-only with RomM once (`galleon-device-bridge pair-readonly`, the owner approving the code), since it has no RomMix or Galleon sign-in to import. The read-only rules of CLAUDE.md rail 1 apply unchanged.
   - The Nova's deploy key is removed from the repository. The Deck gets its own write deploy key, titled `Galleon device bridge (Deck)`. The `main` ruleset's bypass list stays empty. A Nova key is added again for the Nova's one acceptance run (M9-05) and removed after it.
7. **The touchscreen is not watched.** As the desktop user the touchscreen's nodes are unreadable, and the owner's system groups are not changed for this. Docked to the TV it is out of reach. This is an accepted gap.
8. **The daemon is the owner's.** `deck-screen-idle` is not Galleon's code, and its flapping is the owner's own follow-up. The bridge copes with it as decision 3 says and never stops, restarts or reconfigures it.

## Consequences

- The Nova's bridge rules (CLAUDE.md rail 3, the read-only server guard, the owner-state manifest, muted sound, signalling only recorded pids) all still apply on the Deck.
- A Deck run is invisible on the TV and steps aside the moment anyone picks up a controller, so it can run during the day.
- The bridge gains device profiles (`deck`, `nova`, `generic`, detected automatically) that set these defaults; the Nova's behaviour does not change (M9-01).
- A run that a person interrupts is retried the next hour; enough interruptions in a row show up in `bridge/status.json` and, after a week without a result, in the usual `needs-human` note.
- The touchscreen and any dock input the desktop user cannot read are not watched; Galleon's own gamepad abort still covers pads Chromium sees.

## Owner note, 2026-12-03

Steam's built-in browser and Remote Play are not detected as busy (the gap noted in PROGRESS on 2026-12-02). The owner said nobody uses the Deck, so this is an accepted detection gap, like the touchscreen in decision 7: the bridge need not learn to detect them. Anything it does detect still counts as busy. The foreground rule, rail 6 and the input stop stand as written. The gap is accepted while nobody else uses the Deck; if that changes, it is a `needs-human` question again.
