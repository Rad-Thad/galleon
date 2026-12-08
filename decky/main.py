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
import socket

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


class Plugin:
    """The methods the panel calls by name through Decky."""

    async def status(self):
        return await asyncio.to_thread(ask, "status", socket_path())

    async def quit_game(self):
        # The same request as holding Start: Galleon asks its emulator to save
        # and close, and is back in front once it has (`Launcher.stop`).
        return await asyncio.to_thread(ask, "quit-emulator", socket_path())

    async def _main(self):
        pass

    async def _unload(self):
        pass
