# 0019: Flycast's pad menu moved off Select through a session mapping folder

- Status: **Accepted** (2026-12-07). Point 4 amended by [ADR 0025](0025-emudeck-flycast-session.md) (a pad takes the player's file of its own file name) and by [ADR 0027](0027-flycast-pad-layout-from-sdls-database.md) (SDL's own database entry when Steam hands no mapping).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: it changes none of the player's files and no rail.
- Relates to: M7-02 (a session's settings), M7-12, [ADR 0018](0018-core-options-in-a-session.md).

## Context

M7-12 keeps every emulator's pad controls clear of Galleon's exit: Start held, and Select with Start held (`EXIT_COMBOS` in `src/config/emulators/controls.ts`). Flycast opens its menu on Select alone. Pressing Select and Start together presses Select first, so Flycast's menu opens on the way out, and the table's test refuses it.

Flycast keeps its pad controls in mapping files, not in `emu.cfg` (v2.7, read as spec):

- A file is named after the pad: `SDL_<name>[-<instance>][_<game>][_arcade].cfg`, where `<name>` is what SDL reports for the joystick, with `/ \ : ? * | " < >` each turned into `-` (`make_mapping_filename` in `core/input/gamepad_device.cpp`). Flycast logs the name as it opens the pad: `SDL: Opened joystick <n> on port <p>: '<name>'` (`core/sdl/sdl_gamepad.cpp`).
- `InputMapping::LoadMapping` (`core/input/mapping.cpp`) looks in each folder of `Dreamcast.MappingsPath` first, then in its own `mappings/`. `MappingsPath` is a list option, its folders separated by `;`, and a session can set it with `-config config:Dreamcast.MappingsPath=<folder>`, a value Flycast never writes to `emu.cfg`.
- With no file for the pad, Flycast builds a default from SDL's controller mapping and does not save it (`resetMappingToDefault`). That default puts the menu (`btn_menu`) on the controller's Back button, Select.
- A file's binds use the joystick's own button and axis numbers (`[digital] bindN = <code>:<key>`, `[combo]` for combos), not SDL's controller buttons. A changed mapping is saved to the first folder of `MappingsPath` when one is set.

The pad's name depends on SDL and on what Steam Input presents on the device (on the Deck, Steam Input's virtual pad 28de:11ff; DEVICE-FACTS.md), so CI cannot know it.

## Decision

1. Flycast's session puts its menu where RetroArch's session puts RetroArch's: both sticks pressed in, L3+R3 (`EMULATOR_CONTROLS`). A player with only a pad keeps a way into the menu, no game uses the two together, and neither exit presses them. Where the sticks' button numbers are not known (point 4), the menu is left off the pad for that session instead.
2. The session also leaves out every bind to `btn_escape`, a button's or an axis's, which ends Flycast at once (`EMU_BTN_ESCAPE`, `dc_exit` in `core/input/gamepad_device.cpp`), so Galleon's exit stays the pad's one way out, as Eden's session does with Exit Eden. Flycast's menu has an Exit too when started with content; it is reached only through the menu, as RetroArch's Quit is through RetroArch's.
3. A Flycast launch writes a mapping folder in Galleon's launch folder and names it with `-config config:Dreamcast.MappingsPath=<folder>`. The folder path goes through the same check as every Flycast session setting (`sessionArgs`: no `,` or `'`), and a path holding `;`, or starting with `"`, is refused too, since Flycast would read it as more than one folder.
4. The folder holds one Dreamcast mapping per pad name Galleon knows, named as Flycast names it (point 1 of the context, without instance, game or arcade parts). Each is the pad's mapping with every bind to `btn_menu` and `btn_escape` left out, digital, analog and combo alike, and the menu bound to L3+R3 as a combo when the sticks' numbers are known:
   - the player's own file for that name from Flycast's `mappings/` (the flatpak's under its own config folder), when there is one, so the player's layout comes with it;
   - otherwise, Flycast's default rebuilt from the SDL controller mapping Steam hands to the games it starts (`SDL_GAMECONTROLLERCONFIG`, which Galleon's children inherit), when it has an entry for that pad.
     The sticks' numbers come from that SDL mapping (`leftstick`, `rightstick`).
5. Galleon learns pad names from the player's mapping files and from Flycast's own log line after each session, and remembers the ones the log gave.
6. A pad Galleon knows no name or no layout for gets no file, and Flycast's own default, with the menu on Select, applies for that session. Holding Start, the exit Galleon always has, does not press Select.
7. Galleon only reads the player's files. Flycast itself still deletes a per-game file from its own `mappings/` when per-game mapping is turned off in its menu (`DeleteMapping`); that is the player's own act in Flycast.

## Consequences

- From a pad's second Flycast session (or its first, when the player has a mapping file or Steam's mapping covers it), Select does nothing, L3+R3 opens Flycast's menu, and Select with Start leaves the game without opening it.
- A mapping the player changes in Flycast during a Galleon session goes to the session folder and is not kept. Flycast opened on its own from Galleon (no session) saves to its own folder as always; the guide says to change controls there.
- A per-game or per-instance file of the player's (`_<game>`, `-<instance>`) outranks the session's file, since Flycast looks for those first. Such a pad keeps the player's own menu binding; the guide says so.
- What CI cannot know, on either device (the Deck at a nightly, the Nova at its one run at acceptance):
  - the name Flycast logs for the pad;
  - whether `SDL_GAMECONTROLLERCONFIG` reaches Galleon's children;
  - whether that SDL mapping's name for the pad matches the joystick name Flycast uses (SDL keys mappings by GUID; DEVICE-FACTS.md gives the Deck's virtual pad's device name as "Microsoft X-Box 360 pad 0"), so the SDL mapping is matched to a pad by the GUID Galleon can work out from it where the names differ.
    The device check therefore measures the outcome: Flycast, started by the self-test with the session folder, logs no reset to its default for the pad, meaning it loaded the session's file. Until it passes, point 6 may be what a device gets, and the guide says the menu may still be on Select.
- A found mapping without triggers is saved again by Flycast (`SDLGamepad::find_mapping`); that save lands in the session folder. The session's file carries the triggers so it is not rewritten.
- A player whose `emu.cfg` turns `log.LogToConsole` off hides the log line of point 5; names then come from the player's files only.
- Options not taken: editing the player's mapping file (a session never changes the player's files); a fixed list of pad names (SDL's name for Steam's virtual pad depends on SDL's version and Steam's hints); clearing the menu outright (a pad-only player would lose Flycast's menu, unlike RetroArch's); leaving Flycast out of the table (the acceptance asks for every emulator).
