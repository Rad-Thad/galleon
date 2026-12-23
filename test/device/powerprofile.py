#!/usr/bin/env python3
"""The power profile for a device run, switched only when the app asks and put back after (docs/PLAN.md section 5.3, steps 8, 9 and 11).

The self-test measures the grid on each power profile (`grid.scroll@<profile>`),
but the app may not switch Armada's profile itself: the owner's profile has to
come back afterwards, and only the harness is there to do it. So run.sh
records the profile in force before the start, answers the app's requests
through the handshake folder (docs/TESTING.md, "Profile handshake"), and puts
the recorded profile back once the app has gone.

  powerprofile.py record --state FILE
      records the profile in force; a record already there is kept
  powerprofile.py answer --state FILE --handshake DIR --allow NAME ...
      answers one `want-profile`: switches with `armada-power profile NAME`,
      waits until it is in force, and writes `profile-set` with the name, or
      `unchanged:<current>` when it did not switch (on the Deck, `<current>`
      is the limit in force, `<watts>W`)
  powerprofile.py restore --state FILE
      puts the recorded profile back and removes FILE; nothing to do without FILE
      (on the Deck, also when a limit no level sets holds over the put-back)
  powerprofile.py check --journal FILE
      prints the `power.deck-profile` check from what the three above noted
      in FILE (each takes `--journal FILE` too; only the Deck's are noted)

On the Deck, `record --steam-cef URL` also switches off Steam's own TDP
limit when it holds one, so the levels can take (steamtdp.py, ADR 0032),
`answer --steam-cef URL` does the same for the profile in force once the app
runs, and `restore` switches each on again whenever its record is there.

Nothing is switched without a record to put back, so a run whose record could
not be taken answers every request `unchanged`. The record lives where
`run.sh --cleanup` finds it, so a stopped run's switch is undone too, and a
record found already there is kept: it holds the owner's profile, and the one
in force may be the stopped run's.

The profile in force is the one `armada-power profile` names, matched to its
name through the profile definitions, and, where the definition names a CPU
governor, policy7's governor in sysfs agreeing: the daemon answers before the
clocks have followed, and the app's numbers are taken on the clocks.

On a device without `armada-power` (the Steam Deck, ADR 0011) the same
handshake goes through steamos-manager instead (`DeckPower`): each profile name
the self-test asks for stands for a TDP limit, set and read back with
`steamosctl`, and the record holds the limit to put back.

Exits ERROR_EXIT when the profile cannot be read or put back.
"""

import argparse
import configparser
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import time

import steamtdp

ERROR_EXIT = 3
# A hung armada-powerd or steamos-manager must not hold up the run.
TIMEOUT_SECONDS = 10
# How long a switch has to show in the governor before it counts as not done,
# kept short of the app's own wait (PROFILE_WAIT_MS) while the daemon answers.
# A hung daemon can make an answer late; the app reads the profile in force
# afterwards, so a late answer never files numbers under the wrong profile.
SETTLE_SECONDS = 10
POLL_SECONDS = 0.5
# Enough distinct read-backs to tell a set that never took from one undone;
# the switch keeps one fewer, so the limit once answered always fits.
MAX_SEEN = 8

WANT_PROFILE = "want-profile"
PROFILE_SET = "profile-set"
# Larger than any name; a larger request is not one the app wrote.
MAX_REQUEST_BYTES = 64

NAME = re.compile(r"[a-z][a-z0-9_-]{0,31}")
# An edited copy in /etc wins over the factory file, as armada-powerd reads them.
CONF_PATHS = ("/etc/armada/power-profiles.conf", "/usr/share/armada/power-profiles.conf")
GOVERNOR = "/sys/devices/system/cpu/cpufreq/policy7/scaling_governor"


class ProfileError(RuntimeError):
    pass


def _run(program, args):
    """What `program args` printed; ProfileError when it could not be run or failed."""
    name = os.path.basename(program)
    try:
        done = subprocess.run([program, *args], capture_output=True, text=True,
                              timeout=TIMEOUT_SECONDS)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ProfileError(f"{name} {' '.join(args)}: {error}") from error
    if done.returncode != 0:
        raise ProfileError(f"{name} {' '.join(args)} exited {done.returncode}")
    return done.stdout


