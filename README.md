<div align="center">

<img src="packaging/icon.png" width="128" alt="Galleon logo">

# Galleon

**A Big Picture–style front end for your own [RomM](https://romm.app) server.**

[![Build and tests](https://img.shields.io/github/actions/workflow/status/Rad-Thad/galleon/release.yml?branch=main&label=build%20%26%20tests&style=flat-square&labelColor=0b0d13&color=2aa9e0)](https://github.com/Rad-Thad/galleon/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/Rad-Thad/galleon?style=flat-square&labelColor=0b0d13&color=2aa9e0)](https://github.com/Rad-Thad/galleon/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/Rad-Thad/galleon/total?style=flat-square&labelColor=0b0d13&color=2aa9e0)](https://github.com/Rad-Thad/galleon/releases)
[![Linux](https://img.shields.io/badge/linux-x86__64%20%C2%B7%20arm64-2aa9e0?style=flat-square&labelColor=0b0d13)](#-install)
[![Licence](https://img.shields.io/badge/licence-MIT-2aa9e0?style=flat-square&labelColor=0b0d13)](LICENSE)

</div>

Browse your library like a console dashboard, download a game into your
emulator's ROM folder, play it, and your saves go back to RomM when you quit.

Galleon is a fork of [RomMix](https://github.com/leclercb/rommix) by Benjamin
Leclerc, released under the same MIT licence. It is built for two devices in
Steam's Game Mode: a Retroid Pocket Nova running armadaOS, and a Steam Deck
docked to a TV, where it shows a 16:9 layout for the sofa and, once that work
lands, plays your Jellyfin in mpv (installed separately; Galleon never bundles
it). It installs beside stock RomMix without sharing its folder, its settings
or its updates. RomMix's own website is https://leclercb.github.io/rommix/.

<div align="center">

<img src="site/img/home.webp" alt="Home">

</div>

---

## Contents

[Features](#-features) · [Screenshots](#-screenshots) ·
[Requirements](#-requirements) · [Install](#-install) ·
[Game Mode](#-game-mode) · [Signing in](#-signing-in) ·
[Controls](#-controls) · [Using it](#-using-it) ·
[Games on an SD card](#-games-on-an-sd-card) ·
[Saves, and Argosy on Android](#-saves-and-argosy-on-android) ·
[Emulators](#-emulators) · [Settings](#-settings) ·
[Where your files go](#-where-your-files-go) ·
[Troubleshooting](#-troubleshooting) · [Recovery](#-recovery) ·
[Reporting a problem](#-reporting-a-problem) · [Development](#-development) ·
[Contributing](#-contributing) · [Support](#-support) · [Licence](#-licence)

---

## ✨ Features

- 🗄️ Browse your whole RomM library, searchable and filtered by platform
- 🏠 Shelves for what you played last, what is on this device and your favourites
- 📚 Your RomM collections, and the ones RomM builds itself
- ⬇️ Downloads into your emulator's own ROM folder, or one folder you point them all at
- 📋 Downloads you can pause and resume, each one checked against RomM's hash
- 💿 Multi-disc sets unpacked and launched as one game
- ☁️ Saves and states synced both ways, plus a per-game tab to do it by hand
- ❤️ Favourites, progress and play time saved to RomM
- ⏱️ Time played on every device added up, beside how long the game usually takes
- ✈️ Offline mode — play your downloaded games with no connection: covers,
  details, screenshots and Play all still work
- 🔁 Downloads and unsent saves resume when you are back online
- 📖 The manual RomM holds for a game, read on screen and turned with the pad
- 🏆 RetroAchievements a game has, and which of them you have earned
- 🧩 BIOS files installed from your own server
- 🎛️ Emulators installed and assigned by Galleon, changeable per platform
- 📱 Sign in by scanning a code with your phone
- 🎮 Controller-driven and fullscreen, desk to television
- 🩺 A pre-flight check that names what is wrong before a launch fails
- 🌍 English, French, German and Spanish
- 🔄 It updates itself

---

## 📸 Screenshots

|                                                                      |                                                                   |
| -------------------------------------------------------------------- | ----------------------------------------------------------------- |
| <img src="site/img/library.webp" alt="Library"><br>**Library**       | <img src="site/img/game.webp" alt="A game"><br>**A game**         |
| <img src="site/img/downloads.webp" alt="Downloads"><br>**Downloads** | <img src="site/img/bios.webp" alt="BIOS"><br>**BIOS**             |
| <img src="site/img/emulators.webp" alt="Emulators"><br>**Emulators** | <img src="site/img/settings.webp" alt="Settings"><br>**Settings** |

---

## 📦 Requirements

- **Linux**, x86_64 or arm64. Plus `flatpak` for the emulators packaged that
  way; Galleon adds the Flathub remote itself.
- **A RomM server** you can reach, version 5.x or newer, with an account.
- **A controller**, recommended but not required.
- **At least one emulator**, from the ones Galleon drives:

  | Emulator      | Covers                            | Installed by Galleon                          |
  | ------------- | --------------------------------- | --------------------------------------------- |
  | **RetroDECK** | The NES to the PS3                | ✅ Flatpak                                    |
  | **EmuDeck**   | The NES to the Switch and the 360 | ❌ Its own installer, see [EmuDeck](#emudeck) |
  | **RetroArch** | One libretro core per system      | ✅ Flatpak                                    |
  | **Eden**      | Nintendo Switch                   | ✅ AppImage                                   |
  | **shadPS4**   | PlayStation 4                     | ✅ Flatpak and AppImage                       |

  **Emulators** → **Platforms** shows what every system resolves to. Start with
  RetroDECK if you have none — it covers the most platforms.

---

## 📥 Install

On the handheld, in Desktop Mode, one line installs Galleon and adds it to the
list Steam's **Add a Non-Steam Game** dialog offers; running it again updates
it:

<!-- commands: ci: test/install/install.test.ts -->

```bash
curl -fsSL https://raw.githubusercontent.com/Rad-Thad/galleon/main/install.sh | bash
curl -fsSL https://raw.githubusercontent.com/Rad-Thad/galleon/main/install.sh | bash -s -- --nightly
```

It puts the AppImage and `galleon-steam.sh` in `~/Applications`, checked
against the release's `SHA256SUMS`, and a desktop entry in
`~/.local/share/applications`, then prints the steps to add it to Steam. It
installs the aarch64 build, the one for the Retroid Pocket Nova; on a Steam Deck
or any other x86_64 machine, say so:

<!-- commands: ci: test/install/install.test.ts -->

```bash
curl -fsSL https://raw.githubusercontent.com/Rad-Thad/galleon/main/install.sh | bash -s -- --arch x86_64
```

Your settings, sign-in, saves and games are never touched by it, so running it
again is also the way to repair an install (see [Recovery](#-recovery)).

With Steam closed, `--add-to-steam` adds Galleon to every Steam user's library
itself, backing each shortcut list up beside it first:

<!-- commands: ci: test/install/install.test.ts -->

```bash
curl -fsSL https://raw.githubusercontent.com/Rad-Thad/galleon/main/install.sh | bash -s -- --add-to-steam
```

While Steam is running it changes nothing and says to quit Steam first, since
Steam rewrites that list when it exits.

### From Game Mode, with the Decky panel

With [Decky Loader](https://decky.xyz) installed, Galleon has a panel in
Steam's Quick Access menu that installs it, updates it and adds it to Steam
without leaving Game Mode. It also shows the game being played, whether every
save has reached RomM, and a **Quit game** button.

1. Press the Quick Access button (**…**), open the Decky tab and its gear, and
   turn on **Developer mode** under **General**.
2. On the **Developer** tab choose **Install Plugin from URL** and enter the
   address of `Galleon-decky.zip` from a release: the newest release is
   `https://github.com/Rad-Thad/galleon/releases/latest/download/Galleon-decky.zip`,
   and the build from the tip of `main` is
   `https://github.com/Rad-Thad/galleon/releases/download/canary/Galleon-decky.zip`.
3. Reopen Quick Access and open the **Galleon** tab. Under **Setup**, choose
   **Install or update Galleon**. It installs the release the panel came from,
   checked against that release's `SHA256SUMS`, into `~/Applications`, and says
   when it is done. **Install the nightly build** installs the nightly instead.
4. Choose **Add Galleon to Steam**. Pressing it again, or after setting Galleon
   up from Desktop Mode, repairs the one entry rather than adding a second.

### Updating

Galleon updates itself (Settings → System → **Updates**, below): the new
version is downloaded in the background and used the next time Galleon starts.
Under Steam, Galleon cannot restart itself, so quit it and press **Play** again.
Running the install line again, or **Install or update Galleon** in the panel,
does the same by hand.

### By hand

Download the AppImage from
[Releases](https://github.com/Rad-Thad/galleon/releases) and choose `x86_64` or
`arm64` depending on your machine's architecture.

<!-- commands: device-only: run on the machine Galleon is for, after downloading by hand -->

```bash
chmod +x Galleon-x86_64.AppImage
./Galleon-x86_64.AppImage                    # desktop
gamescope -f -- ./Galleon-x86_64.AppImage    # gamescope session
```

No version in the file name: updates are written over that same file.

### From Steam

Download `galleon-steam.sh` from the same release, keep it **beside** the
AppImage, and add the _script_ as the non-Steam game. Steam launches games in a
way that stops an AppImage mounting itself, and the script is what gets Galleon
started around that.

<!-- commands: device-only: run on the machine Galleon is for, after downloading by hand -->

```bash
chmod +x Galleon-x86_64.AppImage galleon-steam.sh
```

The script also takes as flags the settings Galleon reads from the environment,
so a shortcut can name them in **Launch options** without shell syntax around
`%command%`. Anything else there is handed to Galleon untouched.

| Flag                | Same as                                                                           |
| ------------------- | --------------------------------------------------------------------------------- |
| `--canary`          | `ROMMIX_CANARY=1` — [builds from the tip of `main`](#builds-from-the-tip-of-main) |
| `--log=<level>`     | `ROMMIX_LOG` — [how much is written down](#the-log)                               |
| `--home=<path>`     | `GALLEON_HOME` — the Galleon folder                                               |
| `--appimage=<path>` | the image to start, for one kept away from the script                             |

### Build it yourself

See [Getting set up](CONTRIBUTING.md#getting-set-up) in CONTRIBUTING.md.

---

## 🚀 Game Mode

Galleon is made to be started from Steam's Game Mode, like a game.

**Adding it to Steam by hand.** The install line prints these steps, needed
once (an update needs none of them):

1. In Desktop Mode, open Steam.
2. **Games** → **Add a Non-Steam Game to My Library…**
3. Tick **Galleon** in the list. Do not use **Browse**: on the Nova its file
   picker does not open.
4. **Add Selected Programs**, then go back to Game Mode.

Galleon is then in your library under **Non-Steam**. Hold **Start** in any game
it started to come back to Galleon; the emulator is asked to close rather than
stopped, so it can write its save first.

**On the Retroid Pocket Nova** (armadaOS), Galleon is laid out for its 4:3
screen. Settings → System → **Start on boot** makes Game Mode open Galleon by
itself once Steam has started. It can be turned on only when Galleon was started
from Steam. If Game Mode ever fails to start, hold **Select** during the boot
splash to start in Desktop Mode instead, and see [Recovery](#-recovery).

**On a Steam Deck docked to a TV**, install the x86_64 build (above).
Settings → General → Interface → **Scale** makes the interface larger or smaller
for how far away you sit.

---

## 🔑 Signing in

On first launch Galleon asks for your server address and one of:

1. **Pair this device** _(best on a TV)_ — a code and a QR to approve in RomM.
2. **API token** — an `rmm_…` token from RomM's _Administration → Client tokens_.
3. **Username and password**.

Credentials live in `~/galleon/config/credentials.bin`, a file only your user can
read. They are not encrypted: Game Mode has no system keyring, and a token only
the keyring could open would sign you out there (ADR 0009). Anyone who can use
the device as you, or as root, can read the token, so revoke it in RomM if the
device is lost.

---

## 🎮 Controls

| Action              | Controller         | Keyboard         |
| ------------------- | ------------------ | ---------------- |
| Navigate            | Left stick / D-pad | Arrow keys       |
| Select              | A                  | Enter or Space   |
| Back                | B                  | Esc or Backspace |
| Settings            | X or Start         | M or X           |
| Cancel a download   | X                  | X                |
| Search              | Y                  | /                |
| Previous / next tab | LB / RB            | Shift-Tab / Tab  |
| Back from a game    | Start, held        | —                |

Search is bound on Home and in the Library; elsewhere the button does nothing.

A text box picked with the pad opens Galleon's own keyboard: the D-pad moves
between keys, A types, B deletes (and, with nothing left, closes it), Start is
Done. Picked from a keyboard, the box takes the keys directly.

X cancels the download the highlight is on in Downloads, or the one on a
game's page, wherever a Cancel button is offered for it; everywhere else it
opens Settings.

Back at the top of a section asks whether to quit. Where the machine can be
asked — anything with `systemctl`, which is most desktop Linux — that dialog
also offers **Sleep**, **Restart** and **Turn off**, for the sessions where
Galleon is the whole of what is on screen and there is no desktop behind it to
quit to. Under Steam's Game Mode those belong to Steam's own menu instead: the
dialog offers **Back to Steam** and, where the session can switch,
**Switch to Desktop**.

### While a game is running

**Hold Start by itself until the emulator starts closing** (allow about
two seconds), then release. Save in the game first. A quick tap goes to the
game and may pause it. Don't hold Start again to force a close while a save
is being written.

In Galleon, **A** (bottom) confirms, **B** (right) goes back and **LB/RB**
change tabs. In a game those buttons go to the game. Follow its prompts for
confirm and cancel: the two can be reversed, especially on Nintendo systems.
Try the left and right bumpers for L and R, and the triggers for L2 and R2.
On Dreamcast use the triggers for L and R. Galleon doesn't swap your layout.

To open the **emulator's menu**, check which emulator is running under
**Emulators → Platforms**. L3 and R3 mean pressing the sticks in, not tilting
them. These are the shortcuts for games started from Galleon:

- **RetroArch:** click both sticks together. Follow the OK and Back hints in
  the menu. Don't save RetroArch's configuration from here: that can keep
  settings meant only for this game.
- **Flycast:** click both sticks together. On a new pad the menu may still
  be on Select, or unavailable if the stick buttons aren't recognised.
  A game or controller-specific mapping can take priority. Single stick
  clicks may lose their usual actions while the shortcut is active. To keep
  changes, open **Emulators → Flycast → Run** without a game and edit them there.
- **PPSSPP:** on a fresh 2.0.2 install, the left trigger opens the pause
  menu. Older layouts may not have that shortcut. Check the PSP's L and R
  in your button mapping. Home can also open Pause if Steam passes it through
  and you haven't assigned it, including under RetroDECK and EmuDeck.
- **Dolphin, DuckStation, melonDS, ARMSX2, Eden and shadPS4:**
  no emulator menu shortcut on the pad by default during play. Use the
  game's own pause menu. You can still hold Start to leave.
- **RetroDECK:** click both sticks for RetroArch. For Xbox and PS3, avoid
  Select with Start: it opens the emulator menu and holding it can also
  leave the game. Use Home for that menu if Steam passes it through.
- **EmuDeck:** if the game's page offers **Run with**, open it to see
  which launcher is highlighted. Press B to back out. If Play asks you
  to choose, there's no saved choice yet. Click both sticks for RetroArch
  or Flycast. Select with R3 opens the menu in RetroArch, DuckStation,
  PCSX2, PPSSPP and BigPEmu.
  RPCS3 uses Home if Steam passes it through. The other launchers have no
  emulator menu shortcut here. In BigPEmu avoid holding Start with a trigger:
  fast forward and rewind also hold the button that leaves the game.

These are the usual layouts. Your own bindings, Steam Input templates or
older EmuDeck installs can differ. In particular, don't use Select with
Start to leave: some versions quit the emulator directly.

---

## 🧭 Using it

- **Home** — the game you last played, what is on this device, your favourites
  and recent additions.
- **Library** — everything on your server. A dot on a cover means it is
  downloaded.
- **Collections** — the collections you made on RomM, and the virtual ones RomM
  builds itself.
- **Downloads** — the queue, and everything on this device by platform, over
  the room left on the drive those games go to. **Sync with disk** forgets games
  you deleted by hand and adopts ROMs you copied in. A game larger than the room
  left is refused before the transfer starts, naming both figures.
- **BIOS** — per platform, then copies the missing files into place. They come
  from your own server only: upload them to RomM under a platform. Switch, PS3,
  Vita, 3DS and Wii U need a dump from a real console instead, and say so.
- **Emulators** — what is installed, and which one runs each platform (below).
- **A game's page** — download, play, uninstall, favourite it, say how far
  through it you are, put it in a collection, and its tabs: **Details**,
  **Saves**, **Files**, **Screenshots**, **Manual** where RomM has one — upload
  it to RomM and it is read here, a page at a time — and **Achievements** where
  RetroAchievements covers the game. Achievements are earned in the emulator,
  under your own RetroAchievements login; Galleon only shows what RomM has
  fetched against the name on your RomM account.
  Where an emulator offers more than one way to run a platform, Galleon asks once
  and remembers; **Run with…** changes the answer.

When your server cannot be reached, the same screens narrow rather than
disappearing: Home keeps **Ready to play**, the Library shows what is
downloaded, BIOS still says what each console needs and what is in place, and a
game keeps its cover, its details, its screenshots and its Play button. Only
Collections goes, having no local half. Everything returns on its own once RomM
answers again: the transfers the network stopped carry on, and any save that
could not be sent is sent.

---

## 💳 Games on an SD card

Settings → Games → **Library folder** says where games are kept, and offers
**This device** and each SD card that is mounted, with the room free on each.
On the Nova a fresh install keeps them on the SD card when an ext4 card is
inserted (a card labelled `NovaSD` first), and on the device otherwise. Saves
and BIOS files stay where the emulators expect them.

Choosing another folder moves nothing until you agree: Galleon first shows how
many games would move, how large they are and how much room is free there. On
one drive each game is renamed; between drives each is copied and checked, and
the old copy is removed only once the new one is whole.

With the card out, its games say **Card not inserted** rather than offering to
download them again, nothing on it is forgotten, and a download meant for it
waits until you insert the card and resume it, instead of filling the device.
Settings → System → **Pre-flight check** names the drive the library is on, its
file system and its free space.

---

## 💾 Saves, and Argosy on Android

Galleon keeps your saves on your RomM server, so a game saved on one device
carries on on another. With the switches under Settings → Games → **Save sync**
on (below), Galleon checks RomM for a newer save before a game starts, and
sends what the session wrote after you quit. A save that could not be
sent, because RomM was not reachable or Galleon was closed part-way, is kept in
a queue on disk and sent the next time it can be.

**Before you switch the Nova to Android**, look for **All saves uploaded** on
Home (or the Galleon panel in Quick Access). It appears only when nothing is
waiting to be sent. **Saves waiting to upload** means some are not on RomM yet:
connect to your network, or, with **Ask before sending saves to RomM** on,
approve them when Galleon asks.

**Argosy.** Galleon sends and reads saves in the same form
[Argosy](https://github.com/rommapp/argosy-launcher), the RomM launcher for
Android, uses with RomM, so that a game saved in Argosy on Android can continue
in Galleon on armadaOS, and back. That round trip is still being confirmed
system by system; until it is, keep **Ask before sending saves to RomM** on (it is on by
default).

**When both sides changed.** If RomM has a save from another device that this
device has not seen, and this device has a new one too, Galleon asks which to
keep, showing both side by side with the device, time and size of each:

- **Keep this device's** replaces RomM's copy with this device's.
- **Keep RomM's** sets this device's copy aside first, then takes RomM's.
- **Skip** changes nothing; the game's **Saves** tab offers **Settle conflicts**
  until it is decided.

Galleon never overwrites a save on RomM unless you choose **Keep this
device's**, and never deletes one. Emulators that keep one memory card for every
game cannot have one game's save synced, and the game's **Saves** tab says so.

---

## 🔌 Emulators

**The list.** Buttons install an emulator, or **Run** one on its own — needed
for the setup only the emulator can do: RetroDECK creates its folders on first
run, Eden needs its keys, shadPS4 to be told where the games are.

The order is the preference: a platform you have not chosen for goes to the
first emulator in the list that is installed and covers it, so **Move up** makes
one the default for everything it can run.

**Platforms.** One row per platform, showing which emulator runs it; press to
pick another. Where **Games on disk** puts games in each emulator's own folder,
pointing a platform elsewhere means Galleon offers those games for download
again. Nothing is deleted, and pointing it back brings them straight back.

### EmuDeck

Install [EmuDeck](https://www.emudeck.com) with its own installer and finish its
setup; Galleon then finds it and needs no configuration. It reads your
`Emulation` folder from EmuDeck's settings, so a library on an SD card is found
without being told, and it launches games through `Emulation/tools/launchers/` —
EmuDeck's own configuration, cloud saves included, is what runs the game.

Where EmuDeck installed several emulators for one system, Galleon asks which to
use the first time you play something on that platform.

---

## 🔧 Settings

**General → Interface.** Language, **Theme** and **Scale**. A theme is a set of
colours — the dark blue Galleon starts in, a light one, a room at night, the
consoles and the desks beside them, a cabinet with the lines of a tube across
it, a printed page, and one in black, white and yellow for a screen that has to
be read from further off than the room allows. The list previews: everything
around it is drawn in whichever theme the highlight is on, and leaving without
choosing puts back the one in use. The
interface is laid out for a 1080p television, so **Auto** doubles the scale on a
4K one; pick a number if your panel is nearer or further away.

**Games → Games on disk.** Downloads go to each emulator's own ROM folder, or to
one Galleon folder you point every emulator at.

**Games → Save sync.**

- **Download newer saves before playing** — only ever replaces an _older_ local
  save, keeping the last few copies of it under `saves/` in the Galleon folder
  first.
- **Upload saves after playing** — sends only what the session wrote.
- **Ask before sending saves to RomM** — on by default. Lists the files and
  sends only what you approve.

Saves named after the ROM sync cleanly, and Switch-family saves are matched by
title id. Emulators that share one memory card between every game cannot be
synced, and Galleon says so rather than uploading the wrong data.

**Games → Downloads → Ask before deleting a downloaded game**, on by default.

**System → Pre-flight check.** Whether `flatpak` and Flathub are there, whether
each emulator has been run, whether the ROM folder is writable and how much room
is left on the drive it is on — named, rather than left to fail at launch.

**System → Galleon folder.** Settings, credentials, the download index and any
emulator Galleon installed live in `~/galleon`. Set a new path and Galleon copies
it across and restarts; ROMs and emulators stay where they are. `GALLEON_HOME`
overrides it.

**System → Updates.** Nothing updates an AppImage for you, so Galleon checks its
own [releases](https://github.com/Rad-Thad/galleon/releases) shortly after
starting, then every few hours.

- **Automatic**, the default — downloaded in the background, used at the next
  start. Nothing restarts on its own; **Restart now** is there if you want it.
- **Tell me** — notification and a version badge on Settings; nothing is
  downloaded until you press **Download**.
- **Off** — never checks by itself. **Check now** still does.

**Release candidates**, off by default, is a separate switch: on, Galleon also
offers versions published for testing — tagged `0.9.0-rc.1` and marked as
pre-releases — which arrive before a finished release and have had less use.

Two cases Galleon cannot finish on its own, both of which it says on screen:
**started from Steam**, where Steam forbids a program restarting itself — quit
and press Play again; and an image it **cannot write to**, where the releases
page is the way to get the new version.

### Settings that are not on screen

Two rare options live in `~/galleon/config/settings.json`. Close Galleon before
editing it.

```json
{
  "settings": {
    "systemOverrides": { "sega-pico": "segapico" },
    "emulatorPaths": { "eden": "/mnt/games/Eden.AppImage" }
  }
}
```

`systemOverrides` maps a RomM platform slug to an ES-DE system folder, for a
platform Galleon has none for. `emulatorPaths` points at an emulator kept
somewhere Galleon would not look.

### Builds from the tip of `main`

`ROMMIX_CANARY=1` points the updater at a rolling pre-release carrying whatever
was merged last, rather than at the releases. Those builds have been through CI
and nothing else, and each is replaced by the next commit. **Release
candidates** above does not reach them, and turning it on never will: a
candidate is a release somebody decided was worth handing out.

Nothing is stored. It applies to the launch it is set for, so a copy is on this
channel only while something keeps setting the variable — from Steam, that is
the shortcut's launch options:

```text
ROMMIX_CANARY=1 %command%
```

`galleon-steam.sh` takes `--canary` for the same thing — see
[From Steam](#from-steam).

These builds, like every release, carry a `SHA256SUMS` file covering both
images and the Steam script. `sha256sum -c --ignore-missing SHA256SUMS` checks a
download by hand, and the updater refuses an image that does not match it,
keeping the version you are running.

The commit in the footer is what identifies one of these builds. The version
beside it names the release the build came after, and every build between two
releases carries the same one.

Unsetting the variable puts the updater back on the releases, but leaves you on
the build you are running: it reports that earlier version, so nothing newer is
found until the next release is published. Download one from the
[releases page](https://github.com/Rad-Thad/galleon/releases) to leave sooner.

---

## 📁 Where your files go

| What                                  | Where                                                   |
| ------------------------------------- | ------------------------------------------------------- |
| ROMs                                  | The emulator's `<roms>/<system>/`, or `~/galleon/roms/` |
| Saves and states                      | The emulator's own save folders                         |
| BIOS files                            | The emulator's own BIOS folder                          |
| Settings, credentials, download index | `~/galleon/config/`                                     |
| What RomM says about installed games  | `~/galleon/offline/`                                    |
| Emulators Galleon installed           | `~/galleon/emulators/`                                  |
| Log file                              | `~/galleon/logs/app.log`                                |
| What happened before it started       | `~/galleon/logs/launcher.log`                           |

By default ROMs go into one Galleon folder, so a game can be fetched before the
emulator that runs it is installed, and a platform pointed at another emulator
moves nothing. Settings → Games → **Games on disk** switches that to each
emulator's own library instead, where a game is still there when you start that
emulator yourself.

---

## 🩺 Troubleshooting

Settings → System → **Pre-flight check** names the common problems, and **Re-run
check** re-tests after you fix one.

**Galleon does not start, or the Steam shortcut does nothing.** Run it from a
terminal — an AppImage that cannot start says why there and nowhere else. If it
starts from a terminal but not from Steam, look in
`~/.local/share/Steam/logs/console-linux.txt`.

**`Cannot mount AppImage`, `mount failed: Operation not permitted`, or `No
suitable fusermount binary found`.** Steam launches games in a way that stops an
AppImage mounting itself; no `PATH` or `FUSERMOUNT_PROG` value changes that. Use
`galleon-steam.sh` from the release — see [From Steam](#from-steam).

**`Failed to connect to Wayland display`, and Galleon exits before a window
appears.** The session says it is a Wayland one and has no Wayland socket to
show for it, which is how a gamescope session looks from the outside — Chromium
believes the first half and quits. Galleon falls back to X11 there by itself; if
you are on a session that needs a particular backend anyway, pass
`--ozone-platform=x11` or `--ozone-platform=wayland` and it will be left alone.

That choice is made before Galleon starts, and it is written down either way — a
line per launch in `logs/launcher.log`, beside the log rather than in it, since
a start that fails this early never reaches the log itself. Each line records
which version and machine, what the session claimed and what was there to
connect to, and how Galleon was started, along with what was decided.

**It is the file to attach whenever Galleon will not start**, whatever the
reason: `app.log` can say nothing about a run that ended before it opened.
And the question is usually about more than one launch — it works from the
desktop and not from Steam, or it worked yesterday — where two lines that
disagree are the whole answer. The same line goes to standard error, which under
Steam is the console log named above, beside any error it explains.

**`error while loading shared libraries: libnspr4.so`** (or `libglib-2.0.so.0`).
The distribution does not ship the libraries an unpatched binary expects. On
NixOS it needs answering twice, since Steam runs games in its own FHS
environment where `programs.nix-ld` does not apply:

```nix
# Appended, because assigning this option replaces nixpkgs' own default set.
programs.nix-ld.enable = true;
programs.nix-ld.libraries =
  options.programs.nix-ld.libraries.default ++ electronLibraries;

# For running it from Steam.
programs.steam.extraPackages = electronLibraries;
```

where `electronLibraries` is, with `pkgs`:

```nix
[
  alsa-lib at-spi2-core cairo cups dbus expat fontconfig freetype glib gtk3
  libdrm libgbm libglvnd libx11 libxcb libxcomposite libxcursor libxdamage
  libxext libxfixes libxi libxkbcommon libxrandr libxrender libxshmfence
  libxtst nspr nss pango
]
```

Also on NixOS: leave `programs.appimage.binfmt` off, and an AppImage emulator
needs `programs.nix-ld.enable` too.

**"flatpak is not installed".** Most of the emulators are flatpaks, so without
the command none can be found or installed.

**"Flathub is not set up for your user".** Galleon adds the remote the first time
you install an emulator; by hand:

<!-- commands: device-only: changes the flatpak setup of the machine Galleon runs on -->

```bash
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
```

**"… has not been run yet, so its folders do not exist".** Press **Run** beside
it on the **Emulators** page, let it start, then re-run the check.

**"The ROM folder is not writable".** Check its permissions, and that the drive
it is on is mounted.

**"No installed emulator can run …".** Nothing installed covers that platform —
Emulators → Platforms shows what each resolves to.

**"Galleon does not know which folder … maps to".** Add a `systemOverrides` entry.

**A game shows as not downloaded although the file is there.** Its platform is
pointed at a different emulator now, and the file is in the previous one's
library. Point it back, or download a copy for the new one.

**The game starts but Galleon keeps focus, and Steam does not list its window.**
Something is launching the emulator outside the tree Steam started. Add the
AppImage to Steam directly, or a script that `exec`s it.

**The controller does nothing.** Press a button on it and check the pre-flight
check: Chromium hides pads until one is used. A pad listed as `(unmapped)` is
one Chromium does not recognise; the buttons Galleon uses still work, and any
that do not are worth reporting with that name.

**The interface is tiny on a 4K television.** Settings → General → Interface →
**Scale**; set 200% by hand if Auto did not.

### On the Nova's 4:3 screen

**Text is too small or too large to read.** Settings → General → Interface →
**Scale**.

**A game has black bars above and below.** The Nova's screen is 4:3, so a game
made for a wide screen is shown whole, with bars, rather than cut off at the
sides.

**The game runs slowly, or the battery drains fast.** Settings → System →
**Performance overlay** shows the frame times and the clock speeds in a corner,
and holding **L3** and **R3** together shows or hides it anywhere. That overlay
is worth a screenshot in a problem report.

### The log

`~/galleon/logs/app.log` holds everything Galleon does — the command each
emulator was started with, what was asked of RomM, where every file was written.
Credentials are stripped on the way in, so it is safe to paste into a bug report.

<!-- commands: device-only: reads the log on the machine Galleon runs on -->

```bash
tail -f ~/galleon/logs/app.log
```

A new file each day, or sooner if one gets large; the old ones sit beside it
under the date they cover and are deleted once they have aged out.
`ROMMIX_LOG=debug`
adds every request and probe; `ROMMIX_LOG=off` writes nothing.

---

## 🛟 Recovery

**Galleon does not start after an update.** In Desktop Mode, run the install
line again (see [Install](#-install)); in Game Mode, choose **Install or update
Galleon** in the Galleon panel. Either one puts back the release's own files,
checked against its `SHA256SUMS`, and leaves your settings, sign-in, saves and
games as they were.

**Galleon keeps closing by itself right after an update.** Galleon keeps the
build it replaced. When the new one closes by itself soon after starting more
than once in a row, Galleon asks whether to go back, naming both builds by the
date they were built and their commit. **Go back** puts the build before back
in place and starts it; started from Steam, it closes Galleon, and pressing
Play again starts the build before. Galleon does not fetch the build you went
back from again; the next one after it arrives as usual.

**Going back to an earlier version.** Each release is listed on the
[releases page](https://github.com/Rad-Thad/galleon/releases) under its tag,
such as `v1.0.0`. In Desktop Mode, install that one by its tag (on a Steam
Deck, add `--arch x86_64`):

<!-- commands: ci: test/install/install.test.ts -->

```bash
curl -fsSL https://raw.githubusercontent.com/Rad-Thad/galleon/main/install.sh | bash -s -- --tag v1.0.0
```

With updates on **Automatic**, Galleon would fetch the newer version again, so
first set Settings → System → **Updates** to **Tell me**.

**Game Mode does not start after turning on Start on boot.** Hold **Select**
during the boot splash to start in Desktop Mode. Open Steam there and start
Galleon from Steam's library, not from the applications menu: the switch is
shown only when Galleon was started from Steam. Turn **Start on boot** off.
Without Steam, the setting is one line ending in `# galleon:start-on-boot` in
`~/.config/gamescope-session-plus/sessions.d/steam`; deleting that line, and
only that one, turns it off.

**Signed out, or the server moved.** Settings → General → **Disconnect**, then sign in
again (see [Signing in](#-signing-in)). Your games and saves on the device stay
where they are.

---

## 📮 Reporting a problem

Settings → System → **Report a problem** (also offered in the dialog that asks
whether to quit) saves one zip file in `~/galleon/reports/`: the logs, the
pre-flight check, the versions in use and the last few launches. Server
addresses, passwords and tokens are removed first, and your sign-in is never
included.

On a device that runs Galleon's device tests, there is nothing more to do: the
report is picked up automatically the next time those tests run. Anywhere else,
[open an issue](https://github.com/Rad-Thad/galleon/issues/new) saying what you
did, what you expected and what happened, and attach the zip. If Galleon will
not start at all, attach `~/galleon/logs/launcher.log` instead (see
[Troubleshooting](#-troubleshooting)).

---

## 🧰 Development

Building Galleon, its checks, the web preview and cutting a release are in
[CONTRIBUTING.md](CONTRIBUTING.md).

---

## 🤝 Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) — how to get set up, what CI checks, and where
each kind of change belongs.

Security reports go through
[private vulnerability reporting](https://github.com/Rad-Thad/galleon/security/advisories/new)
rather than a public issue — see [SECURITY.md](SECURITY.md).

---

## ☕ Support

To thank Benjamin Leclerc, who wrote RomMix:

<a href="https://buymeacoffee.com/leclercb"><img src="https://img.shields.io/badge/buy%20me%20a%20coffee-2aa9e0?style=for-the-badge&logo=buymeacoffee&logoColor=0b0d13&labelColor=0b0d13" alt="Buy me a coffee"></a>

---

## 📄 Licence

MIT — see [LICENSE](LICENSE), which keeps RomMix's copyright notice
(Copyright (c) 2026 Benjamin Leclerc).

The two pixel themes are set in [VT323](https://fonts.google.com/specimen/VT323)
and [Silkscreen](https://fonts.google.com/specimen/Silkscreen), both under the
SIL Open Font License 1.1. The fonts ship with Galleon, and each licence sits
beside its file in `src/renderer/src/assets/fonts/`.
