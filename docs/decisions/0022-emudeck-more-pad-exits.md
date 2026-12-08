# 0022: More of EmuDeck's pad exits: PPSSPP and RMG, and Supermodel's that is not one

- Status: **Accepted** (2026-12-08). Point 4 amended by [ADR 0023](0023-emudeck-rmg-session.md) (RMG's session).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: neither device has EmuDeck installed (DEVICE-FACTS.md), it reuses the per-launch session file of ADR 0021, and it crosses no rail.
- Amends: [ADR 0020](0020-managers-pad-controls-in-a-session.md), the facts about EmuDeck.

## Context

ADR 0020 lists the emulators EmuDeck gives a pad exit: RetroArch, Dolphin, DuckStation, PCSX2, Eden and Citron. ADR 0021 added yuzu. Its first point holds EmuDeck's entry in `EMULATOR_CONTROLS` back until every launcher with a pad exit is cleared, so the list has to be complete. Reading the rest of EmuDeck's shipped configurations (`dragoonDorise/EmuDeck` at `d181675`, `configs/`, as specification) finds more, and clears one that looked like an exit:

- **PPSSPP** (`ppsspp.sh`, the flatpak `org.ppsspp.PPSSPP`): `PSP/SYSTEM/controls.ini` has `Exit App = 10-196:10-197`. Device 10 is the first pad, and PPSSPP's SDL input (`SDL/SDLJoystick.cpp`, `getKeycodeForButton`, at v1.19.3) sends Select as key code 196 and Start as 197. Select with Start leaves PPSSPP: it collides with both exits. Its pause screen is Select with R3 (`Pause = 10-196:10-107`), which collides with neither.
- **RMG** (`rosaliesmupengui.sh`, the flatpak `com.github.Rosalie241.RMG`): `mupen64plus.cfg`'s input profile `steamdeck`, the one EmuDeck's first controller uses (`UseProfile`), has `Hotkey_Shutdown_Name = "back;start"`. Select with Start shuts the game down: it collides with both exits.
- **Supermodel** (`supermodel.sh`): `InputEscape = "JOY1_BUTTON2"` is not a way out. It is the Escape move of Fighting Vipers 2's pad (`Inputs.cpp`: `AddSwitchInput("Escape", "P1 Escape", Game::INPUT_FIGHTING, …)` in trzy/Supermodel), a game control. Supermodel's own exit, `InputUIExit`, is Escape on the keyboard by default, and EmuDeck's file does not set it.

## Decision

1. ADR 0020's list of EmuDeck's pad exits also holds PPSSPP and RMG; Supermodel is not on it.
2. EmuDeck's PPSSPP launcher takes a session in the flatpak's `controls.ini` (`home` based, below `.var/app/`, ADR 0021 point 3): `[ControlMapping] Exit App` set empty, which PPSSPP reads as not bound (`KeyMap::LoadFromIni` skips an empty mapping after erasing the default), journalled and put back. Its pause and its other hotkeys stay EmuDeck's (ADR 0020, point 4).
3. A setting overlaid on a file may name a key with single spaces inside it, as PPSSPP's names are. A file reads a key up to its `=`; a command line or RetroArch's config ends a key at its first space, so settings given there are still refused one (`sessionSettingsProblem`, `SessionTarget`).
4. RMG's session follows in its own part: its section name holds double quotes, which session settings refuse today, and its file reads an unquoted empty value as a number, so a key the session adds where none was must not be added unquoted.

## Consequences

- Under EmuDeck's PPSSPP, Select with Start does nothing, and Galleon's exit is the pad's one way out; Select with R3 still opens PPSSPP's pause screen.
- PPSSPP writes `controls.ini` back as it closes. The journal puts `Exit App` back afterwards, and back even when the rewrite left it out (ADR 0021, point 6).
- EmuDeck's entry in `EMULATOR_CONTROLS` still waits for RMG, and for the launchers not yet read (Cemu, Azahar, xemu, RPCS3, Ryujinx, ScummVM, BigPEmu, Xenia, and Flycast's EmuDeck mappings).
- Proved in CI against fixtures built only from the keys named above; neither device has EmuDeck.
