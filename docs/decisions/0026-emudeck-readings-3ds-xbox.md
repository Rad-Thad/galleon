# 0026: EmuDeck's 3DS and Xbox launchers read; xemu's built-in menu goes to the owner

- Status: **Accepted** (2026-12-08).
- Deciders: the agent, for M7-12 (acceptance line 1). Points 1 and 2 need no owner question: they change nothing a launch does. Point 3 is the owner's question in #702.
- Amends: [ADR 0020](0020-managers-pad-controls-in-a-session.md)'s list of what EmuDeck's launchers give a pad, after [ADR 0024](0024-emudeck-scummvm-and-more-readings.md) and [ADR 0025](0025-emudeck-flycast-session.md).

## Context

EmuDeck's entry in `EMULATOR_CONTROLS` waits on every launcher whose emulator, as EmuDeck sets it up, gives a pad a way out or a menu on the way to Galleon's exit (ADR 0020, point 1). ADR 0024 left Azahar, Citra, Lime3DS, xemu, Xenia and BigPEmu to read. They were read at EmuDeck `d181675` (`configs/`, `tools/launchers/`, `functions/EmuScripts/`) and in each emulator's source where EmuDeck leaves its defaults, as specification, never copied:

- **Azahar** (`azahar.sh`, the AppImage EmuDeck installs). Azahar 2127.1 has pad hotkeys (`HotkeyRegistry::UpdateControllerHotkey`), but every default in `QtConfig::default_hotkeys` leaves the pad's sequence empty. EmuDeck's `qt-config.ini` sets keyboard sequences only (its exit is Alt+F4) and no `controller_keyseq`. Nothing on the pad.
- **Lime3DS** (`lime3ds.sh`, kept for older installs; EmuDeck `d181675` ships no launcher or config for it). Lime3DS 2119.1, its last release, binds hotkeys as `QShortcut`s, keyboard only; its `Hotkey` keeps a `controller_keyseq` field that nothing reads. Nothing on the pad.
- **Citra** (`citra.sh`, also kept for older installs). Citra's own repository is no longer published, so its source could not be read. Lime3DS forked Citra's last nightly and kept its hotkey registry, keyboard only. Citra is taken to be the same, and the acceptance session confirms it if a player still has it.
- **Xenia** (`xenia.sh`, Xenia Canary's Windows build under Proton). Canary's pad hotkeys (`EmulatorWindow::ProcessControllerHotkey`, `emulator_window.cc` at `47c5fe5`) fire while a game runs only with `controller_hotkeys` on. That is off by default, and EmuDeck's `xenia-canary.config.toml` leaves it out. None of them quits or opens a menu anyway. EmuDeck sets `guide_button = false`, which only gives Guide's hotkeys to Back. Nothing on the pad during a game.
- **xemu** (`xemu-emu.sh`, the flatpak; EmuDeck's `xemu.toml` sets no input beyond the first port's pad). xemu v0.8.140 opens its popup menu on Guide, and also on Select with Start together, for pads without a Guide button (`ui/xui/main.cc`). Both are written into xemu, with no setting. Select with Start collides with both of Galleon's exits (`combosCollide`), and no session can move it without moving Select or Start, which the game needs.
- **BigPEmu** (`bigpemu.sh`). Closed source. EmuDeck's `BigPEmuConfig.bigpcfg` binds by position in BigPEmu's own list, with no names. Its emulator functions include combos of Start with a trigger and of Select with a face button or shoulder. Their names come from BigPEmu's strings file, which ships only in its download, and the download page refused this VM. Not yet read.

## Decision

1. EmuDeck's Azahar, Lime3DS, Citra and Xenia launchers take no session: they give a pad nothing that collides with Galleon's exit, and EmuDeck's files are left as they are (ADR 0020, point 4).
2. BigPEmu stays to be read: what each position in its list does, then which of EmuDeck's bindings a session has to clear.
3. xemu's menu on Select with Start goes to the owner in #702. Safe default: Galleon stops offering EmuDeck's xemu, so the acceptance line holds as written. Until then it stays offered, and EmuDeck's entry in `EMULATOR_CONTROLS` waits on the answer.

## Consequences

- A test holds the launchers of point 1 to no session, so a later change cannot give them one without saying why here.
- EmuDeck's entry in `EMULATOR_CONTROLS` now waits on BigPEmu's reading and on #702.
- Proved in CI only by that test; neither device has EmuDeck.

## BigPEmu reading completed (2026-12-23)

[ADR 0031](0031-emudeck-xemu-not-offered.md) settled #702. For point 2, compare
the active pad in [EmuDeck's configuration](https://github.com/dragoonDorise/EmuDeck/blob/d181675eb9ab43b270daf8b459d178b829258c5c/configs/bigpemu/BigPEmuConfig.bigpcfg)
with `STR_EMUBUTTON` numbers in `bigpemu/Strings/strings_en.txt` from
[BigPEmu 1.221 for Linux](https://www.richwhitehouse.com/jaguar/builds/BigPEmu_Linux64_v1221.tar.gz).
EmuDeck's `functions/EmuScripts/emuDeckBigPEmu.sh` installs the Linux build.
Read as specification only, counting from zero:

- Slot 3 is the Jaguar's Pause button. Slot 37 opens the emulator menu on
  Select with R3 (modifier 6, button 9). Slot 49, Exit, has no triggers.
  The [older Proton guide](https://emudeck.github.io/emulators/steamos/bigpemu/#bigpemu-hotkeys)
  also names Select with R3, but its Select with Start exit is not in this file.
- Slots 38 and 39 are fast forward and rewind, not menu or quit. They use
  Start with a trigger, so holding them long enough also asks Galleon to leave.
  Slots 40 to 43 save state, load state, take a screenshot and toggle the overlay.
  ADR 0020 point 4 leaves those hotkeys alone. No BigPEmu file is overlaid.

That settles BigPEmu's menu and quit bindings only. RetroDECK's separate
Xbox and PS3 menu conflicts are tracked in #931. Neither manager is installed
on the two devices; a reading is not a play test.
