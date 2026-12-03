# 0016: Electron's own media library may ship in the AppImage

- Status: **Accepted** (2026-12-03).
- Deciders: the owner, in a session on 2026-12-03. Asked "Allow Electron's own video decoder in the rules?", after being told it is LGPL, that Galleon has always shipped it and that removing it would break audio and video, the owner answered "Yes, allow it". Rail 8 is a licence rule, so the change was asked first, as CLAUDE.md asks for the project's licence. Decisions 2 and 3 are the agent's reading of what that approval needs; the owner can reverse them.
- Amends: CLAUDE.md rail 8 ("No GPL, AGPL or LGPL inside the AppImage").

## Context

Rail 8 bans the LGPL inside the AppImage. Every Galleon AppImage has nonetheless carried `libffmpeg.so`, the audio and video decoder that Electron builds from Chromium's copy of FFmpeg. It is LGPL-2.1-or-later:

- Chromium configures FFmpeg without `--enable-gpl`, `--enable-version3` or `--enable-nonfree`, and builds only libavcodec, libavformat and libavutil, with Chromium's libopus (Opus-Patent-BSD-3-Clause) linked in. Its `config.h` for Linux x64 and arm64 says `FFMPEG_LICENSE "LGPL version 2.1 or later"`. Chromium's `generate_gn.py` refuses FFmpeg sources under licences outside its allow-list, which has no GPL.
- Electron's release builds set `proprietary_codecs = true` and `ffmpeg_branding = "Chrome"`. That adds FFmpeg's own AAC and H.264 decoders, which are the same LGPL code. `is_component_ffmpeg = true` keeps FFmpeg a separate shared library.
- Electron 45.5.0 is built on Chromium 156.0.8078.109, which pins `third_party/ffmpeg` at `9db86ce5b5b454dfc96c435f9f0723012980c37f`. Electron adds four upstream fixes and a macOS-only link fix under `patches/ffmpeg`.

`scripts/agent/licence-guard.mjs` reads the npm production tree, so it never saw inside Electron. Leaving the library out is not an option: Chromium cannot play audio or video without it, so the strict reading would mean leaving Electron.

## Decision

1. **Electron's `libffmpeg.so` may ship.** It is the one LGPL file allowed inside the AppImage, and only as Electron builds it: a separate shared library, under LGPL-2.1-or-later, with no GPL part. Everything else in rail 8 stands: no other GPL, AGPL or LGPL file, and runtime npm dependencies stay MIT, BSD, ISC, Apache-2.0 or MPL-2.0. mpv stays an external program ([ADR 0010](0010-steam-deck-tv-and-watch.md)).
2. **Electron's notices travel with it.** The image keeps `LICENSE.electron.txt` and `LICENSES.chromium.html` at its root. electron-builder copies them from Electron's distribution. Chromium's credits page includes FFmpeg's entry with the full LGPL-2.1 text (read in Electron 45.4.1's copy; 45.5.0 pins the same FFmpeg licence in its `config.h`).
3. **Where its source is.** `THIRD_PARTY.md` names how to find the exact FFmpeg source for the Electron that ships, and how to swap in another build of the library: Electron publishes one without the proprietary codecs (no H.264 or AAC) with every release, `ffmpeg-v<version>-linux-x64.zip` for `Galleon-x86_64.AppImage` and `-linux-arm64.zip` for `Galleon-arm64.AppImage`. A user replaces the file in an image extracted with `--appimage-extract`. Pointing to Chromium's and Electron's public source rather than hosting a copy is the agent's reading of what LGPL-2.1 asks; the owner can ask for a hosted copy.
4. **Only the LGPL question is decided here.** What else Electron and Chromium bundle, under the licences in their own notices, is not ruled on by this ADR.

## Found while checking

The same image carries six more libraries that are not Electron's. electron-builder's AppImage toolset puts them in `usr/lib/`: libindicator3 and part of libappindicator3 (GPL-3.0-only), libnotify and libgconf-2 (LGPL), and libXss and libXtst (permissive). None of them has a notice in the image, and nothing in Galleon or Electron 45 uses them. The owner's approval does not cover them. They break rail 8 as written. [#458](https://github.com/Rad-Thad/galleon/pull/458), for [#457](https://github.com/Rad-Thad/galleon/issues/457), will remove them and add a CI check that the image keeps no `usr/lib` libraries; until it merges, the nightly image still carries them.

## Consequences

- An Electron update changes the FFmpeg commit. `THIRD_PARTY.md` says how to look it up and gives the current Electron's values as a worked example, which MAINTENANCE.md's Electron chore (step 3) refreshes with each update.
- The licence guard still reads only the npm tree. Once #458 merges, a CI step checks the image itself.
- An Electron update (rail 8's Dependabot bullet) re-checks that FFmpeg's entry in `LICENSES.chromium.html` still says LGPL-2.1-or-later, so the exception's condition is checked rather than assumed.
