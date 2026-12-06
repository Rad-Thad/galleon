# Galleon acceptance session

<!-- Written by scripts/agent/acceptance.mjs from docs/features.json, docs/acceptance-plan.json and docs/PROGRESS.md. Edit those, then run it again. -->

Build: **Galleon 0.20.0**. Settings → About shows this version; if it shows another, stop and tell the local Claude session.

About 26 minutes in all, never more than 150 minutes. The local Claude session on the Mac reads each step to you, does every terminal and GitHub step, and fills in the results table at the end. You hold the Nova or the Deck's controller (and your phone where a step says so) and say what you see.

### Back up the saves first (about 10 min)

The local Claude session copies the server's saves for the games this session uses to the Mac, by reading only (GET). Nothing is written to the server. You do nothing but wait for it to say the copy is complete.

## The Nova in Game Mode (about 11 min)

### M3-04: Downloads survive sleep and Wi-Fi drops (about 3 min)

On Galleon 0.20.0; informational, decides nothing.

1. In Game Mode, open Galleon from its entry in the Steam library.
2. Choose Library in the top bar and open a game that is not on the Nova yet and is over 1 GB (the size is on its page). Choose Download and press A.
3. Choose Downloads in the top bar, then the Activity tab. Wait until the game's row shows a speed and a time left, and note its percentage.
4. Press the power button once, briefly: the screen goes dark and the Nova sleeps. Wait one minute.
5. Press the power button once to wake the Nova. Galleon is in front again; open Downloads, Activity tab. Within half a minute the row moves on from the percentage you noted, not from zero, and finishes on its own.
6. When it is done, if you do not want the game on the Nova, open its page, choose Uninstall and confirm.

What to notice: put the Nova to sleep with the power button for a minute during a download; it continues after waking.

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
| M3-04 | Downloads survive sleep and Wi-Fi drops (informational) |  |  |
| M3-02 | Start in the launcher when the Nova boots (opt-in) |  |  |
