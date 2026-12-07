# galleon-ps1-twodisc

The two-disc PS1 payload for the device check `multidisc.playlist` (M6-08). It has three parts:

- `galleon-ps1-disc1.bin` and `.cue`: one disc.
- `galleon-ps1-disc2.bin` and `.cue`: the other disc.
- `galleon-ps1-twodisc.m3u`: the playlist that names both.

On each disc, `SYSTEM.CNF` boots `GALLEON.EXE`. That program fills the screen with one colour per disc (disc 1 blue, disc 2 green) and waits.

- Everything here is this repository's, under its MIT licence, built by `scripts/ps1disc.mjs` from nothing but that file. It needs no toolchain and links no library:
  - The program is a few MIPS instructions encoded there.
  - The disc is an ISO 9660 volume in raw MODE2/2352 sectors, with each sector's EDC and P/Q parity (ECMA-130).
- `./build.sh` rebuilds the files in this folder with Node. The dates are fixed, so two builds give the same bytes. `scripts/ps1disc.test.ts` checks that the committed files are what the builder makes. A change to the builder that changes them is a new payload (ADR 0008).
- It boots under an emulator's high-level BIOS, such as PCSX ReARMed's. A real console BIOS also wants the licence text in the system area. That text is not ours to write, so the system area is empty, and an emulator set to a real BIOS may refuse the disc.

Why it lives here, and how the manifest pins it: ADR 0008.
