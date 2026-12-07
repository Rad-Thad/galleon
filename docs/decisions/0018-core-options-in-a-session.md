# 0018: A session's libretro core options go in a launcher-owned options file

- Status: **Accepted** (2026-12-07).
- Deciders: the agent, for M7-11 (acceptance line 2). No owner question: it changes none of the player's files and no rail.
- Relates to: M7-02 (a session's settings), M7-11, [ADR 0005](0005-emulator-per-system.md).

## Context

M7-02 gives a session its settings for RetroArch through `--appendconfig`, a file of Galleon's own appended to the player's `retroarch.cfg`. That reaches RetroArch's own settings only. A libretro core's options (`snes9x_region`, `pcsx_rearmed_psxclock`) live in a separate file RetroArch picks per launch, and an appended config never sets them. M7-11 asks that the core options RetroAchievements' hardcore mode forbids (rcheevos' table, merged in #656) are kept out of a session while hardcore is on. With no channel for core options, there is nothing for that table to guard.

RetroArch chooses the options file when a core loads (`runloop_init_core_options_path` in `runloop.c`, read as spec):

1. with `game_specific_options` on, the game's file, `<config dir>/<library name>/<game>.opt`, when it exists;
2. else, with it on, the folder's file, `<config dir>/<library name>/<parent folder>.opt`;
3. else, with `global_core_options` off, the per-core file, `<config dir>/<library name>/<library name>.opt`, when it exists;
4. else the global file, `core_options_path`, or `retroarch-core-options.cfg` beside `retroarch.cfg`.

`<config dir>` is `rgui_config_directory`, else the folder of `retroarch.cfg`. A per-core file that does not exist yet is seeded from the global one.

## Decision

1. A session setting whose `section` is `core-option` is a libretro core option. Only RetroArch's descriptor takes it.
2. A launch whose session has any writes `retroarch-core-options.cfg` in Galleon's launch folder: the file RetroArch would have read for this game and core (the order above, from the player's own `retroarch.cfg`), with each of the session's options in place of the player's value for that key. The appended config points RetroArch at it: `core_options_path` names it, `global_core_options` is on, and `game_specific_options` is off, so steps 1 to 3 are skipped and step 4 lands on Galleon's file.
3. A session without core options appends none of this, and RetroArch picks the player's file as it always does.
4. The player's files are only read. No session can set those three keys as frontend settings.
5. A core whose library name Galleon does not know cannot take core options: the files of steps 1 to 3 are named after it.

## Consequences

- The player's options for the game, its folder and its core come with them into the session, so a session changes only what it names.
- A core option the player changes in RetroArch's menu during such a session goes to Galleon's file and is not kept. Galleon sets core options only for a reason (M7-11 keeps them out of hardcore), and the game page lists them (M7-02), so this is rare and visible.
- M7-11 part 2c can drop the session's core options that `hardcoreRefuses` names while `hardcoreOn`.
- Options not taken: writing the game's `.opt` (changes the player's file, which a session never does), and a command-line flag (RetroArch has none for a core option: the option list in `retroarch.c`, v1.21.0).
