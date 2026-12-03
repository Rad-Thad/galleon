#!/usr/bin/env python3
"""Galleon device bridge: test the newest nightly on this device and publish the results.

Runs on the test device (the Steam Deck, or the Retroid Pocket Nova on armadaOS) as the
desktop user, started by a systemd user timer. Python 3 standard library only, because
the system folders are read-only on both and nothing may be installed system-wide.

The contract this file implements is written down in docs/PLAN.md ("The device
bridge") and docs/TESTING.md. In short: when the device is idle, charging and in Game
Mode inside the allowed window, fetch the newest nightly pre-release, run its
`run.sh` under a hard time limit, sanitise what it wrote, and push it to the
`device-results` branch with a write-enabled deploy key. On a device whose profile
asks for it (the Deck, ADR 0012) the screen is kept dark for the run and any input
from a person stops it and hands the device back.

Never use `pgrep -f` or anything else that matches command lines here: a pattern that
also matches the caller's own command line once killed an SSH session during setup.
Processes are found by their exact `comm` name in /proc.
"""

from __future__ import annotations

import argparse
import datetime as dt
import fcntl
import fnmatch
import hashlib
import json
import os
import platform
import re
import select
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

BRIDGE_VERSION = 4
USER_AGENT = f"galleon-device-bridge/{BRIDGE_VERSION}"
SHA_RE = re.compile(r"^[0-9a-f]{40}$")
REPO_RE = re.compile(r"^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$")

# Pinned so a first connection can never be answered by someone else. Published at
# docs.github.com, "GitHub's SSH key fingerprints" (SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU).
GITHUB_KNOWN_HOST = (
    "github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl"
)

CONFIG_PATH = Path(
    os.environ.get("GALLEON_BRIDGE_CONFIG", "~/.config/galleon-device-bridge/config")
).expanduser()

DEFAULTS = {
    "REPO": "",
    # Which device's defaults apply (PROFILE_DEFAULTS); "auto" detects it.
    "PROFILE": "auto",
    "RELEASE_TAG": "nightly",
    # "auto" picks the AppImage built for this machine (APPIMAGE_BY_MACHINE).
    "ASSET_APPIMAGE": "auto",
    "ASSET_BUNDLE": "galleon-device-tests.tar.gz",
    "ASSET_BUILD_INFO": "build-info.json",
    "ASSET_SUMS": "SHA256SUMS",
    "WINDOW": "01:00-07:00",
    "REQUIRE_AC": "1",
    "MIN_BATTERY": "40",
    "SESSION_UNIT": "gamescope-session-plus@steam.service",
    "SESSION_PROCESSES": "gamescope-wl gamescope",
    "BUSY_PROCESSES": (
        "reaper galleon rommix es-de retroarch duckstation-qt DuckStation armsx2 ARMSX2 "
        "pcsx2-qt dolphin-emu ppsspp PPSSPPSDL PPSSPPQt flycast melonDS"
    ),
    # With it, Steam titles are told apart by AppId and the bridge's own test
    # shortcuts are not busy; without it, any Steam title is (`reaper`).
    "FOREGROUND_CHECK": "0",
    # Input from a person stops a run (InputWatcher), and none may come for
    # QUIET_SECONDS before one starts.
    "ABORT_ON_INPUT": "0",
    "QUIET_SECONDS": "0",
    "INPUT_HIDRAW": "0",
    "INPUT_HIDRAW_IDS": "000028DE:00001205",
    "INPUT_IGNORE": "Lid Switch|Video Bus|HDMI/DP|Headset Jack|Headphone|PC Speaker|Motion Sensors|Accelerometer",
    # The screen is put to sleep for a run (DarkScreen).
    "DARK_SCREEN": "0",
    "DARK_SCREEN_CONVARS": "drm_sleep_external_screen drm_sleep_internal_screen",
    "DARK_SCREEN_REASSERT_SECONDS": "60",
    # A connected external screen the kernel reports lit (Steam lights it on a
    # launch and on a return to the library) is put back to sleep, at most this often.
    "DARK_SCREEN_MIN_REASSERT_SECONDS": "2",
    "SCREEN_IDLE_STATE_FILE": "/run/deck-screen-idle.state",
    "BUDGET_SECONDS": "1800",
    "GRACE_SECONDS": "300",
    "MIN_FREE_MB": "3072",
    "KEEP_RUNS": "3",
    "KEEP_PUBLISHED": "60",
    "TEST_ROOT": "~/galleon-device-tests",
    "STATE_DIR": "~/.local/state/galleon-device-bridge",
    "RESULTS_BRANCH": "device-results",
    "DEPLOY_KEY": "~/.config/galleon-device-bridge/deploy_key",
    "KNOWN_HOSTS": "~/.config/galleon-device-bridge/known_hosts",
    "REDACT_FILE": "~/.config/galleon-device-bridge/redact",
    "READONLY_TOKEN_FILE": "~/.config/galleon-device-bridge/romm-readonly.json",
    "PUBLISH": "1",
    "COLLECT_REPORTS": "1",
    "SELF_UPDATE": "1",
    "HEARTBEAT_HOURS": "20",
    "MAX_APPIMAGE_MB": "700",
    "MAX_BUNDLE_MB": "400",
}

# What each device changes from DEFAULTS; the config file overrides both. The Nova
# keeps the bridge's original behaviour. The Deck is docked to the living-room TV
# and may test at any hour (ADR 0012), so it waits for quiet, keeps the TV dark
# and stops on any input. Its busy list adds the players a person uses there; each
# name is a `comm`, which the kernel cuts to 15 characters.
PROFILE_DEFAULTS = {
    "nova": {},
    "deck": {
        "WINDOW": "00:00-00:00",
        "SESSION_UNIT": "gamescope-session-plus@*.service",
        "BUSY_PROCESSES": DEFAULTS["BUSY_PROCESSES"] + " mpv rpcs3 Cemu xemu Ryujinx azahar",
        "FOREGROUND_CHECK": "1",
        "ABORT_ON_INPUT": "1",
        "QUIET_SECONDS": "180",
        "INPUT_HIDRAW": "1",
        "DARK_SCREEN": "1",
    },
    "generic": {},
}

APPIMAGE_BY_MACHINE = {
    "x86_64": "Galleon-x86_64.AppImage",
    "amd64": "Galleon-x86_64.AppImage",
    "aarch64": "Galleon-arm64.AppImage",
    "arm64": "Galleon-arm64.AppImage",
}

PATH_KEYS = {
    "TEST_ROOT",
    "STATE_DIR",
    "DEPLOY_KEY",
    "KNOWN_HOSTS",
    "REDACT_FILE",
    "READONLY_TOKEN_FILE",
}

# run.sh exit codes that mean "nothing was tested": the build is retried later.
EXIT_SKIPPED = 10
EXIT_ABORTED_BY_USER = 20


class BridgeError(Exception):
    """A failure with a message meant for the log, not a stack trace."""


# --------------------------------------------------------------------------- config


def read_config_file(path: Path) -> dict:
    values: dict = {}
    if path.exists():
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def detect_profile(
    machine: str | None = None,
    sys_root: Path = Path("/sys"),
    os_release: Path = Path("/etc/os-release"),
) -> str:
    """'deck' on Valve hardware or a Deck OS, 'nova' on ARM, else 'generic'."""
    machine = (machine or platform.machine()).lower()
    if machine in ("x86_64", "amd64"):
        vendor = _read(sys_root / "class" / "dmi" / "id" / "sys_vendor")
        os_id = ""
        for line in _read(os_release).splitlines():
            if line.startswith("ID="):
                os_id = line[3:].strip().strip('"').lower()
        if vendor == "Valve" or os_id in ("steamos", "bazzite"):
            return "deck"
    if machine in ("aarch64", "arm64"):
        return "nova"
    return "generic"


def appimage_asset(machine: str) -> str:
    name = APPIMAGE_BY_MACHINE.get(machine.lower())
    if not name:
        raise BridgeError(f"no Galleon AppImage is built for {machine!r}; set ASSET_APPIMAGE")
    return name


def load_config(path: Path = CONFIG_PATH, machine: str | None = None, profile: str | None = None) -> dict:
    """DEFAULTS, then the device profile's, then the config file's own values."""
    machine = machine or platform.machine()
    values = read_config_file(path)
    profile = profile or values.get("PROFILE", DEFAULTS["PROFILE"])
    if profile == "auto":
        profile = detect_profile(machine)
    if profile not in PROFILE_DEFAULTS:
        raise BridgeError(f"PROFILE must be auto, {', '.join(PROFILE_DEFAULTS)}; not {profile!r}")
    cfg = dict(DEFAULTS)
    cfg.update(PROFILE_DEFAULTS[profile])
    cfg.update(values)
    cfg["PROFILE"] = profile
    cfg["MACHINE"] = machine
    if cfg["ASSET_APPIMAGE"] == "auto":
        cfg["ASSET_APPIMAGE"] = appimage_asset(machine)
    for key in PATH_KEYS:
        cfg[key] = str(Path(os.path.expandvars(cfg[key])).expanduser())
    return cfg


def require_repo(cfg: dict) -> str:
    repo = cfg.get("REPO", "")
    if not REPO_RE.match(repo):
        raise BridgeError(f"REPO is not set to <owner>/<repo> in {CONFIG_PATH}")
    return repo


def as_int(cfg: dict, key: str) -> int:
    try:
        return int(cfg[key])
    except (KeyError, ValueError) as cause:
        raise BridgeError(f"{key} must be a whole number") from cause


def as_bool(cfg: dict, key: str) -> bool:
    return str(cfg.get(key, "0")).strip().lower() in ("1", "yes", "true", "on")


# ------------------------------------------------------------------- logging, state


class Log:
    """Appends to the state directory and to stdout (which journald keeps)."""

    def __init__(self, state_dir: Path):
        self.path = state_dir / "bridge.log"
        state_dir.mkdir(parents=True, exist_ok=True)
        if self.path.exists() and self.path.stat().st_size > 1_000_000:
            self.path.replace(self.path.with_suffix(".log.1"))

    def __call__(self, message: str) -> None:
        line = f"{utc_now()} {message}"
        print(line, flush=True)
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")


def utc_now() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(path)