def _settles(in_force, name):
    """Whether `in_force(name)` holds within SETTLE_SECONDS."""
    until = time.monotonic() + SETTLE_SECONDS
    while True:
        if in_force(name):
            return True
        if time.monotonic() >= until:
            return False
        time.sleep(POLL_SECONDS)


class Power:
    """Armada's power profiles as the harness sees them; `root` prefixes every file, for tests."""

    def __init__(self, armada_power="armada-power", root=""):
        self.armada_power = armada_power
        self.root = root

    def _run(self, *args):
        return _run(self.armada_power, args)

    def definitions(self):
        """{name: {"label", "governor"}} from the first profile definitions that read."""
        for path in CONF_PATHS:
            parser = configparser.ConfigParser(interpolation=None, strict=False)
            try:
                with open(self.root + path, encoding="utf-8") as handle:
                    parser.read_file(handle)
            except (OSError, UnicodeDecodeError, configparser.Error):
                continue
            found = {}
            for section in parser.sections():
                if section.startswith("profile."):
                    found[section[len("profile."):]] = {
                        "label": parser.get(section, "label", fallback=""),
                        "governor": parser.get(section, "cpu_governor", fallback=""),
                    }
            if found:
                return found
        return {}

    def current(self):
        """The name of the profile `armada-power profile` names, or None when it names none."""
        label = self._run("profile").strip()
        for name, definition in self.definitions().items():
            if definition["label"] and definition["label"].lower() == label.lower():
                return name
        return label.lower() if NAME.fullmatch(label.lower()) else None

    def governor(self):
        try:
            with open(self.root + GOVERNOR, encoding="utf-8") as handle:
                return handle.read().strip()
        except OSError:
            return None

    def in_force(self, name):
        if self.current() != name:
            return False
        wanted = self.definitions().get(name, {}).get("governor")
        return not wanted or self.governor() in (None, wanted)

    def reply(self, name, switched):
        if switched:
            return name
        try:
            return f"unchanged:{self.current() or 'unknown'}"
        except ProfileError:
            return "unchanged:unknown"

    def switch(self, name):
        """Switch to `name`; whether it is in force within SETTLE_SECONDS."""
        self._run("profile", name)
        return _settles(self.in_force, name)

    def snapshot(self):
        """The record of what to put back."""
        name = self.current()
        if name is None:
            raise ProfileError("armada-power names no profile")
        return {"profile": name}

    def switches(self, record):
        return True

    def valid(self, record):
        return set(record) == {"profile"}

    def put_back(self, record):
        """Whether the recorded profile is in force again; a run that never switched switches nothing."""
        return self.in_force(record["profile"]) or self.switch(record["profile"])


