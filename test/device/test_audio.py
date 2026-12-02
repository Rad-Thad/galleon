"""Unit tests for audio.py: python3 -m unittest discover -s test/device"""

import contextlib
import io
import json
import os
import sys
import tempfile
import textwrap
import unittest

import audio

# WirePlumber as far as audio.py asks it: a default sink that can change, and
# every call logged.
FAKE_WPCTL = textwrap.dedent(
    """\
    #!{python}
    import json, os, sys
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "sinks.json")) as f:
        world = json.load(f)
    with open(os.path.join(here, "calls.log"), "a") as f:
        f.write(" ".join(sys.argv[1:]) + "\\n")
    if world.get("broken"):
        sys.exit(1)
    command, target = sys.argv[1], sys.argv[2]
    sink = world["default"] if target == "@DEFAULT_AUDIO_SINK@" else target
    node = world["sinks"][sink]
    if command == "inspect":
        print("id " + sink + ", type PipeWire:Interface:Node")
        print('  * node.name = "' + node.get("name", "alsa_output") + '"')
    elif command == "get-volume":
        print("Volume: " + node["volume"] + (" [MUTED]" if node["muted"] else ""))
    elif command == "set-mute":
        node["muted"] = sys.argv[3] == "1"
    elif command == "set-volume":
        node["volume"] = sys.argv[3]
    with open(os.path.join(here, "sinks.json"), "w") as f:
        json.dump(world, f)
    """
)


class AudioTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.wpctl = os.path.join(self.tmp.name, "wpctl")
        with open(self.wpctl, "w", encoding="utf-8") as handle:
            handle.write(FAKE_WPCTL.format(python=sys.executable))
        os.chmod(self.wpctl, 0o755)
        self.set_world({"default": "52", "sinks": {"52": {"volume": "0.40", "muted": False},
                                                     "77": {"volume": "1.00", "muted": False}}})
        self.state = os.path.join(self.tmp.name, "audio.json")

    def tearDown(self):
        self.tmp.cleanup()

    def set_world(self, world):
        with open(os.path.join(self.tmp.name, "sinks.json"), "w", encoding="utf-8") as handle:
            json.dump(world, handle)

    def world(self):
        with open(os.path.join(self.tmp.name, "sinks.json"), encoding="utf-8") as handle:
            return json.load(handle)

    def calls(self):
        try:
            with open(os.path.join(self.tmp.name, "calls.log"), encoding="utf-8") as handle:
                return handle.read().splitlines()
        except FileNotFoundError:
            return []

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = audio.main(["--wpctl", self.wpctl, *args, "--state", self.state])
        return code, out.getvalue(), err.getvalue()

    def test_mutes_the_default_sink_and_puts_it_back(self):
        self.assertEqual(self.run_cli("mute")[0], 0)
        self.assertTrue(self.world()["sinks"]["52"]["muted"])
        with open(self.state, encoding="utf-8") as handle:
            self.assertEqual(json.load(handle),
                             {"sink": "52", "name": "alsa_output", "volume": "0.40", "muted": False})
        self.assertEqual(os.stat(self.state).st_mode & 0o777, 0o600)

        world = self.world()
        world["sinks"]["52"]["volume"] = "0.90"
        self.set_world(world)
        self.assertEqual(self.run_cli("restore")[0], 0)
        self.assertEqual(self.world()["sinks"]["52"], {"volume": "0.40", "muted": False})
        self.assertFalse(os.path.exists(self.state))

    def test_a_volume_the_run_left_alone_is_not_set_again(self):
        # get-volume rounds, so setting its answer back could move the
        # owner's volume by the rounding.
        self.run_cli("mute")
        self.assertEqual(self.run_cli("restore")[0], 0)
        self.assertEqual([c for c in self.calls() if c.startswith("set-volume")], [])
        self.assertEqual(self.world()["sinks"]["52"], {"volume": "0.40", "muted": False})

    def test_a_sink_that_came_back_under_a_new_id_is_restored(self):
        # A TV's sink can vanish while the screen sleeps and come back under a
        # new id, with the same node name, that kept the run's mute.
        self.run_cli("mute")
        world = self.world()
        del world["sinks"]["52"]
        world["sinks"]["61"] = {"volume": "0.90", "muted": True}
        world["default"] = "61"
        self.set_world(world)
        code, out, _ = self.run_cli("restore")
        self.assertEqual(code, 0)
        self.assertIn("sink 52 had gone", out)
        self.assertEqual(self.world()["sinks"]["61"], {"volume": "0.40", "muted": False})
        self.assertEqual(self.world()["sinks"]["77"], {"volume": "1.00", "muted": False})
        self.assertFalse(os.path.exists(self.state))

    def test_a_gone_sink_never_lends_its_settings_to_another_device(self):
        # The TV asleep at the restore: the default is now the speakers, which
        # must keep their own volume, and the TV's record waits for the TV.
        world = self.world()
        world["sinks"]["52"]["name"] = "hdmi-tv"
        world["sinks"]["77"]["name"] = "speakers"
        self.set_world(world)
        self.run_cli("mute")
        world = self.world()
        del world["sinks"]["52"]
        world["default"] = "77"
        self.set_world(world)
        code, _, err = self.run_cli("restore")
        self.assertEqual(code, audio.ERROR_EXIT)
        self.assertIn("another device", err)
        self.assertEqual(self.world()["sinks"]["77"], {"volume": "1.00", "muted": False, "name": "speakers"})
        self.assertTrue(os.path.exists(self.state))
        # The TV back under a new id: the next restore reaches it.
        world = self.world()
        world["sinks"]["63"] = {"volume": "0.90", "muted": True, "name": "hdmi-tv"}
        world["default"] = "63"
        self.set_world(world)
        self.assertEqual(self.run_cli("restore")[0], 0)
        self.assertEqual(self.world()["sinks"]["63"], {"volume": "0.40", "muted": False, "name": "hdmi-tv"})

    def test_a_restore_waits_for_a_tv_sink_added_again_after_the_screen_wakes(self):
        # The screen is back on, but its sink is added again only a moment later.
        world = self.world()
        world["sinks"]["52"]["name"] = "hdmi-tv"
        world["sinks"]["77"]["name"] = "speakers"
        self.set_world(world)
        self.run_cli("mute")
        world = self.world()
        del world["sinks"]["52"]
        world["default"] = "77"
        self.set_world(world)
        now = [0.0]
        naps = []

        def sleep(seconds):
            naps.append(seconds)
            now[0] += seconds
            if len(naps) == 3:
                back = self.world()
                back["sinks"]["64"] = {"volume": "0.90", "muted": True, "name": "hdmi-tv"}
                back["default"] = "64"
                self.set_world(back)

        record = audio.restore(self.wpctl, self.state, wait=20, sleep=sleep, clock=lambda: now[0])
        self.assertEqual(record["restoredSink"], "64")
        self.assertEqual(naps, [audio.POLL_SECONDS] * 3)
        self.assertEqual(self.world()["sinks"]["64"], {"volume": "0.40", "muted": False, "name": "hdmi-tv"})
        self.assertEqual(self.world()["sinks"]["77"], {"volume": "1.00", "muted": False, "name": "speakers"})
        self.assertFalse(os.path.exists(self.state))

    def test_a_restore_waits_no_longer_than_asked_and_keeps_the_record(self):
        world = self.world()
        world["sinks"]["52"]["name"] = "hdmi-tv"
        world["sinks"]["77"]["name"] = "speakers"
        self.set_world(world)
        self.run_cli("mute")
        world = self.world()
        del world["sinks"]["52"]
        world["default"] = "77"
        self.set_world(world)
        now = [0.0]

        def sleep(seconds):
            now[0] += seconds

        with self.assertRaises(audio.SinkGone):
            audio.restore(self.wpctl, self.state, wait=5, sleep=sleep, clock=lambda: now[0])
        self.assertEqual(now[0], 5)
        self.assertTrue(os.path.exists(self.state))
        self.assertEqual(self.world()["sinks"]["77"], {"volume": "1.00", "muted": False, "name": "speakers"})
        # Without --wait, the CLI answers at once, as before.
        code, _, err = self.run_cli("restore")
        self.assertEqual(code, audio.ERROR_EXIT)
        self.assertIn("another device", err)

    def test_a_wireplumber_that_fails_is_not_waited_for(self):
        self.run_cli("mute")
        world = self.world()
        world["broken"] = True
        self.set_world(world)
        naps = []
        with self.assertRaises(audio.AudioError):
            audio.restore(self.wpctl, self.state, wait=20, sleep=naps.append, clock=lambda: 0.0)
        self.assertEqual(naps, [])
        self.assertTrue(os.path.exists(self.state))

    def test_an_id_another_node_now_holds_is_the_sink_gone(self):
        # The TV's sink went while the screen slept and its id went to the
        # speakers': they keep their own settings, and the record waits.
        world = self.world()
        world["sinks"]["52"]["name"] = "hdmi-tv"
        world["sinks"]["77"]["name"] = "speakers"
        self.set_world(world)
        self.run_cli("mute")
        world = self.world()
        world["sinks"]["52"] = {"volume": "1.00", "muted": False, "name": "speakers"}
        del world["sinks"]["77"]
        self.set_world(world)
        before = len(self.calls())
        code, _, err = self.run_cli("restore")
        self.assertEqual(code, audio.ERROR_EXIT)
        self.assertIn("another device", err)
        self.assertEqual([c for c in self.calls()[before:] if c.startswith("set-")], [])
        self.assertEqual(self.world()["sinks"]["52"], {"volume": "1.00", "muted": False, "name": "speakers"})
        self.assertTrue(os.path.exists(self.state))
        # The TV back under a new id and the default: restored there.
        world = self.world()
        world["sinks"]["64"] = {"volume": "0.90", "muted": True, "name": "hdmi-tv"}
        world["default"] = "64"
        self.set_world(world)
        code, out, _ = self.run_cli("restore")
        self.assertEqual(code, 0)
        self.assertIn("restored the default sink 64; sink 52 had gone", out)
        self.assertEqual(self.world()["sinks"]["64"], {"volume": "0.40", "muted": False, "name": "hdmi-tv"})
        self.assertEqual(self.world()["sinks"]["52"], {"volume": "1.00", "muted": False, "name": "speakers"})

    def test_a_kept_record_never_mutes_the_node_that_took_its_id(self):
        # The TV's id went to the speakers while the screen slept; the restore
        # failed and kept the record. The next run's mute keeps that record,
        # and must not mute the speakers under the TV's old id.
        world = self.world()
        world["sinks"]["52"]["name"] = "hdmi-tv"
        world["sinks"]["77"]["name"] = "speakers"
        self.set_world(world)
        self.assertEqual(self.run_cli("mute")[0], 0)
        world = self.world()
        world["sinks"]["52"] = {"volume": "1.00", "muted": False, "name": "speakers"}
        del world["sinks"]["77"]
        self.set_world(world)
        self.assertEqual(self.run_cli("restore")[0], audio.ERROR_EXIT)
        self.assertTrue(os.path.exists(self.state))
        before = len(self.calls())
        code, _, err = self.run_cli("mute")
        self.assertEqual(code, audio.ERROR_EXIT, "nothing is started with the sound on")
        self.assertIn("another device", err)
        self.assertEqual([c for c in self.calls()[before:] if c.startswith("set-")], [])
        self.assertEqual(self.world()["sinks"]["52"], {"volume": "1.00", "muted": False, "name": "speakers"})
        with open(self.state, encoding="utf-8") as handle:
            self.assertEqual(json.load(handle),
                             {"sink": "52", "name": "hdmi-tv", "volume": "0.40", "muted": False})
        # The TV back under a new id, still carrying the run's mute: a mute
        # reaches it and only it, and the restore leaves nothing muted.
        world = self.world()
        world["sinks"]["64"] = {"volume": "0.90", "muted": True, "name": "hdmi-tv"}
        world["default"] = "64"
        self.set_world(world)
        self.assertEqual(self.run_cli("mute")[0], 0)
        self.assertFalse(self.world()["sinks"]["52"]["muted"])
        code, out, _ = self.run_cli("restore")
        self.assertEqual(code, 0)
        self.assertIn("restored the default sink 64; sink 52 had gone", out)
        self.assertEqual(self.world()["sinks"], {
            "52": {"volume": "1.00", "muted": False, "name": "speakers"},
            "64": {"volume": "0.40", "muted": False, "name": "hdmi-tv"},
        })
        self.assertFalse(os.path.exists(self.state))

    def test_a_record_without_a_name_is_restored_only_to_its_own_sink(self):
        with open(self.state, "w", encoding="utf-8") as handle:
            json.dump({"sink": "99", "volume": "0.40", "muted": False}, handle)
        self.assertEqual(self.run_cli("restore")[0], audio.ERROR_EXIT)
        self.assertEqual([c for c in self.calls() if c.startswith("set-")], [])
        self.assertTrue(os.path.exists(self.state))

    def test_a_sink_that_is_there_is_not_swapped_for_the_default(self):
        self.run_cli("mute")
        world = self.world()
        world["default"] = "77"
        self.set_world(world)
        code, out, _ = self.run_cli("restore")
        self.assertEqual((code, out.strip()), (0, "restored sink 52"))
        self.assertEqual(self.world()["sinks"]["77"], {"volume": "1.00", "muted": False})

    def test_with_no_sink_to_restore_to_it_fails_and_is_kept(self):
        with open(self.state, "w", encoding="utf-8") as handle:
            json.dump({"sink": "99", "volume": "0.40", "muted": False}, handle)
        world = self.world()
        world["default"] = "98"
        self.set_world(world)
        self.assertEqual(self.run_cli("restore")[0], audio.ERROR_EXIT)
        self.assertTrue(os.path.exists(self.state))

    def test_an_owner_who_had_muted_stays_muted(self):
        world = self.world()
        world["sinks"]["52"]["muted"] = True
        self.set_world(world)
        self.run_cli("mute")
        self.run_cli("restore")
        self.assertTrue(self.world()["sinks"]["52"]["muted"])

    def test_the_restore_reaches_the_recorded_sink_when_the_default_changed(self):
        self.run_cli("mute")
        world = self.world()
        world["default"] = "77"
        self.set_world(world)
        self.run_cli("restore")
        self.assertEqual(self.world()["sinks"]["52"]["muted"], False)
        self.assertEqual(self.world()["sinks"]["77"], {"volume": "1.00", "muted": False})
        self.assertNotIn("@DEFAULT_AUDIO_SINK@", " ".join(c for c in self.calls() if c.startswith("set-")))

    def test_a_record_left_by_a_stopped_run_is_kept_not_overwritten_by_its_mute(self):
        self.run_cli("mute")
        # The stopped run left the sink muted and its record; the next run
        # must not take that mute for the owner's setting.
        self.assertEqual(self.run_cli("mute")[0], 0)
        self.run_cli("restore")
        self.assertFalse(self.world()["sinks"]["52"]["muted"])

    def test_nothing_to_restore_is_not_an_error(self):
        code, out, _ = self.run_cli("restore")
        self.assertEqual((code, out.strip()), (0, "nothing to restore"))
        self.assertEqual(self.calls(), [])

    def test_a_wireplumber_that_fails_is_an_error_and_records_nothing(self):
        world = self.world()
        world["broken"] = True
        self.set_world(world)
        code, _, err = self.run_cli("mute")
        self.assertEqual(code, audio.ERROR_EXIT)
        self.assertIn("wpctl inspect", err)
        self.assertFalse(os.path.exists(self.state))

    def test_no_wpctl_at_all_is_an_error(self):
        os.unlink(self.wpctl)
        self.assertEqual(self.run_cli("mute")[0], audio.ERROR_EXIT)

    def test_an_unexpected_answer_is_an_error(self):
        with open(self.wpctl, "w", encoding="utf-8") as handle:
            handle.write("#!/bin/sh\necho 'something else'\n")
        self.assertEqual(self.run_cli("mute")[0], audio.ERROR_EXIT)
        self.assertFalse(os.path.exists(self.state))

    def test_a_record_it_did_not_write_is_refused_and_kept(self):
        with open(self.state, "w", encoding="utf-8") as handle:
            json.dump({"sink": "52; rm", "volume": "0.4", "muted": False}, handle)
        self.assertEqual(self.run_cli("restore")[0], audio.ERROR_EXIT)
        self.assertEqual(self.calls(), [])
        self.assertTrue(os.path.exists(self.state))

    def test_a_failed_restore_keeps_the_record_for_cleanup(self):
        self.run_cli("mute")
        world = self.world()
        world["broken"] = True
        self.set_world(world)
        self.assertEqual(self.run_cli("restore")[0], audio.ERROR_EXIT)
        self.assertTrue(os.path.exists(self.state))


if __name__ == "__main__":
    unittest.main()
