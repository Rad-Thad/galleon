#!/usr/bin/env bash
#
# `python3 -B -m unittest discover -s <dir>`, with each `test*.py` module in a
# process of its own and all of them side by side.
#
# The device bundle's helper tests spend nearly all their time waiting on the
# child processes and clocks they test, not on the CPU, so one module after
# another is mostly idle time. A module is the unit because each one sets up
# its own temporary homes and stand-ins and shares nothing with the others.
#
# Each module's output is printed whole, in name order, once all have finished,
# so a failure reads as it would in one run. The exit status is non-zero when
# any module failed, or when the directory holds no tests at all.
set -euo pipefail

dir=${1:?usage: py-tests.sh <directory>}
cd "$dir"

shopt -s nullglob
modules=(test*.py)
if [ ${#modules[@]} -eq 0 ]; then
  echo "py-tests.sh: no test*.py in $dir" >&2
  exit 1
fi

out=$(mktemp -d)
trap 'rm -r "$out"' EXIT

pids=()
for file in "${modules[@]}"; do
  name=${file%.py}
  python3 -B -m unittest "$name" >"$out/$name" 2>&1 &
  pids+=("$!")
done

failed=()
for i in "${!modules[@]}"; do
  name=${modules[$i]%.py}
  if ! wait "${pids[$i]}"; then failed+=("$name"); fi
done

for file in "${modules[@]}"; do
  name=${file%.py}
  echo "==> $name"
  cat "$out/$name"
done

if [ ${#failed[@]} -gt 0 ]; then
  echo "py-tests.sh: failed in $dir: ${failed[*]}" >&2
  exit 1
fi
echo "py-tests.sh: ${#modules[@]} modules passed in $dir"
