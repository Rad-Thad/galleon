# 0027: A Flycast session's pad layout from SDL's own database when Steam hands none

- Status: **Accepted** (2026-12-08).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: it changes none of the player's files and no rail.
- Amends: [ADR 0019](0019-flycast-pad-menu-in-a-session.md), point 4 (where a pad's layout comes from).

## Context

ADR 0019 builds a Flycast session's mapping file for a pad from the player's own file, else from the SDL controller mapping Steam hands to the games it starts (`SDL_GAMECONTROLLERCONFIG`). Whether that variable reaches Galleon was one of the things CI could not know.

The Deck's runs of 9ed426a and ce056f2 answered it: no. `pads.flycast` failed `no-session-file` with `sdlConfig: 0` and one pad named, and the app report's `environment.json`, which keeps every `SDL_` variable, shows Steam setting, of SDL's controller hints, only `SDL_GAMECONTROLLER_ALLOW_STEAM_VIRTUAL_GAMEPAD`, `SDL_GAMECONTROLLER_IGNORE_DEVICES` and `SDL_GAMECONTROLLER_USE_BUTTON_LABELS` (DEVICE-FACTS.md, "Input (Deck)"). SDL inside Flycast then finds Steam's virtual gamepad (28de:11ff) in its own built-in database, and Flycast builds its default, menu on Select, from that entry. Galleon had nothing to build from, so point 6 applied to every pad.

The pad's name is not settled either: the Deck's input devices call the virtual pad "Microsoft X-Box 360 pad 0", and SDL's database calls the same pad "Steam Virtual Gamepad". Which one Flycast logs depends on the SDL inside it.

## Decision

1. Galleon carries the Linux entry SDL's own database has for Steam's virtual gamepad (`SDL_gamecontrollerdb.h`, zlib, credited in THIRD_PARTY.md) as `SDL_DATABASE_MAPPINGS`. It is the entry SDL inside the emulator uses for that pad, so Flycast's default rebuilt from it is the one Flycast would build.
2. A pad's SDL mapping is Steam's when Steam hands one over, else the database's. Either is found by the pad's name, else by the vendor and product of the input device of that name.
3. Galleon reads those from `/sys/class/input/input*/` (`name`, `id/vendor`, `id/product`), read-only, when it builds a launch's files for an emulator that keeps a file per pad. A name two devices with different ids share is left out.
4. Nothing else in ADR 0019 changes: the player's own file still comes first, and a pad no source knows still gets no file (point 6).

## Consequences

- On the Deck, Steam's virtual pad gets the session's file from its first Flycast session: Select opens no menu, and L3+R3 does (buttons 9 and 10 in SDL's entry).
- `pads.<emulator>` reports `padIdsKnown`, the named pads whose ids were found, so a run that still fails says whether the name matched a device.
- A pad Steam does not present through its virtual gamepad (one in no ignore list, with no entry here) still gets Flycast's own default, as before. More entries can be ported from the same file if a device shows a need; each is data, not code.
- What CI still cannot know: the name Flycast logs, and whether the device's ids match the entry. `pads.flycast` on the next Deck nightly measures the outcome.
- Options not taken: the whole of SDL's database (thousands of pads Galleon has never seen, and a large file to keep in step); asking Steam for a mapping file (the virtual pad has none); leaving point 6 as the Deck's answer (the acceptance asks that the menu be off Select in every emulator).
