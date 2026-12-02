#!/usr/bin/env python3
"""Sound off for a device run, and back as it was (docs/PLAN.md section 5.3, steps 8 and 11).

A run must leave no trace, and an emulator's sound at night is a trace. run.sh
mutes the default sink before it starts anything, and afterwards puts that
sink's mute and volume back as they were. The sink is recorded by its id and
its node name, so headphones plugged in during the run cannot make the
restore land on another. A sink that has gone by then, or whose id another
node now holds (a TV's HDMI or DisplayPort sink can vanish while the screen
sleeps, and come back under a new id that remembers the mute), is found again
by its node name, when the default sink now has it. A record without a node
name goes back only to its own id. Otherwise no sink is given the record's
settings: the record is kept and the restore fails, so `run.sh --cleanup` or
the next run puts it back once that sink is there again.

  audio.py mute --state FILE      records the sink, then mutes it
  audio.py restore --state FILE [--wait SECONDS]
                                  puts it back and removes FILE; nothing to do without FILE

A restore that finds the recorded sink gone waits up to `--wait` seconds for
it to come back (a TV's sink is added again only some moments after the
screen wakes), asking again every POLL_SECONDS. A sink still gone then fails
the restore and keeps the record, and the device bridge tries the restore
again before each later run (`recover_audio`), so a sink that returns only
when someone wakes the screen is put back then, not at the next nightly.

The record outlives a run that is stopped (`run.sh --cleanup` restores from
it), and a mute that finds a record already there keeps it: that record holds
the owner's settings, and the sink as it is now may be the stopped run's mute.
Such a mute finds the recorded sink the same way as a restore, and when it
has gone and the default sink is another device, mutes nothing and fails:
a node the record does not describe is never muted, since no restore would
unmute it.

Exits ERROR_EXIT when WirePlumber cannot be asked or does not answer as
expected, so run.sh can refuse to start anything with the sound on.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time

DEFAULT_SINK = "@DEFAULT_AUDIO_SINK@"
ERROR_EXIT = 3
# A hung WirePlumber must not hold up the run.
TIMEOUT_SECONDS = 10
# How often a restore asks again for a recorded sink that has gone.
POLL_SECONDS = 1


class AudioError(RuntimeError):
    pass


class SinkGone(AudioError):
    """The recorded sink is not there, and the default sink is another device."""

VOLUME = re.compile(r"^Volume: ([0-9]+(?:\.[0-9]+)?)( \[MUTED\])?\s*$")
NODE_ID = re.compile(r"^id ([0-9]+),")
NODE_NAME = re.compile(r'^\s*\*?\s*node\.name = "(.*)"\s*$', re.MULTILINE)


def _wpctl(wpctl, *args):
    try:
        done = subprocess.run([wpctl, *args], capture_output=True, text=True, timeout=TIMEOUT_SECONDS)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise AudioError(f"wpctl {args[0]}: {error}") from error
    if done.returncode != 0:
        raise AudioError(f"wpctl {args[0]} exited {done.returncode}: {done.stderr.strip()}")
    return done.stdout


def sink_state(wpctl, sink=DEFAULT_SINK):
    """{"sink", "name", "volume", "muted"} for a sink, its id resolved; "name" is
    its node name, the same for the same device when it comes back."""
    inspected = _wpctl(wpctl, "inspect", sink)
    first = inspected.splitlines()[:1]
    node = NODE_ID.match(first[0]) if first else None
    if not node:
        raise AudioError("wpctl inspect: no node id")
    volume = VOLUME.match(_wpctl(wpctl, "get-volume", node.group(1)).strip())
    if not volume:
        raise AudioError("wpctl get-volume: unexpected answer")
    name = NODE_NAME.search(inspected)
    return {"sink": node.group(1), "name": name.group(1) if name else None,
            "volume": volume.group(1), "muted": bool(volume.group(2))}


def _read(state_file):
    with open(state_file, encoding="utf-8") as handle:
        record = json.load(handle)
    if not (
        isinstance(record, dict)
        and isinstance(record.get("sink"), str)
        and record["sink"].isdigit()
        and isinstance(record.get("volume"), str)
        and re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", record["volume"])
        and isinstance(record.get("muted"), bool)
        and isinstance(record.get("name"), (str, type(None)))
    ):
        raise AudioError("the audio record is not one this wrote")
    return record


def mute(wpctl, state_file):
    """Mute the default sink; the record of how it was, kept or new."""
    if os.path.lexists(state_file):
        record = _read(state_file)
    else:
        record = sink_state(wpctl)
        temporary = f"{state_file}.tmp"
        if os.path.lexists(temporary):
            os.unlink(temporary)
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(record, handle)
        os.replace(temporary, state_file)
    # A kept record's sink may have gone since, and its id gone to another
    # node: that node is never muted, since nothing would unmute it.
    _wpctl(wpctl, "set-mute", _recorded_sink(wpctl, record), "1")
    return record


def _name_of(wpctl, sink):
    """The node name of the node with id `sink`, "" when it names none, or None
    when there is no such node."""
    try:
        inspected = _wpctl(wpctl, "inspect", sink)
    except AudioError:
        return None
    name = NODE_NAME.search(inspected)
    return name.group(1) if name else ""


def _recorded_sink(wpctl, record):
    """The id the recorded sink has now: its own, or the default sink's when
    that has the recorded node name; AudioError when neither holds."""
    sink = record["sink"]
    here = _name_of(wpctl, sink)
    # The recorded id now held by another node (the sink went and its id was
    # given out again) is the sink gone, too.
    if here is None or (record.get("name") and here != record["name"]):
        # Raises when WirePlumber answers nothing at all, so the record stays.
        default = sink_state(wpctl)
        if not record.get("name") or default["name"] != record["name"]:
            raise SinkGone(f"sink {sink} has gone, and the default sink is another device")
        sink = default["sink"]
    return sink


def restore(wpctl, state_file, wait=0, sleep=time.sleep, clock=time.monotonic):
    """Put the recorded sink back; the record with the sink it reached, or None
    when there was none. A sink that has gone is waited for up to `wait`
    seconds."""
    if not os.path.lexists(state_file):
        return None
    record = _read(state_file)
    deadline = clock() + wait
    while True:
        try:
            sink = _recorded_sink(wpctl, record)
            break
        except SinkGone:
            if clock() >= deadline:
                raise
            sleep(POLL_SECONDS)
    # get-volume rounds, so setting the recorded value back would move a
    # volume the run never touched; it is set only when it differs.
    now = VOLUME.match(_wpctl(wpctl, "get-volume", sink).strip())
    if not now:
        raise AudioError("wpctl get-volume: unexpected answer")
    if now.group(1) != record["volume"]:
        _wpctl(wpctl, "set-volume", sink, record["volume"])
    _wpctl(wpctl, "set-mute", sink, "1" if record["muted"] else "0")
    os.unlink(state_file)
    return dict(record, restoredSink=sink)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--wpctl", default="wpctl")
    parser.add_argument("command", choices=("mute", "restore"))
    parser.add_argument("--state", required=True)
    parser.add_argument("--wait", type=float, default=0,
                        help="restore: seconds to wait for a recorded sink that has gone")
    args = parser.parse_args(argv)
    try:
        if args.command == "mute":
            record = mute(args.wpctl, args.state)
            print(f"muted sink {record['sink']}")
        else:
            record = restore(args.wpctl, args.state, wait=max(args.wait, 0))
            if record is None:
                print("nothing to restore")
            elif record["restoredSink"] != record["sink"]:
                print(f"restored the default sink {record['restoredSink']}; sink {record['sink']} had gone")
            else:
                print(f"restored sink {record['sink']}")
    except (AudioError, OSError, ValueError) as error:
        print(f"audio.py: {error}", file=sys.stderr)
        return ERROR_EXIT
    return 0


if __name__ == "__main__":
    sys.exit(main())
