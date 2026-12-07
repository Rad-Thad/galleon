# 0019: Flycast's pad menu is cleared through a session mapping folder

- Status: **Accepted** (2026-12-07).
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

1. Flycast's session clears the menu from the pad. It does not move it: Galleon's exit is the pad's one way out in every emulator, the other emulators' menus are off the pad already, and a combo needs the numbers of buttons Flycast's default leaves unbound, such as the sticks.
2. A Flycast launch writes a mapping folder in Galleon's launch folder and names it with `-config config:Dreamcast.MappingsPath=<folder>`. A folder path holding `;`, or starting with `"`, is refused, since Flycast would read it as more than one folder.
3. The folder holds one Dreamcast mapping per pad name Galleon knows, named as Flycast names it (point 1 of the context, without instance, game or arcade parts), each the pad's mapping with every bind to `btn_menu` left out:
   - the player's own file for that name from Flycast's `mappings/`, when there is one, so the player's layout comes with it;
   - otherwise, Flycast's default rebuilt from the SDL controller mapping Steam hands to the games it starts (`SDL_GAMECONTROLLERCONFIG`, which Galleon's children inherit), when it has an entry of that name.
4. Galleon learns pad names from the player's mapping files and from Flycast's own log line after each session, and remembers the ones the log gave.
5. A pad Galleon knows no name or no layout for gets no file, and Flycast's own default, with the menu on Select, applies for that session. Holding Start, the exit Galleon always has, does not press Select.
6. The player's files are only read.

## Consequences

- From a pad's second Flycast session (or its first, when the player has a mapping file or Steam's mapping names it), Select does nothing in Flycast's menu, and Select with Start leaves the game without opening it.
- A mapping the player changes in Flycast during a Galleon session goes to the session folder and is not kept. Flycast opened on its own from Galleon (no session) saves to its own folder as always; the guide says to change controls there.
- A per-game or per-instance file of the player's (`_<game>`, `-<instance>`) outranks the session's file, since Flycast looks for those first. Such a pad keeps the player's own menu binding; the guide says so.
- Two things only the device can show become device checks for the part that implements this: the name Flycast logs for the pad on the Deck, and whether `SDL_GAMECONTROLLERCONFIG` reaches Galleon's children there. Until they pass, point 5 may be what the Deck gets, and the guide says the menu may still be on Select.
- Options not taken: editing the player's mapping file (a session never changes the player's files); a fixed list of pad names (SDL's name for Steam's virtual pad depends on SDL's version and Steam's hints); moving the menu to a combo (point 1); leaving Flycast out of the table (the acceptance asks for every emulator).
