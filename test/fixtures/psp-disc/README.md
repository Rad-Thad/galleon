# psp-disc

Small ISO 9660 images shaped like PSP UMD discs, for the title id reader
(`src/main/pspdisc.ts`, M6-06). They hold folders and a `PARAM.SFO` and
nothing else: no game, no code. `make.sh` rebuilds them with genisoimage and
`make-sfo.py`; all three are this repository's, under its MIT licence.

| Image    | What it tests                                     |
| -------- | ------------------------------------------------- |
| `umd`    | `PSP_GAME/PARAM.SFO` with `DISC_ID` `ULUS10041`   |
| `deep`   | `PSP_GAME` past the root directory's first sector |
| `nogame` | no `PSP_GAME` folder                              |
| `noid`   | a `PARAM.SFO` without `DISC_ID`                   |
| `badid`  | a `DISC_ID` that is not a title id (`../../ETC`)  |
