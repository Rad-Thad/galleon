#!/bin/sh
# Rebuilds this folder's disc images with genisoimage (an ISO 9660 writer
# independent of the reader under test) and make-sfo.py. Each image is a few
# sectors of nothing but the folders and files named here: no game, no code.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

image() {
  # A rebuild differs only in the dates genisoimage stamps.
  genisoimage -quiet -iso-level 2 -V "$1" -sysid PSP-GALLEON -o "$here/$1.iso" "$work/$1"
}

sfo() { python3 "$here/make-sfo.py" "$@"; }

common="BOOTABLE=1 CATEGORY=UG DISC_NUMBER=1 DISC_TOTAL=1 DISC_VERSION=1.00 PARENTAL_LEVEL=1 PSP_SYSTEM_VER=1.00 REGION=32768 TITLE=Galleon_Test_Disc"

# A UMD-shaped disc: PSP_GAME holds PARAM.SFO beside the folders a game has.
mkdir -p "$work/umd/PSP_GAME/SYSDIR" "$work/umd/PSP_GAME/USRDIR" "$work/umd/UMD_VIDEO"
sfo "$work/umd/PSP_GAME/PARAM.SFO" DISC_ID=ULUS10041 $common
printf 'galleon' > "$work/umd/PSP_GAME/SYSDIR/EBOOT.BIN"
printf 'PSP GAME' > "$work/umd/UMD_DATA.BIN"
image umd

# The same, with PARAM.SFO's folder far from the root: enough files before it
# that its directory record is past the root's first sector.
mkdir -p "$work/deep/PSP_GAME"
i=0
while [ $i -lt 60 ]; do
  printf 'x' > "$work/deep/A_FILLER_FILE_NUMBER_$i.BIN"
  i=$((i + 1))
done
sfo "$work/deep/PSP_GAME/PARAM.SFO" DISC_ID=NPJH50001 $common
image deep

# A disc with no PSP_GAME folder (a video UMD, or not a PSP disc at all).
mkdir -p "$work/nogame/UMD_VIDEO"
printf 'video' > "$work/nogame/UMD_VIDEO/PARAM.SFO"
image nogame

# PARAM.SFO without a DISC_ID key.
mkdir -p "$work/noid/PSP_GAME"
sfo "$work/noid/PSP_GAME/PARAM.SFO" $common
image noid

# A DISC_ID that is no title id: it must never become a folder name.
mkdir -p "$work/badid/PSP_GAME"
sfo "$work/badid/PSP_GAME/PARAM.SFO" DISC_ID=../../ETC $common
image badid

# Mostly the zeros genisoimage pads with; the tests read them gunzipped.
for iso in "$here"/*.iso; do gzip -9 -n -f "$iso"; done
