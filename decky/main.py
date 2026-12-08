"""
Galleon's Decky backend: the core socket, asked on the Quick Access panel's
behalf.

The panel runs inside Steam's browser, which cannot open a Unix socket, so it
calls these methods through Decky and this file does the talking. It runs as
the player (plugin.json asks for no root), which is also the only user the
socket answers: Galleon checks each connection's peer and closes anyone else's
unanswered (docs/decisions/0006-core-socket-peer-check.md).

Standard library only, and no import of Decky's own `decky` module, so the
file loads the same under any loader version and under `unittest` on a
machine with no Decky at all.

Nothing here raises to the panel. Every outcome is a reply with a `reach`:
`answered` with Galleon's own JSON answer, `not-running` when there is no
socket to reach, or `unreachable` with a short reason. A broken Galleon, a
stale socket file or a refused peer check must leave Quick Access drawing,
because the panel is never what the launcher depends on.
"""

import asyncio
import json
import os
import platform
import signal
import socket
import subprocess
import zlib

# Every answer Galleon gives comes after one short process start for its peer
# check (ADR 0006); this is the wait past which the panel says it could not
# reach Galleon instead of hanging Quick Access.
ANSWER_TIMEOUT_SECONDS = 5.0

# `status` lists every row of the download queue, so its answer is longer than
# any request; the cap only stops a misbehaving peer from filling memory.
MAX_ANSWER_BYTES = 1 << 20

# The folder under the runtime directory that holds the socket, fixed on
# Galleon's side for the same reason (see `runtimeDir` in
# src/main/core-socket/idlestate.ts).
RUNTIME_DIR_NAME = "galleon"

# An install downloads the whole AppImage; past this the panel stops waiting,
# stops the script it started, and says the install did not finish. install.sh
# stages everything and moves it into place only at the end, so a stopped run
# leaves the installed copy as it was.
INSTALL_TIMEOUT_SECONDS = 30 * 60

# Which builds install.sh can fetch, by `platform.machine()`.
MACHINES = ("aarch64", "x86_64")
CHANNELS = ("stable", "nightly")

# Where install.sh puts the script Steam's shortcut runs, and Armada's game
# wrapper; the same values as `galleonShortcut` in
# src/main/steam/addtosteamcli.ts, which decky/shortcut.test.ts holds this to.
APPLICATIONS = "Applications"
STEAM_SCRIPT = "galleon-steam.sh"
SHORTCUT_NAME = "Galleon"
ICON = os.path.join(".local", "share", "applications", "io.github.Rad-Thad.Galleon.svg")
ARMADA_LAUNCH = "/usr/libexec/armada/armada-game-launch"

# The file under Decky's settings folder for this plugin that remembers the
# shortcut the panel added, so "Add to Steam" again repairs it instead of
# adding a second one.
SHORTCUT_RECORD = "shortcut.json"


def socket_path(env=None, uid=None):
    """
    Where Galleon's socket is for this user.

    Decky starts a backend with an environment of its own choosing, which may
    not carry the session's `XDG_RUNTIME_DIR`. systemd puts every session's
    runtime directory at `/run/user/<uid>`, so that is where to look when the
    variable is missing. Never `/tmp`: a socket anyone could create there is
    one anyone could answer as Galleon.
    """
    env = os.environ if env is None else env
    base = env.get("XDG_RUNTIME_DIR", "")
    if not base.startswith("/"):
        base = "/run/user/%d" % (os.getuid() if uid is None else uid)
    return os.path.join(base, RUNTIME_DIR_NAME, "core.sock")


def unreachable(reason):
    return {"reach": "unreachable", "reason": reason}


