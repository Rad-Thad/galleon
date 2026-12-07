#!/bin/sh
# Rebuilds the two-disc PS1 payload in this folder from scripts/ps1disc.mjs.
# Nothing but Node is needed, and the dates are fixed, so a rebuild gives the
# same bytes (ADR 0008).
set -eu
here=$(cd -- "$(dirname -- "$0")" && pwd)
node "$here/../../../../scripts/ps1disc.mjs" "$here"
