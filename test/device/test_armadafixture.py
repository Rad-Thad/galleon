"""Unit tests for armadafixture.py: python3 -m unittest discover -s test/device"""

import configparser
import contextlib
import io
import json
import os
import signal
import stat
import subprocess
import tempfile
import unittest

import armadafixture
import powerprofile
import signin


class ArmadaFixtureTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = os.path.join(self.tmp.name, "nova")

    def tearDown(self):
        self.tmp.cleanup()

    def make(self, **options):
        return armadafixture.make(self.root, **options)

    def stand_in(self, argv):
        # A group of its own, so a test that fails can take the window the
        # stand-in started with it rather than leave it running.
        return subprocess.Popen(argv, start_new_session=True)

    def put_away(self, child):
        # The whole group, even once the stand-in itself has exited: a stand-in
        # killed outright leaves its window behind in the group.
        with contextlib.suppress(ProcessLookupError):
            os.killpg(child.pid, signal.SIGKILL)
        child.wait()

    def power(self, *args):
        done = subprocess.run(
            [os.path.join(self.root, "usr", "bin", "armada-power"), *args],
            capture_output=True,
            text=True,
            check=False,
        )
        return done.returncode, done.stdout

    def read(self, path):
        with open(os.path.join(self.root, path), encoding="utf-8") as handle:
            return handle.read()

    def test_armadas_appimages_are_in_the_homes_applications_and_note_their_arguments(self):
        made = self.make()
        self.assertEqual(made["home"], os.path.join(self.root, "home", "nova"))
        for name in ("ARMSX2", "melonDS"):
            path = os.path.join(made["home"], "Applications", f"{name}.AppImage")
            self.assertTrue(os.stat(path).st_mode & stat.S_IXUSR, name)
        script = os.path.join(made["home"], "Applications", "melonDS.AppImage")
        child = self.stand_in([script, "--fullscreen", "game.nds"])
        try:
            args = os.path.join(self.root, "stub-args", "melonDS")
            for _ in range(100):
                if os.path.exists(args) and os.path.getsize(args):
                    break
                subprocess.run(["sleep", "0.05"], check=True)
            child.terminate()
            self.assertEqual(child.wait(timeout=10), 0)
        finally:
            self.put_away(child)
        with open(args, encoding="utf-8") as handle:
            self.assertEqual(handle.read(), "--fullscreen\ngame.nds\n")

    def test_an_appimage_stopped_while_it_notes_its_arguments_still_exits_cleanly(self):
        # The notes file is made a FIFO with no reader, so the stand-in is held
        # inside the write that a caller watches for, and the stop lands there
        # every time rather than only when the machine is busy.
        made = self.make()
        args = os.path.join(self.root, "stub-args", "melonDS")
        os.mkfifo(args)
        script = os.path.join(made["home"], "Applications", "melonDS.AppImage")
        child = self.stand_in([script, "game.nds"])
        try:
            wchan = f"/proc/{child.pid}/wchan"
            for _ in range(200):
                with open(wchan, encoding="utf-8") as handle:
                    if handle.read() == "wait_for_partner":
                        break
                subprocess.run(["sleep", "0.02"], check=True)
            else:
                self.fail("the stand-in never opened its notes file")
            child.terminate()
            self.assertEqual(child.wait(timeout=10), 0)
        finally:
            self.put_away(child)

    def test_the_bios_folder_holds_a_file_unless_left_out(self):
        bios = os.path.join("home", "nova", ".config", "ARMSX2", "bios")
        self.make()
        self.assertEqual(os.listdir(os.path.join(self.root, bios)), ["fixture-bios.bin"])
        other = armadafixture.make(os.path.join(self.tmp.name, "other"), bios=False)
        self.assertFalse(os.path.exists(os.path.join(other["root"], bios)))

    def test_retroarch_is_a_system_flatpak_with_armadas_folders_and_no_gamepad_hotkeys(self):
        made = self.make()
        config = os.path.join(made["home"], ".var", "app", "org.libretro.RetroArch", "config", "retroarch")
        for folder in ("cores", "system", "saves"):
            self.assertTrue(os.path.isdir(os.path.join(config, folder)), folder)
        with open(os.path.join(config, "retroarch.cfg"), encoding="utf-8") as handle:
            self.assertIn('input_quit_gamepad_combo = "0"', handle.read())
        self.assertIn(
            "name=org.libretro.RetroArch",
            self.read("var/lib/flatpak/app/org.libretro.RetroArch/current/active/metadata"),
        )

    def test_the_card_is_an_ext4_mount_with_its_label_link(self):
        made = self.make(user="armada")
        self.assertEqual(made["card"], "/run/media/armada/NovaSD")
        self.assertIn("/dev/mmcblk1p1 /run/media/armada/NovaSD ext4 ", self.read("proc/self/mounts"))
        self.assertTrue(os.path.isdir(os.path.join(self.root, "run", "media", "armada", "NovaSD")))
        link = os.path.join(self.root, "dev", "disk", "by-label", "NovaSD")
        self.assertEqual(os.readlink(link), "../../mmcblk1p1")
        self.assertTrue(os.path.exists(link))

    def test_an_unmounted_card_leaves_only_the_root_in_the_mount_table(self):
        made = self.make(card=False)
        self.assertIsNone(made["card"])
        self.assertEqual(self.read("proc/self/mounts"), "/dev/mmcblk0p9 / ext4 rw 0 0\n")
        self.assertFalse(os.path.exists(os.path.join(self.root, "run", "media")))
        self.assertFalse(os.path.lexists(os.path.join(self.root, "dev", "disk", "by-label", "NovaSD")))

    def test_the_screen_is_the_novas_4_3_panel(self):
        made = self.make()
        self.assertEqual(made["screen"], {"width": 1280, "height": 960, "refreshHz": 120})
        self.assertEqual(self.read("sys/class/drm/card0-DSI-1/modes"), "1280x960\n")
        self.assertEqual(self.read("sys/class/drm/card0-DSI-1/status"), "connected\n")

    def test_armada_power_answers_profile_and_status_for_each_factory_profile(self):
        made = self.make()
        self.assertEqual(made["profile"], "balanced")
        self.assertIn("[profile.eco]", self.read("usr/share/armada/power-profiles.conf"))
        self.assertEqual(self.power("profile"), (0, "Balanced\n"))
        for name, label in (("performance", "Performance"), ("eco", "Eco"), ("balanced", "Balanced")):
            self.assertEqual(self.power("profile", name), (0, f"{label}\n"))
            code, status = self.power("status")
            self.assertEqual(code, 0)
            self.assertIn(f"profile={name}\n", status)
            cap = armadafixture.PROFILES[name]["max"]
            self.assertIn(f"cpu_caps={{0: 2016000, 7: {cap}}}", status)
            self.assertEqual(
                self.read(f"{armadafixture.POLICY}/scaling_governor").strip(),
                armadafixture.PROFILES[name]["governor"],
            )
        self.assertEqual(self.power("profile", "turbo")[0], 2)
        self.assertEqual(self.power("profile"), (0, "Balanced\n"))

    def test_each_profiles_clocks_are_what_the_factory_conf_sets_on_the_novas_soc(self):
        self.make()
        conf = configparser.ConfigParser(interpolation=None)
        conf.read(os.path.join(self.root, "usr", "share", "armada", "power-profiles.conf"))
        for name, clocks in armadafixture.PROFILES.items():
            section = f"profile.{name}"
            self.assertEqual(clocks["governor"], conf.get(section, "cpu_governor"), name)
            self.assertEqual(clocks["label"], conf.get(section, "label"), name)
            level = conf.get(section, "cpu_underclock")
            if level != "none":
                self.assertEqual(clocks["max"], conf.getint(f"underclock.SM8550.{level}", "cpu_max_policy7"), name)

    def test_the_power_profile_helper_reads_and_switches_it_as_on_the_nova(self):
        self.make()
        power = powerprofile.Power(os.path.join(self.root, "usr", "bin", "armada-power"), self.root)
        self.assertEqual(power.current(), "balanced")
        self.assertTrue(power.switch("performance"))
        self.assertTrue(power.in_force("performance"))

    def test_without_armada_power_there_is_neither_the_program_nor_the_profiles(self):
        made = self.make(power=False)
        self.assertIsNone(made["profile"])
        self.assertFalse(os.path.exists(os.path.join(self.root, "usr", "bin", "armada-power")))
        self.assertFalse(os.path.exists(os.path.join(self.root, "usr", "share", "armada")))

    def test_stock_rommix_signin_is_plain_text_and_imported_as_on_the_nova(self):
        made = self.make(server="http://127.0.0.1:40123", token="fake-token")
        credentials = os.path.join(made["home"], "rommix", "config", "credentials.bin")
        self.assertEqual(stat.S_IMODE(os.stat(credentials).st_mode), 0o600)
        with open(credentials, "rb") as handle:
            self.assertEqual(handle.read(4), b"RAW1")
        source, server, tokens = signin.find_signin(made["home"], None, {})
        self.assertEqual(source, "rommix")
        self.assertEqual(server["baseUrl"], "http://127.0.0.1:40123")
        self.assertEqual(tokens["accessToken"], "fake-token")

    def test_stock_rommix_can_hold_a_client_token_instead(self):
        made = self.make(server="http://127.0.0.1:40123", token="rmm_fake", rommix_client_token=True)
        source, server, tokens = signin.find_signin(made["home"], None, {})
        self.assertEqual(source, "rommix")
        self.assertEqual(server["authMode"], "token")
        self.assertEqual((tokens.get("clientToken"), tokens.get("accessToken")), ("rmm_fake", None))

    def test_without_rommix_there_is_nothing_to_import(self):
        made = self.make(rommix=False)
        self.assertEqual(signin.find_signin(made["home"], None, {})[0], None)

    def test_a_root_already_holding_files_is_refused(self):
        os.makedirs(self.root)
        with open(os.path.join(self.root, "owner"), "w", encoding="utf-8") as handle:
            handle.write("keep\n")
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(armadafixture.main(["make", self.root]), 1)
        self.assertEqual(os.listdir(self.root), ["owner"])

    def test_make_prints_what_it_made(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(armadafixture.main(["make", self.root, "--no-card"]), 0)
        described = json.loads(out.getvalue())
        self.assertEqual(described["root"], self.root)
        self.assertIsNone(described["card"])
        self.assertEqual(described["bin"], os.path.join(self.root, "usr", "bin"))


if __name__ == "__main__":
    unittest.main()