class DeckPower:
    """The Deck's power limit through steamos-manager, under the self-test's profile names.

    There is no armada-power on the Deck, so a profile the app asks for is a
    TDP limit: Performance the Deck's full default, Balanced a lower cap that
    stands in for Armada's underclock (see LEVELS). Steam can undo a switch
    just after it settles, so the app and the journal use the same final read.
    """

    LEVELS = {"performance": 15, "balanced": 10}

    def __init__(self, steamosctl="steamosctl"):
        self.steamosctl = steamosctl
        # The limits read during the last switch (see switch).
        self.seen = []
        self.answered_watts = None
        # The limit something else held over the last put-back (see put_back).
        self.held = None
        # The handles on the low-power download mode the last read found (see download_handles).
        self.handles = None

    def download_handles(self):
        """How many handles hold steamos-manager's low-power download mode, or
        None when it does not say.

        While any is held, steamos-manager drops every set without an error
        and holds the device's own download-mode limit, and once the last is
        released it sets the limit it found when the mode began
        (`TdpManagerService` in its source). Steam takes one for its
        screen-off downloads. Only the counts are read, never the holders'
        names.
        """
        try:
            listed = _run(self.steamosctl, ["list-low-power-download-mode-handles"])
        except ProfileError:
            self.handles = None
            return None
        self.handles = sum(int(count) for count in re.findall(r":\s*(\d+)\s*$", listed, re.M))
        return self.handles

    def limit(self):
        """The TDP limit in force, in watts; ProfileError when steamosctl gives none."""
        found = re.search(r"\d+", _run(self.steamosctl, ["get-tdp-limit"]))
        if not found:
            raise ProfileError("steamosctl get-tdp-limit gave no limit")
        return int(found.group())

    def current(self):
        """The profile whose limit is in force, or None for a limit no profile sets."""
        watts = self.limit()
        return next((name for name, level in self.LEVELS.items() if level == watts), None)

    def in_force(self, name):
        return name in self.LEVELS and self.limit() == self.LEVELS[name]

    def reply(self, name, switched):
        """Confirm the limit just before publishing the answer, even without a journal."""
        self.answered_watts = _limit_or_none(self)
        if self.answered_watts is None:
            return "unchanged:unknown"
        if switched and self.answered_watts == self.LEVELS[name]:
            return name
        return f"unchanged:{self.answered_watts}W"

    def _set(self, watts):
        _run(self.steamosctl, ["set-tdp-limit", str(watts)])

    def switch(self, name):
        """Set `name`'s limit; whether it reads back within SETTLE_SECONDS.

        Each limit read while it settles goes into `seen`, a repeat only once,
        so a run that fails shows whether the set never took or took and was
        undone by something else that holds the limit.
        """
        self.seen = []
        if name not in self.LEVELS:
            return False
        if self.download_handles():
            # A set would be dropped, and the limit the mode puts back at its
            # end is not the run's to choose.
            self.seen.append(self.limit())
            return False
        self._set(self.LEVELS[name])

        def read_back(_):
            watts = self.limit()
            if (not self.seen or self.seen[-1] != watts) and len(self.seen) < MAX_SEEN - 1:
                self.seen.append(watts)
            return watts == self.LEVELS[name]

        return _settles(read_back, name)

    def snapshot(self):
        """The limit to put back. One read while the download mode holds the
        limit is the mode's, not the owner's: such a record marks it, and its
        run sets nothing and puts nothing back (see put_back)."""
        # Asked on both sides of the read, so a mode that ends between them
        # still marks a limit that may be its own.
        held = self.download_handles()
        watts = self.limit()
        name = next((n for n, level in self.LEVELS.items() if level == watts), "custom")
        kept = {"profile": name, "tdpWatts": watts}
        if self.download_handles() or held:
            kept["downloadMode"] = True
        return kept

    def valid(self, record):
        watts = record.get("tdpWatts")
        return (set(record) in ({"profile", "tdpWatts"}, {"profile", "tdpWatts", "downloadMode"})
                and record.get("downloadMode", True) is True
                and isinstance(watts, int) and not isinstance(watts, bool) and watts > 0)

    def switches(self, record):
        """Whether a run with this record may set a level at all."""
        return not record.get("downloadMode")

    def put_back(self, record):
        """Whether the recorded limit is in force again, or something else holds one.

        A limit no level sets is not the run's: Steam's own TDP setting
        applies again over any set (ADR 0017), and may come back while the run
        is out. The run has nothing of its own left to put back then, so the
        record goes and `held` names that limit; power.deck-profile still
        compares the limits read before and after. A level's limit left in
        force may be the run's, so its record stays.
        """
        self.held = None
        if record.get("downloadMode"):
            # The run set nothing, and the limit recorded was the mode's.
            self.held = self.limit()
            return True
        watts = record["tdpWatts"]
        if self.download_handles():
            # The mode began during the run: the limit read is the mode's,
            # even when it equals the owner's, a set would be dropped, and the
            # limit steamos-manager sets at its end may be a level the run
            # set. The record stays, so a later restore puts the owner's back.
            return False
        if self.limit() == watts:
            return True
        self._set(watts)
        if _settles(lambda _: self.limit() == watts, None):
            return True
        now = self.limit()
        if now in self.LEVELS.values():
            return False
        self.held = now
        return True


def backend(armada_power="armada-power", steamosctl="steamosctl", root=""):
    """Armada's profiles where armada-power is found, else the Deck's limit where steamosctl is."""
    if shutil.which(armada_power) or not shutil.which(steamosctl):
        return Power(armada_power, root)
    return DeckPower(steamosctl)


