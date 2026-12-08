"""
The Decky backend against real Unix sockets standing in for Galleon.

Each case serves one connection the way a Galleon (or a broken one) would,
so what is tested is the bytes on the wire, not a mock of the socket module.
"""

import asyncio
import json
import os
import socket
import tempfile
import threading
import unittest
from unittest import mock

import main


class FakeGalleon:
    """Listen on a socket in a private folder and answer one connection."""

    def __init__(self, reply):
        self.folder = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.folder.name, "core.sock")
        self.server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.server.bind(self.path)
        self.server.listen(1)
        self.reply = reply
        self.received = None
        self.thread = threading.Thread(target=self.serve, daemon=True)
        self.thread.start()

    def serve(self):
        conn, _ = self.server.accept()
        with conn:
            data = b""
            while b"\n" not in data:
                chunk = conn.recv(4096)
                if not chunk:
                    break
                data += chunk
            self.received = data
            self.reply(conn)

    def close(self):
        self.thread.join(timeout=10)
        self.server.close()
        self.folder.cleanup()


def answer_with(payload):
    return lambda conn: conn.sendall(payload)


STATUS = {
    "connected": True,
    "playing": {"romId": 12},
    "downloads": [],
    "pendingUploads": [],
    "savesUploaded": "all-uploaded",
    "idle": False,
    "busy": "game-running",
}


class AskTest(unittest.TestCase):
    def serve(self, reply):
        fake = FakeGalleon(reply)
        self.addCleanup(fake.close)
        return fake

    def test_an_answer_comes_back_whole(self):
        line = json.dumps({"id": 1, "ok": True, "result": STATUS}) + "\n"
        fake = self.serve(answer_with(line.encode()))
        reply = main.ask("status", fake.path)
        self.assertEqual(reply, {"reach": "answered", "answer": json.loads(line)})
        self.assertEqual(json.loads(fake.received), {"id": 1, "cmd": "status"})

    def test_an_answer_split_across_writes_is_read_to_its_newline(self):
        line = (json.dumps({"id": 1, "ok": True, "result": STATUS}) + "\n").encode()

        def dribble(conn):
            for i in range(0, len(line), 7):
                conn.sendall(line[i : i + 7])

        fake = self.serve(dribble)
        self.assertEqual(main.ask("status", fake.path)["answer"]["result"], STATUS)

    def test_a_refusal_is_passed_on_as_galleons_own(self):
        line = b'{"id":1,"ok":false,"error":"unknown-command"}\n'
        fake = self.serve(answer_with(line))
        reply = main.ask("quit-emulator", fake.path)
        self.assertEqual(reply["reach"], "answered")
        self.assertEqual(reply["answer"], {"id": 1, "ok": False, "error": "unknown-command"})

    def test_no_socket_file_is_not_running(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "core.sock")
            self.assertEqual(main.ask("status", path), {"reach": "not-running"})

    def test_a_socket_left_by_a_gone_galleon_is_not_running(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "core.sock")
            stale = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            stale.bind(path)
            stale.close()
            self.assertEqual(main.ask("status", path), {"reach": "not-running"})

    def test_a_connection_closed_unanswered_is_unreachable(self):
        # What a failed peer check looks like from outside.
        fake = self.serve(lambda conn: None)
        self.assertEqual(main.ask("status", fake.path), main.unreachable("closed"))

    def test_silence_past_the_timeout_is_unreachable(self):
        hold = threading.Event()
        fake = self.serve(lambda conn: hold.wait(10))
        # After `serve`, so it runs first and the fake can be joined at once.
        self.addCleanup(hold.set)
        self.assertEqual(main.ask("status", fake.path, timeout=0.2), main.unreachable("timeout"))

    def test_an_answer_that_is_not_json_is_unreachable(self):
        fake = self.serve(answer_with(b"hello\n"))
        self.assertEqual(main.ask("status", fake.path), main.unreachable("malformed"))

    def test_json_that_is_not_an_answer_is_unreachable(self):
        for line in (b"[1, 2]\n", b'{"result": 1}\n', b'{"ok": "yes"}\n'):
            with self.subTest(line=line):
                fake = self.serve(answer_with(line))
                self.assertEqual(main.ask("status", fake.path), main.unreachable("malformed"))

    def test_bytes_that_are_not_utf8_are_unreachable(self):
        fake = self.serve(answer_with(b'{"ok": true, "x": "\xff"}\n'))
        self.assertEqual(main.ask("status", fake.path), main.unreachable("malformed"))

    def test_json_nested_past_pythons_limit_is_unreachable(self):
        fake = self.serve(answer_with(b"[" * 200000 + b"\n"))
        self.assertEqual(main.ask("status", fake.path), main.unreachable("malformed"))

    def test_an_answer_with_no_end_stops_at_the_cap(self):
        def flood(conn):
            try:
                conn.sendall(b"x" * (main.MAX_ANSWER_BYTES + 65536))
            except OSError:
                pass

        fake = self.serve(flood)
        self.assertEqual(main.ask("status", fake.path), main.unreachable("too-long"))

    def test_a_path_that_cannot_be_reached_is_unreachable(self):
        with tempfile.NamedTemporaryFile() as plain:
            reply = main.ask("status", os.path.join(plain.name, "core.sock"))
        self.assertEqual(reply["reach"], "unreachable")
        self.assertTrue(reply["reason"].startswith("socket: "))


class SocketPathTest(unittest.TestCase):
    def test_the_sessions_runtime_directory(self):
        path = main.socket_path({"XDG_RUNTIME_DIR": "/run/user/1000"}, uid=5)
        self.assertEqual(path, "/run/user/1000/galleon/core.sock")

    def test_without_one_the_users_own_under_run_user(self):
        for env in ({}, {"XDG_RUNTIME_DIR": ""}, {"XDG_RUNTIME_DIR": "relative/dir"}):
            with self.subTest(env=env):
                self.assertEqual(main.socket_path(env, uid=1000), "/run/user/1000/galleon/core.sock")

    def test_never_tmp(self):
        self.assertFalse(main.socket_path({}, uid=0).startswith("/tmp"))


class PluginTest(unittest.TestCase):
    def test_the_panels_methods_ask_galleon_for_the_right_command(self):
        sent = []

        def fake_ask(cmd, path):
            sent.append((cmd, path))
            return {"reach": "not-running"}

        plugin = main.Plugin()
        with mock.patch.object(main, "ask", fake_ask), mock.patch.object(
            main, "socket_path", lambda: "/run/user/1/galleon/core.sock"
        ):
            self.assertEqual(asyncio.run(plugin.status()), {"reach": "not-running"})
            self.assertEqual(asyncio.run(plugin.quit_game()), {"reach": "not-running"})
            asyncio.run(plugin._main())
            asyncio.run(plugin._unload())
        self.assertEqual(
            sent,
            [
                ("status", "/run/user/1/galleon/core.sock"),
                ("quit-emulator", "/run/user/1/galleon/core.sock"),
            ],
        )


if __name__ == "__main__":
    unittest.main()
