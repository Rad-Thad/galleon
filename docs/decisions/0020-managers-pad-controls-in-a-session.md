# 0020: RetroDECK's and EmuDeck's pad controls kept clear of the exit for a session

- Status: **Accepted** (2026-12-08). Point 3 amended by [ADR 0021](0021-session-ini-per-launch.md) (Dolphin's hotkeys go into its own file); its list of EmuDeck's pad exits extended by [ADR 0022](0022-emudeck-more-pad-exits.md) and [ADR 0024](0024-emudeck-scummvm-and-more-readings.md).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: neither device has RetroDECK or EmuDeck installed (DEVICE-FACTS.md), it uses the journalled session settings M7-02 already has, and it crosses no rail.
- Relates to: M7-02 (a session's settings), M7-12, [ADR 0018](0018-core-options-in-a-session.md), [ADR 0019](0019-flycast-pad-menu-in-a-session.md).

## Context

M7-12's table (`EMULATOR_CONTROLS` in `src/config/emulators/controls.ts`) must cover every emulator Galleon offers, and its test refuses any binding that collides with Galleon's exit: Start held, and Select with Start held (`EXIT_COMBOS`). RetroDECK and EmuDeck are offered (`EMULATORS`) but run other emulators with configurations they ship. Those configurations were read as specification, never copied (both are GPL):

**RetroDECK** (`RetroDECK/components` at `fcd0d72`, the components behind 0.10.10b, `<component>/rd_assets/rd_config/`):

- Its RetroArch (`retroarch/.../retroarch.cfg`) sets `input_menu_toggle_gamepad_combo = "2"` (L3+R3, as Galleon's RetroArch session does) and `input_quit_gamepad_combo = "4"` (Start with Select), with every `*_btn` hotkey `nul` and `config_save_on_exit = "true"`. Start with Select quits RetroArch: it collides with both exits.
- Its standalone emulators bind their menus and quits to the keyboard only (Ctrl+M, Ctrl+Q and the like): Dolphin's `Hotkeys.ini`, DuckStation's `settings.ini`, PCSX2's `PCSX2.ini`, PPSSPP's `controls.ini` (device 1, the keyboard) and melonDS's `melonDS.toml` (every `[Instance0.Joystick]` hotkey `-1`). RetroDECK's Steam Input templates send those keys from a pad, but only under RetroDECK's own Steam shortcut, never under Galleon's.
- RetroDECK's CLI (`-s <system> <game>`) passes nothing on to the emulator, so a session can reach RetroArch only through its settings file, `retroarch/retroarch.cfg` in RetroDECK's config folder (the file `retroDeckSavePaths` already reads).

**EmuDeck** (`dragoonDorise/EmuDeck` at `d181675`, `configs/`):

- Select is the hotkey button, and Select with Start leaves the game in each emulator that has a pad exit: RetroArch (`input_enable_hotkey_btn = "4"`, `input_exit_emulator_btn = "6"`, and `input_quit_gamepad_combo = "4"`), Dolphin (`General/Exit = @(Back+Start)`), DuckStation (`PowerOff = SDL-0/Back & SDL-0/Start`), PCSX2 (`ShutdownVM = SDL-0/Back & SDL-0/Start`), and Eden and Citron (`Exit ... = Minus+Plus`, Eden's Minus and Plus being Select and Start). Each collides with both exits.
- Its menus sit on Select with the right stick (DuckStation, PCSX2, ARMSX2), L3+R3 (RetroArch's combo) or Select with a face button, which collide with neither exit; RetroArch's menu button (`input_menu_toggle_btn`, pressed with Select) is R3, which neither exit holds.
- EmuDeck's launcher scripts pass their arguments on to the emulator unchanged (`emudeck/index.ts`), so a session can reach each emulator through the command line it already takes for its own descriptor.

## Decision

1. The table gets a `retrodeck` and an `emudeck` entry. Each records what its shipped configuration gives a pad once Galleon's session has run: a menu where one stays clear of the exit, and no quit. The entry for EmuDeck lands only once every one of its launchers with a pad exit is cleared (point 3); until then it is left out and the test that every offered emulator has an entry names it as the one still to come.
2. **RetroDECK.** Its sessions set `input_quit_gamepad_combo = "0"` in RetroDECK's `retroarch.cfg` through `sessionIni` (journalled before, put back after, as Eden's). The settings file has no sections, so the settings editor learns the empty section as "before any header". It is set for every RetroDECK session: a standalone emulator never reads that file, and RetroDECK picks the emulator itself. The menu stays on L3+R3, RetroDECK's own and the same as Galleon's RetroArch session.
3. **EmuDeck.** Each launcher gets the same session as Galleon gives that emulator directly, over the arguments the script passes on: RetroArch's `--appendconfig` file with both quit combos and `input_exit_emulator_btn` off and the menu on L3+R3; the standalones' pad exits cleared the way each takes settings (Dolphin's `-C`, or the emulator's own settings file through `sessionIni` where it reads them from nowhere else). One launcher per part, starting with RetroArch, which covers most systems.
4. Nothing else in the managers' configuration is changed: their layouts, their other hotkeys and their menus stay theirs.

## Consequences

- Under RetroDECK, and under each cleared EmuDeck launcher, Select with Start does nothing in the emulator, and Galleon's exit is the pad's one way out, as everywhere else.
- RetroArch under RetroDECK saves its configuration as it closes; the journal puts the one key back after the session, and a key the player changes in RetroArch's menu during a session keeps the player's change everywhere else.
- A player who runs RetroDECK or EmuDeck from their own shortcuts keeps the managers' hotkeys: Galleon's session settings apply only to its own launches.
- Neither device has RetroDECK or EmuDeck, so these sessions are proved in CI against fixtures copied from nothing but the keys named above, and confirmed only if the owner installs one.
- Options not taken: leaving the managers out of the table (the acceptance asks for every emulator); offering them only for systems whose emulator has no pad exit (the managers would lose most systems); changing the managers' files for good (a session never does).
