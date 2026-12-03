"""Unit tests for the device bridge. Run: python3 -m unittest discover -s tools/device-bridge"""

from __future__ import annotations

import io
import json
import os
import signal
import struct
import sys
import tarfile
import tempfile
import time
import unittest
import zlib
from pathlib import Path
from unittest import mock

import galleon_device_bridge as bridge


def png(extra_chunks: list[tuple[bytes, bytes]]) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 0, 0, 0, 0)
    idat = zlib.compress(b"\x00\x00")
    parts = [b"\x89PNG\r\n\x1a\n", chunk(b"IHDR", ihdr)]
    parts += [chunk(kind, data) for kind, data in extra_chunks]
    parts += [chunk(b"IDAT", idat), chunk(b"IEND", b"")]
    return b"".join(parts)


class WindowTests(unittest.TestCase):
    def test_simple_window(self):
        window = bridge.parse_window("01:00-07:00")
        self.assertTrue(bridge.in_window(60, window))
        self.assertTrue(bridge.in_window(6 * 60 + 59, window))
        self.assertFalse(bridge.in_window(7 * 60, window))
        self.assertFalse(bridge.in_window(0, window))

    def test_window_across_midnight(self):
        window = bridge.parse_window("22:30-06:00")
        self.assertTrue(bridge.in_window(23 * 60, window))
        self.assertTrue(bridge.in_window(5 * 60, window))
        self.assertFalse(bridge.in_window(12 * 60, window))

    def test_equal_ends_mean_any_hour(self):
        # A device's config, or the Deck's profile, uses this to test whenever it is
        # idle and charging.
        window = bridge.parse_window("00:00-00:00")
        for minutes in (0, 7 * 60, 12 * 60, 23 * 60 + 59):
            self.assertTrue(bridge.in_window(minutes, window))

    def test_bad_window(self):
        with self.assertRaises(bridge.BridgeError):
            bridge.parse_window("1am-7am")


