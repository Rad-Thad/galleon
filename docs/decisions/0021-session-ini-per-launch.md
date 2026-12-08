# 0021: A session's settings file chosen per launch

- Status: **Accepted** (2026-12-08).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: neither device has EmuDeck installed (DEVICE-FACTS.md), it reuses the journalled session settings M7-02 already has, and it crosses no rail.
- Amends: [ADR 0020](0020-managers-pad-controls-in-a-session.md), point 3.

## Context

ADR 0020 point 3 has each EmuDeck launcher cleared "the way each takes settings (Dolphin's `-C`, …)". Dolphin's `-C` sets only its config systems (`Config::System` in `Source/Core/Common/Config/Enums.h`: Main, GCPad, GFX and the like). Its hotkeys live in `Hotkeys.ini`, which is none of them, so `-C` cannot clear EmuDeck's `General/Exit`.

`sessionIni`, the one file a descriptor's session settings are journalled into, was fixed per descriptor. EmuDeck is one descriptor over a dozen emulators: its RetroArch launcher takes its session on the command line (`--appendconfig`), and its Dolphin launcher can take one only in Dolphin's own file. The file also sits outside EmuDeck's folders: EmuDeck runs Dolphin's flatpak (`tools/launchers/dolphin-emu.sh` at `d181675`: `flatpak run org.DolphinEmu.dolphin-emu`), whose settings are below `~/.var/app/org.DolphinEmu.dolphin-emu/`.

EmuDeck's Dolphin `Hotkeys.ini` (`configs/org.DolphinEmu.dolphin-emu/config/dolphin-emu/Hotkeys.ini` at `d181675`, read as specification) has `General/Exit = @(Back+Start)` and `General/Stop = @(Back+`Button W`)`. Its launcher runs Dolphin with `-b`, under which Dolphin closes once emulation stops, so Stop leaves the game as surely as Exit does. Before each launch EmuDeck's `Dolphin_setGamepads` (`tools/gamepads/dolphinGamepads.py`) rewrites that file's `Device` line and nothing else in it.

## Decision

1. `sessionIni` becomes a function of the launch's system and variant, as `sessionSettings` already is. It answers the file, or null when that launch takes its session elsewhere. Every descriptor that had a fixed file answers it for every launch.
2. The launcher overlays the file when there is one. When the descriptor has a `sessionIni` and this launch's answer is null, it still puts back what an earlier session left, as it does with nothing to set.
3. A session file may be `home` based, for a manager's emulator kept in a flatpak's own folder; the session tests allow `home` only below `.var/app/`. A sandboxed self-test launch still sets none.
4. EmuDeck's Dolphin launcher (`dolphin-emu.sh`, GameCube and Wii) takes a session in that flatpak's `Hotkeys.ini`: `General/Exit` and `General/Stop` in `[Hotkeys]` are set empty, which Dolphin reads as a hotkey that is not bound (a missing key would take Dolphin's default instead). They are journalled before and put back after. Its other hotkeys stay EmuDeck's (ADR 0020, point 4).
5. EmuDeck's DuckStation (`duckstation.sh`) and PCSX2 (`pcsx2-qt.sh`) launchers take theirs the same way: `[Hotkeys] PowerOff` empty in DuckStation's `settings.ini` (XDG data) and `[Hotkeys] ShutdownVM` empty in PCSX2's `inis/PCSX2.ini` (XDG config), the files of the AppImages EmuDeck installs (`DuckStation_configFile`, `PCSX2QT_configFile` in its `functions/EmuScripts/` at `d181675`). Both exits are Select with Start there.
6. A key the session set empty is still the session's at the restore when it has gone from the file: an emulator that rewrites its file can leave out a binding that is not bound (Dolphin's `IniFile` drops a key holding its default). The value from before the session comes back. A key the player bound during the session stays theirs.

## Consequences

- Under EmuDeck's Dolphin, Select with Start and Select with Y do nothing, and Galleon's exit is the pad's one way out.
- EmuDeck's `Device` rewrite lands between the overlay and the restore. It touches no key the session set, so both keys come back to EmuDeck's values and the `Device` line keeps what EmuDeck wrote.
- EmuDeck's Eden, Citron and yuzu launchers take theirs the same way, in each AppImage's `qt-config.ini` (XDG config): Galleon's own Eden session, under each emulator's name for its exit. EmuDeck's yuzu copy (`configs/org.yuzu_emu.yuzu/config/yuzu/qt-config.ini` at `d181675`) also exits on Minus with Plus, which ADR 0020's list of pad exits left out. A PCSX2 EmuDeck still runs from its old flatpak has no file at the AppImage's path, and neither has an Eden, Citron or yuzu run from a flatpak, so those launches keep EmuDeck's exit.
- Proved in CI against fixtures built only from the keys named above; neither device has EmuDeck.
- Option not taken: a second, per-variant field beside `sessionIni`. Two fields would let a launch name two files, which the journal and the tests would then have to cover for no launcher that needs it.
