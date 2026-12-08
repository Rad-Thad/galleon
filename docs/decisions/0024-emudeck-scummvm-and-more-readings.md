# 0024: EmuDeck's ScummVM menu kept off Start, and more of EmuDeck's launchers read

- Status: **Accepted** (2026-12-08).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: neither device has EmuDeck installed (DEVICE-FACTS.md), it reuses the per-launch session file of ADR 0021, and it crosses no rail.
- Amends: [ADR 0020](0020-managers-pad-controls-in-a-session.md)'s list of what EmuDeck's launchers give a pad, after [ADR 0022](0022-emudeck-more-pad-exits.md) and [ADR 0023](0023-emudeck-rmg-session.md).

## Context

EmuDeck's entry in `EMULATOR_CONTROLS` waits on every launcher whose emulator, as EmuDeck sets it up, gives a pad a way out or a menu on the way to Galleon's exit (ADR 0020, point 1). ADR 0023 left nine to read. These were read at EmuDeck `d181675` (`configs/`, `tools/launchers/`, `functions/EmuScripts/`) and in each emulator's source where EmuDeck leaves its defaults, as specification, never copied:

- **ScummVM** (`scummvm.sh`, the flatpak; `ScummVM_configFile` is `.var/app/org.scummvm.ScummVM/config/scummvm/scummvm.ini`). EmuDeck's file sets one key under `[keymapper]` (`keymap_gui_INTRCT`) and leaves the rest to ScummVM. ScummVM's own defaults (v2.9.1): the Global Main Menu on `C+F5` and `JOY_START` (`DefaultEventManager::getGlobalKeymap`), Quit on the keyboard only, and the virtual keyboard on Select only where a build has one, which a Linux desktop build does not (`ENABLE_VKEYBD` is off by default in `configure`). The engines' default keymap puts the game's own menu on L1 (`MetaEngine::initKeymaps`). A Global Main Menu on Start opens as soon as Start is held for Galleon's exit: it collides with both exits.
- **Flycast** (`flycast.sh`, the flatpak): EmuDeck's mapping for the Deck's pad (`mappings/SDL_controller_neptune.cfg`, and the same in its X-Box 360 pad mapping) binds `btn_menu` to joystick button 6, which is Select on an X-Box 360 pad. No `btn_escape`. The menu opens on the way to Select with Start, as Flycast's own default does (ADR 0019).
- **Cemu** (`cemu.sh`): EmuDeck's `settings.xml` sets no hotkeys, and Cemu's pad hotkeys are unbound unless set (`sHotkeyCfg::controllerNone` in `wxCemuConfig.h`). Nothing on the pad.
- **Ryujinx** (`ryujinx.sh`): its hotkeys in EmuDeck's `Config.json` are keys or `Unbound`; Ryujinx's hotkeys are keyboard ones. Nothing on the pad.
- **RPCS3** (`rpcs3.sh`): EmuDeck's pad profile puts the PS button on the pad's Mode (Home) button, which opens RPCS3's own home menu; no exit holds Home.

Not yet read: Azahar, Citra and Lime3DS (EmuDeck ships only Azahar's `qt-config.ini`, whose exit is Alt+F4), xemu, Xenia and BigPEmu.

## Decision

1. EmuDeck's ScummVM launcher takes a session in the flatpak's `scummvm.ini`: `[keymapper] keymap_global_MENU = C+F5`, the Global Main Menu's keyboard binding alone. A key there replaces the action's defaults (`Keymap::loadMappings`), so the menu is off the pad for the session. Journalled before, put back after (ADR 0021).
2. The Global Main Menu is left off the pad rather than moved: ScummVM's keymapper reads a pad binding as one button, not a combo (modifiers are keyboard ones), and any one button given to it would be taken from some game's own controls. A pad keeps the game's own menu on L1, where ScummVM's games save and load, and Galleon's exit is the way out.
3. EmuDeck's Flycast gets ADR 0019's session in a later part: its menu is on Select as Flycast's default's is, and the launcher passes Flycast its arguments unchanged.

## Consequences

- Under EmuDeck's ScummVM, Start is the game's alone and Galleon's exit opens no menu on its way.
- ScummVM writes its whole file back as it quits; the journal takes the key out again afterwards, and a binding the player sets in ScummVM's own options during a session is theirs (ADR 0021).
- EmuDeck's entry in `EMULATOR_CONTROLS` now waits on Flycast's session and on Azahar, Citra, Lime3DS, xemu, Xenia and BigPEmu.
- Proved in CI against fixtures built only from the keys named above; neither device has EmuDeck.