def _read(power, state_file):
    with open(state_file, encoding="utf-8") as handle:
        record = json.load(handle)
    if not (isinstance(record, dict) and isinstance(record.get("profile"), str)
            and NAME.fullmatch(record["profile"]) and power.valid(record)):
        raise ProfileError("the profile record is not one this wrote")
    return record


def _write(path, text):
    """`text` into `path` whole, never through a link left there."""
    temporary = f"{path}.tmp"
    if os.path.lexists(temporary):
        os.unlink(temporary)
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(text)
    os.replace(temporary, path)


def record(power, state_file):
    """The record of the profile to put back, kept or new."""
    if os.path.lexists(state_file):
        return _read(power, state_file)
    kept = power.snapshot()
    _write(state_file, json.dumps(kept))
    return kept


def _request(handshake):
    """The name the app asked for, "" for a request that is not one, or None for none."""
    path = os.path.join(handshake, WANT_PROFILE)
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    except OSError:
        return ""
    with os.fdopen(fd, "rb") as handle:
        if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
            return ""
        data = handle.read(MAX_REQUEST_BYTES + 1)
    try:
        name = data.decode("utf-8").strip()
    except UnicodeDecodeError:
        return ""
    return name if len(data) <= MAX_REQUEST_BYTES and NAME.fullmatch(name) else ""


def answer(power, state_file, handshake, allowed):
    """Answer a pending request; what was answered, or None when there was nothing to."""
    if os.path.islink(handshake) or not os.path.isdir(handshake):
        raise ProfileError("the handshake folder is not a folder")
    # The app removes the answer before it asks, and both files once it has
    # read the answer, so an answer still there is to the request still there.
    if os.path.lexists(os.path.join(handshake, PROFILE_SET)):
        return None
    name = _request(handshake)
    if name is None:
        return None
    switched = False
    if isinstance(power, DeckPower):
        power.seen = []
    if name in allowed and os.path.lexists(state_file):
        try:
            # A record that does not read is not one to switch away from.
            kept = _read(power, state_file)
            switched = power.switches(kept) and (power.in_force(name) or power.switch(name))
        except (ProfileError, OSError, ValueError) as error:
            print(f"powerprofile.py: {error}", file=sys.stderr)
    said = power.reply(name, switched)
    _write(os.path.join(handshake, PROFILE_SET), said + "\n")
    return said


def restore(power, state_file):
    """Put the recorded profile back; the record, or None when there was none."""
    if not os.path.lexists(state_file):
        return None
    kept = _read(power, state_file)
    if not power.put_back(kept):
        if getattr(power, "handles", None):
            raise ProfileError(f"steamos-manager's low-power download mode holds the limit, so"
                               f" {kept['profile']} cannot be put back yet; the record stays")
        raise ProfileError(f"{kept['profile']} is not in force after the switch back")
    os.unlink(state_file)
    return kept


DECK_CHECK = "power.deck-profile"


def _journal(path):
    """What a run noted about the Deck's limit so far, or {}."""
    try:
        with open(path, encoding="utf-8") as handle:
            noted = json.load(handle)
    except (OSError, ValueError):
        return {}
    return noted if isinstance(noted, dict) else {}


def _write_journal(path, noted):
    """A journal that cannot be written loses the check, never the switch."""
    try:
        _write(path, json.dumps(noted))
    except OSError as error:
        print(f"powerprofile.py: the journal was not written: {error}", file=sys.stderr)


def _note(path, **changes):
    _write_journal(path, {**_journal(path), **changes})


def _limit_or_none(power):
    try:
        return power.limit()
    except ProfileError:
        return None


def _seen_watts(asked):
    """Each level asked for and the limits read back while it settled, as
    `performance:6>15>6 balanced:6`; None when nothing was asked. Built from
    level names and numbers only, so nothing else from the journal reaches the
    summary."""
    parts = []
    for entry in asked:
        if not isinstance(entry, dict) or entry.get("profile") not in DeckPower.LEVELS:
            continue
        seen = entry.get("seen") if isinstance(entry.get("seen"), list) else []
        watts = [str(w) for w in seen[:MAX_SEEN]
                 if isinstance(w, int) and not isinstance(w, bool)]
        parts.append(f"{entry['profile']}:{'>'.join(watts) or '-'}")
    return " ".join(parts) or None