class Lock:
    """One bridge at a time: a timer firing during a long run must not start another."""

    def __init__(self, state_dir: Path):
        state_dir.mkdir(parents=True, exist_ok=True)
        self.handle = (state_dir / "lock").open("w")

    def acquire(self) -> bool:
        try:
            fcntl.flock(self.handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False


# ------------------------------------------------------------------- preconditions


def parse_window(text: str) -> tuple[int, int]:
    match = re.match(r"^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$", text)
    if not match:
        raise BridgeError(f"WINDOW must look like 01:00-07:00, not {text!r}")
    h1, m1, h2, m2 = (int(part) for part in match.groups())
    if h1 > 23 or h2 > 24 or m1 > 59 or m2 > 59:
        raise BridgeError(f"WINDOW has an impossible time: {text!r}")
    return h1 * 60 + m1, h2 * 60 + m2


def in_window(minutes: int, window: tuple[int, int]) -> bool:
    start, end = window
    if start == end:
        return True
    if start < end:
        return start <= minutes < end
    # Crosses midnight, e.g. 22:00-06:00.
    return minutes >= start or minutes < end


def read_power(root: Path = Path("/sys/class/power_supply")) -> dict:
    power = {"acOnline": False, "batteryPct": None, "batteryStatus": None}
    if not root.is_dir():
        return power
    for supply in sorted(root.iterdir()):
        kind = _read(supply / "type")
        if kind == "Battery":
            capacity = _read(supply / "capacity")
            if capacity.isdigit() and power["batteryPct"] is None:
                power["batteryPct"] = int(capacity)
                power["batteryStatus"] = _read(supply / "status") or None
        elif _read(supply / "online") == "1":
            power["acOnline"] = True
    return power


def power_ok(power: dict, require_ac: bool, min_battery: int) -> tuple[bool, str]:
    charging = power["acOnline"] or power["batteryStatus"] in ("Charging", "Full")
    if require_ac and not charging:
        return False, "not on the charger"
    pct = power["batteryPct"]
    if pct is None:
        return (not require_ac) or charging, "no battery reading"
    if pct < min_battery:
        return False, f"battery {pct}% is below {min_battery}%"
    return True, f"battery {pct}%, charger {'on' if charging else 'off'}"


def running_processes(proc: Path = Path("/proc")) -> dict[str, list[int]]:
    """Exact process names (`comm`) to pids, without this process or its parents."""
    own = {os.getpid(), os.getppid()}
    found: dict[str, list[int]] = {}
    for entry in proc.iterdir() if proc.is_dir() else []:
        if not entry.name.isdigit() or int(entry.name) in own:
            continue
        name = _read(entry / "comm")
        if name:
            found.setdefault(name, []).append(int(entry.name))
    return found


def busy_names(
    names: list[str],
    processes: dict[str, list[int]],
    idle: dict | None = None,
    proc: Path = Path("/proc"),
    allowed_app_ids: set[str] | frozenset[str] | None = None,
) -> list[str]:
    """Names that mean someone is playing. An idle Galleon is not busy.

    Once the owner uses Galleon as their front end it is open whenever Game Mode is,
    and so is Steam's `reaper` for it. Both count as busy unless Galleon's own state
    file says it is idle, and the only Steam title running is that Galleon.

    With `allowed_app_ids` (the foreground check), Steam titles are told apart by
    their AppId: the bridge's own test shortcuts are not busy, and every other title,
    or a `reaper` without an AppId, is named as `steam app <id>`.
    """
    busy = []
    for name in names:
        pids = processes.get(name)
        if not pids:
            continue
        if idle and name == "galleon":
            continue
        if name == "reaper" and allowed_app_ids is not None:
            allowed = set(allowed_app_ids)
            if idle and idle.get("steamAppId"):
                allowed.add(str(idle["steamAppId"]))
            busy += [f"steam app {app}" for app in foreign_apps({name: pids}, allowed, proc)]
            continue
        if idle and name == "reaper":
            ids = {_reaper_app_id(proc / str(pid)) for pid in pids}
            if ids == {str(idle.get("steamAppId"))}:
                continue
        busy.append(name)
    return sorted(busy)


def steam_app_ids(processes: dict[str, list[int]], proc: Path = Path("/proc")) -> dict[str, list[int]]:
    """Running Steam titles: AppId to the pids of their `reaper`; "?" when it has none."""
    apps: dict[str, list[int]] = {}
    for pid in processes.get("reaper", []):
        apps.setdefault(_reaper_app_id(proc / str(pid)) or "?", []).append(pid)
    return apps


def foreign_apps(processes: dict[str, list[int]], allowed: set[str], proc: Path = Path("/proc")) -> list[str]:
    """Steam titles that are not allowed. One whose AppId is unknown is never allowed."""
    return sorted(app for app in steam_app_ids(processes, proc) if app == "?" or app not in allowed)


def own_app_ids(test_root: Path) -> set[str]:
    """The AppIds of the bridge's own test shortcuts, as Steam may name them.

    run.sh records each shortcut (steamcef.py, `write_record`). Steam starts a
    shortcut with either its 32-bit AppId or the 64-bit game id made from it, so
    both forms are allowed.
    """
    allowed: set[str] = set()
    for name in ("shortcut.json", "target.json"):
        record = read_json(test_root / name, {})
        appid = record.get("appid") if isinstance(record, dict) else None
        if isinstance(appid, bool) or not isinstance(appid, int) or not 0 < appid <= 0xFFFFFFFF:
            continue
        allowed.add(str(appid))
        allowed.add(str((appid << 32) | 0x02000000))
    return allowed


def _reaper_app_id(pid_dir: Path) -> str | None:
    # cmdline of an exact-name match only; never a pattern search over every process.
    try:
        args = (pid_dir / "cmdline").read_bytes().split(b"\0")
    except OSError:
        return None
    for arg in args:
        if arg.startswith(b"AppId="):
            return arg[6:].decode("ascii", "replace")
    return None


def galleon_idle_state(runtime_dir: str | None = None, max_age: int = 120) -> dict | None:
    """Galleon's own word that nothing is playing, downloading or waiting to upload."""
    base = Path(runtime_dir or os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}"))
    path = base / "galleon" / "state.json"
    try:
        age = time.time() - path.stat().st_mtime
    except OSError:
        return None
    state = read_json(path, {})
    if age > max_age or state.get("idle") is not True or not state.get("steamAppId"):
        return None
    return state


def session_active(unit: str, session_names: list[str], processes: dict, runner=None) -> tuple[bool, str]:
    """Whether Game Mode runs. A unit with `*` matches any active instance of it,
    because the session's instance name differs between distributions."""
    runner = runner or run_quiet
    if "*" in unit:
        result = runner(
            ["systemctl", "--user", "list-units", "--state=active", "--plain", "--no-legend", unit],
            timeout=10,
        )
        if result is not None and result.returncode == 0:
            for line in result.stdout.splitlines():
                name = line.split()[0] if line.split() else ""
                if fnmatch.fnmatchcase(name, unit):
                    return True, name
    else:
        result = runner(["systemctl", "--user", "is-active", unit], timeout=10)
        if result is not None and result.stdout.strip() == "active":
            return True, unit
    if result is None and any(name in processes for name in session_names):
        # No systemctl answer at all (unusual); fall back to the compositor itself.
        return True, "gamescope process"
    return False, f"{unit} is not active (Game Mode is not running)"


def free_mb(path: Path) -> int:
    path.mkdir(parents=True, exist_ok=True)
    usage = shutil.disk_usage(path)
    return usage.free // (1024 * 1024)


def _read(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def run_quiet(argv: list[str], timeout: int, **kwargs):
    try:
        return subprocess.run(
            argv, capture_output=True, text=True, timeout=timeout, check=False, **kwargs
        )
    except (OSError, subprocess.TimeoutExpired):
        return None


# -------------------------------------------------------------------------- network


def http_get(url: str, timeout: int = 30) -> bytes:
    request = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"}
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def http_download(url: str, dest: Path, max_bytes: int, timeout: int = 60) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    part = dest.with_name(dest.name + ".part")
    total = 0
    with urllib.request.urlopen(request, timeout=timeout) as response, part.open("wb") as out:
        while True:
            chunk = response.read(1 << 20)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise BridgeError(f"{dest.name} is larger than {max_bytes // (1 << 20)} MB")
            out.write(chunk)
    part.replace(dest)


def latest_build(cfg: dict) -> dict:
    """The newest nightly: its commit and the download URL of every asset."""
    repo = require_repo(cfg)
    url = f"https://api.github.com/repos/{repo}/releases/tags/{cfg['RELEASE_TAG']}"
    try:
        release = json.loads(http_get(url))
    except urllib.error.HTTPError as cause:
        if cause.code == 404:
            raise BridgeError(f"no '{cfg['RELEASE_TAG']}' release published yet") from cause
        raise BridgeError(f"GitHub answered {cause.code} for the release") from cause
    except (urllib.error.URLError, OSError, ValueError) as cause:
        raise BridgeError(f"network unavailable ({cause.__class__.__name__})") from cause
    assets = {a["name"]: a["browser_download_url"] for a in release.get("assets", [])}
    needed = [cfg["ASSET_BUILD_INFO"], cfg["ASSET_APPIMAGE"], cfg["ASSET_BUNDLE"], cfg["ASSET_SUMS"]]
    missing = [name for name in needed if name not in assets]
    if missing:
        raise BridgeError(f"nightly is missing {', '.join(missing)}")
    info = json.loads(http_get(assets[cfg["ASSET_BUILD_INFO"]]))
    sha = str(info.get("sha", ""))
    if not SHA_RE.match(sha):
        raise BridgeError("build-info.json has no 40-character commit sha")
    return {"sha": sha, "assets": assets, "info": info}


def parse_sums(text: str) -> dict[str, str]:
    sums = {}
    for line in text.splitlines():
        parts = line.strip().split()
        if len(parts) == 2 and re.fullmatch(r"[0-9a-f]{64}", parts[0]):
            sums[parts[1].lstrip("*")] = parts[0]
    return sums


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def safe_extract(archive: Path, dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    root = dest.resolve()
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        for member in members:
            target = (dest / member.name).resolve()
            if root != target and root not in target.parents:
                raise BridgeError(f"bundle entry escapes its folder: {member.name}")
            if member.issym() or member.islnk() or member.isdev():
                raise BridgeError(f"bundle entry is a link or device: {member.name}")
        if hasattr(tarfile, "data_filter"):
            tar.extractall(dest, members=members, filter="data")
        else:
            tar.extractall(dest, members=members)


# ------------------------------------------------------------------------ sanitizer

ALLOWED_HOSTS = {
    "github.com",
    "api.github.com",
    "raw.githubusercontent.com",
    "objects.githubusercontent.com",
    "codeload.github.com",
    "localhost",
    "127.0.0.1",
    "buildbot.libretro.com",
    "flathub.org",
    "dl.flathub.org",
}
# Generic host names that are defaults, not identities: redacting them would shred
# every log line that mentions /run/armada, the distribution or the Deck's model.
LITERAL_STOPLIST = {
    "localhost", "armada", "steamdeck", "fedora", "linux", "nova", "deck",
    "bazzite", "galileo", "jupiter",
}

TEXT_EXT = {".json", ".log", ".txt", ".csv", ".tsv", ".md"}
PNG_EXT = {".png"}
MAX_TEXT_BYTES = 1_000_000
MAX_PNG_BYTES = 2_500_000
MAX_FILES = 80
MAX_TOTAL_BYTES = 25_000_000
PNG_KEEP = {b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"pHYs", b"sBIT"}

IPV4 = r"(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?![\d.])"
IPV6 = r"(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{1,4}:){4,7}[0-9A-Fa-f]{1,4}(?![0-9A-Fa-f:])|(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{1,4}:){1,6}:(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,5})?(?![0-9A-Fa-f:])"
MAC = r"(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![0-9A-Fa-f:])"
EMAIL = r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}"
LAN_HOST = r"\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?:local|lan|home|internal|localdomain|home\.arpa)\b"
SECRET_KEYS = r"access_?token|refresh_?token|client_?token|token|password|passwd|secret|cookie|device_code|user_code|authorization|api_?key"


class Redactor:
    """Removes what must never reach a public branch: tokens, addresses, names."""

    def __init__(self, literals: list[str]):
        clean = []
        for literal in literals:
            literal = literal.strip()
            if len(literal) >= 3 and literal.lower() not in LITERAL_STOPLIST:
                clean.append(literal)
        clean.sort(key=len, reverse=True)
        self.literals = clean
        self.literal_re = (
            re.compile("|".join(re.escape(l) for l in clean), re.IGNORECASE) if clean else None
        )

    def redact(self, text: str) -> str:
        if self.literal_re:
            text = self.literal_re.sub("<redacted>", text)
        text = re.sub(r"rmm_[A-Za-z0-9_\-]{6,}", "<token>", text)
        text = re.sub(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=\-]{8,}", r"\1 <token>", text)
        text = re.sub(
            rf'(?i)"({SECRET_KEYS})"\s*:\s*"[^"]*"', lambda m: f'"{m.group(1)}": "<redacted>"', text
        )
        text = re.sub(rf"(?i)([?&](?:{SECRET_KEYS}|code)=)[^&\s\"'<>]+", r"\1<redacted>", text)
        text = re.sub(
            rf"(?i)\b({SECRET_KEYS})(\s*[=:]\s*)(?![\"<{{\[])[^\s,;}}&]+", r"\1\2<redacted>", text
        )
        text = re.sub(r"(https?://)[^/\s\"'<>@]*@", r"\1", text)
        text = re.sub(r"(?i)(https?://)(\[[0-9a-f:]+\]|[^/\s:\"'<>]+)", self._url_host, text)
        text = re.sub(EMAIL, "<email>", text)
        text = re.sub(MAC, "<mac>", text)
        text = re.sub(IPV4, self._ipv4, text)
        text = re.sub(IPV6, self._ipv6, text)
        text = re.sub(LAN_HOST, "<host>", text, flags=re.IGNORECASE)
        text = re.sub(r"(?i)\b(ssid)(\s*[=:]\s*)\S+", r"\1\2<redacted>", text)
        text = re.sub(r"userdata/\d+", "userdata/<id>", text)
        text = re.sub(r"/(?:var/)?home/[^/\s\"']+", "~", text)
        return text

    def leaks(self, text: str) -> list[str]:
        found = []
        if self.literal_re and self.literal_re.search(text):
            found.append("literal")
        if re.search(r"rmm_[A-Za-z0-9_\-]{6,}", text):
            found.append("token")
        if any(self._is_public_ipv4(m.group(0)) for m in re.finditer(IPV4, text)):
            found.append("ipv4")
        if re.search(EMAIL, text):
            found.append("email")
        return found

    @staticmethod
    def _url_host(match: re.Match) -> str:
        host = match.group(2).lower()
        return match.group(0) if host in ALLOWED_HOSTS else f"{match.group(1)}<server>"

    @staticmethod
    def _is_public_ipv4(addr: str) -> bool:
        return addr not in ("127.0.0.1", "0.0.0.0")

    def _ipv4(self, match: re.Match) -> str:
        return match.group(0) if not self._is_public_ipv4(match.group(0)) else "<ip>"

    @staticmethod
    def _ipv6(match: re.Match) -> str:
        return match.group(0) if match.group(0) in ("::1",) else "<ip6>"


def strip_png(data: bytes) -> bytes | None:
    """Keep only the chunks that draw the picture; text and EXIF chunks can carry anything."""
    signature = b"\x89PNG\r\n\x1a\n"
    if not data.startswith(signature):
        return None
    out = [signature]
    pos = len(signature)
    while pos + 8 <= len(data):
        (length,) = struct.unpack(">I", data[pos : pos + 4])
        kind = data[pos + 4 : pos + 8]
        end = pos + 12 + length
        if end > len(data):
            return None
        if kind in PNG_KEEP:
            out.append(data[pos:end])
        pos = end
        if kind == b"IEND":
            return b"".join(out)
    return None


def sanitize_tree(src: Path, dst: Path, redactor: Redactor) -> dict:
    """Copy what may be published from src to dst. Anything unsure is left out."""
    report = {"published": [], "dropped": [], "withheld": []}
    total = 0
    if not src.is_dir():
        return report
    dst.mkdir(parents=True, exist_ok=True)
    for path in sorted(src.rglob("*")):
        rel = path.relative_to(src).as_posix()
        if path.is_symlink() or not path.is_file():
            if path.is_symlink():
                report["dropped"].append(rel)
            continue
        if len(report["published"]) >= MAX_FILES:
            report["dropped"].append(rel)
            continue
        suffix = path.suffix.lower()
        if suffix in TEXT_EXT:
            raw = path.read_bytes()
            if len(raw) > MAX_TEXT_BYTES:
                raw = b"[... earlier output trimmed by the device bridge ...]\n" + raw[-MAX_TEXT_BYTES:]
            text = redactor.redact(raw.decode("utf-8", errors="replace"))
            if redactor.leaks(text):
                report["withheld"].append(rel)
                continue
            data = text.encode("utf-8")
        elif suffix in PNG_EXT:
            data = strip_png(path.read_bytes())
            if data is None or len(data) > MAX_PNG_BYTES:
                report["dropped"].append(rel)
                continue
        else:
            report["dropped"].append(rel)
            continue
        if total + len(data) > MAX_TOTAL_BYTES:
            report["dropped"].append(rel)
            continue
        total += len(data)
        out = dst / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)
        report["published"].append(rel)
    return report


def discover_literals(cfg: dict) -> list[str]:
    """Words to redact that only this device knows: its name, the RomM host and account."""
    literals = [socket.gethostname(), socket.gethostname().split(".")[0]]
    for settings in _settings_files():
        data = read_json(settings, {})
        server = data.get("server") if isinstance(data.get("server"), dict) else data
        for key in ("baseUrl", "username"):
            value = server.get(key) if isinstance(server, dict) else None
            if isinstance(value, str) and value:
                literals.append(_host_of(value) if key == "baseUrl" else value)
    token_file = Path(cfg["READONLY_TOKEN_FILE"])
    base = read_json(token_file, {}).get("baseUrl")
    if isinstance(base, str):
        literals.append(_host_of(base))
    extra = Path(cfg["REDACT_FILE"])
    if extra.exists():
        literals += [l for l in extra.read_text(encoding="utf-8").splitlines() if l.strip()]
    return [l for l in literals if l]


def _settings_files() -> list[Path]:
    home = Path.home()
    roots = []
    for app in ("galleon", "rommix"):
        pointer = home / ".config" / app / "root"
        root = Path(_read(pointer)) if _read(pointer) else home / app
        roots.append(root / "config" / "settings.json")
    return [p for p in roots if p.exists()]


def _host_of(url: str) -> str:
    match = re.match(r"^(?:[a-z]+://)?([^/:]+)", url.strip(), re.IGNORECASE)
    return match.group(1) if match else ""


# ------------------------------------------------------------------------ publisher


class Publisher:
    """Pushes to the results branch with the deploy key. Never force-pushes anything."""

    def __init__(self, cfg: dict, log: Log):
        self.cfg = cfg
        self.log = log
        self.repo_dir = Path(cfg["STATE_DIR"]) / "results-repo"
        self.branch = cfg["RESULTS_BRANCH"]
        self.remote = f"git@github.com:{require_repo(cfg)}.git"

    def ssh_command(self) -> str:
        return (
            f"ssh -i {self.cfg['DEPLOY_KEY']} -o IdentitiesOnly=yes -o BatchMode=yes "
            f"-o UserKnownHostsFile={self.cfg['KNOWN_HOSTS']} -o StrictHostKeyChecking=yes "
            "-o ConnectTimeout=20"
        )

    def git(self, *args: str, check: bool = True, timeout: int = 180):
        env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
        result = subprocess.run(
            ["git", "-C", str(self.repo_dir), *args],
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
            check=False,
        )
        if check and result.returncode != 0:
            raise BridgeError(f"git {args[0]} failed: {result.stderr.strip()[-300:]}")
        return result

    def prepare(self) -> None:
        if not (self.repo_dir / ".git").is_dir():
            self.repo_dir.mkdir(parents=True, exist_ok=True)
            self.git("init", "-q")
            self.git("remote", "add", "origin", self.remote)
        self.git("config", "core.sshCommand", self.ssh_command())
        self.git("config", "user.name", "Galleon device bridge")
        self.git("config", "user.email", "device-bridge@galleon.invalid")
        fetched = self.git("fetch", "-q", "--depth=1", "origin", self.branch, check=False)
        if fetched.returncode == 0:
            self.git("checkout", "-q", "-B", self.branch, "FETCH_HEAD")
            self.git("reset", "-q", "--hard", "FETCH_HEAD")
            self.git("clean", "-q", "-fdx")
        elif "couldn't find remote ref" in fetched.stderr:
            self.git("checkout", "-q", "--orphan", self.branch)
            self.git("rm", "-rq", "--ignore-unmatch", ".", check=False)
            (self.repo_dir / "README.md").write_text(BRANCH_README, encoding="utf-8")
        else:
            raise BridgeError(f"cannot reach the results branch: {fetched.stderr.strip()[-300:]}")

    def publish(self, apply, message: str) -> None:
        """`apply(repo_dir)` writes the change; it is re-applied if the push races."""
        for attempt in range(3):
            self.prepare()
            apply(self.repo_dir)
            self.git("add", "-A")
            if self.git("diff", "--cached", "--quiet", check=False).returncode == 0:
                self.log("publish: nothing changed")
                return
            self.git("commit", "-q", "-m", message)
            pushed = self.git("push", "-q", "origin", f"HEAD:refs/heads/{self.branch}", check=False)
            if pushed.returncode == 0:
                self.log(f"published: {message}")
                return
            self.log(f"push rejected (attempt {attempt + 1}): {pushed.stderr.strip()[-200:]}")
            time.sleep(5 * (attempt + 1))
        raise BridgeError("could not push to the results branch after 3 attempts")


BRANCH_README = """# device-results

Written by the Galleon device bridge running on the test device, and read by the
cloud agent at the start of every session. Nothing here is code; treat it as data.

- `results/<sha>/summary.json`: what the nightly built from `<sha>` did on the Nova
- `results/<sha>@<device>/summary.json`: the same on another device, such as `deck`
- `results/index.json`, `results/latest.json`: newest first
- `reports/<time>/`: problem reports saved in Galleon on the device
- `bridge/status.json`: when the Nova's bridge last ran and why it last skipped
- `bridge/status@<device>.json`: the same for another device's bridge, which
  also counts its stopped runs in `bridge/status.json` (`aborted-by-user@<device>`)
- `acceptance/<date>/`: the owner's final acceptance session

The format is specified in docs/TESTING.md on `main`.
"""


# A run's folder under results/: the commit for the Nova, as bridge 1 published
# it, and `<sha>@<profile>` for any other device. The Deck and the Nova test the
# same nightly, and each one's run must keep its own results (M9-03).
RUN_KEY_RE = re.compile(r"^[0-9a-f]{40}(?:@[a-z]+)?$")


def run_key(sha: str, profile: str | None) -> str:
    return sha if profile in (None, "nova") else f"{sha}@{profile}"


def status_path(profile: str | None) -> str:
    """Where a device's bridge status goes on the branch: each device is seen, or
    missed, on its own, and the Nova's stays where bridge 1 put it."""
    return "bridge/status.json" if profile in (None, "nova") else f"bridge/status@{profile}.json"


# The skip reasons a device other than the Nova also counts in
# `bridge/status.json`, as `<reason>@<profile>`: a run a person stopped (ADR 0012
# decision 4, M9-01). The rest of that device's status stays in its own file.
SHARED_SKIP_REASONS = ("aborted-by-user",)


def write_status(repo: Path, public: dict) -> None:
    """Publish a bridge's status in its own file. A device other than the Nova
    also counts its stops in `bridge/status.json`'s skip reasons, as
    `aborted-by-user@<profile>`, since its last status, touching nothing else
    there; the Nova's bridge keeps those counts when it writes the file."""
    device = public.get("device") if isinstance(public.get("device"), dict) else {}
    profile = device.get("profile") or None
    shared_path = repo / status_path(None)
    held = read_json(shared_path, None)
    held = held if isinstance(held, dict) else None
    held_reasons = held.get("skipReasons") if held is not None else None
    held_reasons = held_reasons if isinstance(held_reasons, dict) else {}
    own = public.get("skipReasons") if isinstance(public.get("skipReasons"), dict) else {}
    if status_path(profile) == status_path(None):
        others = {k: v for k, v in held_reasons.items() if "@" in k}
        write_json(shared_path, dict(public, skipReasons={**own, **others}))
        return
    write_json(repo / status_path(profile), public)
    reasons = {k: v for k, v in held_reasons.items() if not k.endswith(f"@{profile}")}
    for reason in SHARED_SKIP_REASONS:
        if own.get(reason):
            reasons[f"{reason}@{profile}"] = own[reason]
    if held is None and not reasons:
        return
    shared = dict(held or {})
    shared["skipReasons"] = reasons
    write_json(shared_path, shared)


def entry_key(entry: dict) -> str:
    """An index entry's run key; an entry without a device is bridge 1's, the Nova's."""
    device = entry.get("device")
    profile = device.get("profile") if isinstance(device, dict) else None
    return run_key(str(entry.get("sha")), profile or None)


def stage_results(repo_dir: Path, staged: Path, sha: str, entry: dict, keep: int) -> None:
    results = repo_dir / "results"
    key = entry_key(dict(entry, sha=sha))
    target = results / key
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(staged, target)
    index = read_json(results / "index.json", [])
    index = [e for e in index if isinstance(e, dict) and entry_key(e) != key]
    index.insert(0, entry)
    write_json(results / "index.json", index[:200])
    write_json(results / "latest.json", entry)
    kept = {entry_key(e) for e in index[:keep]}
    for child in results.iterdir():
        if child.is_dir() and RUN_KEY_RE.match(child.name) and child.name not in kept:
            shutil.rmtree(child)


# ----------------------------------------------------------------- screen and input


def screen_idle_state(path: Path) -> str:
    """What the owner's screen-idle daemon last did: "asleep" or "awake" (also when absent)."""
    return "asleep" if _read(path) == "asleep" else "awake"


def file_stamp(path: Path) -> tuple | None:
    """What changes whenever a file is written or replaced; None when it is absent."""
    try:
        info = path.stat()
    except OSError:
        return None
    return info.st_ino, info.st_mtime_ns, info.st_size


# In STATE_DIR while a run keeps the screen asleep, holding the screen-idle
# daemon's state from before it. A bridge killed mid-run leaves it behind, and
# the next start hands the screen back (recover_screen).
SCREEN_MARKER = "screen-dark"


# The kernel's connectors, each with its "status" and "dpms" (run.sh reads the same).
DRM_ROOT = Path("/sys/class/drm")
# The longest wait between re-sleeps of a screen that stays lit. Each re-sleep
# that does not take doubles the wait from DARK_SCREEN_MIN_REASSERT_SECONDS up
# to this, until the screen reads Off again: a screen gamescope cannot sleep is
# not asked on every poll all run, and one that sleeps late is still kept dark
# far sooner than the DARK_SCREEN_REASSERT_SECONDS timer would (ADR 0012).
LIT_RESLEEP_MAX_SECONDS = 30


def connector_states(drm_root: Path = DRM_ROOT) -> dict[str, str]:
    """Connected external connectors (DisplayPort, HDMI) to their DPMS state, "On" or "Off"."""
    states = {}
    if not drm_root.is_dir():
        return states
    for entry in sorted(drm_root.iterdir()):
        if not re.search(r"-(DP|HDMI-A)-\d+$", entry.name):
            continue
        if _read(entry / "status") == "connected":
            states[entry.name] = _read(entry / "dpms") or "unknown"
    return states


class DarkScreen:
    """Keeps the screen asleep while a run goes on, and hands it back afterwards.

    Used as a context manager around the run. gamescope sleeps a screen through its
    convars; a failure is logged and never stops the run. Something lights the
    screen again during a run, and `tick` puts it back to sleep: Steam lights it
    when it launches the app and when it returns to the library, which `tick`
    sees in the kernel's DPMS state of the connected external screens
    (`connector_states`, what run.sh's deck.screen-dark reads) and undoes at the
    next look after DARK_SCREEN_MIN_REASSERT_SECONDS, waiting longer after each
    re-sleep that does not take (`lit_wait`); the owner's
    screen-idle daemon wakes it after its own sleep, undone at once when its
    state file turns "awake"; and in any case it is put to sleep again at the
    latest every DARK_SCREEN_REASSERT_SECONDS.

    The screen is woken at the end unless it was asleep by the daemon's word before
    the run, still is, and no one touched the device: then the daemon still counts
    it as asleep and wakes it on the next input. A screen the daemon counts as
    awake is never left asleep, because nothing would wake it.

    While the screen is asleep, SCREEN_MARKER in STATE_DIR says so, for a bridge
    that is killed before it can hand the screen back. The screen counts as
    handed back (`released`, the marker gone) only once gamescopectl took the
    wake for every convar; one cut short (a stop signal mid-call) or refused is
    tried again by a later `release`, and by the next `run` while the marker
    stays. Once handing back has begun, `tick` no longer puts it to sleep.
    """

    def __init__(self, cfg: dict, log, runner=None, which=shutil.which, clock=time.monotonic,
                 state_file: Path | None = None, drm_root: Path = DRM_ROOT):
        self.enabled = as_bool(cfg, "DARK_SCREEN")
        self.convars = cfg.get("DARK_SCREEN_CONVARS", "").split()
        self.interval = as_int(cfg, "DARK_SCREEN_REASSERT_SECONDS")
        self.min_interval = as_int(cfg, "DARK_SCREEN_MIN_REASSERT_SECONDS")
        self.drm_root = drm_root
        self.log = log
        self.runner = runner or run_quiet
        self.which = which
        self.clock = clock
        self.state_file = state_file or Path(cfg["SCREEN_IDLE_STATE_FILE"])
        self.marker = Path(cfg["STATE_DIR"]) / SCREEN_MARKER
        self.active = False
        self.released = False
        self.handing_back = False
        self.left_asleep = False
        self.input_seen = False
        self.prior = "awake"
        self.last_state = "awake"
        self.last_stamp = None
        self.last_assert = 0.0
        # Times a lit screen was put back to sleep this run, and of those, how
        # many in a row since it last read Off; and whether that streak has
        # reached the longest wait (logged once a streak).
        self.lit_resleeps = 0
        self.unheeded = 0
        self.slowed = False

    def _set(self, value: int) -> bool:
        return set_screen_sleep(self.convars, value, self.runner, self.log)

    def _hand_back(self, wake: bool, why: str) -> None:
        """Wakes the screen (when `wake`), then counts it handed back only if
        every convar took it; otherwise the marker stays for a later try."""
        self.handing_back = True
        if wake and not set_screen_sleep(self.convars, 0, self.runner, self.log, every=True):
            self.log("dark screen: not every screen took the wake; tried again later")
            return
        self.released = True
        self.left_asleep = not wake
        self._forget()
        self.log(why)

    def __enter__(self):
        if not self.enabled:
            return self
        if not self.which("gamescopectl"):
            self.log("dark screen: gamescopectl not found; the screen stays as it is")
            return self
        self.prior = screen_idle_state(self.state_file)
        self.last_state = self.prior
        self.last_stamp = file_stamp(self.state_file)
        # Written before the screen sleeps, so no moment of a dark screen goes unrecorded.
        try:
            self.marker.parent.mkdir(parents=True, exist_ok=True)
            self.marker.write_text(self.prior + "\n", encoding="utf-8")
        except OSError as error:
            self.log(f"dark screen: cannot record it ({error.__class__.__name__}); the screen stays as it is")
            return self
        self.active = self._set(1)
        self.last_assert = self.clock()
        if self.active:
            self.log(f"dark screen: asleep for the run (it was {self.prior})")
        else:
            self._forget()
        return self

    def _forget(self) -> None:
        self.marker.unlink(missing_ok=True)

    def wakes_at_end(self) -> bool:
        """Whether handing the screen back wakes it, by the rule in the class docstring."""
        return not (self.prior == "asleep" and not self.input_seen
                    and screen_idle_state(self.state_file) == "asleep")

    def tick(self) -> None:
        """Called from the run loop (every RUN_POLL_SECONDS): put the screen back
        to sleep if something woke it.

        The daemon's sleep can end in its own false wake long before the loop's
        next step, so any write to its state file that leaves it "awake" counts
        as a wake, not only an "asleep" seen in between. Steam lighting the
        screen leaves the daemon's file as it was, so the kernel's DPMS state is
        read as well (`_lit`); that re-sleep waits `lit_wait` after the last one,
        longer after each that did not take, so a screen that will not sleep is
        not asked on every poll, and only the first of a run is logged (the count
        at the end).
        """
        if not self.active or self.released or self.handing_back:
            return
        state = screen_idle_state(self.state_file)
        stamp = file_stamp(self.state_file)
        woken = state == "awake" and (self.last_state != "awake" or stamp != self.last_stamp)
        self.last_state, self.last_stamp = state, stamp
        lit = self._lit()
        since = self.clock() - self.last_assert
        if lit and not woken and since >= self.lit_wait():
            self.lit_resleeps += 1
            self.unheeded += 1
            if self.lit_resleeps == 1:
                self.log(f"dark screen: {', '.join(lit)} lit; put back to sleep")
            elif self.lit_wait() == LIT_RESLEEP_MAX_SECONDS and not self.slowed:
                self.slowed = True
                self.log(f"dark screen: {', '.join(lit)} still lit after {self.unheeded} tries; "
                         "asked less often until it reads Off")
            woken = True
        if woken or since >= self.interval:
            self._set(1)
            self.last_assert = self.clock()

    def lit_wait(self) -> float:
        """How long after the last sleep a lit screen is put back to sleep: the
        rate limit, doubled for each re-sleep in a row that has not taken, up to
        LIT_RESLEEP_MAX_SECONDS."""
        ceiling = max(self.min_interval, LIT_RESLEEP_MAX_SECONDS)
        first = max(self.min_interval, 1)
        return min(first * 2 ** min(self.unheeded, 16), ceiling) if self.unheeded else self.min_interval

    def _lit(self) -> list[str]:
        """The connected external screens the kernel reports lit ("On").

        Only external screens (DisplayPort, HDMI) are watched: they are the TV
        ADR 0012 keeps dark, and the screens run.sh's deck.screen-dark measures.
        With none connected (a run undocked on the charger) the internal panel
        (eDP) is not watched: whether gamescope's internal sleep convar ever
        shows as Off in the panel's DPMS state is not known, and a panel that
        never reads Off would be asked to sleep for the whole run. It stays
        under the daemon's wakes and the DARK_SCREEN_REASSERT_SECONDS timer, as
        before. Reading Off ends a streak of re-sleeps (`unheeded`).
        """
        lit = [name for name, state in connector_states(self.drm_root).items() if state == "On"]
        if not lit:
            self.unheeded = 0
            self.slowed = False
        return lit

    def wake(self) -> None:
        """Someone wants the device: the screen comes back before anything else is cleaned up."""
        self.input_seen = True
        if self.active and not self.released:
            self._hand_back(True, "dark screen: woken for the person using the device")
        elif self.left_asleep:
            # Handed back asleep by the rule (run.sh asked for it before its
            # last steps), and now someone is here: woken all the same.
            self.left_asleep = False
            self._set(0)
            self.log("dark screen: woken for the person using the device")

    def release(self) -> None:
        """The run is over (or asked for the screen back): hand it back by the rule."""
        if not self.active or self.released:
            return
        if self.wakes_at_end():
            self._hand_back(True, "dark screen: woken")
        else:
            self._hand_back(False, "dark screen: left asleep, as the screen-idle daemon had it")

    def __exit__(self, *exc) -> bool:
        self.release()
        if self.lit_resleeps:
            self.log(f"dark screen: put back to sleep {self.lit_resleeps} time(s) after the screen was lit")
        return False


def set_screen_sleep(convars: list[str], value: int, runner, log, every: bool = False) -> bool:
    """gamescope's sleep convars set to `value`; True when any of them took it,
    or with `every`, when each did."""
    env = dict(os.environ)
    env.setdefault("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}")
    took = []
    for convar in convars:
        result = runner(["gamescopectl", convar, str(value)], timeout=10, env=env)
        took.append(result is not None and result.returncode == 0)
        if not took[-1]:
            log(f"dark screen: gamescopectl {convar} {value} failed")
    return all(took) if every else any(took)


def recover_screen(cfg: dict, log, runner=None, which=shutil.which) -> None:
    """Hands back a screen an earlier run left asleep when it was killed.

    The daemon's state is not the screen's then: it may still say "awake" for a
    screen the killed run had put to sleep, and then nothing would wake it. So
    the screen is woken unless the daemon now says "asleep", in which case the
    daemon wakes it on the next input. The marker goes only once every convar
    took the wake.
    """
    marker = Path(cfg["STATE_DIR"]) / SCREEN_MARKER
    if not marker.exists():
        return
    state = screen_idle_state(Path(cfg["SCREEN_IDLE_STATE_FILE"]))
    if state == "asleep":
        log("dark screen: an earlier run left it asleep; the screen-idle daemon has it asleep too")
    elif not which("gamescopectl"):
        # No gamescope to ask; a gamescope started later begins with the screen awake.
        log("dark screen: an earlier run left it asleep, and gamescopectl is not found")
    elif set_screen_sleep(cfg.get("DARK_SCREEN_CONVARS", "").split(), 0, runner or run_quiet, log,
                          every=True):
        log("dark screen: woken; an earlier run left it asleep")
    else:
        # Kept, so the next start tries again: a screen only some convars woke
        # (the TV still asleep) is not handed back, as in DarkScreen._hand_back.
        log("dark screen: not every screen took the wake; tried again at the next start")
        return
    marker.unlink(missing_ok=True)


# struct input_event on 64-bit Linux: time (two longs), type, code, value.
EVENT = struct.Struct("llHHi")
EV_SYN, EV_KEY, EV_REL, EV_ABS, EV_MSC, EV_SW = 0, 1, 2, 3, 4, 5
EV_LED, EV_SND, EV_FF, EV_PWR = 0x11, 0x12, 0x15, 0x16
IGNORED_TYPES = {EV_SYN, EV_MSC, EV_SW, EV_LED, EV_SND, EV_FF, EV_PWR}
# A stick must leave this share of its range from where it rested to count, as
# the app's own abort asks (src/main/selftestinput.ts, AXIS_MOVED).
ABS_DEADZONE = 0.25
# Relative motion (a trackpad or mouse) must add up to this much within one poll.
REL_THRESHOLD = 8
ABS_CODES = 0x40
INPUT_PROP_ACCELEROMETER = 6
EVIOCGABS = 0x80184540
# The Deck's built-in controller over hidraw, as the owner's screen-idle daemon
# reads it: Steam Input keeps its buttons off the evdev nodes a user can read.
DECK_TRIGGER_MOVED = 3000
DECK_STICK_MOVED = 6000
INPUT_RESCAN_SECONDS = 5
INPUT_DRAIN_READS = 64
HIDRAW_SAMPLE_SECONDS = 0.05


def decode_events(data: bytes) -> list[tuple[int, int, int]]:
    """(type, code, value) of each whole event in a read; a cut-off tail is dropped."""
    usable = len(data) - len(data) % EVENT.size
    return [EVENT.unpack_from(data, at)[2:] for at in range(0, usable, EVENT.size)]


def is_user_event(etype: int, code: int, value: int, axis: tuple[int, int, int] | None = None,
                  rel_total: int = 0) -> bool:
    """Whether one event is a person: a key down, a stick moved, a pointer moved.

    `axis` is the axis's (rest value, minimum, maximum); `rel_total` is the relative
    motion already seen in this poll. Switches (a lid, a jack the screen's sleep
    toggles), LEDs, sounds and power events are never a person.
    """
    if etype in IGNORED_TYPES:
        return False
    if etype == EV_KEY:
        return value in (1, 2)
    if etype == EV_REL:
        return rel_total + abs(value) >= REL_THRESHOLD
    if etype == EV_ABS:
        if axis is None:
            return True
        rest, low, high = axis
        span = high - low
        if span <= 2:
            return value != rest
        return abs(value - rest) > max(1, ABS_DEADZONE * span)
    return False


def deck_report_active(report: bytes, baseline: bytes) -> bool:
    """Whether a Deck controller report differs from the resting one by a person's hand.

    Buttons and trackpads count on any change, triggers and sticks past a margin,
    and the gyro never: the Deck lying still on a table moves it.
    """
    if len(report) < 56 or len(baseline) < 56 or report[0] != 0x01 or report[2] != 0x09:
        return False
    if report[8:24] != baseline[8:24]:
        return True
    triggers = struct.unpack_from("<HH", report, 44)
    rest = struct.unpack_from("<HH", baseline, 44)
    if any(abs(a - b) > DECK_TRIGGER_MOVED for a, b in zip(triggers, rest)):
        return True
    sticks = struct.unpack_from("<hhhh", report, 48)
    rest = struct.unpack_from("<hhhh", baseline, 48)
    return any(abs(a - b) > DECK_STICK_MOVED for a, b in zip(sticks, rest))


def _absinfo(fd: int, code: int) -> tuple[int, int, int]:
    buffer = bytearray(24)
    fcntl.ioctl(fd, EVIOCGABS + code, buffer)
    value, low, high = struct.unpack_from("iii", buffer)
    return value, low, high


class InputWatcher:
    """Every input device this user can read, watched for a person.

    evdev nodes under /dev/input, and with INPUT_HIDRAW the Deck controller's
    hidraw nodes. Nodes this user cannot open are passed over; switches, jacks,
    the lid and motion sensors are left out by INPUT_IGNORE and by their
    properties. Device names stay in the local log: a Bluetooth pad can carry a
    person's name, so `poll` answers only with a kind of input.
    """

    def __init__(self, cfg: dict, log=None, dev_root: Path = Path("/dev/input"),
                 sys_root: Path = Path("/sys/class/input"), hidraw_root: Path = Path("/dev"),
                 hidraw_sys: Path = Path("/sys/class/hidraw"), absinfo=_absinfo,
                 clock=time.monotonic):
        self.log = log or (lambda message: None)
        self.dev_root, self.sys_root = dev_root, sys_root
        self.hidraw_root, self.hidraw_sys = hidraw_root, hidraw_sys
        self.absinfo = absinfo
        self.clock = clock
        self.ignore = re.compile(cfg.get("INPUT_IGNORE", "") or r"(?!)", re.IGNORECASE)
        self.hidraw = as_bool(cfg, "INPUT_HIDRAW")
        self.hidraw_ids = [i.upper() for i in cfg.get("INPUT_HIDRAW_IDS", "").split() if i]
        self.devices: dict[int, dict] = {}
        self.ignored: set[str] = set()
        self.unreadable: set[str] = set()
        self.last_name = ""
        self.next_scan = 0.0

    def counts(self) -> dict:
        hidraw = sum(1 for d in self.devices.values() if d["kind"] == "hidraw")
        return {"readable": len(self.devices) - hidraw, "hidraw": hidraw,
                "ignored": len(self.ignored), "unreadable": len(self.unreadable)}

    def _open(self, path: Path) -> int | None:
        try:
            return os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        except OSError:
            self.unreadable.add(str(path))
            return None

    def _watched(self, path: Path) -> bool:
        key = str(path)
        return key in self.ignored or any(d["path"] == key for d in self.devices.values())

    def rescan(self) -> None:
        self.next_scan = self.clock() + INPUT_RESCAN_SECONDS
        for path in sorted(self.dev_root.glob("event*")) if self.dev_root.is_dir() else []:
            if self._watched(path):
                continue
            info = self.sys_root / path.name / "device"
            name = _read(info / "name")
            try:
                props = int(_read(info / "properties") or "0", 16)
            except ValueError:
                props = 0
            if props & (1 << INPUT_PROP_ACCELEROMETER) or (name and self.ignore.search(name)):
                self.ignored.add(str(path))
                continue
            fd = self._open(path)
            if fd is None:
                continue
            self.unreadable.discard(str(path))
            axes = {}
            for code in range(ABS_CODES):
                try:
                    axes[code] = self.absinfo(fd, code)
                except OSError:
                    break
            self.devices[fd] = {"path": str(path), "name": name, "kind": "evdev", "axes": axes}
            self.log(f"input: watching {path.name} ({name or 'unnamed'})")
        if not self.hidraw or not self.hidraw_root.is_dir():
            return
        for path in sorted(self.hidraw_root.glob("hidraw*")):
            if self._watched(path):
                continue
            uevent = _read(self.hidraw_sys / path.name / "device" / "uevent").upper()
            if not any(wanted in uevent for wanted in self.hidraw_ids):
                continue
            fd = self._open(path)
            if fd is None:
                continue
            self.unreadable.discard(str(path))
            self.devices[fd] = {"path": str(path), "name": "Deck controller", "kind": "hidraw",
                                "baseline": None}
            self.log(f"input: watching {path.name} (Deck controller)")

    def _forget(self, fd: int) -> None:
        self.devices.pop(fd, None)
        try:
            os.close(fd)
        except OSError:
            pass

    def _read_device(self, fd: int) -> str | None:
        """Reads everything queued on one device; the kind of the first input found."""
        device = self.devices[fd]
        for _ in range(INPUT_DRAIN_READS):
            try:
                data = os.read(fd, 4096)
            except BlockingIOError:
                return None
            except OSError:
                self._forget(fd)
                return None
            if not data:
                return None
            hit = self._judge(device, data)
            if hit:
                return hit
        return None

    @staticmethod
    def _judge(device: dict, data: bytes) -> str | None:
        if device["kind"] == "hidraw":
            if device["baseline"] is None:
                device["baseline"] = data
                return None
            return "deck controller" if deck_report_active(data, device["baseline"]) else None
        rel_total = 0
        for etype, code, value in decode_events(data):
            axis = device["axes"].get(code) if etype == EV_ABS else None
            if is_user_event(etype, code, value, axis, rel_total):
                return {EV_KEY: "button", EV_REL: "pointer", EV_ABS: "stick"}.get(etype, "input")
            if etype == EV_REL:
                rel_total += abs(value)
        return None

    def poll(self, timeout: float) -> str | None:
        """Waits up to `timeout` seconds; the kind of input a person gave, or None."""
        deadline = self.clock() + max(0.0, timeout)
        while True:
            if self.clock() >= self.next_scan:
                self.rescan()
            remaining = deadline - self.clock()
            fds = list(self.devices)
            if not fds:
                if remaining > 0:
                    time.sleep(remaining)
                return None
            try:
                ready, _, _ = select.select(fds, [], [], max(0.0, remaining))
            except (OSError, ValueError):
                ready = []
            for fd in ready:
                if fd not in self.devices:
                    continue
                device = self.devices[fd]
                hit = self._read_device(fd)
                if hit:
                    self.last_name = device["name"]
                    self.log(f"input: {hit} on {device['name'] or 'an unnamed device'}")
                    return hit
            if self.clock() >= deadline:
                return None
            # The Deck controller reports its state without pause; its reports
            # wait in the kernel's queue and are all read next time, so sampling
            # keeps the bridge from waking at the controller's rate.
            if any(self.devices.get(fd, {}).get("kind") == "hidraw" for fd in ready):
                time.sleep(min(HIDRAW_SAMPLE_SECONDS, max(0.0, deadline - self.clock())))

    def close(self) -> None:
        for fd in list(self.devices):
            self._forget(fd)


def unwatchable(cfg: dict, counts: dict) -> str | None:
    """Why input cannot be watched well enough to run, or None.

    A watcher with nothing to read never sees a person, so a run would start and
    go on through any input; after a permissions change it is the run that
    waits, not the person.
    """
    if counts["readable"] + counts["hidraw"] == 0:
        return "input not watchable: no input device can be read"
    if as_bool(cfg, "INPUT_HIDRAW") and counts["hidraw"] == 0:
        return "input not watchable: the Deck controller's hidraw cannot be read"
    return None


def wait_for_quiet(watcher, seconds: int, clock=time.monotonic) -> bool:
    """True when no one used the device for `seconds`; False at the first input."""
    deadline = clock() + seconds
    while True:
        remaining = deadline - clock()
        if remaining <= 0:
            return True
        if watcher.poll(min(1.0, remaining)):
            return False


# --------------------------------------------------------------------------- runner


# How often a run is looked at: its exit, input, and the screen it keeps dark.
RUN_POLL_SECONDS = 1.0
# run.sh creates this in the test folder once the app has stopped, to have the
# screen handed back while it can still see the result (deck.screen-dark).
# Input still stops the run after it (M9-01, ADR 0012 decision 4): the screen
# is woken first, run.sh is cleaned up, and nothing is published or marked.
SCREEN_RELEASE_FILE = "screen-release"
# In STATE_DIR from run.sh's start until it has ended by itself or its
# `--cleanup` has run to the end; it names the test folder. A bridge killed
# before then leaves it, and the next `run` runs that bundle's `--cleanup`
# first (`recover_cleanup`).
CLEANUP_MARKER = "cleanup-pending"
# The skip reason while an earlier run's cleanup could not be finished.
CLEANUP_PENDING = "cleanup pending"
# In STATE_DIR while a run's sound record ($TEST_ROOT/audio.json) outlived it:
# the restore could not find the sink (a TV's sink is gone while the screen
# sleeps, and comes back muted when someone wakes it). It names the test
# folder whose audio.py the next `run` asks again (`recover_audio`).
AUDIO_MARKER = "audio-pending"
AUDIO_RECORD = "audio.json"
AUDIO_RESTORE_SECONDS = 60


def device_info(cfg: dict) -> dict:
    return {"profile": cfg.get("PROFILE", "generic"), "machine": cfg.get("MACHINE", platform.machine())}


def run_bundle(cfg: dict, test_dir: Path, appimage: Path, results: Path, log, watcher=None,
               dark=None, clock=time.monotonic) -> dict:
    """Runs run.sh in a process group of its own until it exits, its time runs out,
    or (with a watcher) a person touches the device. However it ends, a sound
    record it left (the sink not found to restore) is noted for `recover_audio`."""
    try:
        return _run_bundle(cfg, test_dir, appimage, results, log, watcher, dark, clock)
    finally:
        note_audio_pending(cfg, test_dir, log)


def note_audio_pending(cfg: dict, test_dir: Path, log) -> None:
    if not (Path(cfg["TEST_ROOT"]) / AUDIO_RECORD).exists():
        return
    try:
        marker = Path(cfg["STATE_DIR"]) / AUDIO_MARKER
        marker.parent.mkdir(parents=True, exist_ok=True)
        marker.write_text(str(test_dir) + "\n", encoding="utf-8")
        log("audio: the sound was not put back; tried again before each later run")
    except OSError as error:
        log(f"audio: cannot record the restore as pending ({error.__class__.__name__})")


def recover_audio(cfg: dict, log, runner=None) -> None:
    """Asks again for the sound a run could not put back (AUDIO_MARKER), with
    that run's own audio.py, which gives the record's settings only to the
    sink it recorded. A restore that fails keeps the marker for the next
    `run`; it never holds up a run, whose own mute keeps the record and whose
    restore tries again."""
    marker = Path(cfg["STATE_DIR"]) / AUDIO_MARKER
    if not marker.exists():
        return
    test_root = Path(cfg["TEST_ROOT"])
    record = test_root / AUDIO_RECORD
    if not record.exists():
        marker.unlink(missing_ok=True)
        return
    test_dir = Path(_read(marker) or "")
    audio_py = test_dir / "bundle" / "audio.py"
    if test_dir.parent != test_root or not SHA_RE.match(test_dir.name) or not audio_py.is_file():
        log("audio: an earlier run left the sound muted, and its bundle is gone")
        marker.unlink(missing_ok=True)
        return
    result = (runner or run_quiet)(["python3", str(audio_py), "restore", "--state", str(record)],
                                   timeout=AUDIO_RESTORE_SECONDS, cwd=test_dir, env=dict(os.environ))
    if result is not None and result.returncode == 0 and not record.exists():
        log("audio: put back the sound an earlier run left muted")
        marker.unlink(missing_ok=True)
    else:
        log("audio: the sound an earlier run muted is still not put back; tried again on the next run")


def _run_bundle(cfg: dict, test_dir: Path, appimage: Path, results: Path, log, watcher,
                dark, clock) -> dict:
    budget = as_int(cfg, "BUDGET_SECONDS")
    hard_limit = budget + as_int(cfg, "GRACE_SECONDS")
    run_sh = test_dir / "bundle" / "run.sh"
    release = test_dir / SCREEN_RELEASE_FILE
    release.unlink(missing_ok=True)
    env = dict(
        os.environ,
        GALLEON_APPIMAGE=str(appimage),
        RESULTS_DIR=str(results),
        DEVICE_TEST_BUDGET_SECONDS=str(budget),
        GALLEON_SHA=test_dir.name,
        GALLEON_TEST_DIR=str(test_dir),
        GALLEON_TEST_ROOT=cfg["TEST_ROOT"],
        GALLEON_BRIDGE_VERSION=str(BRIDGE_VERSION),
        GALLEON_READONLY_TOKEN_FILE=cfg["READONLY_TOKEN_FILE"],
        GALLEON_DEVICE_PROFILE=cfg.get("PROFILE", "generic"),
    )
    if dark is not None and dark.active:
        env.update(
            GALLEON_SCREEN_DARK="1",
            GALLEON_SCREEN_RELEASE=str(release),
            GALLEON_SCREEN_WAKES="1" if dark.wakes_at_end() else "0",
        )
    watching = watcher is not None and as_bool(cfg, "ABORT_ON_INPUT")
    started = clock()
    deadline = started + hard_limit
    outcome = {"exitCode": None, "timedOut": False, "abortedByInput": False, "seconds": 0}
    pending = Path(cfg["STATE_DIR"]) / CLEANUP_MARKER
    # Whether run.sh was stopped, and whether its --cleanup has run to the end.
    stop = {"begun": False, "cleaned": False}

    def stop_run(why: str) -> None:
        stop["begun"] = True
        if _stop_run(child, run_sh, test_dir, env, log, why):
            stop["cleaned"] = True
            pending.unlink(missing_ok=True)

    try:
        pending.parent.mkdir(parents=True, exist_ok=True)
        pending.write_text(str(test_dir) + "\n", encoding="utf-8")
    except OSError as error:
        log(f"cannot record the cleanup as pending ({error.__class__.__name__})")
    with (results / "logs" / "run-sh.log").open("w", encoding="utf-8") as out:
        child = subprocess.Popen(
            ["/bin/sh", str(run_sh)],
            cwd=test_dir,
            env=env,
            stdout=out,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        release_retry_at = 0.0
        try:
            while True:
                code = child.poll()
                if code is not None:
                    outcome["exitCode"] = code
                    if code < 0:
                        # Killed from outside (systemd's control-group stop,
                        # the out-of-memory killer): it put nothing back, so
                        # the screen is handed back and its cleanup run.
                        if dark is not None:
                            dark.release()
                        stop_run(f"run.sh was killed ({_signal_name(-code)})")
                    else:
                        pending.unlink(missing_ok=True)
                    break
                remaining = deadline - clock()
                if remaining <= 0:
                    outcome["timedOut"] = True
                    # The cleanup can take minutes, with no one watching for input.
                    if dark is not None:
                        dark.release()
                    stop_run(f"run.sh passed its hard limit of {hard_limit}s")
                    break
                step = min(RUN_POLL_SECONDS, remaining)
                hit = None
                if watching:
                    hit = watcher.poll(step)
                else:
                    try:
                        child.wait(timeout=step)
                    except subprocess.TimeoutExpired:
                        pass
                if hit:
                    # Whenever it comes, run.sh's last steps included: the
                    # screen first, so the person gets it back before the
                    # cleanup runs, and then nothing is published or marked.
                    if dark is not None:
                        dark.wake()
                    outcome["abortedByInput"] = True
                    outcome["exitCode"] = EXIT_ABORTED_BY_USER
                    stop_run(f"input ({hit}) during the test")
                    break
                if dark is not None:
                    # A wake that failed is tried again, but not on every poll:
                    # a hanging gamescopectl would delay the input check.
                    if release.exists() and clock() >= release_retry_at:
                        dark.release()
                        release_retry_at = clock() + RELEASE_RETRY_SECONDS
                    dark.tick()
        except BaseException:
            # The bridge is being stopped (StopRequested) or failed: the screen
            # is handed back (again, if a stop signal cut that short) and
            # run.sh's group stopped and cleaned up before the bridge goes,
            # also when a stop already begun was cut short before its cleanup
            # ended. Only a run.sh that ended by itself (a code of 0 or more)
            # needs none: one killed by a signal, as systemd's control-group
            # stop sends run.sh the bridge's SIGTERM, put nothing back. The
            # stop signals are ignored by now.
            try:
                if dark is not None:
                    dark.release()
            finally:
                code = child.poll()
                if stop["cleaned"]:
                    pass
                elif stop["begun"] or code is None or code < 0:
                    stop_run("the bridge is stopping")
                else:
                    pending.unlink(missing_ok=True)
            raise
    outcome["seconds"] = int(clock() - started)
    return outcome


# How long run.sh's group gets for each signal, and its cleanup in all. The
# service's TimeoutStopSec covers both, so a stop mid-run is cleaned up.
STOP_SIGNALS = ((signal.SIGTERM, 30), (signal.SIGKILL, 10))
CLEANUP_SECONDS = 300
# How often a screen wake that failed after run.sh asked for it is tried again.
RELEASE_RETRY_SECONDS = 30


def _stop_run(child: subprocess.Popen, run_sh: Path, test_dir: Path, env: dict, log, why: str) -> bool:
    """Stops run.sh's process group, then lets run.sh put everything back.

    True once the cleanup ran to its end, whatever it exited; False when it
    timed out or could not start, so it stays pending for the next run.
    """
    log(f"{why}; stopping run.sh")
    _stop_group(child)
    cleanup = run_quiet(["/bin/sh", str(run_sh), "--cleanup"], timeout=CLEANUP_SECONDS, cwd=test_dir, env=env)
    log(f"run.sh --cleanup exited {cleanup.returncode if cleanup else 'abnormally'}")
    return cleanup is not None


def recover_cleanup(cfg: dict, log, runner=None, busy=None) -> bool:
    """Runs `run.sh --cleanup` for a run whose bridge was killed before its
    cleanup ended (CLEANUP_MARKER), from that run's own bundle.

    Only a test folder directly in TEST_ROOT, named for a commit, with its
    bundle still there; every step of `--cleanup` acts only on what that run
    recorded. The marker goes once the cleanup has run to the end, whatever it
    exited, or when there is no such bundle to run it from.

    False while the cleanup is still pending (it timed out or could not
    start, or someone is using the device): no new run may start then, since
    it would replace the marker and the earlier run would never be put back.
    The cleanup restores the owner's emulator settings from the run's backup,
    so it waits while anything but Galleon is busy, as a run would; Galleon
    itself may be the run's own, left in front, which the cleanup stops.
    """
    marker = Path(cfg["STATE_DIR"]) / CLEANUP_MARKER
    if not marker.exists():
        return True
    test_root = Path(cfg["TEST_ROOT"])
    test_dir = Path(_read(marker) or "")
    run_sh = test_dir / "bundle" / "run.sh"
    if test_dir.parent != test_root or not SHA_RE.match(test_dir.name) or not run_sh.is_file():
        log("cleanup: an earlier run's was cut short, and its bundle is gone")
        marker.unlink(missing_ok=True)
        return True
    in_use = [name for name in (busy or (lambda: current_busy(cfg)))() if name != "galleon"]
    if in_use:
        log(f"cleanup: an earlier run's waits while {', '.join(in_use)} runs")
        return False
    env = dict(os.environ, GALLEON_TEST_DIR=str(test_dir), GALLEON_TEST_ROOT=str(test_root))
    log(f"cleanup: an earlier run's was cut short; running run.sh --cleanup for {test_dir.name[:12]}")
    result = (runner or run_quiet)(["/bin/sh", str(run_sh), "--cleanup"], timeout=CLEANUP_SECONDS,
                                   cwd=test_dir, env=env)
    if result is None:
        log("run.sh --cleanup exited abnormally; tried again on the next run")
        return False
    log(f"run.sh --cleanup exited {result.returncode}")
    marker.unlink(missing_ok=True)
    return True


def _signal_name(number: int) -> str:
    try:
        return signal.Signals(number).name
    except ValueError:
        return f"signal {number}"


def _group_alive(pgid: int) -> bool:
    try:
        os.killpg(pgid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        # macOS answers EPERM for a group left with only zombies in it.
        return False
    return True


def _stop_group(child: subprocess.Popen) -> None:
    # Only the group this bridge started: Galleon itself runs under Steam and is
    # stopped by run.sh --cleanup, which knows its pid. run.sh may be gone
    # already (killed from outside) with what it started still in its group.
    for sig, wait in STOP_SIGNALS:
        try:
            os.killpg(child.pid, sig)
        except (ProcessLookupError, PermissionError):
            # Gone, or (macOS) only zombies left; nothing of it can be signalled.
            return
        end = time.monotonic() + wait
        try:
            child.wait(timeout=wait)
        except subprocess.TimeoutExpired:
            continue
        while _group_alive(child.pid):
            if time.monotonic() >= end:
                break
            time.sleep(0.05)
        else:
            return


def fallback_summary(sha: str, status: str, reason: str) -> dict:
    return {
        "schema": 1,
        "sha": sha,
        "status": status,
        "reason": reason,
        "checks": [],
        "writtenBy": "bridge",
    }


def summarize(summary: dict, sha: str, bridge: dict) -> dict:
    counts = {"pass": 0, "fail": 0, "skip": 0, "error": 0}
    for check in summary.get("checks", []):
        result = check.get("result")
        if result in counts:
            counts[result] += 1
    return {
        "sha": sha,
        "status": summary.get("status", "error"),
        "finishedAt": utc_now(),
        "counts": counts,
        "path": f"results/{run_key(sha, (bridge.get('device') or {}).get('profile'))}/summary.json",
        "bridgeVersion": BRIDGE_VERSION,
        "runSeconds": bridge.get("run", {}).get("seconds"),
        "device": bridge.get("device"),
    }


def prune_runs(test_root: Path, keep: int, current: str | None = None) -> list[str]:
    if not test_root.is_dir():
        return []
    runs = [p for p in test_root.iterdir() if p.is_dir() and SHA_RE.match(p.name)]
    runs.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    removed = []
    for old in runs[keep:]:
        if old.name == current:
            continue
        shutil.rmtree(old, ignore_errors=True)
        removed.append(old.name)
    return removed


# ------------------------------------------------------------------------ commands


def current_busy(cfg: dict, processes: dict | None = None) -> list[str]:
    processes = running_processes() if processes is None else processes
    allowed = own_app_ids(Path(cfg["TEST_ROOT"])) if as_bool(cfg, "FOREGROUND_CHECK") else None
    return busy_names(cfg["BUSY_PROCESSES"].split(), processes, galleon_idle_state(),
                      allowed_app_ids=allowed)


def check_preconditions(cfg: dict, now_flag: bool) -> tuple[bool, str, dict]:
    facts: dict = {}
    if not now_flag:
        window = parse_window(cfg["WINDOW"])
        local = dt.datetime.now()
        if not in_window(local.hour * 60 + local.minute, window):
            return False, f"outside the window {cfg['WINDOW']}", facts
    processes = running_processes()
    ok, why = session_active(cfg["SESSION_UNIT"], cfg["SESSION_PROCESSES"].split(), processes)
    if not ok:
        return False, why, facts
    power = read_power()
    facts["power"] = power
    ok, why = power_ok(power, as_bool(cfg, "REQUIRE_AC"), as_int(cfg, "MIN_BATTERY"))
    if not ok:
        return False, why, facts
    busy = current_busy(cfg, processes)
    if busy:
        return False, f"busy: {', '.join(busy)} running", facts
    free = free_mb(Path(cfg["TEST_ROOT"]))
    facts["freeMb"] = free
    if free < as_int(cfg, "MIN_FREE_MB"):
        return False, f"only {free} MB free", facts
    return True, "ready", facts


class StopRequested(BaseException):
    """systemd (or a person) asked the bridge to stop: SIGTERM or SIGHUP.

    Raised from the signal handler wherever the bridge is, so the `finally` and
    `with` blocks around a run hand the screen back and clean up after run.sh,
    which the default action, an immediate exit, would skip.
    """


def stop_on_signals(log) -> None:
    def handler(signum, frame):
        # One stop is enough: a second signal must not cut the cleanup short.
        for sig in (signal.SIGTERM, signal.SIGHUP):
            signal.signal(sig, signal.SIG_IGN)
        log(f"stopping: {signal.Signals(signum).name}")
        raise StopRequested()

    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, handler)


def cmd_run(args, cfg: dict, log: Log) -> int:
    state = Path(cfg["STATE_DIR"])
    if not Lock(state).acquire():
        log("skip: another bridge run is active")
        return 0
    stop_on_signals(log)
    try:
        recover_screen(cfg, log)
        if not recover_cleanup(cfg, log):
            log(f"skip: {CLEANUP_PENDING}")
            maybe_heartbeat(cfg, log, CLEANUP_PENDING)
            return 0
        # Before any skip, so a sound left muted is put back within the hour
        # the sink returns, not by the next nightly's run.
        recover_audio(cfg, log)
        ok, why, facts = check_preconditions(cfg, args.now)
        if not ok:
            log(f"skip: {why}")
            maybe_heartbeat(cfg, log, why)
            return 0
        try:
            build = latest_build(cfg)
        except BridgeError as error:
            log(f"skip: {error}")
            maybe_heartbeat(cfg, log, str(error))
            return 0
        sha = build["sha"]
        last = _read(state / "last-tested")
        if sha == last and not args.force:
            log(f"skip: {sha[:12]} already tested")
            maybe_collect_reports(cfg, log)
            maybe_heartbeat(cfg, log, "no new nightly")
            return 0
        return test_build(args, cfg, log, build, facts)
    except BridgeError as error:
        log(f"error: {error}")
        return 1
    except StopRequested:
        return 128 + signal.SIGTERM


def test_build(args, cfg: dict, log: Log, build: dict, facts: dict) -> int:
    sha = build["sha"]
    state = Path(cfg["STATE_DIR"])
    test_root = Path(cfg["TEST_ROOT"])
    test_dir = test_root / sha
    results = test_dir / "results"
    if results.exists():
        shutil.rmtree(results)
    (results / "logs").mkdir(parents=True)
    log(f"testing {sha[:12]}")

    appimage = test_dir / cfg["ASSET_APPIMAGE"]
    bundle = test_dir / cfg["ASSET_BUNDLE"]
    try:
        sums = parse_sums(http_get(build["assets"][cfg["ASSET_SUMS"]]).decode("utf-8", "replace"))
        limits = {appimage: as_int(cfg, "MAX_APPIMAGE_MB"), bundle: as_int(cfg, "MAX_BUNDLE_MB")}
        for path, limit_mb in limits.items():
            expected = sums.get(path.name)
            if not expected:
                raise BridgeError(f"SHA256SUMS does not list {path.name}")
            if not path.exists() or sha256_file(path) != expected:
                http_download(build["assets"][path.name], path, limit_mb << 20)
            if sha256_file(path) != expected:
                raise BridgeError(f"{path.name} does not match SHA256SUMS")
    except (urllib.error.URLError, OSError, ValueError) as cause:
        # Usually a nightly replaced mid-download; the next hour starts again.
        raise BridgeError(f"download failed ({cause.__class__.__name__})") from cause
    appimage.chmod(0o755)
    if (test_dir / "bundle").exists():
        shutil.rmtree(test_dir / "bundle")
    safe_extract(bundle, test_dir / "bundle")
    manifest = read_json(test_dir / "bundle" / "bundle.json", {})
    if int(manifest.get("minBridge", 1)) > BRIDGE_VERSION:
        return publish_outcome(
            cfg, log, sha, results,
            fallback_summary(sha, "error", f"bundle needs bridge {manifest.get('minBridge')}"),
            {"preconditions": facts, "device": device_info(cfg)}, mark_tested=False,
        )
    if not (test_dir / "bundle" / "run.sh").is_file():
        raise BridgeError("bundle has no run.sh")

    # Someone may have picked the device up while the download ran.
    busy = current_busy(cfg)
    if busy:
        log(f"skip: busy: {', '.join(busy)} running")
        return 0

    watcher = None
    if as_bool(cfg, "ABORT_ON_INPUT") or as_int(cfg, "QUIET_SECONDS") > 0:
        watcher = InputWatcher(cfg, log)
    try:
        if watcher is not None:
            watcher.rescan()
            why = unwatchable(cfg, watcher.counts())
            if why:
                log(f"skip: {why}")
                maybe_heartbeat(cfg, log, "input not watchable")
                return 0
        quiet = as_int(cfg, "QUIET_SECONDS")
        if watcher is not None and quiet > 0 and not wait_for_quiet(watcher, quiet):
            log(f"skip: someone used the device in the last {quiet} s")
            maybe_heartbeat(cfg, log, "someone used the device")
            return 0
        # A title started without touching the device (from a phone, or Remote
        # Play) during the quiet wait must not have the screen put out under it.
        busy = current_busy(cfg)
        if busy:
            log(f"skip: busy: {', '.join(busy)} running")
            return 0
        started = utc_now()
        with DarkScreen(cfg, log) as dark:
            outcome = run_bundle(cfg, test_dir, appimage, results, log, watcher=watcher, dark=dark)
    finally:
        if watcher is not None:
            watcher.close()
    bridge = {
        "bridgeVersion": BRIDGE_VERSION,
        "startedAt": started,
        "finishedAt": utc_now(),
        "run": outcome,
        "preconditions": facts,
        "budgetSeconds": as_int(cfg, "BUDGET_SECONDS"),
        "device": device_info(cfg),
    }
    summary = read_json(results / "summary.json", None)
    # Nothing was tested when a person took the device back: not published, not
    # marked tested, and counted in status.json so a device in use is visible.
    if outcome.get("abortedByInput") or outcome["exitCode"] == EXIT_ABORTED_BY_USER:
        log("aborted: someone used the device during the test; retrying later")
        # Counted where the bridge watches input (the Deck); the Nova says
        # nothing, as bridge 1 did.
        if as_bool(cfg, "ABORT_ON_INPUT"):
            maybe_heartbeat(cfg, log, "aborted-by-user")
        return 0
    if outcome["timedOut"]:
        summary = summary or fallback_summary(sha, "error", "run.sh passed the hard time limit")
        if summary.get("status") == "complete":
            summary["status"] = "partial"
        summary.setdefault("notes", []).append("run.sh passed the bridge's hard time limit")
    elif outcome["exitCode"] == EXIT_SKIPPED:
        reason = (summary or {}).get("reason", "run.sh skipped")
        skips = read_json(state / "published-skips.json", {})
        if skips.get(sha) == reason:
            log(f"skip (already reported): {reason}")
            return 0
        skips[sha] = reason
        write_json(state / "published-skips.json", skips)
        summary = summary or fallback_summary(sha, "skipped", reason)
        return publish_outcome(cfg, log, sha, results, summary, bridge, mark_tested=False)
    elif summary is None:
        summary = fallback_summary(sha, "error", f"run.sh exited {outcome['exitCode']} without a summary")
    code = publish_outcome(cfg, log, sha, results, summary, bridge, mark_tested=True)
    maybe_self_update(cfg, log, test_dir, summary)
    prune_runs(test_root, as_int(cfg, "KEEP_RUNS"), current=sha)
    return code


def publish_outcome(cfg, log, sha, results, summary, bridge, mark_tested: bool) -> int:
    state = Path(cfg["STATE_DIR"])
    write_json(results / "summary.json", summary)
    redactor = Redactor(discover_literals(cfg))
    staged = state / "staging" / sha
    if staged.exists():
        shutil.rmtree(staged)
    report = sanitize_tree(results, staged, redactor)
    if "summary.json" not in report["published"]:
        # The one file the agent must be able to read: fall back to a plain one.
        write_json(staged / "summary.json", fallback_summary(sha, "withheld", "summary failed the privacy check"))
    bridge["sanitizer"] = {k: v for k, v in report.items() if k != "published"}
    write_json(staged / "bridge.json", bridge)
    entry = summarize(read_json(staged / "summary.json", {}), sha, bridge)
    if not as_bool(cfg, "PUBLISH"):
        log(f"dry run: staged in {staged}, not published")
        return 0
    keep = as_int(cfg, "KEEP_PUBLISHED")
    Publisher(cfg, log).publish(
        lambda repo: stage_results(repo, staged, sha, entry, keep),
        f"device-results: {sha[:12]} {entry['status']}",
    )
    if mark_tested:
        (state / "last-tested").write_text(sha + "\n", encoding="utf-8")
    maybe_collect_reports(cfg, log)
    return 0


def maybe_heartbeat(cfg: dict, log: Log, reason: str) -> None:
    """Once a day at most, say the bridge is alive and why it is not testing."""
    state = Path(cfg["STATE_DIR"])
    status_file = state / "status.json"
    status = read_json(status_file, {})
    reasons = status.get("skipReasons", {})
    reasons[reason] = reasons.get(reason, 0) + 1
    status["skipReasons"] = reasons
    status["lastSkip"] = reason
    status["lastSeen"] = utc_now()
    status["bridgeVersion"] = BRIDGE_VERSION
    status["device"] = device_info(cfg)
    status["lastTested"] = _read(state / "last-tested") or None
    write_json(status_file, status)
    if not as_bool(cfg, "PUBLISH"):
        return
    last = status.get("lastPublished")
    hours = as_int(cfg, "HEARTBEAT_HOURS")
    if last:
        then = dt.datetime.strptime(last, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)
        if dt.datetime.now(dt.timezone.utc) - then < dt.timedelta(hours=hours):
            return
    redactor = Redactor(discover_literals(cfg))
    public = json.loads(redactor.redact(json.dumps(status)))
    try:
        Publisher(cfg, log).publish(
            lambda repo: write_status(repo, public),
            "device-results: bridge status",
        )
    except (BridgeError, OSError, subprocess.TimeoutExpired) as error:
        log(f"heartbeat not published: {error}")
        return
    status["lastPublished"] = utc_now()
    status["skipReasons"] = {}
    write_json(status_file, status)


def maybe_collect_reports(cfg: dict, log: Log) -> None:
    """Problem reports saved in the owner's own Galleon reach the agent without GitHub."""
    if not as_bool(cfg, "COLLECT_REPORTS") or not as_bool(cfg, "PUBLISH"):
        return
    home = Path.home()
    pointer = _read(home / ".config" / "galleon" / "root")
    reports_dir = (Path(pointer) if pointer else home / "galleon") / "reports"
    if not reports_dir.is_dir():
        return
    state = Path(cfg["STATE_DIR"])
    seen = set(read_json(state / "reports-collected.json", []))
    fresh = [z for z in sorted(reports_dir.glob("*.zip")) if z.name not in seen][:5]
    if not fresh:
        return
    redactor = Redactor(discover_literals(cfg))
    staged = state / "staging" / "reports"
    if staged.exists():
        shutil.rmtree(staged)
    for archive in fresh:
        raw = staged / "raw" / archive.stem
        try:
            with zipfile.ZipFile(archive) as zf:
                for member in zf.infolist():
                    name = Path(member.filename)
                    if member.is_dir() or name.is_absolute() or ".." in name.parts:
                        continue
                    if member.file_size > MAX_TEXT_BYTES * 4:
                        continue
                    out = raw / name
                    out.parent.mkdir(parents=True, exist_ok=True)
                    out.write_bytes(zf.read(member))
        except (zipfile.BadZipFile, OSError) as error:
            log(f"report {archive.name} unreadable: {error}")
            continue
        sanitize_tree(raw, staged / "clean" / archive.stem, redactor)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    clean = staged / "clean"

    def apply(repo: Path) -> None:
        if clean.is_dir():
            shutil.copytree(clean, repo / "reports" / stamp, dirs_exist_ok=True)

    try:
        Publisher(cfg, log).publish(apply, f"device-results: {len(fresh)} problem report(s)")
    except BridgeError as error:
        log(f"reports not published: {error}")
        return
    write_json(state / "reports-collected.json", sorted(seen | {z.name for z in fresh}))


def maybe_self_update(cfg: dict, log: Log, test_dir: Path, summary: dict) -> None:
    """Take a newer bridge from a bundle whose harness passed; roll back if it cannot start.

    run.sh from the same bundle already runs as this user, so this adds no trust the
    bundle did not already have; it only saves the owner a manual update.
    """
    if not as_bool(cfg, "SELF_UPDATE"):
        return
    source = test_dir / "bundle" / "bridge"
    offered = read_json(source / "VERSION.json", {}).get("version")
    if not isinstance(offered, int) or offered <= BRIDGE_VERSION:
        return
    harness = {c.get("id"): c.get("result") for c in summary.get("checks", [])}
    if harness.get("harness.run") != "pass" or harness.get("safety.owner-state") != "pass":
        log(f"bridge {offered} offered but the run was not clean; not updating")
        return
    installer = source / "install.sh"
    result = run_quiet(["/bin/sh", str(installer), "--update"], timeout=120)
    if result is None or result.returncode != 0:
        log(f"bridge update to {offered} failed; the installer restored the previous copy")
        return
    log(f"bridge updated to {offered}")


def cmd_doctor(args, cfg: dict, log: Log) -> int:
    failures = 0

    def report(level: str, what: str) -> None:
        nonlocal failures
        failures += level == "FAIL"
        print(f"{level:4} {what}")

    report("OK" if sys.version_info >= (3, 9) else "FAIL", f"python {sys.version.split()[0]}")
    report("OK" if CONFIG_PATH.exists() else "FAIL", f"config {CONFIG_PATH}")
    try:
        repo = require_repo(cfg)
        report("OK", f"repo {repo}")
    except BridgeError as error:
        report("FAIL", str(error))
        repo = None
    for tool in ("git", "ssh", "ssh-keygen", "systemctl"):
        report("OK" if shutil.which(tool) else "FAIL", f"tool {tool}")
    key = Path(cfg["DEPLOY_KEY"])
    if key.exists():
        mode = key.stat().st_mode & 0o777
        report("OK" if mode == 0o600 else "FAIL", f"deploy key mode {oct(mode)}")
    else:
        report("FAIL", "deploy key missing (run install.sh)")
    known = Path(cfg["KNOWN_HOSTS"])
    pinned = known.exists() and GITHUB_KNOWN_HOST in known.read_text(encoding="utf-8")
    report("OK" if pinned else "FAIL", "github.com host key pinned")
    if repo and key.exists() and pinned:
        probe = run_quiet(
            ["git", "ls-remote", f"git@github.com:{repo}.git", f"refs/heads/{cfg['RESULTS_BRANCH']}"],
            timeout=40,
            env=dict(os.environ, GIT_SSH_COMMAND=Publisher(cfg, log).ssh_command(), GIT_TERMINAL_PROMPT="0"),
        )
        if probe is None or probe.returncode != 0:
            report("FAIL", "deploy key cannot read the repository (is it added with write access?)")
        else:
            report("OK" if probe.stdout.strip() else "WARN",
                   "results branch exists" if probe.stdout.strip() else "results branch not created yet (first run creates it)")
    if repo:
        try:
            build = latest_build(cfg)
            report("OK", f"nightly {build['sha'][:12]} has every asset")
        except BridgeError as error:
            report("WARN", f"nightly: {error}")
    report("INFO", f"profile {cfg['PROFILE']} ({cfg['MACHINE']}), AppImage {cfg['ASSET_APPIMAGE']}")
    processes = running_processes()
    ok, why = session_active(cfg["SESSION_UNIT"], cfg["SESSION_PROCESSES"].split(), processes)
    report("OK" if ok else "WARN", f"game mode: {why}")
    power = read_power()
    ok, why = power_ok(power, as_bool(cfg, "REQUIRE_AC"), as_int(cfg, "MIN_BATTERY"))
    report("OK" if power["batteryPct"] is not None else "WARN", f"power: {why}")
    busy = current_busy(cfg, processes)
    report("INFO", f"busy now: {', '.join(busy) or 'nothing'}")
    own = own_app_ids(Path(cfg["TEST_ROOT"]))
    report("INFO", f"steam apps running: {len(steam_app_ids(processes))} "
                   f"(own test appids known: {'yes' if own else 'no'})")
    if cfg["PROFILE"] == "nova":
        profile = run_quiet(["armada-power", "profile"], timeout=10)
        report("OK" if profile and profile.returncode == 0 else "WARN",
               f"armada-power profile: {profile.stdout.strip() if profile and profile.returncode == 0 else 'unavailable'}")
    if as_bool(cfg, "DARK_SCREEN"):
        tool = bool(shutil.which("gamescopectl"))
        screens = ", ".join(f"{name} {state}" for name, state in connector_states().items()) or "none connected"
        idle = screen_idle_state(Path(cfg["SCREEN_IDLE_STATE_FILE"]))
        report("OK" if tool else "WARN",
               f"dark screen: gamescopectl {'ok' if tool else 'absent'}, external {screens}, screen-idle state {idle}")
    else:
        report("INFO", f"dark screen: off; gamescopectl {'present' if shutil.which('gamescopectl') else 'absent'}")
    if as_bool(cfg, "ABORT_ON_INPUT") or as_int(cfg, "QUIET_SECONDS") > 0:
        watcher = InputWatcher(cfg)
        watcher.rescan()
        counts = watcher.counts()
        watcher.close()
        report("OK" if counts["readable"] + counts["hidraw"] else "WARN",
               f"input: {counts['readable']} readable devices, {counts['ignored']} ignored, "
               f"hidraw {counts['hidraw']}, {counts['unreadable']} not readable by this user")
    else:
        report("INFO", "input: not watched (ABORT_ON_INPUT=0)")
    try:
        cef = json.loads(http_local("http://127.0.0.1:8080/json"))
        report("OK", f"steam CEF debugger answers ({len(cef)} targets)")
    except (OSError, ValueError):
        report("WARN", "steam CEF debugger not reachable (needed to add the test shortcut)")
    shortcuts = list(Path.home().glob(".local/share/Steam/userdata/*/config/shortcuts.vdf"))
    report("OK" if shortcuts else "WARN", f"steam shortcuts files: {len(shortcuts)}")
    report("INFO", f"sign-in for device tests: {signin_source(cfg)}")
    report("OK", f"free space at {cfg['TEST_ROOT']}: {free_mb(Path(cfg['TEST_ROOT']))} MB")
    timer = run_quiet(["systemctl", "--user", "is-enabled", "galleon-device-bridge.timer"], timeout=10)
    report("OK" if timer and timer.stdout.strip() == "enabled" else "WARN", "timer enabled")
    return 1 if failures else 0


def http_local(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=3) as response:
        return response.read()


def signin_source(cfg: dict) -> str:
    """Where run.sh will find a sign-in, by kind only. Never prints a value."""
    if Path(cfg["READONLY_TOKEN_FILE"]).exists():
        return "read-only device token (paired for tests)"
    home = Path.home()
    for app in ("galleon", "rommix"):
        pointer = _read(home / ".config" / app / "root")
        root = Path(pointer) if pointer else home / app
        creds = root / "config" / "credentials.bin"
        if creds.exists():
            magic = creds.read_bytes()[:4]
            if magic == b"RAW1":
                return f"importable from {app} (plain-text store)"
            return f"{app} credentials are keyring-encrypted; run 'pair-readonly' once"
    return "none: run 'pair-readonly' once"


def cmd_status(args, cfg: dict, log: Log) -> int:
    state = Path(cfg["STATE_DIR"])
    status = read_json(state / "status.json", {})
    print(f"last tested: {_read(state / 'last-tested') or 'nothing yet'}")
    print(f"last seen:   {status.get('lastSeen', 'never')}")
    print(f"last skip:   {status.get('lastSkip', '-')}")
    timers = run_quiet(["systemctl", "--user", "list-timers", "galleon-device-bridge.timer"], timeout=10)
    if timers:
        print(timers.stdout.strip())
    return 0


def cmd_pair_readonly(args, cfg: dict, log: Log) -> int:
    """Pair a separate, read-only RomM device for the tests (needs the owner's approval once)."""
    base = args.server or _first_server()
    if not base:
        raise BridgeError("no server address known; pass --server http://host:port")
    base = base.rstrip("/")
    scopes = ["me.read", "platforms.read", "roms.read", "roms.user.read", "assets.read", "firmware.read", "collections.read"]
    init = _post_json(f"{base}/api/auth/device/init", {
        "client_device_identifier": f"galleon-device-tests-{socket.gethostname()}",
        "name": "Galleon device tests (read-only)",
        "client": "galleon-device-bridge",
        "platform": "linux",
        "client_version": str(BRIDGE_VERSION),
        "requested_scopes": scopes,
    })
    print(f"Approve this code in a browser signed in to RomM: {init.get('user_code')}")
    print(f"Open: {base}{init.get('verification_path', '/pair/device')}?user_code={init.get('user_code')}")
    interval = int(init.get("interval", 5))
    deadline = time.monotonic() + int(init.get("expires_in", 600))
    while time.monotonic() < deadline:
        time.sleep(interval)
        try:
            token = _post_json(f"{base}/api/auth/device/token", {"device_code": init["device_code"]})
        except urllib.error.HTTPError as error:
            body = error.read().decode("utf-8", "replace")
            if "slow_down" in body:
                interval += 5
            if "pending" in body or "slow_down" in body:
                continue
            raise BridgeError(f"pairing stopped: {error.code}") from error
        if token.get("access_token"):
            path = Path(cfg["READONLY_TOKEN_FILE"])
            path.parent.mkdir(parents=True, exist_ok=True)
            write_json(path, {"baseUrl": base, "token": token["access_token"], "scopes": scopes})
            path.chmod(0o600)
            print("Paired. The token is stored for the device tests only.")
            return 0
    raise BridgeError("the code expired before it was approved")


def _first_server() -> str | None:
    for settings in _settings_files():
        data = read_json(settings, {})
        server = data.get("server") if isinstance(data.get("server"), dict) else data
        if isinstance(server, dict) and isinstance(server.get("baseUrl"), str):
            return server["baseUrl"]
    return None


def _post_json(url: str, body: dict) -> dict:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.loads(response.read() or b"{}")


def cmd_watch_input(args, cfg: dict, log: Log) -> int:
    """For one attended check: prints each input the bridge would stop a run for.

    Device names are printed here, on the device's own terminal, so the person can
    see which press reached which device; they are never published.
    """
    watcher = InputWatcher(cfg)
    watcher.rescan()
    counts = watcher.counts()
    print(f"watching {counts['readable']} input devices and {counts['hidraw']} hidraw nodes "
          f"({counts['ignored']} ignored, {counts['unreadable']} not readable) for {args.seconds} s;"
          " press A, the Steam button, the Quick Access (...) button and move a stick")
    seen = 0
    deadline = time.monotonic() + args.seconds
    try:
        while (remaining := deadline - time.monotonic()) > 0:
            hit = watcher.poll(min(1.0, remaining))
            if hit:
                seen += 1
                print(f"{utc_now()} {hit} on {watcher.last_name or 'an unnamed device'}", flush=True)
    except KeyboardInterrupt:
        pass
    finally:
        watcher.close()
    print(f"{seen} input(s) seen")
    return 0 if seen else 1


def cmd_profile(args, cfg: dict, log: Log) -> int:
    print(cfg["PROFILE"])
    return 0


def cmd_prune(args, cfg: dict, log: Log) -> int:
    removed = prune_runs(Path(cfg["TEST_ROOT"]), as_int(cfg, "KEEP_RUNS"))
    log(f"pruned {len(removed)} old test folder(s)")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="galleon-device-bridge", description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run", help="test the newest nightly if the device is ready")
    run.add_argument("--now", action="store_true", help="ignore the time window (safety checks still apply)")
    run.add_argument("--force", action="store_true", help="test even if this nightly was already tested")
    sub.add_parser("doctor", help="check this device is set up for the bridge")
    sub.add_parser("status", help="when the bridge last ran and why it last skipped")
    sub.add_parser("prune", help="keep only the newest test folders")
    sub.add_parser("profile", help="print the device profile in use (deck, nova or generic)")
    watch = sub.add_parser("watch-input", help="print each input that would stop a run (attended check)")
    watch.add_argument("--seconds", type=int, default=30)
    pair = sub.add_parser("pair-readonly", help="pair a read-only RomM device for the tests")
    pair.add_argument("--server", help="RomM address, if no Galleon or RomMix sign-in is found")
    args = parser.parse_args(argv)

    try:
        cfg = load_config()
    except BridgeError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    log = Log(Path(cfg["STATE_DIR"]))
    commands = {
        "run": cmd_run,
        "doctor": cmd_doctor,
        "status": cmd_status,
        "prune": cmd_prune,
        "pair-readonly": cmd_pair_readonly,
        "watch-input": cmd_watch_input,
        "profile": cmd_profile,
    }
    try:
        return commands[args.command](args, cfg, log)
    except BridgeError as error:
        log(f"error: {error}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