def ask(cmd, path, timeout=ANSWER_TIMEOUT_SECONDS):
    """
    Send one command and read its one-line answer. Blocking; never raises.

    `not-running` only when nothing is listening: no socket file, or a file
    left behind by a Galleon that has gone (connection refused). Anything else
    that goes wrong means a Galleon may be there and could not be heard, which
    the panel says differently.
    """
    try:
        conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    except OSError as error:
        return unreachable("socket: %s" % type(error).__name__)
    try:
        conn.settimeout(timeout)
        try:
            conn.connect(path)
        except (FileNotFoundError, ConnectionRefusedError):
            return {"reach": "not-running"}
        line = json.dumps({"id": 1, "cmd": cmd}) + "\n"
        conn.sendall(line.encode("utf-8"))
        received = bytearray()
        while b"\n" not in received:
            chunk = conn.recv(65536)
            if not chunk:
                # The peer check closes a refused connection without a word.
                return unreachable("closed")
            received.extend(chunk)
            if len(received) > MAX_ANSWER_BYTES:
                return unreachable("too-long")
        answer = json.loads(received.split(b"\n", 1)[0].decode("utf-8"))
        if not isinstance(answer, dict) or not isinstance(answer.get("ok"), bool):
            return unreachable("malformed")
        return {"reach": "answered", "answer": answer}
    except socket.timeout:
        return unreachable("timeout")
    except (ValueError, UnicodeDecodeError, RecursionError):
        return unreachable("malformed")
    except OSError as error:
        return unreachable("socket: %s" % type(error).__name__)
    finally:
        conn.close()


def user_home(env=None):
    """
    The player's home. Decky names it for a backend it starts; `HOME` is the
    fallback for a run outside Decky.
    """
    env = os.environ if env is None else env
    for key in ("DECKY_USER_HOME", "HOME"):
        value = env.get(key, "")
        if value.startswith("/"):
            return value
    return os.path.expanduser("~")