class PowerTests(unittest.TestCase):
    def make(self, root: Path, name: str, **files: str) -> None:
        (root / name).mkdir(parents=True)
        for key, value in files.items():
            (root / name / key).write_text(value + "\n")

    def test_reads_battery_and_charger(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.make(root, "battery", type="Battery", capacity="72", status="Charging")
            self.make(root, "usb", type="USB", online="1")
            power = bridge.read_power(root)
        self.assertEqual(power, {"acOnline": True, "batteryPct": 72, "batteryStatus": "Charging"})
        self.assertTrue(bridge.power_ok(power, True, 40)[0])

    def test_needs_charger_and_level(self):
        on_battery = {"acOnline": False, "batteryPct": 90, "batteryStatus": "Discharging"}
        self.assertFalse(bridge.power_ok(on_battery, True, 40)[0])
        low = {"acOnline": True, "batteryPct": 30, "batteryStatus": "Charging"}
        self.assertFalse(bridge.power_ok(low, True, 40)[0])
        self.assertTrue(bridge.power_ok(on_battery, False, 40)[0])


class ProcessTests(unittest.TestCase):
    def fake_proc(self, root: Path, pid: int, comm: str, cmdline: list[str] | None = None) -> None:
        (root / str(pid)).mkdir()
        (root / str(pid) / "comm").write_text(comm + "\n")
        if cmdline is not None:
            (root / str(pid) / "cmdline").write_bytes(b"\0".join(a.encode() for a in cmdline))

    def test_exact_names_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.fake_proc(root, 100, "retroarch")
            self.fake_proc(root, 101, "retroarch-helper")
            procs = bridge.running_processes(root)
        self.assertEqual(bridge.busy_names(["retroarch", "ppsspp"], procs), ["retroarch"])
        self.assertEqual(bridge.busy_names(["retro"], procs), [])

    def test_idle_galleon_is_not_busy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.fake_proc(root, 200, "galleon")
            self.fake_proc(root, 201, "reaper", ["reaper", "SteamLaunch", "AppId=123", "--", "x"])
            procs = bridge.running_processes(root)
            idle = {"idle": True, "steamAppId": "123"}
            self.assertEqual(bridge.busy_names(["galleon", "reaper"], procs, idle, root), [])
            self.assertEqual(bridge.busy_names(["galleon", "reaper"], procs, None, root), ["galleon", "reaper"])
            self.fake_proc(root, 202, "reaper", ["reaper", "SteamLaunch", "AppId=999"])
            procs = bridge.running_processes(root)
            self.assertEqual(bridge.busy_names(["galleon", "reaper"], procs, idle, root), ["reaper"])

    def test_idle_state_must_be_fresh(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "galleon").mkdir()
            state = Path(tmp) / "galleon" / "state.json"
            state.write_text(json.dumps({"idle": True, "steamAppId": "5"}))
            self.assertIsNotNone(bridge.galleon_idle_state(tmp))
            old = time.time() - 600
            os.utime(state, (old, old))
            self.assertIsNone(bridge.galleon_idle_state(tmp))


class RedactorTests(unittest.TestCase):
    def setUp(self):
        self.redactor = bridge.Redactor(["romm.myhouse.example", "playerone", "armada"])

    def test_removes_secrets_and_addresses(self):
        text = "\n".join(
            [
                "GET http://192.0.2.50:8080/api/heartbeat ok",
                "Authorization: Bearer abcdefghijklmnop",
                '{"clientToken": "rmm_FAKEFAKEFAKE0000", "username": "playerone"}',
                "pair at http://romm.myhouse.example/pair/device?user_code=FAKE-0000",
                "user_code=FAKE-1111 device_code: zzzzzzzz",
                "mail someone@example.com, host nova-box.local, mac aa:bb:cc:dd:ee:ff",
                "fe80::1c2d:3e4f:5a6b:7c8d and 2001:db8:0:0:1:0:0:1",
                "path /var/home/somebody/galleon and userdata/12345678/config",
            ]
        )
        out = self.redactor.redact(text)
        for secret in (
            "192.0.2.50",
            "abcdefghijklmnop",
            "rmm_FAKEFAKEFAKE0000",
            "playerone",
            "romm.myhouse.example",
            "FAKE-0000",
            "FAKE-1111",
            "zzzzzzzz",
            "someone@example.com",
            "nova-box.local",
            "aa:bb:cc:dd:ee:ff",
            "fe80::1c2d",
            "2001:db8",
            "somebody",
            "12345678",
        ):
            self.assertNotIn(secret, out, secret)
        self.assertEqual(self.redactor.leaks(out), [])

    def test_keeps_ordinary_text(self):
        text = "12:30:45 frame p95 16.7 ms on /run/armada/perf-state.json, Mesa 26.2.3, https://github.com/x/y"
        self.assertEqual(self.redactor.redact(text), text)

    def test_default_os_and_model_names_stay_readable(self):
        # The Deck's host name is its distribution's default, not an identity.
        redactor = bridge.Redactor(["bazzite", "galileo", "jupiter"])
        out = redactor.redact("Bazzite 43 on a Galileo /var/home/bazzite/x")
        self.assertEqual(out, "Bazzite 43 on a Galileo ~/x")
        self.assertEqual(redactor.leaks(out), [])

    def test_leak_detection(self):
        self.assertIn("token", self.redactor.leaks("rmm_FAKEFAKE2222"))
        self.assertIn("ipv4", self.redactor.leaks("198.51.100.2"))
        self.assertEqual(self.redactor.leaks("127.0.0.1"), [])


class PngTests(unittest.TestCase):
    def test_strips_text_chunks(self):
        data = png([(b"tEXt", b"Comment\x00server at 198.51.100.2"), (b"eXIf", b"x" * 10)])
        clean = bridge.strip_png(data)
        self.assertIsNotNone(clean)
        self.assertNotIn(b"tEXt", clean)
        self.assertNotIn(b"eXIf", clean)
        self.assertIn(b"IDAT", clean)

    def test_rejects_non_png(self):
        self.assertIsNone(bridge.strip_png(b"GIF89a"))


class SanitizeTreeTests(unittest.TestCase):
    def test_publishes_only_safe_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            src, dst = Path(tmp) / "src", Path(tmp) / "dst"
            (src / "logs").mkdir(parents=True)
            (src / "shots").mkdir()
            (src / "summary.json").write_text('{"status": "complete", "server": "http://203.0.113.3"}')
            (src / "logs" / "app.log").write_text("token rmm_FAKEFAKE1111 ok\n")
            (src / "shots" / "home.png").write_bytes(png([]))
            (src / "core.dump").write_bytes(b"\x7fELF")
            os.symlink("/etc/passwd", src / "link.txt")
            report = bridge.sanitize_tree(src, dst, bridge.Redactor([]))
            self.assertIn("summary.json", report["published"])
            self.assertIn("logs/app.log", report["published"])
            self.assertIn("shots/home.png", report["published"])
            self.assertIn("core.dump", report["dropped"])
            self.assertIn("link.txt", report["dropped"])
            self.assertNotIn("203.0.113.3", (dst / "summary.json").read_text())
            self.assertNotIn("rmm_", (dst / "logs" / "app.log").read_text())


class ArchiveTests(unittest.TestCase):
    def test_refuses_path_escape(self):
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / "b.tar.gz"
            with tarfile.open(archive, "w:gz") as tar:
                info = tarfile.TarInfo("../evil.sh")
                info.size = 2
                tar.addfile(info, io.BytesIO(b"hi"))
            with self.assertRaises(bridge.BridgeError):
                bridge.safe_extract(archive, Path(tmp) / "out")

    def test_sums(self):
        sums = bridge.parse_sums("a" * 64 + "  Galleon-arm64.AppImage\n" + "b" * 64 + " *x.tar.gz\nnoise\n")
        self.assertEqual(sums, {"Galleon-arm64.AppImage": "a" * 64, "x.tar.gz": "b" * 64})


class ResultsBranchTests(unittest.TestCase):
    def test_index_and_pruning(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, staged = Path(tmp) / "repo", Path(tmp) / "staged"
            staged.mkdir()
            (staged / "summary.json").write_text("{}")
            shas = [f"{i:040x}" for i in range(1, 5)]
            for sha in shas:
                bridge.stage_results(repo, staged, sha, {"sha": sha, "status": "complete"}, keep=2)
            kept = sorted(p.name for p in (repo / "results").iterdir() if p.is_dir())
            self.assertEqual(kept, sorted(shas[-2:]))
            index = json.loads((repo / "results" / "index.json").read_text())
            self.assertEqual(index[0]["sha"], shas[-1])
            latest = json.loads((repo / "results" / "latest.json").read_text())
            self.assertEqual(latest["sha"], shas[-1])

    def test_each_device_keeps_its_own_run_of_a_commit(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo, staged = Path(tmp) / "repo", Path(tmp) / "staged"
            staged.mkdir()
            sha = "e" * 40
            deck = {"profile": "deck", "machine": "x86_64"}
            nova = {"profile": "nova", "machine": "aarch64"}
            for device, status in ((deck, "complete"), (nova, "partial"), (deck, "error")):
                (staged / "summary.json").write_text(json.dumps({"status": status}))
                entry = bridge.summarize({"status": status, "checks": []}, sha, {"device": device})
                bridge.stage_results(repo, staged, sha, entry, keep=5)
            results = repo / "results"
            index = json.loads((results / "index.json").read_text())
            self.assertEqual([(e["device"]["profile"], e["status"]) for e in index],
                             [("deck", "error"), ("nova", "partial")])
            self.assertEqual([e["path"] for e in index],
                             [f"results/{sha}@deck/summary.json", f"results/{sha}/summary.json"])
            self.assertEqual(json.loads((results / f"{sha}@deck" / "summary.json").read_text())["status"], "error")
            self.assertEqual(json.loads((results / sha / "summary.json").read_text())["status"], "partial")
            # A bridge-1 entry has no device: it is the Nova's, and keeps its folder.
            self.assertEqual(bridge.entry_key({"sha": sha}), sha)
            bridge.stage_results(repo, staged, "f" * 40, {"sha": "f" * 40, "device": deck}, keep=2)
            kept = sorted(p.name for p in results.iterdir() if p.is_dir())
            self.assertEqual(kept, sorted([f"{sha}@deck", f"{'f' * 40}@deck"]))

    def test_prune_runs_keeps_newest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for i in range(5):
                path = root / f"{i:040x}"
                path.mkdir()
                os.utime(path, (1000 + i, 1000 + i))
            (root / "launch.sh").write_text("")
            removed = bridge.prune_runs(root, 3)
            self.assertEqual(len(removed), 2)
            self.assertTrue((root / "launch.sh").exists())


class ConfigTests(unittest.TestCase):
    def test_reads_values_and_expands_paths(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "config"
            path.write_text("# comment\nREPO=owner/repo\nWINDOW=02:00-05:00\nTEST_ROOT=~/t\n")
            cfg = bridge.load_config(path)
        self.assertEqual(bridge.require_repo(cfg), "owner/repo")
        self.assertEqual(cfg["WINDOW"], "02:00-05:00")
        self.assertFalse(cfg["TEST_ROOT"].startswith("~"))

    def test_the_example_config_leaves_the_profile_keys_to_the_profile(self):
        example = Path(__file__).parent / "config.example"
        deck = bridge.load_config(example, machine="x86_64", profile="deck")
        self.assertEqual((deck["WINDOW"], deck["DARK_SCREEN"], deck["ABORT_ON_INPUT"]), ("00:00-00:00", "1", "1"))
        self.assertEqual(deck["ASSET_APPIMAGE"], "Galleon-x86_64.AppImage")
        nova = bridge.load_config(example, machine="aarch64")
        self.assertEqual((nova["PROFILE"], nova["WINDOW"], nova["DARK_SCREEN"]), ("nova", "01:00-07:00", "0"))
        self.assertEqual(nova["ASSET_APPIMAGE"], "Galleon-arm64.AppImage")

    def test_version_file_matches_code(self):
        version = json.loads((Path(__file__).parent / "VERSION.json").read_text())
        self.assertEqual(version, {"version": bridge.BRIDGE_VERSION, "contract": 1})


def write_config(tmp: str, text: str) -> Path:
    path = Path(tmp) / "config"
    path.write_text(text)
    return path


class ProfileTests(unittest.TestCase):
    def fake_sys(self, tmp: str, vendor: str | None, os_id: str | None) -> tuple[Path, Path]:
        sys_root = Path(tmp) / "sys"
        (sys_root / "class" / "dmi" / "id").mkdir(parents=True)
        if vendor is not None:
            (sys_root / "class" / "dmi" / "id" / "sys_vendor").write_text(vendor + "\n")
        os_release = Path(tmp) / "os-release"
        os_release.write_text(f'NAME="Some OS"\nID={os_id}\n' if os_id else "NAME=x\n")
        return sys_root, os_release

    def test_detects_each_device(self):
        with tempfile.TemporaryDirectory() as tmp:
            sys_root, os_release = self.fake_sys(tmp, "Valve", "fedora")
            self.assertEqual(bridge.detect_profile("x86_64", sys_root, os_release), "deck")
        with tempfile.TemporaryDirectory() as tmp:
            sys_root, os_release = self.fake_sys(tmp, "LENOVO", '"bazzite"')
            self.assertEqual(bridge.detect_profile("x86_64", sys_root, os_release), "deck")
        with tempfile.TemporaryDirectory() as tmp:
            sys_root, os_release = self.fake_sys(tmp, "LENOVO", "steamos")
            self.assertEqual(bridge.detect_profile("amd64", sys_root, os_release), "deck")
        with tempfile.TemporaryDirectory() as tmp:
            sys_root, os_release = self.fake_sys(tmp, None, "armada")
            self.assertEqual(bridge.detect_profile("aarch64", sys_root, os_release), "nova")
            self.assertEqual(bridge.detect_profile("arm64", sys_root, os_release), "nova")
        with tempfile.TemporaryDirectory() as tmp:
            sys_root, os_release = self.fake_sys(tmp, "LENOVO", "ubuntu")
            self.assertEqual(bridge.detect_profile("x86_64", sys_root, os_release), "generic")
            self.assertEqual(bridge.detect_profile("riscv64", sys_root, os_release), "generic")

    def test_deck_profile_layers_under_the_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write_config(tmp, "REPO=owner/repo\n")
            cfg = bridge.load_config(path, machine="x86_64", profile="deck")
            self.assertEqual(cfg["PROFILE"], "deck")
            self.assertEqual(cfg["WINDOW"], "00:00-00:00")
            self.assertEqual(cfg["DARK_SCREEN"], "1")
            self.assertEqual(cfg["ABORT_ON_INPUT"], "1")
            self.assertEqual(cfg["INPUT_HIDRAW"], "1")
            self.assertEqual(cfg["QUIET_SECONDS"], "180")
            self.assertEqual(cfg["SESSION_UNIT"], "gamescope-session-plus@*.service")
            self.assertEqual(cfg["DARK_SCREEN_CONVARS"].split(),
                             ["drm_sleep_external_screen", "drm_sleep_internal_screen"])
            busy = cfg["BUSY_PROCESSES"].split()
            for name in ("mpv", "rpcs3", "Cemu", "xemu", "Ryujinx", "azahar", "reaper", "retroarch"):
                self.assertIn(name, busy)
            # /proc/<pid>/comm holds at most 15 characters, so a longer name never matches.
            self.assertTrue(all(len(name) <= 15 for name in busy))
            path.write_text("REPO=owner/repo\nWINDOW=02:00-04:00\nDARK_SCREEN=0\n")
            cfg = bridge.load_config(path, machine="x86_64", profile="deck")
            self.assertEqual(cfg["WINDOW"], "02:00-04:00")
            self.assertEqual(cfg["DARK_SCREEN"], "0")

    def test_nova_profile_keeps_the_original_behaviour(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = bridge.load_config(write_config(tmp, "REPO=owner/repo\n"), machine="aarch64")
        self.assertEqual(cfg["PROFILE"], "nova")
        self.assertEqual(cfg["WINDOW"], "01:00-07:00")
        self.assertEqual(cfg["ABORT_ON_INPUT"], "0")
        self.assertEqual(cfg["DARK_SCREEN"], "0")
        self.assertEqual(cfg["QUIET_SECONDS"], "0")
        self.assertEqual(cfg["SESSION_UNIT"], "gamescope-session-plus@steam.service")
        self.assertEqual(cfg["ASSET_APPIMAGE"], "Galleon-arm64.AppImage")

    def test_nova_profile_names_steam_titles_as_bridge_1_did(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "tests"
            root.mkdir()
            # Even a reaper running the bridge's own test shortcut is busy, as before.
            (root / "shortcut.json").write_text(json.dumps({"appid": 12345}))
            config = write_config(tmp, f"REPO=owner/repo\nTEST_ROOT={root}\n")
            nova = bridge.load_config(config, machine="aarch64")
            deck = bridge.load_config(config, machine="x86_64", profile="deck")
        self.assertEqual((nova["FOREGROUND_CHECK"], deck["FOREGROUND_CHECK"]), ("0", "1"))
        with mock.patch.object(bridge, "galleon_idle_state", return_value=None):
            self.assertEqual(bridge.current_busy(nova, {"reaper": [100], "init": [1]}), ["reaper"])

    def test_profile_from_the_config_file_and_a_bad_one(self):
        with tempfile.TemporaryDirectory() as tmp:
            cfg = bridge.load_config(write_config(tmp, "PROFILE=deck\n"), machine="aarch64")
            self.assertEqual(cfg["PROFILE"], "deck")
            with self.assertRaises(bridge.BridgeError):
                bridge.load_config(write_config(tmp, "PROFILE=toaster\n"), machine="x86_64")


class AssetTests(unittest.TestCase):
    def test_asset_by_machine(self):
        for machine in ("x86_64", "amd64", "X86_64"):
            self.assertEqual(bridge.appimage_asset(machine), "Galleon-x86_64.AppImage")
        for machine in ("aarch64", "arm64"):
            self.assertEqual(bridge.appimage_asset(machine), "Galleon-arm64.AppImage")
        with self.assertRaises(bridge.BridgeError):
            bridge.appimage_asset("riscv64")

    def test_auto_resolves_and_an_explicit_value_wins(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = write_config(tmp, "REPO=owner/repo\n")
            self.assertEqual(bridge.load_config(path, machine="x86_64")["ASSET_APPIMAGE"],
                             "Galleon-x86_64.AppImage")
            path.write_text("ASSET_APPIMAGE=Galleon-arm64.AppImage\n")
            self.assertEqual(bridge.load_config(path, machine="x86_64")["ASSET_APPIMAGE"],
                             "Galleon-arm64.AppImage")
            path.write_text("ASSET_APPIMAGE=Custom.AppImage\n")
            self.assertEqual(bridge.load_config(path, machine="riscv64")["ASSET_APPIMAGE"],
                             "Custom.AppImage")


class Done:
    def __init__(self, stdout: str = "", returncode: int = 0):
        self.stdout, self.returncode = stdout, returncode


class SessionTests(unittest.TestCase):
    def test_a_glob_finds_any_active_instance(self):
        asked = []

        def runner(argv, timeout, **kwargs):
            asked.append(argv)
            return Done("gamescope-session-plus@ogui-steam.service loaded active running Steam\n")

        ok, unit = bridge.session_active("gamescope-session-plus@*.service", [], {}, runner)
        self.assertEqual((ok, unit), (True, "gamescope-session-plus@ogui-steam.service"))
        self.assertIn("list-units", asked[0])
        self.assertIn("--state=active", asked[0])

    def test_a_glob_with_no_instance_is_not_active(self):
        ok, why = bridge.session_active("gamescope-session-plus@*.service", ["gamescope-wl"],
                                        {"gamescope-wl": [1]}, lambda argv, timeout, **k: Done(""))
        self.assertFalse(ok)
        self.assertIn("not active", why)

    def test_an_exact_unit_is_asked_by_name(self):
        ok, unit = bridge.session_active("gamescope-session-plus@steam.service", [], {},
                                         lambda argv, timeout, **k: Done("active\n"))
        self.assertEqual((ok, unit), (True, "gamescope-session-plus@steam.service"))
        ok, _ = bridge.session_active("gamescope-session-plus@steam.service", [], {},
                                      lambda argv, timeout, **k: Done("inactive\n"))
        self.assertFalse(ok)

    def test_no_systemctl_falls_back_to_the_compositor(self):
        ok, why = bridge.session_active("gamescope-session-plus@*.service", ["gamescope-wl"],
                                        {"gamescope-wl": [1]}, lambda argv, timeout, **k: None)
        self.assertEqual((ok, why), (True, "gamescope process"))


class ForegroundTests(unittest.TestCase):
    OWN = 3060399406
    TARGET = 3060399407

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.proc = Path(self.tmp.name) / "proc"
        self.proc.mkdir()
        self.root = Path(self.tmp.name) / "tests"
        self.root.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def reaper(self, pid: int, app: str | None) -> None:
        (self.proc / str(pid)).mkdir()
        (self.proc / str(pid) / "comm").write_text("reaper\n")
        args = ["reaper", "SteamLaunch"] + ([f"AppId={app}"] if app else []) + ["--", "x"]
        (self.proc / str(pid) / "cmdline").write_bytes(b"\0".join(a.encode() for a in args))

    def records(self, own=OWN, target=TARGET) -> None:
        (self.root / "shortcut.json").write_text(json.dumps({"name": "Galleon Device Test", "appid": own}))
        (self.root / "target.json").write_text(json.dumps({"name": "Target", "appid": target}))

    def busy(self, idle=None) -> list[str]:
        procs = bridge.running_processes(self.proc)
        allowed = bridge.own_app_ids(self.root)
        return bridge.busy_names(["reaper", "galleon"], procs, idle, self.proc, allowed)

    def test_own_shortcuts_are_not_busy_in_either_form(self):
        self.records()
        gameid = (self.OWN << 32) | 0x02000000
        self.reaper(300, str(self.OWN))
        self.reaper(301, str(gameid))
        self.reaper(302, str(self.TARGET))
        self.assertEqual(self.busy(), [])

    def test_another_title_is_busy_by_its_app_id(self):
        self.records()
        self.reaper(300, str(self.OWN))
        self.reaper(303, "620")
        self.assertEqual(self.busy(), ["steam app 620"])
        self.assertEqual(bridge.foreign_apps(bridge.running_processes(self.proc),
                                             bridge.own_app_ids(self.root), self.proc), ["620"])

    def test_a_reaper_without_an_app_id_is_busy(self):
        self.records()
        self.reaper(304, None)
        self.assertEqual(self.busy(), ["steam app ?"])
        self.assertEqual(bridge.steam_app_ids(bridge.running_processes(self.proc), self.proc), {"?": [304]})

    def test_records_it_cannot_trust_allow_nothing(self):
        self.reaper(300, str(self.OWN))
        self.assertEqual(self.busy(), [f"steam app {self.OWN}"])
        (self.root / "shortcut.json").write_text("{not json")
        self.assertEqual(self.busy(), [f"steam app {self.OWN}"])
        for bad in (0, True, 0x1_0000_0000, "3060399406", -5):
            self.records(own=bad, target=None)
            self.assertEqual(bridge.own_app_ids(self.root), set(), bad)
            self.assertEqual(self.busy(), [f"steam app {self.OWN}"], bad)

    def test_idle_galleon_and_own_shortcut_together_are_not_busy(self):
        self.records()
        (self.proc / "200").mkdir()
        (self.proc / "200" / "comm").write_text("galleon\n")
        self.reaper(300, str(self.OWN))
        self.reaper(305, "123")
        self.assertEqual(self.busy({"idle": True, "steamAppId": "123"}), [])
        self.assertEqual(self.busy(None), ["galleon", "steam app 123"])

    def test_without_the_foreground_check_reaper_is_named_as_before(self):
        self.records()
        self.reaper(300, str(self.OWN))
        procs = bridge.running_processes(self.proc)
        self.assertEqual(bridge.busy_names(["reaper"], procs, None, self.proc), ["reaper"])


class RecordingRunner:
    def __init__(self, fail: bool = False):
        self.calls: list[list[str]] = []
        self.fail = fail

    def __call__(self, argv, timeout, **kwargs):
        self.calls.append(argv)
        return Done(returncode=1 if self.fail else 0)

    def values(self) -> list[str]:
        return [argv[2] for argv in self.calls]


class StopOnFirstWake(RecordingRunner):
    """A stop signal arriving during the first `gamescopectl <convar> 0`."""

    def __call__(self, argv, timeout, **kwargs):
        self.calls.append(argv)
        if argv[2] == "0" and self.values().count("0") == 1:
            raise bridge.StopRequested()
        return Done(returncode=0)


class FailingConvar(RecordingRunner):
    """A gamescope that refuses one convar's wake."""

    def __init__(self, convar: str):
        super().__init__()
        self.convar = convar

    def __call__(self, argv, timeout, **kwargs):
        self.calls.append(argv)
        return Done(returncode=1 if argv[1:] == [self.convar, "0"] else 0)


class DarkScreenTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = Path(self.tmp.name) / "deck-screen-idle.state"
        self.state_dir = Path(self.tmp.name) / "state"
        self.marker = self.state_dir / bridge.SCREEN_MARKER
        # A fake /sys/class/drm, so the host's own screens never count.
        self.drm = Path(self.tmp.name) / "drm"
        self.drm.mkdir()
        self.cfg = dict(bridge.DEFAULTS, DARK_SCREEN="1", SCREEN_IDLE_STATE_FILE=str(self.state),
                        STATE_DIR=str(self.state_dir))
        self.logged: list[str] = []
        self.now = [0.0]

    def tearDown(self):
        self.tmp.cleanup()

    def dark(self, runner, which=lambda name: "/usr/bin/" + name) -> bridge.DarkScreen:
        return bridge.DarkScreen(self.cfg, self.logged.append, runner=runner, which=which,
                                 clock=lambda: self.now[0], drm_root=self.drm)

    def connector(self, name: str, status: str = "connected", dpms: str = "On") -> None:
        """A connector in the fake drm tree, as the kernel shows it."""
        (self.drm / name).mkdir(exist_ok=True)
        (self.drm / name / "status").write_text(status + "\n")
        (self.drm / name / "dpms").write_text(dpms + "\n")

    def test_off_makes_no_calls(self):
        runner = RecordingRunner()
        self.cfg["DARK_SCREEN"] = "0"
        with self.dark(runner) as dark:
            self.assertFalse(dark.active)
        self.assertEqual(runner.calls, [])

    def test_asleep_for_the_run_and_woken_after_even_when_it_raises(self):
        runner = RecordingRunner()
        with self.assertRaises(RuntimeError):
            with self.dark(runner) as dark:
                self.assertTrue(dark.active)
                self.assertEqual(runner.values(), ["1", "1"])
                raise RuntimeError("boom")
        self.assertEqual([argv[1] for argv in runner.calls],
                         ["drm_sleep_external_screen", "drm_sleep_internal_screen"] * 2)
        self.assertEqual(runner.values(), ["1", "1", "0", "0"])

    def test_a_screen_the_daemon_had_asleep_stays_asleep(self):
        self.state.write_text("asleep\n")
        runner = RecordingRunner()
        with self.dark(runner) as dark:
            self.assertFalse(dark.wakes_at_end())
        self.assertEqual(runner.values(), ["1", "1"])

    def test_input_after_it_was_handed_back_asleep_wakes_it(self):
        # run.sh asked for the screen back while the daemon had it asleep, so
        # it was left asleep; input then still wakes it, once.
        self.state.write_text("asleep\n")
        runner = RecordingRunner()
        with self.dark(runner) as dark:
            dark.release()
            self.assertEqual(runner.values(), ["1", "1"])
            dark.wake()
            self.assertEqual(runner.values(), ["1", "1", "0", "0"])
            dark.wake()
        self.assertEqual(runner.values(), ["1", "1", "0", "0"])
        self.assertFalse(self.marker.exists())

    def test_one_the_daemon_woke_during_the_run_is_woken(self):
        self.state.write_text("asleep\n")
        runner = RecordingRunner()
        with self.dark(runner):
            self.state.write_text("awake\n")
        self.assertEqual(runner.values()[-2:], ["0", "0"])

    def test_wake_is_at_once_and_never_undone(self):
        self.state.write_text("asleep\n")
        runner = RecordingRunner()
        with self.dark(runner) as dark:
            dark.wake()
            self.assertEqual(runner.values(), ["1", "1", "0", "0"])
            dark.tick()
            self.now[0] += 3600
            dark.tick()
        self.assertEqual(runner.values(), ["1", "1", "0", "0"])

    def test_reasserted_when_the_daemon_wakes_it_and_on_a_timer(self):
        runner = RecordingRunner()
        self.state.write_text("awake\n")
        with self.dark(runner) as dark:
            dark.tick()
            self.assertEqual(len(runner.calls), 2)
            self.state.write_text("asleep\n")
            dark.tick()
            self.state.write_text("awake\n")
            dark.tick()
            self.assertEqual(runner.values(), ["1"] * 4)
            self.now[0] += as_seconds(self.cfg) - 1
            dark.tick()
            self.assertEqual(len(runner.calls), 4)
            self.now[0] += 1
            dark.tick()
            self.assertEqual(runner.values(), ["1"] * 6)

    def daemon_writes(self, text: str, stamp_ns: int) -> None:
        self.state.write_text(text)
        os.utime(self.state, ns=(stamp_ns, stamp_ns))

    def test_a_flap_between_two_ticks_is_put_back_to_sleep_at_once(self):
        # On the Deck the daemon's sleep is over almost at once, by its false
        # wake: the loop never sees "asleep", only the file rewritten.
        runner = RecordingRunner()
        self.daemon_writes("awake\n", 1_000_000_000)
        with self.dark(runner) as dark:
            dark.tick()
            self.assertEqual(len(runner.calls), 2)
            self.daemon_writes("asleep\n", 2_000_000_000)
            self.daemon_writes("awake\n", 2_100_000_000)
            dark.tick()
            self.assertEqual(runner.values(), ["1"] * 4)
            dark.tick()
            self.assertEqual(len(runner.calls), 4, "an unchanged file is not a wake")
            self.state.unlink()
            dark.tick()
            self.assertEqual(len(runner.calls), 6, "the daemon's file going away leaves it awake")

    def test_steam_lighting_the_tv_is_put_back_within_the_rate_limit(self):
        # Steam lights the TV when it launches the app and when it returns to
        # the library; the daemon's file does not change, so only the kernel's
        # DPMS state shows it (deck.screen-dark, 2026-12-02).
        runner = RecordingRunner()
        self.state.write_text("awake\n")
        self.connector("card1-eDP-1", dpms="On")
        self.connector("card1-DP-1", dpms="Off")
        minimum = int(self.cfg["DARK_SCREEN_MIN_REASSERT_SECONDS"])
        self.assertLessEqual(minimum, 2)
        with self.dark(runner) as dark:
            self.now[0] += 5
            dark.tick()
            self.assertEqual(len(runner.calls), 2, "a dark TV and a lit internal panel ask nothing")
            self.connector("card1-DP-1", dpms="On")
            self.now[0] += 1
            dark.tick()
            self.assertEqual(runner.values(), ["1"] * 4, "put back at the next look, not after 60 s")
            # Lit again just after (the return to the library): put back no
            # sooner than the rate limit allows.
            self.connector("card1-DP-1", dpms="Off")
            self.now[0] += minimum - 1
            dark.tick()
            self.connector("card1-DP-1", dpms="On")
            dark.tick()
            self.assertEqual(len(runner.calls), 4)
            self.now[0] += 1
            dark.tick()
            self.assertEqual(runner.values(), ["1"] * 6)
            self.connector("card1-DP-1", dpms="Off")
            for _ in range(as_seconds(self.cfg) - 1):
                self.now[0] += 1
                dark.tick()
            self.assertEqual(len(runner.calls), 6, "a dark TV is not asked again before the timer")
        self.assertEqual(runner.values(), ["1"] * 6 + ["0", "0"])
        self.assertEqual(sum("lit; put back to sleep" in line for line in self.logged), 1, "the first one only")
        self.assertIn("dark screen: put back to sleep 2 time(s) after the screen was lit", self.logged)

    def lit_asks(self, dark, runner, seconds):
        """Ticks once a second for `seconds`; the times the screen was asked to sleep."""
        asked = []
        for _ in range(seconds):
            self.now[0] += 1
            before = len(runner.calls)
            dark.tick()
            if len(runner.calls) > before:
                asked.append(self.now[0])
        return asked

    def test_a_screen_that_will_not_sleep_is_asked_less_often_but_never_given_up_on(self):
        runner = RecordingRunner()
        self.state.write_text("awake\n")
        self.connector("card1-HDMI-A-1", dpms="On")
        minimum = int(self.cfg["DARK_SCREEN_MIN_REASSERT_SECONDS"])
        longest = bridge.LIT_RESLEEP_MAX_SECONDS
        self.assertLess(longest, as_seconds(self.cfg), "the wait tops out short of the timer")
        start = self.now[0]
        with self.dark(runner) as dark:
            asked = self.lit_asks(dark, runner, as_seconds(self.cfg) * 5)
            gaps = [b - a for a, b in zip(asked, asked[1:])]
            self.assertEqual(asked[0] - start, minimum, "the first at the rate limit")
            self.assertTrue(all(later >= earlier for earlier, later in zip(gaps, gaps[1:])), gaps)
            self.assertEqual(gaps[0], 2 * minimum, "doubled after one that did not take")
            self.assertEqual(max(gaps), longest, "and no longer than the longest wait")
            self.assertGreaterEqual(gaps.count(longest), 3, "it keeps asking at the longest wait")
            self.assertEqual(sum("dark screen:" in line for line in self.logged), 3,
                             "asleep, the first re-sleep, and slowing down: no line a second")
            self.assertIn("asked less often until it reads Off", self.logged[-1])
            # Once it reads Off, a lit screen is put back at the rate limit again.
            self.connector("card1-HDMI-A-1", dpms="Off")
            self.now[0] += 1
            dark.tick()
            self.connector("card1-HDMI-A-1", dpms="On")
            self.now[0] = max(self.now[0], asked[-1] + minimum)
            calls = len(runner.calls)
            dark.tick()
            self.assertEqual(len(runner.calls), calls + 2)

    def test_with_no_rate_limit_a_screen_that_will_not_sleep_still_backs_off(self):
        self.cfg["DARK_SCREEN_MIN_REASSERT_SECONDS"] = "0"
        runner = RecordingRunner()
        self.state.write_text("awake\n")
        self.connector("card1-DP-1", dpms="On")
        with self.dark(runner) as dark:
            asked = self.lit_asks(dark, runner, as_seconds(self.cfg) * 2)
        gaps = [b - a for a, b in zip(asked, asked[1:])]
        self.assertEqual(max(gaps), bridge.LIT_RESLEEP_MAX_SECONDS, gaps)
        self.assertLess(len(asked), as_seconds(self.cfg) // 4, "not asked on every poll")

    def test_a_tv_steam_keeps_lit_for_a_while_is_dark_soon_after_it_lets_go(self):
        # Steam can hold the screen lit for a while (#405's device review
        # simulated 15 s). Once it lets go, the screen must go dark at the next
        # re-sleep, well before the timer would ask.
        runner = RecordingRunner()
        self.state.write_text("awake\n")
        self.connector("card1-DP-1", dpms="On")
        with self.dark(runner) as dark:
            held = 15
            self.lit_asks(dark, runner, held)
            # Steam lets go: the next re-sleep takes.
            def sleeps(argv, timeout, **kwargs):
                self.connector("card1-DP-1", dpms="Off")
                return runner(argv, timeout, **kwargs)
            dark.runner = sleeps
            lit_for = 0
            while (self.drm / "card1-DP-1" / "dpms").read_text().strip() == "On":
                self.assertLess(lit_for, as_seconds(self.cfg) * 2, "never put back to sleep")
                self.now[0] += 1
                lit_for += 1
                dark.tick()
            self.assertLessEqual(lit_for, bridge.LIT_RESLEEP_MAX_SECONDS)
            self.assertLess(lit_for, as_seconds(self.cfg) - held)

    def test_a_lit_screen_is_left_alone_once_handing_back_begins_or_when_not_active(self):
        self.connector("card1-DP-1", dpms="On")
        runner = StopOnFirstWake()
        dark = self.dark(runner).__enter__()
        with self.assertRaises(bridge.StopRequested):
            dark.release()
        self.assertTrue(dark.handing_back)
        self.assertFalse(dark.released)
        for _ in range(5):
            self.now[0] += 10
            dark.tick()
        self.assertEqual(runner.values(), ["1", "1", "0"], "handing back: never put back to sleep")
        dark.release()
        self.assertTrue(dark.released)
        calls = len(runner.calls)
        self.now[0] += 10
        dark.tick()
        self.assertEqual(len(runner.calls), calls, "released: nothing")
        # Not active: the dark screen is off, or gamescopectl is missing.
        self.cfg["DARK_SCREEN"] = "0"
        runner = RecordingRunner()
        with self.dark(runner) as dark:
            self.now[0] += 10
            dark.tick()
        self.cfg["DARK_SCREEN"] = "1"
        with self.dark(runner, which=lambda name: None) as dark:
            self.now[0] += 10
            dark.tick()
        self.assertEqual(runner.calls, [])

    def test_input_wakes_a_lit_screen_first_and_it_stays_awake(self):
        runner = RecordingRunner()
        with self.dark(runner) as dark:
            self.connector("card1-DP-1", dpms="On")
            dark.wake()
            self.assertEqual(runner.values(), ["1", "1", "0", "0"])
            for _ in range(5):
                self.now[0] += 10
                dark.tick()
        self.assertEqual(runner.values(), ["1", "1", "0", "0"])

    def test_a_disconnected_or_internal_screen_is_not_watched(self):
        # Undocked on the charger: only the internal panel is connected, and
        # it is left to the daemon and the timer (DarkScreen._lit).
        runner = RecordingRunner()
        self.state.write_text("awake\n")
        self.connector("card1-DP-1", status="disconnected", dpms="On")
        self.connector("card1-HDMI-A-1", status="disconnected", dpms="On")
        self.connector("card1-eDP-1", dpms="On")
        with self.dark(runner) as dark:
            for _ in range(as_seconds(self.cfg) - 1):
                self.now[0] += 1
                dark.tick()
            self.assertEqual(len(runner.calls), 2)
            self.now[0] += 1
            dark.tick()
            self.assertEqual(len(runner.calls), 4, "the timer as before")
        self.assertFalse(any("lit" in line for line in self.logged))

    def test_the_marker_lasts_as_long_as_the_dark_screen(self):
        runner = RecordingRunner()
        self.state.write_text("asleep\n")
        with self.dark(runner) as dark:
            self.assertEqual(self.marker.read_text(), "asleep\n")
            dark.wake()
            self.assertFalse(self.marker.exists())
        with self.dark(runner):
            self.assertTrue(self.marker.exists())
        self.assertFalse(self.marker.exists())
        with self.dark(RecordingRunner(fail=True)) as dark:
            self.assertFalse(dark.active)
        self.assertFalse(self.marker.exists(), "nothing asleep, nothing recorded")

    def test_a_screen_a_killed_run_left_asleep_is_woken_at_the_next_start(self):
        # __exit__ never runs, as when the bridge is killed.
        self.dark(RecordingRunner()).__enter__()
        self.assertTrue(self.marker.exists())
        failing = RecordingRunner(fail=True)
        bridge.recover_screen(self.cfg, self.logged.append, runner=failing, which=lambda name: "/usr/bin/x")
        self.assertEqual(failing.values(), ["0", "0"])
        self.assertTrue(self.marker.exists(), "kept to try again")
        runner = RecordingRunner()
        bridge.recover_screen(self.cfg, self.logged.append, runner=runner, which=lambda name: "/usr/bin/x")
        self.assertEqual(runner.values(), ["0", "0"])
        self.assertFalse(self.marker.exists())
        bridge.recover_screen(self.cfg, self.logged.append, runner=runner, which=lambda name: "/usr/bin/x")
        self.assertEqual(len(runner.calls), 2, "nothing left to hand back")

    def test_a_screen_only_partly_woken_at_the_next_start_keeps_its_marker(self):
        self.dark(RecordingRunner()).__enter__()
        # The TV's convar refuses the wake while the internal screen's takes it.
        external = self.cfg["DARK_SCREEN_CONVARS"].split()[0]
        refusing = FailingConvar(external)
        bridge.recover_screen(self.cfg, self.logged.append, runner=refusing, which=lambda name: "/usr/bin/x")
        self.assertEqual(refusing.values(), ["0", "0"])
        self.assertTrue(self.marker.exists(), "kept, so the next start wakes the TV")
        self.assertFalse(any("woken; an earlier run" in line for line in self.logged))
        runner = RecordingRunner()
        bridge.recover_screen(self.cfg, self.logged.append, runner=runner, which=lambda name: "/usr/bin/x")
        self.assertEqual(runner.values(), ["0", "0"])
        self.assertFalse(self.marker.exists())

    def test_the_daemon_asleep_at_the_next_start_keeps_the_screen(self):
        self.dark(RecordingRunner()).__enter__()
        self.state.write_text("asleep\n")
        runner = RecordingRunner()
        bridge.recover_screen(self.cfg, self.logged.append, runner=runner, which=lambda name: "/usr/bin/x")
        self.assertEqual(runner.calls, [])
        self.assertFalse(self.marker.exists())

    def test_release_hands_the_screen_back_once(self):
        runner = RecordingRunner()
        with self.dark(runner) as dark:
            dark.release()
            dark.tick()
            self.now[0] += 3600
            dark.tick()
        self.assertEqual(runner.values(), ["1", "1", "0", "0"])

    def test_a_wake_cut_short_by_a_stop_is_tried_again(self):
        runner = StopOnFirstWake()
        with self.assertRaises(bridge.StopRequested):
            with self.dark(runner) as dark:
                dark.release()
        # The external screen's wake was cut short; __exit__ tried both again.
        self.assertEqual(runner.values(), ["1", "1", "0", "0", "0"])
        self.assertTrue(dark.released)
        self.assertFalse(self.marker.exists())

        runner = StopOnFirstWake()
        dark = self.dark(runner).__enter__()
        with self.assertRaises(bridge.StopRequested):
            dark.release()
        self.assertFalse(dark.released)
        self.assertTrue(self.marker.exists(), "kept while the screen may still be dark")
        self.now[0] += 3600
        dark.tick()
        self.assertEqual(runner.values(), ["1", "1", "0"], "never put back to sleep once handing back")
        dark.release()
        self.assertEqual(runner.values(), ["1", "1", "0", "0", "0"])
        self.assertFalse(self.marker.exists())
        dark.release()
        self.assertEqual(len(runner.calls), 5, "handed back once")

    def test_a_wake_not_every_screen_took_keeps_the_marker(self):
        runner = FailingConvar("drm_sleep_internal_screen")
        with self.dark(runner) as dark:
            pass
        self.assertFalse(dark.released)
        self.assertTrue(self.marker.exists(), "the next run tries again")
        self.assertIn("not every screen took the wake", " ".join(self.logged))
        bridge.recover_screen(self.cfg, self.logged.append, runner=RecordingRunner(),
                              which=lambda name: "/usr/bin/x")
        self.assertFalse(self.marker.exists())

    def test_no_gamescopectl_or_a_failing_one_never_stops_the_run(self):
        runner = RecordingRunner()
        with self.dark(runner, which=lambda name: None) as dark:
            self.assertFalse(dark.active)
        self.assertEqual(runner.calls, [])
        self.assertIn("gamescopectl not found", " ".join(self.logged))
        failing = RecordingRunner(fail=True)
        with self.dark(failing) as dark:
            self.assertFalse(dark.active)
        self.assertEqual(failing.values(), ["1", "1"])
        self.assertIn("failed", " ".join(self.logged))

    def test_connector_states(self):
        drm = Path(self.tmp.name) / "drm"
        for name, status, dpms in (("card1-DP-1", "connected", "Off"), ("card1-eDP-1", "connected", "Off"),
                                   ("card1-HDMI-A-1", "disconnected", "Off"), ("card1-DP-2", "connected", "On")):
            (drm / name).mkdir(parents=True)
            (drm / name / "status").write_text(status + "\n")
            (drm / name / "dpms").write_text(dpms + "\n")
        self.assertEqual(bridge.connector_states(drm), {"card1-DP-1": "Off", "card1-DP-2": "On"})
        self.assertEqual(bridge.connector_states(Path(self.tmp.name) / "none"), {})


def as_seconds(cfg: dict) -> int:
    return int(cfg["DARK_SCREEN_REASSERT_SECONDS"])


def event(etype: int, code: int, value: int) -> bytes:
    return bridge.EVENT.pack(0, 0, etype, code, value)


def deck_report(buttons: bytes = b"\0" * 8, triggers=(0, 0), sticks=(0, 0, 0, 0), gyro=(0, 0, 0)) -> bytes:
    report = bytearray(64)
    report[0], report[2] = 0x01, 0x09
    report[8:16] = buttons
    struct.pack_into("<HH", report, 44, *triggers)
    struct.pack_into("<hhhh", report, 48, *sticks)
    struct.pack_into("<hhh", report, 24, *gyro)
    return bytes(report)


class InputEventTests(unittest.TestCase):
    def test_keys(self):
        self.assertTrue(bridge.is_user_event(bridge.EV_KEY, 304, 1))
        self.assertTrue(bridge.is_user_event(bridge.EV_KEY, 304, 2))
        self.assertFalse(bridge.is_user_event(bridge.EV_KEY, 304, 0))

    def test_switches_and_housekeeping_are_never_a_person(self):
        for etype in (bridge.EV_SW, bridge.EV_MSC, bridge.EV_SYN, bridge.EV_LED, bridge.EV_SND,
                      bridge.EV_FF, bridge.EV_PWR):
            self.assertFalse(bridge.is_user_event(etype, 0, 1), etype)

    def test_sticks_and_hats(self):
        stick = (0, -32768, 32767)
        self.assertFalse(bridge.is_user_event(bridge.EV_ABS, 0, 5000, stick))
        self.assertTrue(bridge.is_user_event(bridge.EV_ABS, 0, 30000, stick))
        trigger = (0, 0, 255)
        self.assertFalse(bridge.is_user_event(bridge.EV_ABS, 2, 40, trigger))
        self.assertTrue(bridge.is_user_event(bridge.EV_ABS, 2, 200, trigger))
        hat = (0, -1, 1)
        self.assertTrue(bridge.is_user_event(bridge.EV_ABS, 0x10, 1, hat))
        self.assertFalse(bridge.is_user_event(bridge.EV_ABS, 0x10, 0, hat))

    def test_relative_motion_adds_up(self):
        self.assertFalse(bridge.is_user_event(bridge.EV_REL, 0, 3))
        self.assertTrue(bridge.is_user_event(bridge.EV_REL, 0, 3, rel_total=bridge.REL_THRESHOLD - 3))
        self.assertTrue(bridge.is_user_event(bridge.EV_REL, 0, -bridge.REL_THRESHOLD))

    def test_decode_drops_a_cut_off_tail(self):
        data = event(1, 30, 1) + event(0, 0, 0)
        self.assertEqual(bridge.decode_events(data), [(1, 30, 1), (0, 0, 0)])
        self.assertEqual(bridge.decode_events(data + data[:7]), [(1, 30, 1), (0, 0, 0)])
        self.assertEqual(bridge.decode_events(b""), [])

    def test_deck_reports(self):
        rest = deck_report()
        self.assertFalse(bridge.deck_report_active(deck_report(gyro=(900, -900, 400)), rest))
        self.assertTrue(bridge.deck_report_active(deck_report(buttons=b"\x80" + b"\0" * 7), rest))
        self.assertFalse(bridge.deck_report_active(deck_report(triggers=(2000, 0)), rest))
        self.assertTrue(bridge.deck_report_active(deck_report(triggers=(9000, 0)), rest))
        self.assertFalse(bridge.deck_report_active(deck_report(sticks=(4000, 0, 0, 0)), rest))
        self.assertTrue(bridge.deck_report_active(deck_report(sticks=(0, 0, 0, -20000)), rest))
        other = bytearray(deck_report(buttons=b"\xff" * 8))
        other[2] = 0x0B
        self.assertFalse(bridge.deck_report_active(bytes(other), rest))
        self.assertFalse(bridge.deck_report_active(b"\x01\x00\x09", rest))


class InputWatcherTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.dev, self.sys = base / "dev-input", base / "sys-input"
        self.hid, self.hid_sys = base / "dev", base / "sys-hidraw"
        for path in (self.dev, self.sys, self.hid, self.hid_sys):
            path.mkdir()
        self.cfg = dict(bridge.DEFAULTS, INPUT_HIDRAW="1")
        self.writers: list[int] = []
        self.watcher = None

    def tearDown(self):
        if self.watcher:
            self.watcher.close()
        for fd in self.writers:
            os.close(fd)
        self.tmp.cleanup()

    def device(self, node: str, name: str, props: str = "0") -> Path:
        path = self.dev / node
        os.mkfifo(path)
        (self.sys / node / "device").mkdir(parents=True)
        (self.sys / node / "device" / "name").write_text(name + "\n")
        (self.sys / node / "device" / "properties").write_text(props + "\n")
        return path

    def hidraw(self, node: str, hid_id: str) -> Path:
        path = self.hid / node
        os.mkfifo(path)
        (self.hid_sys / node / "device").mkdir(parents=True)
        (self.hid_sys / node / "device" / "uevent").write_text(f"DRIVER=hid-steam\nHID_ID={hid_id}\n")
        return path

    def make(self) -> bridge.InputWatcher:
        def absinfo(fd, code):
            raise OSError("not an evdev node")

        self.watcher = bridge.InputWatcher(self.cfg, dev_root=self.dev, sys_root=self.sys,
                                           hidraw_root=self.hid, hidraw_sys=self.hid_sys, absinfo=absinfo)
        self.watcher.rescan()
        return self.watcher

    def writer(self, path: Path) -> int:
        fd = os.open(path, os.O_WRONLY | os.O_NONBLOCK)
        self.writers.append(fd)
        return fd

    def test_switches_jacks_and_motion_sensors_are_left_out(self):
        self.device("event0", "Power Button")
        self.device("event1", "Lid Switch")
        self.device("event4", "Video Bus")
        self.device("event11", "HD-Audio Generic HDMI/DP,pcm=3")
        self.device("event16", "sof-nau8821-max Headset Jack")
        self.device("event15", "PC Speaker")
        self.device("event18", "Steam Deck Motion Sensors")
        self.device("event19", "Some IMU", props="40")
        watcher = self.make()
        self.assertEqual([Path(d["path"]).name for d in watcher.devices.values()], ["event0"])
        self.assertEqual(watcher.counts()["ignored"], 7)

    def test_a_key_press_is_a_hit_and_a_release_or_switch_is_not(self):
        path = self.device("event5", "Valve Software Steam Controller")
        watcher = self.make()
        fd = self.writer(path)
        os.write(fd, event(bridge.EV_SW, 5, 1) + event(bridge.EV_KEY, 30, 0) + event(0, 0, 0))
        self.assertIsNone(watcher.poll(0.2))
        os.write(fd, event(bridge.EV_KEY, 30, 1) + event(0, 0, 0))
        self.assertEqual(watcher.poll(5.0), "button")
        self.assertEqual(watcher.last_name, "Valve Software Steam Controller")

    def test_sticks_use_the_axis_range(self):
        path = self.device("event7", "Microsoft X-Box 360 pad 0")

        def absinfo(fd, code):
            return (0, -32768, 32767)

        self.watcher = bridge.InputWatcher(self.cfg, dev_root=self.dev, sys_root=self.sys,
                                           hidraw_root=self.hid, hidraw_sys=self.hid_sys, absinfo=absinfo)
        self.watcher.rescan()
        fd = self.writer(path)
        os.write(fd, event(bridge.EV_ABS, 0, 3000))
        self.assertIsNone(self.watcher.poll(0.2))
        os.write(fd, event(bridge.EV_ABS, 0, 31000))
        self.assertEqual(self.watcher.poll(5.0), "stick")

    def test_an_unreadable_node_is_passed_over(self):
        if os.geteuid() == 0:
            self.skipTest("root can open anything")
        path = self.dev / "event9"
        path.write_bytes(b"")
        path.chmod(0)
        (self.sys / "event9" / "device").mkdir(parents=True)
        (self.sys / "event9" / "device" / "name").write_text("FTS3528:00 2808:1015\n")
        watcher = self.make()
        self.assertEqual(watcher.devices, {})
        self.assertEqual(watcher.counts()["unreadable"], 1)
        self.assertIsNone(watcher.poll(0.1))

    def test_a_device_plugged_in_later_is_found(self):
        watcher = self.make()
        self.assertEqual(watcher.devices, {})
        path = self.device("event20", "8BitDo Pro 2")
        watcher.next_scan = 0
        self.assertIsNone(watcher.poll(0.05))
        os.write(self.writer(path), event(bridge.EV_KEY, 304, 1))
        self.assertEqual(watcher.poll(5.0), "button")

    def test_the_deck_controller_over_hidraw(self):
        self.hidraw("hidraw3", "0018:00002808:00001015")
        path = self.hidraw("hidraw0", "0003:000028DE:00001205")
        watcher = self.make()
        self.assertEqual(watcher.counts()["hidraw"], 1)
        fd = self.writer(path)
        os.write(fd, deck_report())
        self.assertIsNone(watcher.poll(0.2))
        os.write(fd, deck_report(gyro=(500, 500, 500)))
        self.assertIsNone(watcher.poll(0.2))
        os.write(fd, deck_report(buttons=b"\0\x01" + b"\0" * 6))
        self.assertEqual(watcher.poll(5.0), "deck controller")

    def test_hidraw_is_only_watched_when_asked(self):
        self.cfg["INPUT_HIDRAW"] = "0"
        self.hidraw("hidraw0", "0003:000028DE:00001205")
        self.assertEqual(self.make().counts()["hidraw"], 0)


class FakeWatcher:
    """Answers a poll with `hit` once `after` seconds have passed and `ready()` holds."""

    def __init__(self, after: float | None, hit: str = "button", ready=lambda: True):
        self.start = time.monotonic()
        self.after, self.hit, self.ready = after, hit, ready

    def poll(self, timeout: float):
        time.sleep(min(timeout, 0.05))
        if self.after is not None and time.monotonic() - self.start >= self.after and self.ready():
            return self.hit
        return None


class QuietTests(unittest.TestCase):
    def test_quiet_when_nothing_happens(self):
        self.assertTrue(bridge.wait_for_quiet(FakeWatcher(None), 0.2))

    def test_input_breaks_the_quiet(self):
        started = time.monotonic()
        self.assertFalse(bridge.wait_for_quiet(FakeWatcher(0.1), 30))
        self.assertLess(time.monotonic() - started, 20)


class FakeDark:
    def __init__(self, marker: Path, active: bool = True):
        self.active = active
        self.marker = marker
        self.events: list[str] = []

    def wakes_at_end(self) -> bool:
        return True

    def wake(self) -> None:
        self.events.append("wake, cleaned up" if self.marker.exists() else "wake")

    def release(self) -> None:
        if not any(e.startswith("release") for e in self.events):
            self.events.append("release, cleaned up" if self.marker.exists() else "release")

    def tick(self) -> None:
        pass


RUN_SH = """#!/bin/sh
if [ "${1:-}" = --cleanup ]; then : >"$GALLEON_TEST_DIR/cleaned"; exit 0; fi
echo $$ >"$GALLEON_TEST_DIR/run.pid"
echo "dark=${GALLEON_SCREEN_DARK:-} wakes=${GALLEON_SCREEN_WAKES:-} profile=$GALLEON_DEVICE_PROFILE" >"$GALLEON_TEST_DIR/env"
case "$(cat "$GALLEON_TEST_DIR/mode")" in
  ok) exit 0 ;;
  release) : >"$GALLEON_SCREEN_RELEASE"; sleep 1.5; exit 0 ;;
esac
sleep 30 &
wait $!
"""


class RunBundleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.test_dir = Path(self.tmp.name) / ("c" * 40)
        (self.test_dir / "bundle").mkdir(parents=True)
        (self.test_dir / "bundle" / "run.sh").write_text(RUN_SH)
        self.results = self.test_dir / "results"
        (self.results / "logs").mkdir(parents=True)
        self.state_dir = Path(self.tmp.name) / "state"
        self.pending = self.state_dir / bridge.CLEANUP_MARKER
        self.cfg = dict(bridge.DEFAULTS, TEST_ROOT=self.tmp.name, BUDGET_SECONDS="60",
                        GRACE_SECONDS="0", ABORT_ON_INPUT="1", PROFILE="deck", MACHINE="x86_64",
                        STATE_DIR=str(self.state_dir))
        self.logged: list[str] = []

    def tearDown(self):
        self.tmp.cleanup()

    def run_mode(self, mode: str, watcher=None, dark=None) -> dict:
        (self.test_dir / "mode").write_text(mode)
        return bridge.run_bundle(self.cfg, self.test_dir, Path("/nonexistent"), self.results,
                                 self.logged.append, watcher=watcher, dark=dark)

    def assert_group_gone(self) -> None:
        pid = int((self.test_dir / "run.pid").read_text())
        # A killed member can take a moment to be reaped. macOS answers EPERM
        # for a group left with only zombies in it; Linux must find none.
        deadline = time.monotonic() + 10
        while True:
            try:
                os.killpg(pid, 0)
            except ProcessLookupError:
                return
            except PermissionError:
                if sys.platform == "darwin":
                    return
            self.assertLess(time.monotonic(), deadline, "run.sh's process group is still there")
            time.sleep(0.05)

    def test_input_stops_the_run_and_hands_the_screen_back_first(self):
        marker = self.test_dir / "cleaned"
        dark = FakeDark(marker)
        started = time.monotonic()
        # The input comes once run.sh is waiting, as a person's would.
        holding = FakeWatcher(0.3, ready=lambda: (self.test_dir / "env").exists())
        outcome = self.run_mode("hold", watcher=holding, dark=dark)
        # Well before run.sh's own wait would have ended.
        self.assertLess(time.monotonic() - started, 20)
        self.assertTrue(outcome["abortedByInput"])
        self.assertEqual(outcome["exitCode"], bridge.EXIT_ABORTED_BY_USER)
        self.assertFalse(outcome["timedOut"])
        self.assertTrue(marker.exists())
        self.assertEqual(dark.events[0], "wake")
        self.assert_group_gone()
        self.assertIn("dark=1 wakes=1 profile=deck", (self.test_dir / "env").read_text())

    def test_the_hard_limit_stops_the_run(self):
        self.cfg.update(BUDGET_SECONDS="0", GRACE_SECONDS="3")
        dark = FakeDark(self.test_dir / "cleaned")
        outcome = self.run_mode("hold", dark=dark)
        self.assertTrue(outcome["timedOut"])
        self.assertFalse(outcome["abortedByInput"])
        self.assertTrue((self.test_dir / "cleaned").exists())
        self.assertEqual(dark.events, ["release"], "the screen is handed back before the cleanup")
        self.assert_group_gone()

    def test_a_stop_signal_hands_the_screen_back_and_cleans_up(self):
        saved = {sig: signal.getsignal(sig) for sig in (signal.SIGTERM, signal.SIGHUP)}
        self.addCleanup(lambda: [signal.signal(sig, handler) for sig, handler in saved.items()])
        bridge.stop_on_signals(self.logged.append)
        dark = FakeDark(self.test_dir / "cleaned")
        sent = []

        def ready() -> bool:
            if (self.test_dir / "env").exists() and not sent:
                sent.append(True)
                os.kill(os.getpid(), signal.SIGTERM)
            return False

        with self.assertRaises(bridge.StopRequested):
            self.run_mode("hold", watcher=FakeWatcher(0.0, ready=ready), dark=dark)
        self.assertEqual(dark.events, ["release"])
        self.assertTrue((self.test_dir / "cleaned").exists())
        self.assert_group_gone()
        self.assertIn("stopping: SIGTERM", self.logged)
        self.assertEqual(signal.getsignal(signal.SIGTERM), signal.SIG_IGN, "a second signal waits")

    def test_a_control_group_stop_kills_run_sh_too_and_still_cleans_up(self):
        # systemd's KillMode=control-group sends run.sh the bridge's SIGTERM as
        # well; run.sh has no trap and dies at once, before the bridge's own
        # handler has handed the screen back.
        saved = {sig: signal.getsignal(sig) for sig in (signal.SIGTERM, signal.SIGHUP)}
        self.addCleanup(lambda: [signal.signal(sig, handler) for sig, handler in saved.items()])
        bridge.stop_on_signals(self.logged.append)
        dark = FakeDark(self.test_dir / "cleaned")
        sent = []

        def ready() -> bool:
            if (self.test_dir / "env").exists() and not sent:
                sent.append(True)
                pid = int((self.test_dir / "run.pid").read_text())
                os.kill(pid, signal.SIGTERM)
                # Dead by the time the bridge's handler looks (not reaped here,
                # so the bridge reads its -15).
                time.sleep(0.3)
                os.kill(os.getpid(), signal.SIGTERM)
            return False

        with self.assertRaises(bridge.StopRequested):
            self.run_mode("hold", watcher=FakeWatcher(0.0, ready=ready), dark=dark)
        self.assertEqual(dark.events, ["release"])
        self.assertTrue((self.test_dir / "cleaned").exists())
        self.assertFalse(self.pending.exists())
        self.assert_group_gone()

    def test_run_sh_killed_from_outside_is_cleaned_up_and_never_ends_normally(self):
        dark = FakeDark(self.test_dir / "cleaned")
        sent = []

        def ready() -> bool:
            if (self.test_dir / "env").exists() and not sent:
                sent.append(True)
                os.kill(int((self.test_dir / "run.pid").read_text()), signal.SIGKILL)
            return False

        outcome = self.run_mode("hold", watcher=FakeWatcher(0.0, ready=ready), dark=dark)
        self.assertEqual(outcome["exitCode"], -signal.SIGKILL)
        self.assertFalse(outcome["abortedByInput"])
        self.assertEqual(dark.events, ["release"], "the screen is handed back before the cleanup")
        self.assertTrue((self.test_dir / "cleaned").exists())
        self.assertFalse(self.pending.exists())
        self.assertTrue(any("run.sh was killed (SIGKILL)" in line for line in self.logged))
        self.assert_group_gone()

    def test_a_killed_run_sh_keeps_the_marker_until_its_cleanup_ends(self):
        dark = FakeDark(self.test_dir / "cleaned")
        sent = []

        def ready() -> bool:
            if (self.test_dir / "env").exists() and not sent:
                sent.append(True)
                os.kill(int((self.test_dir / "run.pid").read_text()), signal.SIGTERM)
            return False

        def run_quiet(argv, timeout, **kwargs):
            self.assertTrue(self.pending.exists(), "pending while no cleanup has ended")
            raise bridge.StopRequested()

        with mock.patch.object(bridge, "run_quiet", side_effect=run_quiet):
            with self.assertRaises(bridge.StopRequested):
                self.run_mode("hold", watcher=FakeWatcher(0.0, ready=ready), dark=dark)
        # The cleanup never ended, so the next `run` finds it pending.
        self.assertTrue(self.pending.exists())

    def test_a_stop_signal_during_the_cleanup_runs_it_again(self):
        # Input stops the run; SIGTERM then cuts run.sh --cleanup short. The
        # signal is ignored from then on, and the cleanup runs again to its end.
        self.cfg.update(BUDGET_SECONDS="0", GRACE_SECONDS="2")
        dark = FakeDark(self.test_dir / "cleaned")
        cleanups = []

        def run_quiet(argv, timeout, **kwargs):
            cleanups.append(argv[-1])
            self.assertTrue(self.pending.exists(), "pending while no cleanup has ended")
            if len(cleanups) == 1:
                raise bridge.StopRequested()
            return Done(returncode=0)

        with mock.patch.object(bridge, "run_quiet", side_effect=run_quiet):
            with self.assertRaises(bridge.StopRequested):
                self.run_mode("hold", dark=dark)
        self.assertEqual(cleanups, ["--cleanup", "--cleanup"])
        self.assertFalse(self.pending.exists())
        self.assert_group_gone()

    def test_an_input_stop_cleans_up_once_and_leaves_nothing_pending(self):
        dark = FakeDark(self.test_dir / "cleaned")
        cleanups = []

        def run_quiet(argv, timeout, **kwargs):
            cleanups.append(argv[-1])
            return Done(returncode=0)

        holding = FakeWatcher(0.0, ready=lambda: (self.test_dir / "env").exists())
        with mock.patch.object(bridge, "run_quiet", side_effect=run_quiet):
            outcome = self.run_mode("hold", watcher=holding, dark=dark)
        self.assertTrue(outcome["abortedByInput"])
        self.assertEqual(cleanups, ["--cleanup"])
        self.assertFalse(self.pending.exists())

    def test_an_input_stop_whose_cleanup_times_out_stays_pending(self):
        dark = FakeDark(self.test_dir / "cleaned")
        holding = FakeWatcher(0.0, ready=lambda: (self.test_dir / "env").exists())
        with mock.patch.object(bridge, "run_quiet", return_value=None):
            outcome = self.run_mode("hold", watcher=holding, dark=dark)
        self.assertTrue(outcome["abortedByInput"])
        self.assertTrue(self.pending.exists(), "a cleanup that did not end is tried at the next start")
        self.assert_group_gone()

    def test_a_pending_cleanup_waits_while_someone_plays(self):
        runs = []

        def runner(argv, timeout, **kwargs):
            runs.append(argv)
            return Done(returncode=0)

        self.state_dir.mkdir()
        self.pending.write_text(f"{self.test_dir}\n")
        playing = lambda: ["steam app 1145360"]
        self.assertFalse(bridge.recover_cleanup(self.cfg, self.logged.append, runner=runner, busy=playing))
        self.assertEqual(runs, [], "the owner's settings are not restored under them")
        self.assertTrue(self.pending.exists())
        # Galleon alone may be the run's own, left in front: the cleanup stops it.
        self.assertTrue(bridge.recover_cleanup(self.cfg, self.logged.append, runner=runner,
                                               busy=lambda: ["galleon"]))
        self.assertEqual(len(runs), 1)
        self.assertFalse(self.pending.exists())

    def test_a_cleanup_a_killed_bridge_never_finished_runs_at_the_next_start(self):
        runs = []

        def runner(argv, timeout, **kwargs):
            runs.append((argv, kwargs["cwd"], kwargs["env"]["GALLEON_TEST_DIR"],
                         kwargs["env"]["GALLEON_TEST_ROOT"]))
            return None if len(runs) == 1 else Done(returncode=1)

        self.state_dir.mkdir()
        self.pending.write_text(f"{self.test_dir}\n")
        self.assertFalse(bridge.recover_cleanup(self.cfg, self.logged.append, runner=runner, busy=list))
        self.assertEqual(runs, [(["/bin/sh", str(self.test_dir / "bundle" / "run.sh"), "--cleanup"],
                                 self.test_dir, str(self.test_dir), self.tmp.name)])
        self.assertTrue(self.pending.exists(), "a cleanup that did not end is tried again")
        self.assertTrue(bridge.recover_cleanup(self.cfg, self.logged.append, runner=runner, busy=list))
        self.assertFalse(self.pending.exists(), "gone once it ran to its end, whatever it exited")
        self.assertTrue(bridge.recover_cleanup(self.cfg, self.logged.append, runner=runner, busy=list))
        self.assertEqual(len(runs), 2, "nothing pending")

        # Only a test folder of TEST_ROOT whose bundle is still there.
        for named in (Path(self.tmp.name) / "elsewhere" / ("c" * 40), Path(self.tmp.name) / "notasha",
                      Path(self.tmp.name) / ("d" * 40)):
            self.pending.write_text(f"{named}\n")
            self.assertTrue(bridge.recover_cleanup(self.cfg, self.logged.append, runner=runner, busy=list))
            self.assertFalse(self.pending.exists(), named)
        self.assertEqual(len(runs), 2)

    def test_a_cleanup_still_pending_skips_the_run_and_keeps_its_marker(self):
        # The earlier run's --cleanup timed out (or could not start): no new
        # run starts, so its marker is not replaced and it is tried again.
        self.state_dir.mkdir()
        self.pending.write_text(f"{self.test_dir}\n")
        args = mock.Mock(now=None, force=False)
        with mock.patch.object(bridge, "run_quiet", return_value=None) as quiet, \
                mock.patch.object(bridge, "Lock"), \
                mock.patch.object(bridge, "stop_on_signals"), \
                mock.patch.object(bridge, "recover_screen"), \
                mock.patch.object(bridge, "current_busy", return_value=[]), \
                mock.patch.object(bridge, "check_preconditions") as preconditions, \
                mock.patch.object(bridge, "test_build") as test_build, \
                mock.patch.object(bridge, "maybe_heartbeat") as heartbeat:
            self.assertEqual(bridge.cmd_run(args, self.cfg, self.logged.append), 0)
            quiet.assert_called_once()
            preconditions.assert_not_called()
            test_build.assert_not_called()
            self.assertEqual(heartbeat.call_args.args[2], bridge.CLEANUP_PENDING)
            self.assertIn(f"skip: {bridge.CLEANUP_PENDING}", self.logged)
            self.assertEqual(self.pending.read_text(), f"{self.test_dir}\n")

            # Once it runs to its end, the run goes on, and a sound an earlier
            # run left muted is asked for again before the run's own skip.
            quiet.return_value = Done(returncode=0)
            preconditions.return_value = (False, "outside the window", {})
            with mock.patch.object(bridge, "recover_audio") as recover_audio:
                self.assertEqual(bridge.cmd_run(args, self.cfg, self.logged.append), 0)
            recover_audio.assert_called_once()
            preconditions.assert_called_once()
            self.assertFalse(self.pending.exists())

    def test_a_sound_record_a_run_left_is_noted_and_tried_again_before_later_runs(self):
        # run.sh ends by itself with the TV's sink gone (the screen left asleep
        # by the daemon's rule): its restore kept the record.
        record = Path(self.tmp.name) / bridge.AUDIO_RECORD
        record.write_text("{}")
        audio_marker = self.state_dir / bridge.AUDIO_MARKER
        outcome = self.run_mode("ok", watcher=FakeWatcher(None))
        self.assertEqual(outcome["exitCode"], 0)
        self.assertFalse(self.pending.exists())
        self.assertEqual(audio_marker.read_text(), f"{self.test_dir}\n")
        (self.test_dir / "bundle" / "audio.py").write_text("")

        runs = []

        def still_gone(argv, timeout, **kwargs):
            runs.append(argv)
            return Done(returncode=3)

        bridge.recover_audio(self.cfg, self.logged.append, runner=still_gone)
        self.assertEqual(runs, [["python3", str(self.test_dir / "bundle" / "audio.py"), "restore",
                                 "--state", str(record)]])
        self.assertTrue(audio_marker.exists(), "kept for the next run")

        def back(argv, timeout, **kwargs):
            runs.append(argv)
            record.unlink()
            return Done(returncode=0)

        bridge.recover_audio(self.cfg, self.logged.append, runner=back)
        self.assertFalse(audio_marker.exists())
        bridge.recover_audio(self.cfg, self.logged.append, runner=back)
        self.assertEqual(len(runs), 2, "nothing left to put back")

    def test_a_sound_record_after_an_input_stop_is_noted_too(self):
        record = Path(self.tmp.name) / bridge.AUDIO_RECORD
        record.write_text("{}")
        dark = FakeDark(self.test_dir / "cleaned")
        holding = FakeWatcher(0.1, ready=lambda: (self.test_dir / "env").exists())
        self.assertTrue(self.run_mode("hold", watcher=holding, dark=dark)["abortedByInput"])
        self.assertTrue((self.state_dir / bridge.AUDIO_MARKER).exists())

    def test_no_sound_record_notes_nothing_and_a_gone_record_drops_the_marker(self):
        self.run_mode("ok", watcher=FakeWatcher(None))
        audio_marker = self.state_dir / bridge.AUDIO_MARKER
        self.assertFalse(audio_marker.exists())
        audio_marker.write_text(f"{self.test_dir}\n")
        runner = mock.Mock()
        bridge.recover_audio(self.cfg, self.logged.append, runner=runner)
        runner.assert_not_called()
        self.assertFalse(audio_marker.exists(), "a later run put the sound back itself")
        # A marker naming no bundle of TEST_ROOT runs nothing.
        (Path(self.tmp.name) / bridge.AUDIO_RECORD).write_text("{}")
        audio_marker.write_text(f"{Path(self.tmp.name) / 'elsewhere' / ('c' * 40)}\n")
        bridge.recover_audio(self.cfg, self.logged.append, runner=runner)
        runner.assert_not_called()
        self.assertFalse(audio_marker.exists())

    def test_the_cleanup_is_pending_only_while_run_sh_runs(self):
        seen = []
        holding = FakeWatcher(0.0, ready=lambda: (self.test_dir / "env").exists()
                              and not seen.append(self.pending.read_text().strip()))
        self.run_mode("ok", watcher=FakeWatcher(None))
        self.assertFalse(self.pending.exists())
        (self.test_dir / "mode").write_text("hold")
        bridge.run_bundle(self.cfg, self.test_dir, Path("/nonexistent"), self.results,
                          self.logged.append, watcher=holding)
        self.assertEqual(seen[:1], [str(self.test_dir)])
        self.assertFalse(self.pending.exists())

    def test_input_after_run_sh_asked_for_the_screen_back_still_stops_the_run(self):
        # M9-01 and ADR 0012 decision 4: run.sh's last steps are no exception.
        marker = self.test_dir / "cleaned"
        dark = FakeDark(marker)
        released = self.test_dir / bridge.SCREEN_RELEASE_FILE
        outcome = self.run_mode("release", watcher=FakeWatcher(0.0, ready=released.exists), dark=dark)
        self.assertTrue(outcome["abortedByInput"])
        self.assertEqual(outcome["exitCode"], bridge.EXIT_ABORTED_BY_USER)
        self.assertIn("wake", dark.events, "the screen is woken before the cleanup")
        self.assertNotIn("wake, cleaned up", dark.events)
        self.assertTrue(marker.exists(), "run.sh --cleanup ran")
        self.assertFalse(self.pending.exists())
        self.assertIn("stopping run.sh", " ".join(self.logged))
        self.assert_group_gone()

    def test_the_stop_limits_fit_in_the_service_stop_timeout(self):
        unit = (Path(__file__).parent / "systemd" / "galleon-device-bridge.service").read_text()
        minutes = int(next(line for line in unit.splitlines()
                           if line.startswith("TimeoutStopSec=")).split("=")[1].removesuffix("min"))
        needed = sum(wait for _, wait in bridge.STOP_SIGNALS) + bridge.CLEANUP_SECONDS
        self.assertGreater(minutes * 60, needed)

    def test_a_run_that_ends_by_itself(self):
        outcome = self.run_mode("ok", watcher=FakeWatcher(None))
        self.assertEqual(outcome, {"exitCode": 0, "timedOut": False, "abortedByInput": False,
                                   "seconds": outcome["seconds"]})
        self.assertFalse((self.test_dir / "cleaned").exists())
        self.assertIn("dark= wakes=", (self.test_dir / "env").read_text())

    def test_input_is_not_watched_when_aborting_is_off(self):
        self.cfg["ABORT_ON_INPUT"] = "0"
        outcome = self.run_mode("ok", watcher=FakeWatcher(0.0))
        self.assertEqual(outcome["exitCode"], 0)
        self.assertFalse(outcome["abortedByInput"])

    def test_run_sh_can_ask_for_the_screen_back(self):
        dark = FakeDark(self.test_dir / "cleaned")
        outcome = self.run_mode("release", watcher=FakeWatcher(None), dark=dark)
        self.assertEqual(outcome["exitCode"], 0)
        self.assertEqual(dark.events, ["release"])


class TestBuildTests(unittest.TestCase):
    """What test_build does with a run a person stopped."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.sha = "d" * 40
        self.cfg = dict(bridge.DEFAULTS, TEST_ROOT=str(base / "tests"), STATE_DIR=str(base / "state"),
                        ASSET_APPIMAGE="Galleon-x86_64.AppImage", PROFILE="deck", MACHINE="x86_64",
                        ABORT_ON_INPUT="0", QUIET_SECONDS="0", DARK_SCREEN="0", PUBLISH="0")
        test_dir = base / "tests" / self.sha
        test_dir.mkdir(parents=True)
        appimage = test_dir / self.cfg["ASSET_APPIMAGE"]
        appimage.write_bytes(b"app")
        bundle = test_dir / self.cfg["ASSET_BUNDLE"]
        with tarfile.open(bundle, "w:gz") as tar:
            for name, data in (("run.sh", b"exit 0\n"), ("bundle.json", b'{"contract": 1, "minBridge": 1}')):
                info = tarfile.TarInfo(name)
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
        sums = "".join(f"{bridge.sha256_file(p)}  {p.name}\n" for p in (appimage, bundle))
        self.build = {"sha": self.sha, "assets": {self.cfg["ASSET_SUMS"]: "sums"}}
        self.patches = [
            mock.patch.object(bridge, "http_get", return_value=sums.encode()),
            mock.patch.object(bridge, "current_busy", return_value=[]),
        ]
        for patch in self.patches:
            patch.start()
        self.logged: list[str] = []

    def tearDown(self):
        for patch in self.patches:
            patch.stop()
        self.tmp.cleanup()

    def watching(self, readable: int = 3, hidraw: int = 1):
        watcher = mock.patch.object(bridge, "InputWatcher")
        started = watcher.start()
        self.addCleanup(watcher.stop)
        started.return_value.counts.return_value = {"readable": readable, "hidraw": hidraw,
                                                    "ignored": 0, "unreadable": 0}
        return started

    def test_an_aborted_run_is_neither_published_nor_marked_tested(self):
        self.cfg.update(ABORT_ON_INPUT="1", INPUT_HIDRAW="1")
        self.watching()
        outcome = {"exitCode": 20, "timedOut": False, "abortedByInput": True, "seconds": 3}
        with mock.patch.object(bridge, "run_bundle", return_value=outcome), \
                mock.patch.object(bridge, "publish_outcome") as publish, \
                mock.patch.object(bridge, "maybe_heartbeat") as heartbeat:
            code = bridge.test_build(None, self.cfg, self.logged.append, self.build, {})
        self.assertEqual(code, 0)
        publish.assert_not_called()
        heartbeat.assert_called_once()
        self.assertEqual(heartbeat.call_args.args[2], "aborted-by-user")
        self.assertFalse((Path(self.cfg["STATE_DIR"]) / "last-tested").exists())

    def test_input_after_the_screen_was_handed_back_publishes_and_marks_nothing(self):
        self.cfg.update(ABORT_ON_INPUT="1", INPUT_HIDRAW="1")
        self.watching()
        test_dir = Path(self.cfg["TEST_ROOT"]) / self.sha
        screen = FakeDark(test_dir / "cleaned")
        real_run_bundle = bridge.run_bundle

        def run_bundle(cfg, test_dir, appimage, results, log, watcher=None, dark=None):
            # The bundle's run.sh asks for the screen back, then finishes its
            # last steps; a person presses a button in between.
            (test_dir / "bundle" / "run.sh").write_text(RUN_SH)
            (test_dir / "mode").write_text("release")
            released = test_dir / bridge.SCREEN_RELEASE_FILE
            return real_run_bundle(cfg, test_dir, appimage, results, log,
                                   watcher=FakeWatcher(0.0, ready=released.exists), dark=screen)

        with mock.patch.object(bridge, "run_bundle", side_effect=run_bundle), \
                mock.patch.object(bridge, "publish_outcome") as publish, \
                mock.patch.object(bridge, "maybe_heartbeat") as heartbeat:
            code = bridge.test_build(None, self.cfg, self.logged.append, self.build, {})
        self.assertEqual(code, 0)
        publish.assert_not_called()
        self.assertEqual(heartbeat.call_args.args[2], "aborted-by-user")
        self.assertFalse((Path(self.cfg["STATE_DIR"]) / "last-tested").exists())
        self.assertEqual(screen.events[-1], "wake", "woken before the cleanup")
        self.assertTrue((test_dir / "cleaned").exists())
        self.assertFalse((Path(self.cfg["STATE_DIR"]) / bridge.CLEANUP_MARKER).exists())

    def test_without_the_input_watch_an_abort_is_not_counted_as_bridge_1_did(self):
        outcome = {"exitCode": 20, "timedOut": False, "abortedByInput": False, "seconds": 3}
        with mock.patch.object(bridge, "run_bundle", return_value=outcome), \
                mock.patch.object(bridge, "publish_outcome") as publish, \
                mock.patch.object(bridge, "maybe_heartbeat") as heartbeat:
            self.assertEqual(bridge.test_build(None, self.cfg, self.logged.append, self.build, {}), 0)
        publish.assert_not_called()
        heartbeat.assert_not_called()

    def test_input_that_cannot_be_watched_skips_the_run(self):
        self.cfg.update(ABORT_ON_INPUT="1", INPUT_HIDRAW="1")
        for readable, hidraw in ((0, 0), (4, 0)):
            self.watching(readable, hidraw)
            with mock.patch.object(bridge, "run_bundle") as run, \
                    mock.patch.object(bridge, "maybe_heartbeat") as heartbeat:
                self.assertEqual(bridge.test_build(None, self.cfg, self.logged.append, self.build, {}), 0)
            run.assert_not_called()
            self.assertEqual(heartbeat.call_args.args[2], "input not watchable")
        self.assertIsNone(bridge.unwatchable(dict(self.cfg, INPUT_HIDRAW="0"),
                                             {"readable": 4, "hidraw": 0}))
        self.assertIsNone(bridge.unwatchable(self.cfg, {"readable": 0, "hidraw": 1}))

    def test_a_title_started_during_the_quiet_wait_skips_the_run(self):
        self.cfg.update(QUIET_SECONDS="30")
        self.watching()
        with mock.patch.object(bridge, "wait_for_quiet", return_value=True), \
                mock.patch.object(bridge, "current_busy", side_effect=[[], ["mpv"]]), \
                mock.patch.object(bridge, "DarkScreen") as dark, \
                mock.patch.object(bridge, "run_bundle") as run:
            self.assertEqual(bridge.test_build(None, self.cfg, self.logged.append, self.build, {}), 0)
        run.assert_not_called()
        dark.assert_not_called()
        self.assertIn("skip: busy: mpv running", self.logged)

    def test_a_published_run_carries_the_device(self):
        outcome = {"exitCode": 0, "timedOut": False, "abortedByInput": False, "seconds": 3}
        with mock.patch.object(bridge, "run_bundle", return_value=outcome), \
                mock.patch.object(bridge, "publish_outcome", return_value=0) as publish, \
                mock.patch.object(bridge, "maybe_self_update"):
            bridge.test_build(None, self.cfg, self.logged.append, self.build, {})
        bridge_json = publish.call_args.args[5]
        self.assertEqual(bridge_json["device"], {"profile": "deck", "machine": "x86_64"})
        entry = bridge.summarize({"status": "complete", "checks": []}, self.sha, bridge_json)
        self.assertEqual(entry["device"], {"profile": "deck", "machine": "x86_64"})

    def test_input_before_the_start_skips_the_run(self):
        self.cfg.update(QUIET_SECONDS="30")
        watcher = self.watching()
        with mock.patch.object(bridge, "wait_for_quiet", return_value=False), \
                mock.patch.object(bridge, "run_bundle") as run, \
                mock.patch.object(bridge, "maybe_heartbeat") as heartbeat:
            code = bridge.test_build(None, self.cfg, self.logged.append, self.build, {})
        self.assertEqual(code, 0)
        run.assert_not_called()
        watcher.return_value.close.assert_called_once()
        self.assertEqual(heartbeat.call_args.args[2], "someone used the device")


class PublishedNamesTests(unittest.TestCase):
    """Input device names reach the bridge's own log on the device and nothing it publishes."""

    NAME = "Somebodys Own Pad Mk2"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.repo = base / "repo"
        self.sha = "d" * 40
        self.cfg = dict(bridge.DEFAULTS, TEST_ROOT=str(base / "tests"), STATE_DIR=str(base / "state"),
                        ASSET_APPIMAGE="Galleon-x86_64.AppImage", PROFILE="deck", MACHINE="x86_64",
                        ABORT_ON_INPUT="1", INPUT_HIDRAW="0", QUIET_SECONDS="0", DARK_SCREEN="0",
                        PUBLISH="1", HEARTBEAT_HOURS="0", COLLECT_REPORTS="0")
        test_dir = base / "tests" / self.sha
        test_dir.mkdir(parents=True)
        appimage = test_dir / self.cfg["ASSET_APPIMAGE"]
        appimage.write_bytes(b"app")
        bundle = test_dir / self.cfg["ASSET_BUNDLE"]
        with tarfile.open(bundle, "w:gz") as tar:
            for name, data in (("run.sh", b"exit 0\n"), ("bundle.json", b'{"contract": 1, "minBridge": 1}')):
                info = tarfile.TarInfo(name)
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
        sums = "".join(f"{bridge.sha256_file(p)}  {p.name}\n" for p in (appimage, bundle))
        self.build = {"sha": self.sha, "assets": {self.cfg["ASSET_SUMS"]: "sums"}}
        name = self.NAME

        class Watcher:
            """The real watcher's habit: it logs each device it watches and each press by name."""

            def __init__(self, cfg, log=None):
                self.log = log
                self.last_name = ""

            def rescan(self):
                self.log(f"input: watching event5 ({name})")

            def counts(self):
                return {"readable": 1, "hidraw": 0, "ignored": 0, "unreadable": 0}

            def close(self):
                pass

        publisher = mock.MagicMock()
        publisher.return_value.publish.side_effect = lambda write, message: write(self.repo)
        for patch in (
            mock.patch.object(bridge, "http_get", return_value=sums.encode()),
            mock.patch.object(bridge, "current_busy", return_value=[]),
            mock.patch.object(bridge, "InputWatcher", Watcher),
            mock.patch.object(bridge, "Publisher", publisher),
            mock.patch.object(bridge, "discover_literals", return_value=[]),
            mock.patch.object(bridge, "maybe_self_update"),
            mock.patch("sys.stdout", io.StringIO()),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.log = bridge.Log(Path(self.cfg["STATE_DIR"]))

    def tearDown(self):
        self.tmp.cleanup()

    def run_with(self, outcome: dict, write_results) -> None:
        def run_bundle(cfg, test_dir, appimage, results, log, watcher=None, dark=None):
            watcher.last_name = self.NAME
            watcher.log(f"input: button on {self.NAME}")
            write_results(results)
            return outcome

        with mock.patch.object(bridge, "run_bundle", side_effect=run_bundle):
            bridge.test_build(None, self.cfg, self.log, self.build, {})

    def published(self) -> dict[str, str]:
        return {p.relative_to(self.repo).as_posix(): p.read_text(encoding="utf-8")
                for p in self.repo.rglob("*") if p.is_file()}

    def test_a_stopped_run_and_a_finished_one_publish_no_device_name(self):
        def stopped(results: Path) -> None:
            (results / "logs" / "run-sh.log").write_text("stopping\n")

        def finished(results: Path) -> None:
            (results / "summary.json").write_text(json.dumps({"status": "complete", "checks": []}))
            (results / "logs" / "run-sh.log").write_text("done\n")

        self.run_with({"exitCode": 20, "timedOut": False, "abortedByInput": True, "seconds": 3}, stopped)
        self.run_with({"exitCode": 0, "timedOut": False, "abortedByInput": False, "seconds": 3}, finished)

        self.assertIn(self.NAME, (Path(self.cfg["STATE_DIR"]) / "bridge.log").read_text())
        files = self.published()
        # Both runs reached the branch: the stop as a status, the finished run in full.
        self.assertIn("bridge/status@deck.json", files)
        self.assertIn(f"results/{self.sha}@deck/summary.json", files)
        self.assertIn(f"results/{self.sha}@deck/bridge.json", files)
        self.assertIn(f"results/{self.sha}@deck/logs/run-sh.log", files)
        status = json.loads(files["bridge/status@deck.json"])
        self.assertEqual(status["lastSkip"], "aborted-by-user")
        # ADR 0012 decision 4: the stop counts in bridge/status.json's skip reasons.
        shared = json.loads(files["bridge/status.json"])
        self.assertEqual(shared["skipReasons"], {"aborted-by-user@deck": 1})
        self.assertNotIn("lastSeen", shared)
        for path, text in files.items():
            self.assertNotIn(self.NAME, text, path)

    def test_each_device_publishes_its_status_on_its_own(self):
        for profile, path in (("deck", "bridge/status@deck.json"), ("nova", "bridge/status.json"),
                              ("generic", "bridge/status@generic.json")):
            self.assertEqual(bridge.status_path(profile), path)
            bridge.maybe_heartbeat(dict(self.cfg, PROFILE=profile), self.log, "busy")
            self.assertIn(path, self.published())
        self.assertEqual(bridge.status_path(None), "bridge/status.json")

    def test_the_decks_stops_count_in_the_shared_status_and_the_nova_keeps_them(self):
        nova = {"lastSeen": "2026-12-01T03:00:00Z", "device": {"profile": "nova"},
                "skipReasons": {"busy": 2}}
        bridge.write_status(self.repo, nova)
        deck = {"lastSeen": "2026-12-01T10:00:00Z", "device": {"profile": "deck"},
                "skipReasons": {"aborted-by-user": 3, "busy: steam": 4}}
        bridge.write_status(self.repo, deck)
        shared = json.loads((self.repo / "bridge/status.json").read_text())
        # Only the stops are counted there, and the Nova's own status is untouched.
        self.assertEqual(shared["skipReasons"], {"busy": 2, "aborted-by-user@deck": 3})
        self.assertEqual(shared["lastSeen"], "2026-12-01T03:00:00Z")
        self.assertEqual(shared["device"], {"profile": "nova"})
        self.assertEqual(json.loads((self.repo / "bridge/status@deck.json").read_text()), deck)
        # The Nova's next status keeps the Deck's count.
        bridge.write_status(self.repo, dict(nova, skipReasons={"night only": 1}))
        shared = json.loads((self.repo / "bridge/status.json").read_text())
        self.assertEqual(shared["skipReasons"], {"night only": 1, "aborted-by-user@deck": 3})
        # The Deck's next status replaces its count, and one with no stops drops it.
        bridge.write_status(self.repo, dict(deck, skipReasons={"aborted-by-user": 1}))
        shared = json.loads((self.repo / "bridge/status.json").read_text())
        self.assertEqual(shared["skipReasons"]["aborted-by-user@deck"], 1)
        bridge.write_status(self.repo, dict(deck, skipReasons={"busy: steam": 1}))
        shared = json.loads((self.repo / "bridge/status.json").read_text())
        self.assertEqual(shared["skipReasons"], {"night only": 1})

    def test_a_deck_with_no_stops_does_not_create_the_shared_status(self):
        bridge.write_status(self.repo, {"device": {"profile": "deck"}, "skipReasons": {"busy": 1}})
        self.assertFalse((self.repo / "bridge/status.json").exists())


if __name__ == "__main__":
    unittest.main()