# What record noted about Steam's own limit (steamtdp.lift), as the check reports it.
STEAM_OUTCOMES = ("lifted", "not-held", "unavailable")


def deck_check(noted):
    """`power.deck-profile` from a run's journal: each level asked for applied, and the limit put back.

    Steam's own limit, when the run switched it off, counts as put back only
    once restore switched it on again.
    """
    asked = noted.get("asked") if isinstance(noted.get("asked"), list) else []
    before, after = noted.get("before"), noted.get("after")
    handles = [count for count in [noted.get("downloadHandles"),
                                   *(entry.get("downloadHandles") for entry in asked
                                     if isinstance(entry, dict))]
               if isinstance(count, int) and not isinstance(count, bool)]
    held = max(handles, default=None)
    steam = noted.get("steam") if noted.get("steam") in STEAM_OUTCOMES else None
    applied = [
        entry for entry in asked
        if isinstance(entry, dict) and entry.get("answer") == entry.get("profile")
        and entry.get("tdpWatts") == DeckPower.LEVELS.get(entry.get("profile"))
    ]
    if not isinstance(before, int):
        result, reason = "skip", "not-recorded"
    elif noted.get("downloadMode") is True and noted.get("steam") != "lifted":
        # Recorded while the download mode held the limit: nothing was set,
        # and the limit after is whatever steamos-manager made it.
        result, reason = "fail", "download-mode"
    elif after != before or (steam == "lifted" and noted.get("steamRestored") is not True):
        result, reason = "fail", "limit-not-restored"
    elif not asked:
        result, reason = "skip", "no-level-asked"
    elif len(applied) != len(asked):
        result, reason = "fail", "download-mode" if held else "level-not-applied"
    else:
        result, reason = "pass", None
    return {
        "id": DECK_CHECK,
        "result": result,
        "metrics": {
            "beforeWatts": before if isinstance(before, int) else None,
            "afterWatts": after if isinstance(after, int) else None,
            "levelsAsked": len(asked),
            "levelsApplied": len(applied),
            "seenWatts": _seen_watts(asked),
            "steamLimit": steam,
            "downloadHandles": held,
        },
        "thresholds": {},
        "reason": reason,
        "evidence": ["logs/harness.log"],
    }


def _steam_outcome(earlier, now):
    """What the journal says of Steam's limit over a run: lifted once any lift
    took, since the restore then owes a put-back; unavailable once Steam did
    not answer, so a run that never read its limit is never said to have
    found none."""
    return next(outcome for outcome in ("lifted", "unavailable", now) if outcome in (earlier, now))


def _switches(power, state_file):
    """Whether the run's record lets it set anything; a record that does not read does not."""
    try:
        return power.switches(_read(power, state_file))
    except (ProfileError, OSError, ValueError):
        return False