def tail(text):
    """The last line a script printed, which is where install.sh says why."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1] if lines else ""


def install(channel, script, home, machine=None, timeout=INSTALL_TIMEOUT_SECONDS, tag=None):
    """
    Install or update Galleon with the install.sh shipped beside this file.
    Blocking; never raises.

    The same script as an install from Desktop Mode, so the panel's install
    and a hand-run one leave the same files, checked against the same
    SHA256SUMS. `--arch` is always passed: install.sh asks for it on anything
    but the handheld, and naming it keeps the choice here, where the machine
    is known.
    """
    machine = platform.machine() if machine is None else machine
    if channel not in CHANNELS or (tag is not None and channel != "stable"):
        return {"ok": False, "reason": "unknown-channel"}
    if machine not in MACHINES:
        return {"ok": False, "reason": "unsupported-machine"}
    try:
        process = subprocess.Popen(
            ["bash", script]
            + (["--tag", tag] if tag is not None else ["--" + channel])
            + ["--arch", machine],
            env=script_environment(os.environ, home),
            cwd=home,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            errors="replace",
            # Its own process group, so a stopped install stops the curl it is
            # waiting on too, and only what this call started is signalled.
            start_new_session=True,
        )
    except OSError as error:
        return {"ok": False, "reason": "could-not-start: %s" % type(error).__name__}
    try:
        stdout, stderr = process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        stop(process)
        return {"ok": False, "reason": "timeout"}
    if process.returncode != 0:
        return {"ok": False, "reason": "failed", "detail": tail(stderr) or tail(stdout)}
    return {"ok": True}


def script_environment(env, home):
    """
    The environment install.sh runs in: the backend's own, with the player's
    home, and without the library path a bundled Decky puts first.

    Decky Loader ships as a PyInstaller program, which unpacks its libraries
    and puts their folder first on `LD_LIBRARY_PATH`, keeping the one it was
    started with in `LD_LIBRARY_PATH_ORIG`. curl started under the first loads
    Decky's copies of the TLS libraries instead of the system's, and can fail
    to start or to connect. src/main/childenv.ts does the same for the
    AppImage's own library path.
    """
    clean = dict(env)
    clean["HOME"] = home
    original = clean.pop("LD_LIBRARY_PATH_ORIG", None)
    if original:
        clean["LD_LIBRARY_PATH"] = original
    else:
        clean.pop("LD_LIBRARY_PATH", None)
    return clean


def stop(process):
    """
    End an install that ran past its time: its whole group, which holds only
    what it started. TERM first, so install.sh's own trap removes its staging
    folder; KILL if it is still there after a moment.
    """
    for sig, wait in ((signal.SIGTERM, 5), (signal.SIGKILL, 5)):
        try:
            os.killpg(process.pid, sig)
        except OSError:
            break
        try:
            process.communicate(timeout=wait)
            return
        except subprocess.TimeoutExpired:
            continue


def shortcut_appid(exe, name):
    """
    The appid Steam gives a shortcut it reads from its list: the same rule as
    `shortcutAppid` in src/main/steam/addshortcut.ts, over the exe as the list
    stores it, quoted.
    """
    return (zlib.crc32((exe + name).encode("utf-8")) | 0x80000000) & 0xFFFFFFFF


def read_record(folder):
    try:
        with open(os.path.join(folder, SHORTCUT_RECORD), encoding="utf-8") as handle:
            appid = json.load(handle).get("appid")
    except (OSError, ValueError, AttributeError):
        return None
    if isinstance(appid, int) and not isinstance(appid, bool) and 0 < appid <= 0xFFFFFFFF:
        return appid
    return None


def remember(folder, appid):
    """Keep the appid of the shortcut the panel added. Never raises."""
    if not isinstance(appid, int) or isinstance(appid, bool) or not 0 < appid <= 0xFFFFFFFF:
        return False
    try:
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, SHORTCUT_RECORD)
        partial = path + ".partial"
        with open(partial, "w", encoding="utf-8") as handle:
            json.dump({"appid": appid}, handle)
        os.replace(partial, path)
        return True
    except OSError:
        return False


def shortcut(home, folder, armada=None):
    """
    What Steam's shortcut for Galleon should hold, and the appids it may
    already have: the one the panel added last, then the one a shortcut added
    from Desktop Mode (`--add-to-steam`) gets.

    `exe` and `startDir` unquoted, as `SteamClient.Apps.AddShortcut` takes
    them (test/device/steamcef.py adds the device tests' shortcut the same
    way).
    """
    armada = os.path.exists(ARMADA_LAUNCH) if armada is None else armada
    apps = os.path.join(home, APPLICATIONS)
    exe = os.path.join(apps, STEAM_SCRIPT)
    known = []
    recorded = read_record(folder) if folder else None
    if recorded is not None:
        known.append(recorded)
    listed = shortcut_appid('"%s"' % exe, SHORTCUT_NAME)
    if listed not in known:
        known.append(listed)
    return {
        "name": SHORTCUT_NAME,
        "exe": exe,
        "startDir": apps + "/",
        "launchOptions": "%s %%command%%" % ARMADA_LAUNCH if armada else "",
        "icon": os.path.join(home, ICON),
        "installed": os.path.isfile(exe),
        "knownAppids": known,
    }


def release_tag(folder):
    """
    The release this plugin was published with (release.json, written by
    scripts/decky-package.mjs), or None for a plugin built by hand.

    The install button installs that release rather than the newest stable
    one, so the plugin and the Galleon it installs are the same build.
    """
    try:
        with open(os.path.join(folder, "release.json"), encoding="utf-8") as handle:
            tag = json.load(handle).get("tag")
    except (OSError, ValueError, AttributeError):
        return None
    if isinstance(tag, str) and tag and tag[0] != "." and all(
        char.isascii() and (char.isalnum() or char in "._-") for char in tag
    ):
        return tag
    return None


def settings_folder(env=None):
    env = os.environ if env is None else env
    folder = env.get("DECKY_PLUGIN_SETTINGS_DIR", "")
    return folder if folder.startswith("/") else None


HERE = os.path.dirname(os.path.abspath(__file__))


class Plugin:
    """The methods the panel calls by name through Decky."""

    async def status(self):
        return await asyncio.to_thread(ask, "status", socket_path())

    async def quit_game(self):
        # The same request as holding Start: Galleon asks its emulator to save
        # and close, and is back in front once it has (`Launcher.stop`).
        return await asyncio.to_thread(ask, "quit-emulator", socket_path())

    async def install(self, channel):
        # "stable" is the panel's main button: this plugin's own release when
        # it has one. The nightly button always means the nightly.
        tag = release_tag(HERE) if channel == "stable" else None
        return await asyncio.to_thread(
            install, channel, os.path.join(HERE, "install.sh"), user_home(), tag=tag
        )

    async def shortcut(self):
        return shortcut(user_home(), settings_folder())

    async def remember_shortcut(self, appid):
        folder = settings_folder()
        return remember(folder, appid) if folder else False

    async def _main(self):
        pass

    async def _unload(self):
        pass
