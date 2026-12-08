# 0025: EmuDeck's Flycast gets Flycast's session mapping folder

- Status: **Accepted** (2026-12-08).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: neither device has EmuDeck installed (DEVICE-FACTS.md), it reuses ADR 0019's session as it stands, it changes none of the player's files, and it crosses no rail.
- Amends: [ADR 0019](0019-flycast-pad-menu-in-a-session.md), point 4 (which of the player's files is a pad's), and carries out [ADR 0024](0024-emudeck-scummvm-and-more-readings.md), point 3.

## Context

ADR 0024 found that EmuDeck's Flycast (`flycast.sh`, the Flathub flatpak, which forwards its arguments unchanged) opens its menu on Select, as Flycast's own default does, so Select with Start opens it on the way out. EmuDeck's Flycast mappings were read again at EmuDeck's `main` on 2026-12-08 (`configs/org.flycast.Flycast/config/flycast/mappings/`), and Flycast v2.7's `GamepadDevice::find_mapping` and `make_mapping_filename` (`core/input/gamepad_device.cpp`), as specification, never copied:

- `SDL_controller_neptune.cfg` (EmuDeck's file for the Deck's pad) and `SDL_Microsoft X-Box 360 pad 0.cfg` (Steam's virtual pad) bind `6:btn_menu`, Select. Neither binds `btn_escape`.
- `SDL_Microsoft X-Box 360 pad 0.cfg` says `mapping_name = Steam Virtual Gamepad`, a name whose own file would be `SDL_Steam Virtual Gamepad.cfg`. Flycast loads a pad's file by its file name alone; `mapping_name` is only what it writes back.
- For NAOMI, NAOMI 2 and Atomiswave, Flycast looks for the pad's `_arcade` file first, in each folder of `MappingsPath` and then its own `mappings/`, and only then for its Dreamcast file. EmuDeck's `SDL_controller_neptune_arcade.cfg` binds nothing to `btn_menu` or `btn_escape` (Select is the cabinet's D button), and EmuDeck has no `_arcade` file for Steam's virtual pad, so those games take the Dreamcast file.

## Decision

1. A launch through `flycast.sh` gets ADR 0019's session: the same mapping folder in Galleon's launch folder, built the same way (`flycastSessionMappingFiles`), named to Flycast with the same `-config config:Dreamcast.MappingsPath=<folder>` (`flycastMappingsArgs`, shared with Flycast's own descriptor), before the game. A launch folder Flycast would read as more than one folder is left off, as for Galleon's own Flycast.
2. The player's files are read from the flatpak's own folder, `.var/app/org.flycast.Flycast/config/flycast/mappings/` below the home folder, where EmuDeck installs its layouts, so EmuDeck's layout comes with the session.
3. EmuDeck learns pad names from Flycast's log line as Galleon's Flycast does (ADR 0019, point 5), kept under EmuDeck's own id. No other emulator EmuDeck runs prints that line. EmuDeck gets no `pads.` device check: neither device has it.
4. A pad's file from the player's folder is the one of the pad's own file name, as Flycast finds it, whatever its `mapping_name` says (amends ADR 0019, point 4, for Galleon's Flycast too). Pads are still learned from a file only when its `mapping_name` gives its own file name, so a per-game, per-instance or arcade file is never read as a pad of its own.
5. The session writes no `_arcade` file. An `_arcade` file of the player's outranks the session's Dreamcast file for arcade games, as a per-game file does (ADR 0019, Consequences); EmuDeck's own has no menu on the pad.

## Consequences

- EmuDeck's Flycast, from a pad's second session (or its first, where Steam's SDL mapping or a file of the player's covers it), leaves the game on Select with Start without opening its menu, and its menu is on L3+R3 where the sticks' numbers are known, else off the pad for the session.
- Steam's virtual pad, named by Flycast's log as `Microsoft X-Box 360 pad 0`, takes EmuDeck's layout from its file of that name. Where Steam's SDL mapping names that pad otherwise, the sticks' numbers are not known, and the menu is off the pad for that session (ADR 0019, point 1).
- A mapping the player changes in Flycast during a Galleon session goes to the session folder and is not kept, as for Galleon's Flycast; EmuDeck's Flycast opened from EmuDeck or its own desktop entry is unchanged.
- What waits for a device: nothing new. Neither device has EmuDeck; the outcome on the device is what `pads.flycast` measures for Galleon's own Flycast.
- Still to read for EmuDeck's entry in `EMULATOR_CONTROLS`: Azahar, Citra, Lime3DS, xemu, Xenia and BigPEmu (ADR 0024).