def _lift_steam(cef, state_file, journal):
    """Switch Steam's limit off for the profile in force (steamtdp.lift) and note what was found."""
    try:
        steam, found = steamtdp.lift(steamtdp.SteamTdp(cef), steamtdp.record_path(state_file))
        profile = steamtdp.profile_name(found["gameid"])
        watts = "no limit set" if found["limit"] is None else f"{found['limit']} W"
        print(f"Steam's profile in force: {profile}, limit {'on' if found['enabled'] else 'off'}"
              f" ({watts})")
    except (steamtdp.SteamTdpError, OSError, ValueError) as error:
        print(f"powerprofile.py: Steam's TDP limit: {error}", file=sys.stderr)
        steam = "unavailable"
    if journal:
        noted = _journal(journal)
        _note(journal, steam=_steam_outcome(noted.get("steam"), steam))
    print(f"Steam's TDP limit: {steam}")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--armada-power", default="armada-power")
    parser.add_argument("--steamosctl", default="steamosctl")
    parser.add_argument("--root", default=os.environ.get("GALLEON_FACTS_ROOT", ""))
    parser.add_argument("command", choices=("record", "answer", "restore", "check"))
    parser.add_argument("--state")
    parser.add_argument("--journal")
    parser.add_argument("--handshake")
    parser.add_argument("--allow", action="append", default=[])
    # Record switches Steam's limit off only when given it; restore switches it
    # on again whenever its record is there, at steamcef.CEF unless given another.
    parser.add_argument("--steam-cef")
    args = parser.parse_args(argv)
    if args.command == "check":
        if not args.journal:
            parser.error("check needs --journal")
        print(json.dumps(deck_check(_journal(args.journal))))
        return 0
    if not args.state:
        parser.error(f"{args.command} needs --state")
    power = backend(args.armada_power, args.steamosctl, args.root)
    # Only the Deck's limit is the check's to judge; Armada's has its own.
    journal = args.journal if isinstance(power, DeckPower) else None
    try:
        if args.command == "record":
            if journal:
                # A run starts its own journal, so a run of the same build
                # before it is never read as this one.
                _write_journal(journal, {})
            kept = record(power, args.state)
            if journal:
                _note(journal, before=kept["tdpWatts"], asked=[],
                      downloadMode=bool(kept.get("downloadMode")), downloadHandles=power.handles)
            print(f"recorded profile {kept['profile']}")
            if kept.get("downloadMode"):
                print(f"steamos-manager's low-power download mode holds the limit at"
                      f" {kept['tdpWatts']} W, so the run sets no level")
            if args.steam_cef and isinstance(power, DeckPower) and power.switches(kept):
                _lift_steam(args.steam_cef, args.state, journal)
        elif args.command == "answer":
            if not args.handshake:
                parser.error("answer needs --handshake")
            # Read before the answer, which leaves the request for the app to remove.
            wanted = _request(args.handshake) if os.path.isdir(args.handshake) else None
            # Only a run with a record to put back switches anything, Steam's limit included.
            if (wanted and args.steam_cef and isinstance(power, DeckPower)
                    and os.path.lexists(args.state) and _switches(power, args.state)):
                _lift_steam(args.steam_cef, args.state, journal)
            if isinstance(power, DeckPower):
                power.handles = None
            said = answer(power, args.state, args.handshake, set(args.allow))
            if said and wanted and getattr(power, "handles", None):
                print(f"steamos-manager's low-power download mode is held ({power.handles}"
                      f" handle(s)), so no level was set")
            if journal and said and wanted:
                now = power.answered_watts
                # Keep both readings when Steam undid a switch before the reply.
                seen = list(power.seen)
                if isinstance(now, int) and (not seen or seen[-1] != now):
                    seen.append(now)
                entry = {"profile": wanted, "answer": said, "tdpWatts": now, "seen": seen,
                         "downloadHandles": power.handles}
                earlier = _journal(journal).get("asked")
                _note(journal, asked=[*(earlier if isinstance(earlier, list) else []), entry])
            print(f"profile request answered {said}" if said else "no profile request")
        else:
            # Steam's limit first: once it is on again, the limit it holds is
            # the one recorded before the run, and the put-back finds it there.
            steam_error = None
            steam_record = steamtdp.record_path(args.state)
            if os.path.lexists(steam_record):
                try:
                    steamtdp.put_back(steamtdp.SteamTdp(args.steam_cef or steamtdp.steamcef.CEF),
                                      steam_record)
                    print("Steam's TDP limit switched on again")
                except (steamtdp.SteamTdpError, OSError, ValueError) as error:
                    steam_error = error
            if journal:
                _note(journal, steamRestored=steam_error is None and not os.path.lexists(steam_record))
            try:
                kept = restore(power, args.state)
            finally:
                if journal:
                    _note(journal, after=_limit_or_none(power))
            if steam_error is not None:
                raise ProfileError(f"Steam's TDP limit was not switched on again: {steam_error}")
            if not kept:
                print("nothing to restore")
            elif kept.get("downloadMode"):
                print(f"the run set nothing while the download mode held the limit, so nothing is"
                      f" put back (now {power.held} W)")
            elif getattr(power, "held", None) is not None:
                print(f"the limit is held at {power.held} W by something else, a limit no level"
                      f" sets, so nothing of the run's is left to put back")
            else:
                print(f"restored profile {kept['profile']}")
    except (ProfileError, OSError, ValueError) as error:
        print(f"powerprofile.py: {error}", file=sys.stderr)
        return ERROR_EXIT
    return 0


if __name__ == "__main__":
    sys.exit(main())
