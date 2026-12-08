# 0023: EmuDeck's RMG cleared for a session, in its pad's profile

- Status: **Accepted** (2026-12-08).
- Deciders: the agent, for M7-12 (acceptance line 1). No owner question: neither device has EmuDeck installed (DEVICE-FACTS.md), it reuses the per-launch session file of ADR 0021, and it crosses no rail.
- Amends: [ADR 0022](0022-emudeck-more-pad-exits.md), point 4.

## Context

ADR 0022 found that EmuDeck's RMG shuts a game down on Select with Start, and left its session for later for two reasons. One was wrong. mupen64plus reads an unquoted empty value as an empty string, not as a number: its loader takes a quoted value as a string, then `true` and `false`, then a number only when `is_numeric` finds exactly one, and anything else as a string (`ConfigInit` in `src/api/config.c`, mupen64plus-core `eb40331`, read as specification). An empty value is none of the first three, so a key the session adds where none was reads as unbound.

The other holds: RMG's input profiles are sections named with double quotes (`[Rosalie's Mupen GUI - Input Plugin User Profile "steamdeck"]`), and session settings refused a quote anywhere.

## Decision

1. A setting overlaid on a file (`SessionTarget` `file`) may name a section with a double quote in it: in a file a section is only ever written between brackets, so a bracket is what is refused there instead. A key or a value still may not hold one, and a setting given on a command line or in RetroArch's config still may not anywhere.
2. EmuDeck's RMG launcher (`rosaliesmupengui.sh`, N64's second choice) takes a session in the RMG flatpak's `mupen64plus.cfg` (`home` based, below `.var/app/`, ADR 0021 point 3): the four keys of `Hotkey_Shutdown` in the `steamdeck` user profile, the one EmuDeck gives the first pad (`UseProfile`), set empty, as EmuDeck's other profiles leave them. Journalled before, put back after.
3. Only that profile is touched; RMG's other profiles, its other hotkeys (its soft reset on Select with L3 among them) and its keyboard hotkeys stay EmuDeck's (ADR 0020, point 4).

## Consequences

- Under EmuDeck's RMG, Select with Start does nothing on the first pad, and Galleon's exit is the pad's one way out.
- A player who points the first pad at another profile of their own keeps that profile's shutdown hotkey; EmuDeck ships none on the others.
- RMG saves `mupen64plus.cfg` as it closes; the journal puts the four keys back afterwards.
- EmuDeck's entry in `EMULATOR_CONTROLS` now waits only on the launchers not yet read (Cemu, Azahar, xemu, RPCS3, Ryujinx, ScummVM, BigPEmu, Xenia, and Flycast's EmuDeck mappings).
- Proved in CI against fixtures built only from the keys named above; neither device has EmuDeck.
