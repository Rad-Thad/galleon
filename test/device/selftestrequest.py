#!/usr/bin/env python3
"""The self-test request run.sh gives the app (docs/PLAN.md section 5.3, step 7).

The app under test reads `$GALLEON_HOME/self-test-request.json` at start
(src/main/selftest.ts, `takeRequest`; schema in docs/TESTING.md) and runs the
checks it names. This writes it, refusing anything the app would refuse, and
a few things it would take that no sound harness asks for, so a mistake in
run.sh shows up in the harness log rather than as a run the app turned down
or ran wrong. The read-only server, privacy and the abort on input are always
asked for: they are what keep a device run from leaving a trace.

  selftestrequest.py write --home H --sha S [--version V] --budget SECONDS
      [--deadline EPOCH_SECONDS] --results D [--handshake D] --check ID ... [--profile NAME ...]
      [--payload EMULATOR=PATH ...] [--saving EMULATOR ...] [--screenshot NAME ...]
      [--playlist EMULATOR=PATH [--playlist-variant VARIANT]]
      [--steam-target GAMEID] [--fake-romm-url URL --fake-romm-token-file PATH]
      [--previous-from TEST_ROOT --image-name NAME]
  selftestrequest.py remove --home H    the request and the app's taken copy

Exits ERROR_EXIT when the request cannot be written or would be refused.
"""

import argparse
import json
import os
import re
import sys
import time

NAME = "self-test-request.json"
# The app renames the request to this once it has taken it.
TAKEN = "self-test-request.taken.json"
ERROR_EXIT = 3

# The same patterns the app holds the request to (selftest.ts, SHA and VERSION).
SHA = re.compile(r"[0-9a-f]{40}")
VERSION = re.compile(r"[0-9A-Za-z][0-9A-Za-z.+-]{0,63}")
# The fake RomM's address as the app takes it (selftest.ts, LOOPBACK_URL).
LOOPBACK_URL = re.compile(r"http://127\.0\.0\.1:([1-9][0-9]{0,4})")
# A build date as the app takes it (selftest.ts, ISO_TIME).
ISO_TIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z")
# Where the bridge leaves a run's summary, and the bundle's build-info.json,
# inside that run's folder (galleon_device_bridge.py, test_build).
SUMMARY = os.path.join("results", "summary.json")
BUILD_INFO = os.path.join("bundle", "build-info.json")


class RequestError(ValueError):
    pass


def _loopback(url):
    port = LOOPBACK_URL.fullmatch(url or "")
    return port is not None and int(port.group(1)) <= 65535


def _fake_romm(url, token_file, control_url):
    record = {"baseUrl": url, "tokenFile": token_file}
    if control_url is not None:
        record["controlUrl"] = control_url
    return record


def previous_build(test_root, sha, image_name):
    """The build tested before `sha`, as (commit, image, built at), or None.

    The bridge keeps a few runs' folders in the test root, each named by its
    commit and holding the AppImage it tested. A run counts once it left a
    summary; the newest summary names the build before. The image must be a
    plain file: a link could name anything on the device. The date is the
    bundle's, or empty when it cannot be read.
    """
    runs = []
    try:
        names = os.listdir(test_root)
    except OSError:
        return None
    for name in names:
        if name == sha or not SHA.fullmatch(name):
            continue
        folder = os.path.join(test_root, name)
        image = os.path.join(folder, image_name)
        try:
            if os.path.islink(folder) or not os.path.isdir(folder):
                continue
            if os.path.islink(image) or not os.path.isfile(image):
                continue
            runs.append((os.stat(os.path.join(folder, SUMMARY)).st_mtime, name, image))
        except OSError:
            continue
    if not runs:
        return None
    _, name, image = max(runs)
    built_at = ""
    try:
        with open(os.path.join(test_root, name, BUILD_INFO), encoding="utf-8") as handle:
            stamp = json.load(handle).get("builtAt")
        if isinstance(stamp, str) and ISO_TIME.fullmatch(stamp):
            built_at = stamp
    except (OSError, ValueError, AttributeError):
        pass
    return name, image, built_at


