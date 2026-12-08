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


class InstallTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = os.path.join(folder.name, "home")
        os.mkdir(self.home)
        self.script = os.path.join(folder.name, "install.sh")
        self.seen = os.path.join(folder.name, "seen")

    def write_script(self, body):
        with open(self.script, "w") as handle:
            handle.write('printf "%s|%s\\n" "$HOME" "$*" >"' + self.seen + '"\n' + body)

    def test_runs_install_sh_for_the_channel_and_machine_as_the_player(self):
        self.write_script("echo Installed.\n")
        for channel, machine in (("stable", "x86_64"), ("nightly", "aarch64")):
            with self.subTest(channel=channel, machine=machine):
                reply = main.install(channel, self.script, self.home, machine=machine)
                self.assertEqual(reply, {"ok": True})
                with open(self.seen) as handle:
                    self.assertEqual(
                        handle.read(), "%s|--%s --arch %s\n" % (self.home, channel, machine)
                    )

    def test_a_tag_installs_that_release_instead_of_the_channel(self):
        self.write_script("exit 0\n")
        reply = main.install("stable", self.script, self.home, machine="x86_64", tag="v1.0.0-rc.1")
        self.assertEqual(reply, {"ok": True})
        with open(self.seen) as handle:
            self.assertEqual(handle.read(), "%s|--tag v1.0.0-rc.1 --arch x86_64\n" % self.home)
        os.remove(self.seen)
        self.assertEqual(
            main.install("nightly", self.script, self.home, machine="x86_64", tag="canary"),
            {"ok": False, "reason": "unknown-channel"},
        )
        self.assertFalse(os.path.exists(self.seen))

    def test_the_plugins_release_is_read_back_only_when_it_is_a_tag(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertIsNone(main.release_tag(folder))
            path = os.path.join(folder, "release.json")
            for text, want in (
                ('{"tag": "canary"}', "canary"),
                ('{"tag": "v1.0.0"}', "v1.0.0"),
                ('{"tag": "../evil"}', None),
                ('{"tag": ".x"}', None),
                ('{"tag": ""}', None),
                ('{"tag": 1}', None),
                ("[]", None),
                ("nope", None),
            ):
                with self.subTest(text=text):
                    with open(path, "w") as handle:
                        handle.write(text)
                    self.assertEqual(main.release_tag(folder), want)

    def test_a_failed_install_says_why_in_install_shs_own_last_line(self):
        self.write_script('echo "Downloading..."\necho "install.sh: could not download SHA256SUMS" >&2\nexit 1\n')
        reply = main.install("stable", self.script, self.home, machine="x86_64")
        self.assertEqual(
            reply,
            {"ok": False, "reason": "failed", "detail": "install.sh: could not download SHA256SUMS"},
        )

    def test_an_install_that_hangs_is_stopped_with_what_it_started(self):
        trapped = os.path.join(self.home, "trapped")
        child = os.path.join(self.home, "child")
        # A download that hangs: a child of the script, as curl is.
        self.write_script(
            "trap 'touch \"%s\"' EXIT\nsleep 30 &\necho $! >\"%s\"\nwait\n" % (trapped, child)
        )
        reply = main.install("stable", self.script, self.home, machine="x86_64", timeout=0.5)
        self.assertEqual(reply, {"ok": False, "reason": "timeout"})
        # install.sh's own trap ran, so its staging folder would be gone.
        self.assertTrue(os.path.exists(trapped))
        with open(child) as handle:
            pid = int(handle.read())
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    def test_install_sh_runs_without_deckys_own_library_path(self):
        env = main.script_environment(
            {"LD_LIBRARY_PATH": "/tmp/_MEI1/lib", "LD_LIBRARY_PATH_ORIG": "/opt/lib", "PATH": "/bin"},
            "/home/deck",
        )
        self.assertEqual(env, {"LD_LIBRARY_PATH": "/opt/lib", "PATH": "/bin", "HOME": "/home/deck"})
        env = main.script_environment({"LD_LIBRARY_PATH": "/tmp/_MEI1/lib", "HOME": "/root"}, "/home/deck")
        self.assertEqual(env, {"HOME": "/home/deck"})
        self.assertEqual(main.script_environment({"LD_LIBRARY_PATH_ORIG": ""}, "/h"), {"HOME": "/h"})

    def test_the_script_is_started_with_that_environment(self):
        self.write_script('printf "%s" "${LD_LIBRARY_PATH-unset}" >"' + self.seen + '.lib"\n')
        with mock.patch.dict(os.environ, {"LD_LIBRARY_PATH": "/tmp/_MEI1/lib"}):
            main.install("stable", self.script, self.home, machine="x86_64")
        with open(self.seen + ".lib") as handle:
            self.assertEqual(handle.read(), "unset")

    def test_nothing_runs_for_an_unknown_channel_or_machine(self):
        self.write_script("exit 0\n")
        self.assertEqual(
            main.install("beta", self.script, self.home, machine="x86_64"),
            {"ok": False, "reason": "unknown-channel"},
        )
        self.assertEqual(
            main.install("stable", self.script, self.home, machine="riscv64"),
            {"ok": False, "reason": "unsupported-machine"},
        )
        self.assertFalse(os.path.exists(self.seen))

    def test_no_bash_is_a_reply_not_an_exception(self):
        self.write_script("exit 0\n")
        with mock.patch.dict(os.environ, {"PATH": "/nonexistent"}):
            reply = main.install("stable", self.script, self.home, machine="x86_64")
        self.assertEqual(reply, {"ok": False, "reason": "could-not-start: FileNotFoundError"})


class ShortcutTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = os.path.join(folder.name, "home")
        self.settings = os.path.join(folder.name, "settings")

    def test_what_the_shortcut_holds(self):
        made = main.shortcut(self.home, self.settings, armada=False)
        apps = self.home + "/Applications"
        self.assertEqual(made["name"], "Galleon")
        self.assertEqual(made["exe"], apps + "/galleon-steam.sh")
        self.assertEqual(made["startDir"], apps + "/")
        self.assertEqual(made["launchOptions"], "")
        self.assertFalse(made["installed"])
        self.assertEqual(
            made["knownAppids"], [main.shortcut_appid('"%s/galleon-steam.sh"' % apps, "Galleon")]
        )
        armada = main.shortcut(self.home, self.settings, armada=True)
        self.assertEqual(armada["launchOptions"], main.ARMADA_LAUNCH + " %command%")

    def test_installed_once_the_script_is_there(self):
        os.makedirs(self.home + "/Applications")
        open(self.home + "/Applications/galleon-steam.sh", "w").close()
        self.assertTrue(main.shortcut(self.home, self.settings, armada=False)["installed"])

    def test_the_remembered_appid_comes_first(self):
        self.assertTrue(main.remember(self.settings, 3000000001))
        made = main.shortcut(self.home, self.settings, armada=False)
        self.assertEqual(made["knownAppids"][0], 3000000001)
        self.assertEqual(len(made["knownAppids"]), 2)

    def test_only_a_real_appid_is_remembered_or_read_back(self):
        for bad in (0, -1, 1 << 32, True, "123", None, 1.5):
            with self.subTest(bad=bad):
                self.assertFalse(main.remember(self.settings, bad))
        os.makedirs(self.settings, exist_ok=True)
        for text in ("not json", "[1]", '{"appid": "1"}', '{"appid": 0}'):
            with self.subTest(text=text):
                with open(os.path.join(self.settings, main.SHORTCUT_RECORD), "w") as handle:
                    handle.write(text)
                self.assertIsNone(main.read_record(self.settings))

    def test_a_folder_that_cannot_be_written_is_false_not_an_exception(self):
        with tempfile.NamedTemporaryFile() as plain:
            self.assertFalse(main.remember(os.path.join(plain.name, "settings"), 5))

    def test_the_plugins_methods_use_deckys_folders(self):
        env = {"DECKY_USER_HOME": self.home, "DECKY_PLUGIN_SETTINGS_DIR": self.settings}
        plugin = main.Plugin()
        with mock.patch.dict(os.environ, env):
            self.assertTrue(asyncio.run(plugin.remember_shortcut(42)))
            made = asyncio.run(plugin.shortcut())
            with mock.patch.object(main, "install", lambda *args, **kwargs: (args, kwargs)):
                ran = asyncio.run(plugin.install("nightly"))
                with mock.patch.object(main, "release_tag", lambda folder: "canary"):
                    released = asyncio.run(plugin.install("stable"))
                    nightly = asyncio.run(plugin.install("nightly"))
        self.assertEqual(made["knownAppids"][0], 42)
        self.assertEqual(made["exe"], self.home + "/Applications/galleon-steam.sh")
        script = os.path.join(main.HERE, "install.sh")
        self.assertEqual(ran, (("nightly", script, self.home), {"tag": None}))
        self.assertEqual(released, (("stable", script, self.home), {"tag": "canary"}))
        self.assertEqual(nightly, (("nightly", script, self.home), {"tag": None}))
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertFalse(asyncio.run(plugin.remember_shortcut(42)))


class HomeTest(unittest.TestCase):
    def test_deckys_name_for_it_first_then_home(self):
        self.assertEqual(main.user_home({"DECKY_USER_HOME": "/home/deck", "HOME": "/root"}), "/home/deck")
        self.assertEqual(main.user_home({"HOME": "/home/nova"}), "/home/nova")
        self.assertEqual(main.user_home({"DECKY_USER_HOME": "rel", "HOME": "/home/nova"}), "/home/nova")

    def test_settings_folder_only_from_decky(self):
        self.assertEqual(main.settings_folder({"DECKY_PLUGIN_SETTINGS_DIR": "/s"}), "/s")
        self.assertIsNone(main.settings_folder({}))
