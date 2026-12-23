# Galleon acceptance session

<!-- Written by scripts/agent/acceptance.mjs from docs/features.json, docs/acceptance-plan.json and docs/PROGRESS.md. Edit those, then run it again. -->

Build: **Galleon 0.20.0**. Settings → About shows this version; if it shows another, stop and tell the local Claude session.

About 46 minutes in all, never more than 150 minutes. The local Claude session on the Mac reads each step to you, does every terminal and GitHub step, and fills in the results table at the end. You hold the Nova or the Deck's controller (and your phone where a step says so) and say what you see.

### Back up the saves first (about 10 min)

The local Claude session copies the server's saves for the games this session uses to the Mac, by reading only (GET). Nothing is written to the server. You do nothing but wait for it to say the copy is complete.

## The Nova in Game Mode (about 31 min)

### M7-12: Controls that make sense on the Nova in every emulator (about 12 min)

On Galleon 0.20.0; decides M7-12.

1. Choose Emulators in the top bar with A. Press Down on the D-pad past the emulator list to Platforms. Read the emulator beside each platform without selecting it. The Mac will read the [controls guide](../README.md#while-a-game-is-running) for each one. Use one backed-up, downloaded game per emulator. Don't change assignments or install anything.
2. Open Library, choose the game with A, then press A on Play. In the game's own menu, open an option and back out without changing it. Use the buttons it shows for confirm and cancel. Try both shoulders in play, including the triggers for Dreamcast.
3. For RetroArch and Flycast, click both sticks together. With a manager, use the shortcut in the guide for that launcher. Check the emulator menu opens, then choose Resume or the equivalent, without saving settings. Where the guide lists no shortcut, check the game's buttons didn't open an emulator menu.
4. Once the game has finished saving, hold Start alone until the emulator starts closing (allow about two seconds), then release. Galleon should come back without a second hold. If it doesn't, release Start, stop and report the failure rather than forcing it.
5. Repeat for the other emulators. Record a fail if any button feels wrong, opens the wrong menu, interferes with play or doesn't work as described, even if the round stopped early. Note any untested emulator. Skip an incomplete round only if nothing failed.

It passes when: In every emulator, confirm, cancel, the shoulders, the emulator's own menu and holding Start to leave do what Galleon's guide says, and they feel right in the hand.

### M3-04: Downloads survive sleep and Wi-Fi drops (about 3 min)

On Galleon 0.20.0; informational, decides nothing.

1. In Game Mode, open Galleon from its entry in the Steam library.
2. Choose Library in the top bar and open a game that is not on the Nova yet and is over 1 GB (the size is on its page). Choose Download and press A.
3. Choose Downloads in the top bar, then the Activity tab. Wait until the game's row shows a speed and a time left, and note its percentage.
4. Press the power button once, briefly: the screen goes dark and the Nova sleeps. Wait one minute.
5. Press the power button once to wake the Nova. Galleon is in front again; open Downloads, Activity tab. Within half a minute the row moves on from the percentage you noted, not from zero, and finishes on its own.
6. When it is done, if you do not want the game on the Nova, open its page, choose Uninstall and confirm.

What to notice: put the Nova to sleep with the power button for a minute during a download; it continues after waking.

### M3-01: Decky companion: QAM status and a quit button (about 8 min)

On Galleon 0.20.0; decides M3-01.

1. Press the Quick Access button (…), open the Decky tab (the plug icon) and choose its gear. On the General tab, turn Developer mode on.
2. Open the Developer tab and choose Install Plugin from URL. Enter the address of Galleon-decky.zip that the local Claude session reads out (it is on this build's release page), choose Install, and confirm.
3. Close Quick Access and open it again. The Decky tab now lists Galleon; open it. With Galleon not running, it says "Galleon is not running."
4. Under Setup, choose Install or update Galleon (the Nova is on Wi-Fi). It installs this build again, the one the plugin came with: it says it is installing, and within a few minutes "Galleon is installed."
5. Under Setup, choose Add Galleon to Steam. It says the shortcut is up to date or that Galleon is in your Steam library. Open the Steam library: there is one Galleon entry, not two.
6. Open Galleon from that entry. In Settings → About it still shows this build's version. Start a game that saves, and play until it has saved (an in-game save, or the emulator's own).
7. Press the Quick Access button and open the Galleon tab: Playing shows the game's name, and a line says whether every save is uploaded.
8. Choose Quit game. It says the game is quitting; the game closes and Galleon is back in front. Open the game's page: the save you made is listed.

It passes when: Decky installs the plugin from its address; Install or update Galleon says Galleon is installed, and Galleon then opens from Steam with this build's version in Settings → About; Add Galleon to Steam leaves one Galleon entry in the library; Quick Access shows the game's name and its save status during play; and 'Quit game' returns to Galleon with the save intact.

### M3-02: Start in the launcher when the Nova boots (opt-in) (about 8 min)

On Galleon 0.20.0; decides M3-02.

1. In Game Mode, open Galleon from its entry in the Steam library.
2. Choose the gear (Settings) in the top bar, then press RB until the System tab is open.
3. Scroll down to Start-up. Read the line about holding Select during the boot splash, then set Start on boot to On.
4. Press the Steam button, choose Power, then Restart (a short press of the power button puts the Nova to sleep instead). Touch nothing: Steam starts, then Galleon opens by itself.
5. In Galleon, go back to Settings, System tab, Start-up, and set Start on boot to Off.
6. Restart again the same way (Steam button, Power, Restart). Steam opens to its own home screen as before, and Galleon does not open.

It passes when: With Start on boot on, Galleon opens by itself after Steam starts; with it off, Steam opens as before.

### Record the results (about 5 min)

The local Claude session reads the table below back to you, writes `acceptance/<date>/results.json` (schema in docs/TESTING.md, "The acceptance session") and pushes it to the `device-results` branch.

## Results

Result is pass, fail or skip. Notes are in your words, with no addresses or account names.

| Feature | Item | Result | Notes |
| ------- | ---- | ------ | ----- |
| M7-12 | Controls that make sense on the Nova in every emulator |  |  |
| M3-04 | Downloads survive sleep and Wi-Fi drops (informational) |  |  |
| M3-01 | Decky companion: QAM status and a quit button |  |  |
| M3-02 | Start in the launcher when the Nova boots (opt-in) |  |  |