def request(sha, version, budget, results, handshake, checks, profiles, payloads, saving, screenshots,
            deadline=None, steam_target=None, fake_romm=None, playlist=None, previous=None):
    """The request as the app expects it, or RequestError naming what is wrong.

    `deadline` is when the app's run must end, in seconds since the epoch; the
    app writes its summary by whichever comes first of it and the budget.
    `fake_romm` is the fake RomM's (base URL, token file, control URL), or
    None; the control URL may be None, since only saves.journal steers it.
    `playlist` is multidisc.playlist's (emulator, payload path, variant), the
    variant None for the emulator's own choice, or None for no playlist.
    `previous` is update.rollback's build before, as `previous_build` gives
    it, or None.
    """
    if not SHA.fullmatch(sha):
        raise RequestError("the sha is not a full commit")
    if version is not None and not VERSION.fullmatch(version):
        raise RequestError("the version is not a plain version string")
    if budget <= 0:
        raise RequestError("the budget is not positive")
    if deadline is not None and deadline <= 0:
        raise RequestError("the deadline is not a time")
    for name, folder in (("results", results), ("handshake", handshake)):
        if folder is not None and (not os.path.isabs(folder) or "\0" in folder):
            raise RequestError(f"the {name} folder is not an absolute path")
    if not checks:
        raise RequestError("no checks requested")
    # The app puts the game id into a steam:// URL and takes digits only.
    if steam_target is not None and not re.fullmatch(r"[0-9]+", steam_target):
        raise RequestError("the Steam target is not a game id")
    unknown = [emulator for emulator in saving if emulator not in payloads]
    if unknown:
        raise RequestError(f"saving payloads without a payload: {', '.join(unknown)}")
    if playlist is not None:
        emulator, path, variant = playlist
        if not emulator or not path or "\0" in path or os.path.isabs(path):
            raise RequestError("the playlist is not an emulator and a payload in the test home")
        if variant is not None and not variant:
            raise RequestError("the playlist's variant is empty")
    if previous is not None:
        commit, image, built_at = previous
        if not SHA.fullmatch(commit) or commit == sha:
            raise RequestError("the build before is not another full commit")
        if not os.path.isabs(image) or "\0" in image:
            raise RequestError("the build before's image is not an absolute path")
        if built_at and not ISO_TIME.fullmatch(built_at):
            raise RequestError("the build before's date is not a time")
    if fake_romm is not None:
        url, token_file, control_url = fake_romm
        if not _loopback(url):
            raise RequestError("the fake RomM is not on loopback")
        if control_url is not None and not _loopback(control_url):
            raise RequestError("the fake RomM's control is not on loopback")
        if not token_file or not os.path.isabs(token_file) or "\0" in token_file:
            raise RequestError("the fake RomM's token file is not absolute")
    record = {
        "schema": 1,
        "sha": sha,
        "budgetSeconds": budget,
        "resultsDir": results,
        "handshakeDir": handshake,
        "checks": list(checks),
        "profiles": list(profiles),
        "payloads": dict(payloads),
        "savingPayloads": list(saving),
        "fakeRomm": None if fake_romm is None else _fake_romm(*fake_romm),
        "readOnlyServer": True,
        "privacy": True,
        "abortOnInput": True,
        "screenshots": list(screenshots),
    }
    if version is not None:
        record["version"] = version
    if steam_target is not None:
        record["steamTarget"] = steam_target
    if playlist is not None:
        emulator, path, variant = playlist
        record["playlist"] = {"emulator": emulator, "payload": path}
        if variant is not None:
            record["playlist"]["variant"] = variant
    if previous is not None:
        commit, image, built_at = previous
        record["previousBuild"] = {"commit": commit, "image": image, "builtAt": built_at}
    if deadline is not None:
        record["deadline"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(deadline))
    return record


def _real_folder(home):
    # The home is the run's own folder; a link there could point the request
    # into the owner's files.
    if os.path.islink(home) or not os.path.isdir(home):
        raise RequestError("the test home is not a folder")


def write(home, record):
    _real_folder(home)
    target = os.path.join(home, NAME)
    tmp = target + ".tmp"
    if os.path.lexists(tmp):
        os.unlink(tmp)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(record, handle, indent=2)
    os.replace(tmp, target)
    return target


def remove(home):
    if not os.path.lexists(home):
        return
    _real_folder(home)
    for name in (NAME, TAKEN):
        try:
            os.unlink(os.path.join(home, name))
        except FileNotFoundError:
            pass


def _payload(text):
    emulator, sep, path = text.partition("=")
    if not sep or not emulator or not path:
        raise argparse.ArgumentTypeError(f"not EMULATOR=PATH: {text}")
    return emulator, path


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    put = commands.add_parser("write")
    put.add_argument("--sha", required=True)
    put.add_argument("--version")
    put.add_argument("--budget", type=int, required=True)
    put.add_argument("--deadline", type=int)
    put.add_argument("--results", required=True)
    put.add_argument("--handshake")
    put.add_argument("--check", action="append", default=[])
    put.add_argument("--profile", action="append", default=[])
    put.add_argument("--payload", action="append", default=[], type=_payload)
    put.add_argument("--saving", action="append", default=[])
    put.add_argument("--screenshot", action="append", default=[])
    put.add_argument("--steam-target")
    put.add_argument("--playlist", type=_payload)
    put.add_argument("--playlist-variant")
    put.add_argument("--fake-romm-url")
    put.add_argument("--fake-romm-token-file")
    put.add_argument("--fake-romm-control-url")
    put.add_argument("--previous-from")
    put.add_argument("--image-name")
    for command in (put, commands.add_parser("remove")):
        command.add_argument("--home", required=True)
    args = parser.parse_args(argv)

    try:
        if args.command == "remove":
            remove(args.home)
            return 0
        fake_romm = None
        if (args.fake_romm_url is not None or args.fake_romm_token_file is not None
                or args.fake_romm_control_url is not None):
            fake_romm = (args.fake_romm_url, args.fake_romm_token_file, args.fake_romm_control_url)
        if (args.previous_from is None) != (args.image_name is None):
            raise RequestError("--previous-from and --image-name go together")
        previous = None
        if args.previous_from is not None:
            if not args.image_name or "/" in args.image_name:
                raise RequestError("the image name is not a file name")
            previous = previous_build(args.previous_from, args.sha, args.image_name)
        record = request(args.sha, args.version, args.budget, args.results, args.handshake,
                         args.check, args.profile, dict(args.payload), args.saving, args.screenshot,
                         args.deadline, args.steam_target, fake_romm,
                         None if args.playlist is None
                         else (*args.playlist, args.playlist_variant), previous)
        if args.playlist is None and args.playlist_variant is not None:
            raise RequestError("a playlist variant without a playlist")
        write(args.home, record)
    except (RequestError, OSError) as error:
        print(f"selftestrequest.py: {error}", file=sys.stderr)
        return ERROR_EXIT
    return 0


if __name__ == "__main__":
    sys.exit(main())
