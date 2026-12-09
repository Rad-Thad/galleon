# 0031: Galleon does not offer EmuDeck's xemu

- Status: **Accepted** (2026-12-09).
- Deciders: the owner, answering [#702](https://github.com/Rad-Thad/galleon/issues/702) with its option 1 before the safe default's date.
- Settles: point 3 of [ADR 0026](0026-emudeck-readings-3ds-xbox.md), whether EmuDeck's xemu stays offered for Xbox games.

## Context

M7-12's first acceptance line asks that no emulator's binding collide with Galleon's exit. xemu opens its popup menu on Select with Start together, for pads without a Guide button. That is written into xemu with no setting, and EmuDeck's `xemu-emu.sh` passes nothing that changes it (ADR 0026). Select with Start collides with Galleon's exits, and no session can move it without moving Select or Start, which the game needs.

## Decision

1. **EmuDeck's table has no Xbox entry** (`src/config/emulators/emudeck/index.ts`). With EmuDeck, Xbox games show no emulator. EmuDeck's xemu save rows go with it, since no launcher reaches them.
2. **M7-12's acceptance line holds as written.** EmuDeck's entry in `EMULATOR_CONTROLS` no longer waits on xemu.
3. An Xbox emulator that Galleon installs and sets up itself would be a new feature, from an owner request.

## Consequences

- Neither the Nova nor the Deck has EmuDeck (DEVICE-FACTS.md), so nothing either device runs changes.
- RetroDECK's xemu is untouched; this decision is about EmuDeck's launcher only.
