"""Unit tests for selftestrequest.py: python3 -m unittest discover -s test/device"""

import contextlib
import io
import json
import os
import tempfile
import unittest

import selftestrequest

SHA = "a" * 40
IMAGE = "Galleon-x86_64.AppImage"


class SelfTestRequestTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = os.path.join(self.tmp.name, "home")
        os.mkdir(self.home)
        self.results = os.path.join(self.tmp.name, "results")

    def tearDown(self):
        self.tmp.cleanup()

    def run_cli(self, *args):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = selftestrequest.main(list(args))
        return code, err.getvalue()

    def write(self, *extra):
        return self.run_cli("write", "--home", self.home, "--sha", SHA, "--budget", "600",
                            "--results", self.results, "--check", "selftest.complete", *extra)

    def read(self):
        with open(os.path.join(self.home, selftestrequest.NAME), encoding="utf-8") as handle:
            return json.load(handle)

    def test_writes_a_private_request_that_always_asks_for_the_safeguards(self):
        code, err = self.write("--version", "0.21.0", "--check", "startup.cold",
                               "--profile", "performance", "--payload", "retroarch=payloads/snes/hello.sfc",
                               "--saving", "retroarch", "--handshake", os.path.join(self.tmp.name, "hs"))
        self.assertEqual(code, 0, err)
        record = self.read()
        self.assertEqual(record["checks"], ["selftest.complete", "startup.cold"])
        self.assertEqual(record["payloads"], {"retroarch": "payloads/snes/hello.sfc"})
        self.assertEqual(record["savingPayloads"], ["retroarch"])
        self.assertEqual(record["version"], "0.21.0")
        self.assertEqual((record["readOnlyServer"], record["privacy"], record["abortOnInput"]),
                         (True, True, True))
        self.assertIsNone(record["fakeRomm"])
        self.assertEqual(os.stat(os.path.join(self.home, selftestrequest.NAME)).st_mode & 0o777, 0o600)

    def test_the_fake_romm_is_written_with_its_token_file(self):
        code, err = self.write("--fake-romm-url", "http://127.0.0.1:40123",
                               "--fake-romm-token-file", "/tmp/fake-romm/token")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read()["fakeRomm"],
                         {"baseUrl": "http://127.0.0.1:40123", "tokenFile": "/tmp/fake-romm/token"})

    def test_the_fake_romms_control_is_written_when_given(self):
        code, err = self.write("--fake-romm-url", "http://127.0.0.1:40123",
                               "--fake-romm-token-file", "/tmp/fake-romm/token",
                               "--fake-romm-control-url", "http://127.0.0.1:40124")
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read()["fakeRomm"],
                         {"baseUrl": "http://127.0.0.1:40123", "tokenFile": "/tmp/fake-romm/token",
                          "controlUrl": "http://127.0.0.1:40124"})

    def test_a_fake_romm_off_loopback_or_half_given_is_refused(self):
        for extra in (("--fake-romm-url", "http://192.168.1.2:80", "--fake-romm-token-file", "/t"),
                      ("--fake-romm-url", "http://127.0.0.1:80/x", "--fake-romm-token-file", "/t"),
                      ("--fake-romm-url", "http://127.0.0.1:70000", "--fake-romm-token-file", "/t"),
                      ("--fake-romm-url", "http://127.0.0.1:80", "--fake-romm-token-file", "t"),
                      ("--fake-romm-url", "http://127.0.0.1:80"),
                      ("--fake-romm-token-file", "/t"),
                      ("--fake-romm-url", "http://127.0.0.1:80", "--fake-romm-token-file", "/t",
                       "--fake-romm-control-url", "http://192.168.1.2:81"),
                      ("--fake-romm-url", "http://127.0.0.1:80", "--fake-romm-token-file", "/t",
                       "--fake-romm-control-url", "http://127.0.0.1:81/stop"),
                      ("--fake-romm-control-url", "http://127.0.0.1:81")):
            with self.subTest(extra=extra):
                code, _ = self.write(*extra)
                self.assertEqual(code, selftestrequest.ERROR_EXIT)
                self.assertFalse(os.path.exists(os.path.join(self.home, selftestrequest.NAME)))

    def test_no_version_leaves_the_field_out(self):
        self.assertEqual(self.write()[0], 0)
        self.assertNotIn("version", self.read())

    def test_the_deadline_is_written_as_a_utc_time(self):
        self.assertEqual(self.write("--deadline", "1791892800")[0], 0)
        self.assertEqual(self.read()["deadline"], "2026-10-13T12:00:00Z")

    def test_no_deadline_leaves_the_field_out(self):
        self.assertEqual(self.write()[0], 0)
        self.assertNotIn("deadline", self.read())

    def test_the_steam_target_is_written_as_a_string(self):
        self.assertEqual(self.write("--steam-target", "17293822569102704640")[0], 0)
        self.assertEqual(self.read()["steamTarget"], "17293822569102704640")

    def test_no_steam_target_leaves_the_field_out(self):
        self.assertEqual(self.write()[0], 0)
        self.assertNotIn("steamTarget", self.read())

    def test_the_playlist_is_written_with_its_variant_only_when_given(self):
        self.assertEqual(self.write("--playlist", "retroarch=roms/psx/two.m3u",
                                    "--playlist-variant", "pcsx_rearmed")[0], 0)
        self.assertEqual(self.read()["playlist"], {
            "emulator": "retroarch", "payload": "roms/psx/two.m3u", "variant": "pcsx_rearmed"})
        self.assertEqual(self.write("--playlist", "retroarch=roms/psx/two.m3u")[0], 0)
        # Left out rather than null, for the emulator's own choice.
        self.assertEqual(self.read()["playlist"], {
            "emulator": "retroarch", "payload": "roms/psx/two.m3u"})

    def test_no_playlist_leaves_the_field_out(self):
        self.assertEqual(self.write()[0], 0)
        self.assertNotIn("playlist", self.read())

    def test_a_playlist_outside_the_home_or_a_lone_variant_is_refused(self):
        for extra in (("--playlist", "retroarch=/roms/two.m3u"),
                      ("--playlist", "retroarch=roms/psx/two.m3u", "--playlist-variant", ""),
                      ("--playlist-variant", "pcsx_rearmed")):
            with self.subTest(extra=extra):
                code, _ = self.write(*extra)
                self.assertEqual(code, selftestrequest.ERROR_EXIT)
                self.assertFalse(os.path.exists(os.path.join(self.home, selftestrequest.NAME)))

    def make_run(self, root, sha, mtime, image=True, summary=True, built_at="2026-12-08T02:00:00.000Z"):
        folder = os.path.join(root, sha)
        os.makedirs(os.path.join(folder, "results"))
        os.makedirs(os.path.join(folder, "bundle"))
        if image:
            with open(os.path.join(folder, IMAGE), "wb") as handle:
                handle.write(sha.encode())
        if built_at is not None:
            with open(os.path.join(folder, "bundle", "build-info.json"), "w", encoding="utf-8") as handle:
                json.dump({"sha": sha, "builtAt": built_at}, handle)
        if summary:
            path = os.path.join(folder, "results", "summary.json")
            with open(path, "w", encoding="utf-8") as handle:
                handle.write("{}")
            os.utime(path, (mtime, mtime))
        return folder

    def test_the_build_before_is_the_newest_other_run_that_left_a_summary(self):
        root = os.path.join(self.tmp.name, "runs")
        self.make_run(root, SHA, 300)
        self.make_run(root, "b" * 40, 100)
        newest = self.make_run(root, "c" * 40, 200)
        self.make_run(root, "d" * 40, 250, summary=False)
        self.make_run(root, "e" * 40, 260, image=False)
        os.mkdir(os.path.join(root, "not-a-run"))
        code, err = self.write("--previous-from", root, "--image-name", IMAGE)
        self.assertEqual(code, 0, err)
        self.assertEqual(self.read()["previousBuild"], {
            "commit": "c" * 40, "image": os.path.join(newest, IMAGE),
            "builtAt": "2026-12-08T02:00:00.000Z"})

    def test_an_image_that_is_a_link_is_never_named(self):
        root = os.path.join(self.tmp.name, "runs")
        folder = self.make_run(root, "b" * 40, 100, image=False)
        os.symlink("/etc/passwd", os.path.join(folder, IMAGE))
        self.assertEqual(self.write("--previous-from", root, "--image-name", IMAGE)[0], 0)
        self.assertNotIn("previousBuild", self.read())

    def test_a_date_that_cannot_be_read_is_left_empty(self):
        root = os.path.join(self.tmp.name, "runs")
        self.make_run(root, "b" * 40, 100, built_at="yesterday")
        self.assertEqual(self.write("--previous-from", root, "--image-name", IMAGE)[0], 0)
        self.assertEqual(self.read()["previousBuild"]["builtAt"], "")
        os.unlink(os.path.join(root, "b" * 40, "bundle", "build-info.json"))
        self.assertEqual(self.write("--previous-from", root, "--image-name", IMAGE)[0], 0)
        self.assertEqual(self.read()["previousBuild"]["builtAt"], "")

    def test_no_run_before_or_no_test_root_leaves_the_field_out(self):
        root = os.path.join(self.tmp.name, "runs")
        self.make_run(root, SHA, 100)
        for where in (root, os.path.join(self.tmp.name, "missing")):
            with self.subTest(where=where):
                self.assertEqual(self.write("--previous-from", where, "--image-name", IMAGE)[0], 0)
                self.assertNotIn("previousBuild", self.read())

    def test_the_previous_build_options_go_together_and_name_a_file(self):
        root = os.path.join(self.tmp.name, "runs")
        for extra in (("--previous-from", root), ("--image-name", IMAGE),
                      ("--previous-from", root, "--image-name", "x/" + IMAGE)):
            with self.subTest(extra=extra):
                self.assertEqual(self.write(*extra)[0], selftestrequest.ERROR_EXIT)
                self.assertFalse(os.path.exists(os.path.join(self.home, selftestrequest.NAME)))

    def test_a_build_before_that_is_this_one_or_not_a_path_is_refused(self):
        for previous in ((SHA, "/runs/x.AppImage", ""), ("b" * 40, "x.AppImage", ""),
                         ("b" * 39, "/runs/x.AppImage", ""), ("b" * 40, "/runs/x.AppImage", "today")):
            with self.subTest(previous=previous):
                with self.assertRaises(selftestrequest.RequestError):
                    selftestrequest.request(SHA, None, 600, self.results, None, ["selftest.complete"],
                                            [], {}, [], [], previous=previous)

    def test_refuses_what_the_app_would_refuse_and_writes_nothing(self):
        cases = [
            ("--sha", "abc"),
            ("--version", "0.21.0; rm"),
            ("--budget", "0"),
            ("--results", "relative/results"),
            ("--handshake", "relative/hs"),
            ("--saving", "dolphin"),
            ("--deadline", "0"),
            ("--steam-target", "123; rm"),
            ("--steam-target", ""),
        ]
        for flag, value in cases:
            with self.subTest(flag=flag):
                args = ["write", "--home", self.home, "--sha", SHA, "--budget", "600",
                        "--results", self.results, "--check", "selftest.complete"]
                if flag in args:
                    args[args.index(flag) + 1] = value
                else:
                    args += [flag, value]
                code, _ = self.run_cli(*args)
                self.assertEqual(code, selftestrequest.ERROR_EXIT)
                self.assertFalse(os.path.exists(os.path.join(self.home, selftestrequest.NAME)))

    def test_no_check_is_refused(self):
        code, _ = self.run_cli("write", "--home", self.home, "--sha", SHA, "--budget", "600",
                               "--results", self.results)
        self.assertEqual(code, selftestrequest.ERROR_EXIT)

    def test_a_home_that_is_a_link_is_never_written_through(self):
        os.rmdir(self.home)
        elsewhere = os.path.join(self.tmp.name, "owner")
        os.mkdir(elsewhere)
        os.symlink(elsewhere, self.home)
        self.assertEqual(self.write()[0], selftestrequest.ERROR_EXIT)
        self.assertEqual(os.listdir(elsewhere), [])

    def test_remove_never_reaches_through_a_linked_home(self):
        os.rmdir(self.home)
        elsewhere = os.path.join(self.tmp.name, "owner")
        os.mkdir(elsewhere)
        with open(os.path.join(elsewhere, selftestrequest.NAME), "w", encoding="utf-8") as handle:
            handle.write("{}")
        os.symlink(elsewhere, self.home)
        self.assertEqual(self.run_cli("remove", "--home", self.home)[0], selftestrequest.ERROR_EXIT)
        self.assertEqual(os.listdir(elsewhere), [selftestrequest.NAME])

    def test_a_link_where_the_request_goes_is_replaced_not_followed(self):
        owner = os.path.join(self.tmp.name, "owner.json")
        with open(owner, "w", encoding="utf-8") as handle:
            handle.write("{}")
        os.symlink(owner, os.path.join(self.home, selftestrequest.NAME))
        self.assertEqual(self.write()[0], 0)
        self.assertFalse(os.path.islink(os.path.join(self.home, selftestrequest.NAME)))
        with open(owner, encoding="utf-8") as handle:
            self.assertEqual(handle.read(), "{}")

    def test_remove_takes_the_request_and_the_taken_copy(self):
        self.write()
        os.rename(os.path.join(self.home, selftestrequest.NAME),
                  os.path.join(self.home, selftestrequest.TAKEN))
        self.write()
        self.assertEqual(self.run_cli("remove", "--home", self.home)[0], 0)
        self.assertEqual(os.listdir(self.home), [])
        self.assertEqual(self.run_cli("remove", "--home", self.home)[0], 0)


if __name__ == "__main__":
    unittest.main()
