# 0010: Galleon also runs on the Steam Deck on the living-room TV, with a Watch side

- Status: **Accepted** (2026-12-01).
- Deciders: the owner, in a session on 2026-12-01.
- Amends: [ADR 0001](0001-fork-rommix.md) (the target device) and [ADR 0003](0003-autonomous-verification.md) (decision 4's "the owner's Jellyfin", and decision 5's two-hour session).
- Settles: how the new Watch work relates to M6-09, and which of it waits for Gate 1.

## Context

ADR 0001 built Galleon for one handheld, the Retroid Pocket Nova on armadaOS. The owner also keeps a Steam Deck docked to the living-room TV, running Bazzite in Game Mode (x86_64; Steam's interface renders at 1920x1080 on a 4K TV at 60 Hz with HDR on; [DEVICE-FACTS.md](../DEVICE-FACTS.md), "Steam Deck (Bazzite)"). On that TV the owner also watches their own Jellyfin: shows, movies and its Live TV channels, which come from ErsatzTV with a guide (eleven channels today).

The plan already held one optional Watch feature, M6-09, a Jellyfin screen "for a Jellyfin server the user adds", verified only in the acceptance session. It is frozen like every feature, so the new work cannot be written into it.

The Argosy design ([argosy-fork-design-spec.md](../research/argosy-fork-design-spec.md)) is drawn for a 4:3 screen held at arm's length. A 16:9 TV seen from the sofa needs bigger type, a safe area, more grid columns and different art shapes for video.

## Decision

1. **Two devices.** Galleon is for the Retroid Pocket Nova (armadaOS, aarch64, 4:3 1280x960 at 120 Hz) **and** the Steam Deck (Bazzite, x86_64, docked to the TV over DisplayPort). Both run Galleon inside Steam's Game Mode as a non-Steam game. Both AppImages already exist; nothing about the fork's base changes.
2. **A TV layout of the same design.** On the Deck, Galleon shows a 16:9 layout of the Argosy design. The spec in `docs/research/` stays the spec and is not edited; [docs/design/tv-16x9.md](../design/tv-16x9.md) says what changes at 16:9 and ten feet (canvas, type, safe area, columns, art shapes, focus) and what does not (palette, accent rule, type face, motion and pad rules). The 4:3 layout on the Nova does not change.
3. **A Watch side, on the Deck.** Galleon gains Watch: the owner's Jellyfin shows and movies, Continue watching and Next up, and its Live TV channels with a now/next guide. Video plays full screen in **mpv**, which Galleon starts as an external program and drives over mpv's JSON IPC. mpv is GPL/LGPL, so it is never bundled in the AppImage (CLAUDE.md rail 8); a missing mpv is reported, never worked around with a bundled player. The Jellyfin address, host name and token are never written into the repo; the sign-in is kept like the RomM token ([ADR 0009](0009-credentials-in-the-file.md)).
4. **New milestone M9.** The work is features M9-01 to M9-12 in [features.json](../features.json), sourced from two new owner requirements, REQ-18 (the Deck on the TV in the Argosy design) and REQ-19 (the Watch side), added to [REQUIREMENTS-FROM-TESTER.md](../REQUIREMENTS-FROM-TESTER.md). Watch features also carry `BEYOND-1` and `PARITY-48`, as M6-09 does.
5. **M6-09 stays, and M9 implements it for the Deck.** M9's Watch features are what M6-09 describes, built for the TV. M6-09's own acceptance item ("add your Jellyfin server ..., play something with sound") is run on the Deck in the acceptance session. The acceptance item "the owner's Jellyfin" of ADR 0003 decision 4 becomes M9's Watch acceptance on the Deck (M9-12).
6. **The gate still holds for interface work.** The TV layout and the Watch _screens_ are UI work and wait for Gate 1 like M4: M9-06 depends on M1-20 and M4-02, and every later screen depends on it. The Watch _engine_ (the Jellyfin client M9-09, and mpv control M9-10) does not depend on the renderer and may start now; what Watch shows around playback, such as the message when mpv is missing and focus landing on the item played, belongs to the screens (M9-11).
7. **The acceptance session may last up to 150 minutes.** It now covers two devices, the Nova's one device run (ADR 0011) and the Watch items on the Deck, so the limit rises from 120 to 150 minutes, with the Deck's items done while the Nova's run proceeds (`SESSION_LIMIT_MINUTES` in `scripts/agent/acceptance.mjs`, its test, TESTING.md and HANDOFF.md). The owner can reverse this; the items would then have to be cut to fit two hours again. The frozen acceptance lines of M0-15 and M8-07 that say "at most two hours" are read as this limit.
8. **The builder stays.** The hands-off cloud agent (the Claude Project and the hourly `galleon-heartbeat` routine) keeps building Galleon. It is switched back on, hourly as before, once these decisions are merged and the Deck's bridge has published its first result ([ADR 0012](0012-deck-bridge-any-hour-never-in-the-way.md)).

## Consequences

- Every screen M4 builds is drawn twice: 4:3 for the Nova (`shots:nova`) and 16:9 for the TV (`shots:tv`, M9-06). Layout differences live in the layout, never in a second set of screens.
- Galleon picks the layout from the display it finds (M9-08) and lets the player override it in Settings.
- Watch depends on a program Galleon does not ship. The Deck has no mpv today (DEVICE-FACTS.md). Installing it there (the Flatpak `io.mpv.Mpv`, for the desktop user) is an owner change that the local Claude session makes on the owner's word, asked for in the same `needs-human` issue as the Deck's emulators ([ADR 0011](0011-device-tests-on-the-deck.md)) and listed in HANDOFF.md's Appendix A; until then the `watch.*` device checks report `skip` with `mpv-missing`, which never counts as a pass. Galleon looks for `/usr/bin/mpv` and the Flatpak.
- Live TV from ErsatzTV arrives as long-running HLS or MPEG-TS streams. CI tests them against a fixture tuner (M3U and XMLTV), never against the owner's server.
- M9 sorts after M8 in `next.mjs`, except its harness features M9-01 to M9-04, which `next.mjs` lists before every other eligible feature (CLAUDE.md's picking rule, PLAN.md section 6, principle 3). M9-01 to M9-03 and M9-09 are eligible at once.
- The acceptance session grows by about half an hour, from 118 to 148 minutes in `docs/acceptance-plan.json`, which gains a place for the Deck. The Nova's run is planned at 35 minutes (the bundle's 30-minute budget, plus installing the bridge and adding and removing its key); the Deck's items, fifteen minutes, are done while it runs, so the plan marks them `during` M9-05 and the generator counts them inside its time.
