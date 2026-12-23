"""Unit tests for powerprofile.py: python3 -m unittest discover -s test/device"""

import contextlib
import io
import json
import os
import sys
import tempfile
import textwrap
import unittest
import unittest.mock

import powerprofile as power_profile
import steamtdp
from test_steamtdp import FakeSteam

# armada-power as far as powerprofile.py asks it: the profile in force lives beside
# it, a switch moves the governor in the fake sysfs unless `lagging`, and
# every call is logged.
FAKE_ARMADA_POWER = textwrap.dedent(
    """\
    #!{python}
    import json, os, sys
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "power.json")) as f:
        world = json.load(f)
    with open(os.path.join(here, "calls.log"), "a") as f:
        f.write(" ".join(sys.argv[1:]) + "\\n")
    if world.get("broken"):
        sys.exit(1)
    labels = {{"performance": "Performance", "balanced": "Balanced", "eco": "Eco"}}
    governors = {{"performance": "performance", "balanced": "conservative", "eco": "conservative"}}
    if sys.argv[1:] == ["profile"]:
        print(labels[world["profile"]])
    elif sys.argv[1] == "profile" and sys.argv[2] in labels:
        world["profile"] = sys.argv[2]
        if not world.get("lagging"):
            with open(world["governor"], "w") as f:
                f.write(governors[sys.argv[2]] + "\\n")
        with open(os.path.join(here, "power.json"), "w") as f:
            json.dump(world, f)
    else:
        sys.exit(2)
    """
)

CONF = textwrap.dedent(
    """\
    [general]
    default_profile=balanced

    [profile.eco]
    label=Eco
    cpu_governor=conservative

    [profile.balanced]
    label=Balanced
    cpu_governor=conservative

    [profile.performance]
    label=Performance
    cpu_governor=performance
    """
)

# steamosctl as far as powerprofile.py asks it: the TDP limit lives beside it,
# a set takes unless `stuck`, is put back to `undo` once it has been read
# (as something else holding the limit would), is dropped while Steam holds
# `handles` on the low-power download mode, and every call is logged.
FAKE_STEAMOSCTL = textwrap.dedent(
    """\
    #!{python}
    import json, os, sys
    here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, "deck.json")) as f:
        world = json.load(f)
    with open(os.path.join(here, "calls.log"), "a") as f:
        f.write(" ".join(sys.argv[1:]) + "\\n")
    if world.get("broken"):
        sys.exit(1)
    if sys.argv[1:] == ["list-low-power-download-mode-handles"]:
        if world.get("handles"):
            print(f"Steam: {{world['handles']}}")
    elif sys.argv[1:] == ["get-tdp-limit"]:
        print(f"TDP limit: {{world['tdp']}}")
        if world.get("undoing"):
            world["tdp"], world["undoing"] = world["undo"], False
            with open(os.path.join(here, "deck.json"), "w") as f:
                json.dump(world, f)
    elif sys.argv[1] == "set-tdp-limit" and len(sys.argv) == 3:
        if not world.get("stuck") and not world.get("handles"):
            world["tdp"] = int(sys.argv[2])
            world["undoing"] = "undo" in world
        with open(os.path.join(here, "deck.json"), "w") as f:
            json.dump(world, f)
    else:
        sys.exit(2)
    """
)


class ProfileTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.bin = os.path.join(self.tmp.name, "bin")
        self.root = os.path.join(self.tmp.name, "root")
        os.makedirs(self.bin)
        self.armada = os.path.join(self.bin, "armada-power")
        with open(self.armada, "w", encoding="utf-8") as handle:
            handle.write(FAKE_ARMADA_POWER.format(python=sys.executable))
        os.chmod(self.armada, 0o755)
        self.put("usr/share/armada/power-profiles.conf", CONF)
        self.governor = self.put("sys/devices/system/cpu/cpufreq/policy7/scaling_governor",
                                 "conservative\n")
        self.set_world(profile="balanced")
        self.state = os.path.join(self.tmp.name, "profile.json")
        self.handshake = os.path.join(self.tmp.name, "handshake")
        os.makedirs(self.handshake)
        self.power = power_profile.Power(self.armada, self.root)

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, path, text):
        full = os.path.join(self.root, path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as handle:
            handle.write(text)
        return full

    def set_world(self, **world):
        with open(os.path.join(self.bin, "power.json"), "w", encoding="utf-8") as handle:
            json.dump({"governor": self.governor, **world}, handle)

    def world(self):
        with open(os.path.join(self.bin, "power.json"), encoding="utf-8") as handle:
            return json.load(handle)

    def calls(self):
        try:
            with open(os.path.join(self.bin, "calls.log"), encoding="utf-8") as handle:
                return handle.read().splitlines()
        except FileNotFoundError:
            return []

    def ask(self, text):
        with open(os.path.join(self.handshake, "want-profile"), "w", encoding="utf-8") as handle:
            handle.write(text)

    def said(self):
        with open(os.path.join(self.handshake, "profile-set"), encoding="utf-8") as handle:
            return handle.read()

    def answer(self, allowed=("performance", "balanced")):
        return power_profile.answer(self.power, self.state, self.handshake, set(allowed))

    def test_reads_the_profile_by_its_name_through_the_definitions(self):
        self.assertEqual(self.power.current(), "balanced")
        # A label the definitions do not hold is taken by its own name.
        os.unlink(os.path.join(self.root, "usr/share/armada/power-profiles.conf"))
        self.assertEqual(self.power.current(), "balanced")

    def test_an_edited_copy_in_etc_wins(self):
        self.put("etc/armada/power-profiles.conf", "[profile.quiet]\nlabel=Balanced\n")
        self.assertEqual(self.power.current(), "quiet")

    def test_record_keeps_a_record_already_there(self):
        self.assertEqual(power_profile.record(self.power, self.state), {"profile": "balanced"})
        self.set_world(profile="performance")
        self.assertEqual(power_profile.record(self.power, self.state), {"profile": "balanced"})
        self.assertEqual(os.stat(self.state).st_mode & 0o777, 0o600)

    def test_record_fails_when_no_profile_can_be_read(self):
        self.set_world(profile="balanced", broken=True)
        with self.assertRaises(power_profile.ProfileError):
            power_profile.record(self.power, self.state)
        self.assertFalse(os.path.lexists(self.state))

    def test_answers_a_request_by_switching_and_waiting_for_the_governor(self):
        power_profile.record(self.power, self.state)
        self.ask("performance\n")
        self.assertEqual(self.answer(), "performance")
        self.assertEqual(self.said(), "performance\n")
        self.assertEqual(self.world()["profile"], "performance")
        self.assertIn("profile performance", self.calls())

    def test_a_profile_already_in_force_is_answered_without_a_switch(self):
        power_profile.record(self.power, self.state)
        self.ask("balanced\n")
        self.assertEqual(self.answer(), "balanced")
        self.assertNotIn("profile balanced", self.calls())

    def test_a_switch_the_governor_does_not_follow_is_unchanged(self):
        power_profile.record(self.power, self.state)
        self.set_world(profile="balanced", lagging=True)
        self.ask("performance\n")
        with unittest.mock.patch.object(power_profile, "SETTLE_SECONDS", 0):
            said = power_profile.answer(self.power, self.state, self.handshake, {"performance"})
        # The daemon names it, but the clocks never followed.
        self.assertEqual(said, "unchanged:performance")

    def test_nothing_is_switched_without_a_record(self):
        self.ask("performance\n")
        self.assertEqual(self.answer(), "unchanged:balanced")
        self.assertEqual(self.calls(), ["profile"] * len(self.calls()))
        self.assertEqual(self.world()["profile"], "balanced")

    def test_a_record_that_does_not_read_switches_nothing(self):
        with open(self.state, "w", encoding="utf-8") as handle:
            handle.write("{}")
        self.ask("performance\n")
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(self.answer(), "unchanged:balanced")
        self.assertEqual(self.world()["profile"], "balanced")

    def test_a_name_not_allowed_or_not_a_name_is_unchanged(self):
        power_profile.record(self.power, self.state)
        for request in ("eco\n", "Performance\n", "../x\n", "p" * 80 + "\n", "\xff"):
            with self.subTest(request=request):
                self.ask(request)
                self.assertEqual(self.answer(), "unchanged:balanced")
                os.unlink(os.path.join(self.handshake, "profile-set"))
        self.assertEqual(self.world()["profile"], "balanced")

    def test_a_linked_request_is_not_followed(self):
        power_profile.record(self.power, self.state)
        target = os.path.join(self.tmp.name, "elsewhere")
        with open(target, "w", encoding="utf-8") as handle:
            handle.write("performance\n")
        os.symlink(target, os.path.join(self.handshake, "want-profile"))
        self.assertEqual(self.answer(), "unchanged:balanced")

    def test_no_request_or_one_already_answered_is_left_alone(self):
        power_profile.record(self.power, self.state)
        self.assertIsNone(self.answer())
        self.ask("performance\n")
        with open(os.path.join(self.handshake, "profile-set"), "w", encoding="utf-8") as handle:
            handle.write("balanced\n")
        self.assertIsNone(self.answer())
        self.assertEqual(self.said(), "balanced\n")
        self.assertEqual(self.world()["profile"], "balanced")

    def test_the_answer_never_writes_through_a_link(self):
        power_profile.record(self.power, self.state)
        target = os.path.join(self.tmp.name, "elsewhere")
        with open(target, "w", encoding="utf-8") as handle:
            handle.write("untouched\n")
        os.symlink(target, os.path.join(self.handshake, "profile-set.tmp"))
        self.ask("performance\n")
        self.assertEqual(self.answer(), "performance")
        with open(target, encoding="utf-8") as handle:
            self.assertEqual(handle.read(), "untouched\n")

    def test_a_linked_handshake_folder_is_refused(self):
        linked = os.path.join(self.tmp.name, "linked")
        os.symlink(self.handshake, linked)
        with self.assertRaises(power_profile.ProfileError):
            power_profile.answer(self.power, self.state, linked, {"performance"})

    def test_restore_puts_the_recorded_profile_back_and_removes_the_record(self):
        power_profile.record(self.power, self.state)
        self.ask("performance\n")
        self.answer()
        self.assertEqual(power_profile.restore(self.power, self.state), {"profile": "balanced"})
        self.assertEqual(self.world()["profile"], "balanced")
        with open(self.governor, encoding="utf-8") as handle:
            self.assertEqual(handle.read(), "conservative\n")
        self.assertFalse(os.path.lexists(self.state))

    def test_restore_switches_nothing_when_the_profile_never_changed(self):
        power_profile.record(self.power, self.state)
        power_profile.restore(self.power, self.state)
        self.assertEqual(self.calls(), ["profile"] * len(self.calls()))

    def test_restore_keeps_the_record_while_it_cannot_switch_back(self):
        power_profile.record(self.power, self.state)
        self.set_world(profile="performance", broken=True)
        with self.assertRaises(power_profile.ProfileError):
            power_profile.restore(self.power, self.state)
        self.assertTrue(os.path.lexists(self.state))

    def test_restore_without_a_record_does_nothing(self):
        self.assertIsNone(power_profile.restore(self.power, self.state))
        self.assertEqual(self.calls(), [])

    def test_command_line(self):
        def run(*args):
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = power_profile.main(["--armada-power", self.armada, "--root", self.root, *args])
            return code, out.getvalue(), err.getvalue()

        self.assertEqual(run("record", "--state", self.state)[:2], (0, "recorded profile balanced\n"))
        self.ask("performance\n")
        code, out, _ = run("answer", "--state", self.state, "--handshake", self.handshake,
                           "--allow", "performance")
        self.assertEqual((code, out), (0, "profile request answered performance\n"))
        self.assertEqual(run("restore", "--state", self.state)[:2], (0, "restored profile balanced\n"))
        self.assertEqual(run("restore", "--state", self.state)[:2], (0, "nothing to restore\n"))
        self.set_world(profile="balanced", broken=True)
        code, _, err = run("record", "--state", self.state)
        self.assertEqual(code, power_profile.ERROR_EXIT)
        self.assertIn("armada-power profile exited 1", err)


class DeckProfileTest(unittest.TestCase):
    """The same handshake on a device with steamosctl and no armada-power."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.bin = os.path.join(self.tmp.name, "bin")
        os.makedirs(self.bin)
        self.steamosctl = os.path.join(self.bin, "steamosctl")
        with open(self.steamosctl, "w", encoding="utf-8") as handle:
            handle.write(FAKE_STEAMOSCTL.format(python=sys.executable))
        os.chmod(self.steamosctl, 0o755)
        self.set_world(tdp=12)
        self.state = os.path.join(self.tmp.name, "profile.json")
        self.handshake = os.path.join(self.tmp.name, "handshake")
        os.makedirs(self.handshake)
        self.missing = os.path.join(self.bin, "armada-power")
        self.power = power_profile.backend(self.missing, self.steamosctl)
        self.levels = power_profile.DeckPower.LEVELS
        self.settle = unittest.mock.patch.object(power_profile, "SETTLE_SECONDS", 0.2)
        self.settle.start()

    def tearDown(self):
        self.settle.stop()
        self.tmp.cleanup()

    def set_world(self, **world):
        with open(os.path.join(self.bin, "deck.json"), "w", encoding="utf-8") as handle:
            json.dump(world, handle)

    def tdp(self):
        with open(os.path.join(self.bin, "deck.json"), encoding="utf-8") as handle:
            return json.load(handle)["tdp"]

    def calls(self):
        try:
            with open(os.path.join(self.bin, "calls.log"), encoding="utf-8") as handle:
                return handle.read().splitlines()
        except FileNotFoundError:
            return []

    def ask(self, text):
        with open(os.path.join(self.handshake, "want-profile"), "w", encoding="utf-8") as handle:
            handle.write(text)

    def said(self):
        with open(os.path.join(self.handshake, "profile-set"), encoding="utf-8") as handle:
            return handle.read()

    def answer(self):
        said = power_profile.answer(self.power, self.state, self.handshake, {"performance", "balanced"})
        for name in ("want-profile", "profile-set"):
            os.unlink(os.path.join(self.handshake, name))
        return said

    def test_without_armada_power_steamosctl_is_used(self):
        self.assertIsInstance(self.power, power_profile.DeckPower)

    def test_the_novas_armada_power_wins_where_both_are_found(self):
        with open(self.missing, "w", encoding="utf-8") as handle:
            handle.write("#!/bin/sh\n")
        os.chmod(self.missing, 0o755)
        self.assertIsInstance(power_profile.backend(self.missing, self.steamosctl), power_profile.Power)

    def test_each_level_is_set_and_read_back_and_the_owners_limit_put_back(self):
        self.assertEqual(power_profile.record(self.power, self.state), {"profile": "custom", "tdpWatts": 12})
        self.ask("performance\n")
        self.assertEqual(self.answer(), "performance")
        self.assertEqual(self.tdp(), self.levels["performance"])
        self.ask("balanced\n")
        self.assertEqual(self.answer(), "balanced")
        self.assertEqual(self.tdp(), self.levels["balanced"])
        self.assertEqual(power_profile.restore(self.power, self.state)["tdpWatts"], 12)
        self.assertEqual(self.tdp(), 12)
        self.assertFalse(os.path.exists(self.state))

    def test_a_limit_that_does_not_take_is_unchanged_and_names_the_limit_in_force(self):
        self.set_world(tdp=self.levels["balanced"])
        power_profile.record(self.power, self.state)
        self.set_world(tdp=self.levels["balanced"], stuck=True)
        self.ask("performance\n")
        self.assertEqual(self.answer(), f"unchanged:{self.levels['balanced']}W")

    def test_a_limit_no_level_sets_is_answered_with_its_watts(self):
        power_profile.record(self.power, self.state)
        self.set_world(tdp=6, stuck=True)
        self.ask("performance\n")
        self.assertEqual(self.answer(), "unchanged:6W")

    def test_a_limit_that_cannot_be_read_is_answered_unchanged_unknown(self):
        power_profile.record(self.power, self.state)
        self.set_world(tdp=6, stuck=True, broken=True)
        self.ask("performance\n")
        self.assertEqual(self.answer(), "unchanged:unknown")

    def test_nothing_is_set_without_a_record_or_for_a_name_not_allowed(self):
        self.ask("performance\n")
        self.assertEqual(self.answer(), "unchanged:12W")
        power_profile.record(self.power, self.state)
        self.ask("eco\n")
        self.assertEqual(self.answer(), "unchanged:12W")
        self.assertFalse(any(call.startswith("set-tdp-limit") for call in self.calls()))

    def test_restore_sets_nothing_when_the_limit_never_changed(self):
        power_profile.record(self.power, self.state)
        power_profile.restore(self.power, self.state)
        self.assertFalse(any(call.startswith("set-tdp-limit") for call in self.calls()))

    def test_restore_keeps_the_record_while_the_limit_cannot_be_put_back(self):
        power_profile.record(self.power, self.state)
        self.set_world(tdp=self.levels["performance"], stuck=True)
        with self.assertRaises(power_profile.ProfileError):
            power_profile.restore(self.power, self.state)
        self.assertTrue(os.path.exists(self.state))

    def test_a_limit_none_of_the_levels_sets_is_held_elsewhere_and_the_record_goes(self):
        # 4dd0617@deck: 15 W before, both levels took, then Steam's own TDP
        # setting came back at 6 W and held it over the put-back.
        self.set_world(tdp=self.levels["performance"])
        power_profile.record(self.power, self.state)
        self.ask("balanced\n")
        self.assertEqual(self.answer(), "balanced")
        self.set_world(tdp=6, stuck=True)
        self.assertEqual(power_profile.restore(self.power, self.state)["tdpWatts"], self.levels["performance"])
        self.assertEqual(self.power.held, 6)
        self.assertIn(f"set-tdp-limit {self.levels['performance']}", self.calls())
        self.assertFalse(os.path.exists(self.state))

    def test_power_deck_profile_still_fails_when_the_limit_is_held_elsewhere(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.set_world(tdp=self.levels["performance"])
        self.assertEqual(self.run_cli("record", "--state", self.state, "--journal", journal)[0], 0)
        self.set_world(tdp=6, stuck=True)
        code, out, err = self.run_cli("restore", "--state", self.state, "--journal", journal)
        self.assertEqual(code, 0)
        self.assertIn("held at 6 W by something else", out)
        check = self.check(journal)
        self.assertEqual((check["result"], check["reason"]), ("fail", "limit-not-restored"))
        self.assertEqual((check["metrics"]["beforeWatts"], check["metrics"]["afterWatts"]),
                         (self.levels["performance"], 6))

    def test_a_record_of_the_other_device_is_not_one_to_put_back(self):
        with open(self.state, "w", encoding="utf-8") as handle:
            json.dump({"profile": "balanced"}, handle)
        with self.assertRaises(power_profile.ProfileError):
            power_profile.restore(self.power, self.state)
        self.assertEqual(self.tdp(), 12)

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = power_profile.main(["--armada-power", self.missing, "--steamosctl", self.steamosctl, *args])
        return code, out.getvalue(), err.getvalue()

    def check(self, journal):
        code, out, _ = self.run_cli("check", "--journal", journal)
        self.assertEqual(code, 0)
        return json.loads(out)

    def a_run(self, journal, asks, stuck_after=None):
        """What run.sh does on the Deck: record, answer each request, restore."""
        self.assertEqual(self.run_cli("record", "--state", self.state, "--journal", journal)[0], 0)
        for name in asks:
            self.ask(f"{name}\n")
            self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                         "--journal", journal, "--allow", "performance", "--allow", "balanced")
            for left in ("want-profile", "profile-set"):
                os.unlink(os.path.join(self.handshake, left))
        if stuck_after is not None:
            self.set_world(tdp=stuck_after, stuck=True)
        return self.run_cli("restore", "--state", self.state, "--journal", journal)[0]

    def test_a_run_recorded_in_download_mode_sets_nothing_and_puts_nothing_back(self):
        # f270ea0@deck: Steam held one handle on the low-power download mode,
        # and steamos-manager held its 6 W over every set.
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.set_world(tdp=6, handles=1)
        code, out, _ = self.run_cli("record", "--state", self.state, "--journal", journal)
        self.assertEqual(code, 0)
        self.assertIn("low-power download mode holds the limit at 6 W, so the run sets no level", out)
        with open(self.state, encoding="utf-8") as handle:
            self.assertEqual(json.load(handle), {"profile": "custom", "tdpWatts": 6, "downloadMode": True})
        for name in ("performance", "balanced"):
            self.ask(f"{name}\n")
            code, out, _ = self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                                        "--journal", journal, "--allow", "performance",
                                        "--allow", "balanced")
            self.assertEqual(self.said(), "unchanged:6W\n")
            for left in ("want-profile", "profile-set"):
                os.unlink(os.path.join(self.handshake, left))
        code, out, _ = self.run_cli("restore", "--state", self.state, "--journal", journal)
        self.assertEqual(code, 0)
        self.assertIn("nothing is put back (now 6 W)", out)
        self.assertFalse(os.path.exists(self.state))
        self.assertFalse(any(call.startswith("set-tdp-limit") for call in self.calls()))
        check = self.check(journal)
        self.assertEqual((check["result"], check["reason"]), ("fail", "download-mode"))
        self.assertEqual(check["metrics"]["downloadHandles"], 1)
        self.assertEqual(check["metrics"]["levelsApplied"], 0)

    def test_the_limit_the_download_mode_puts_back_at_its_end_is_left_as_it_is(self):
        # steamos-manager sets the limit it found once the last handle goes;
        # a restore that set the mode's 6 W would leave the owner's Deck there.
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.set_world(tdp=6, handles=1)
        self.run_cli("record", "--state", self.state, "--journal", journal)
        self.set_world(tdp=15)
        self.ask("performance\n")
        self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                     "--journal", journal, "--allow", "performance")
        self.assertEqual(self.said(), "unchanged:15W\n")
        self.assertEqual(self.run_cli("restore", "--state", self.state, "--journal", journal)[0], 0)
        self.assertEqual(self.tdp(), 15)
        self.assertFalse(any(call.startswith("set-tdp-limit") for call in self.calls()))
        self.assertEqual(self.check(journal)["reason"], "download-mode")

    def test_a_download_mode_held_only_once_the_app_asks_sets_nothing(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.run_cli("record", "--state", self.state, "--journal", journal)
        self.set_world(tdp=6, handles=2)
        self.ask("performance\n")
        code, out, _ = self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                                    "--journal", journal, "--allow", "performance")
        self.assertIn("download mode is held (2 handle(s)), so no level was set", out)
        self.assertEqual(self.said(), "unchanged:6W\n")
        self.assertFalse(any(call.startswith("set-tdp-limit") for call in self.calls()))
        os.unlink(os.path.join(self.handshake, "want-profile"))
        os.unlink(os.path.join(self.handshake, "profile-set"))
        # The mode ends and steamos-manager puts back the owner's limit it found.
        self.set_world(tdp=12)
        self.assertEqual(self.run_cli("restore", "--state", self.state, "--journal", journal)[0], 0)
        check = self.check(journal)
        self.assertEqual((check["result"], check["reason"]), ("fail", "download-mode"))
        self.assertEqual(check["metrics"]["downloadHandles"], 2)
        self.assertEqual(check["metrics"]["seenWatts"], "performance:6")

    def test_a_download_mode_begun_after_a_level_took_keeps_the_record_until_it_ends(self):
        # The mode may have found the run's level and puts it back at its end,
        # so the owner's limit is put back only by a later restore.
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.run_cli("record", "--state", self.state, "--journal", journal)
        self.ask("balanced\n")
        self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                     "--journal", journal, "--allow", "balanced")
        self.assertEqual(self.tdp(), self.levels["balanced"])
        self.set_world(tdp=6, handles=1)
        code, _, err = self.run_cli("restore", "--state", self.state, "--journal", journal)
        self.assertEqual(code, power_profile.ERROR_EXIT)
        self.assertIn("download mode holds the limit, so custom cannot be put back yet", err)
        self.assertTrue(os.path.exists(self.state))
        self.assertEqual(self.check(journal)["reason"], "limit-not-restored")
        # Once the mode ends with the run's level, run.sh --cleanup puts the owner's back.
        self.set_world(tdp=self.levels["balanced"])
        self.assertEqual(self.run_cli("restore", "--state", self.state)[0], 0)
        self.assertEqual(self.tdp(), 12)
        self.assertFalse(os.path.exists(self.state))

    def test_an_owners_limit_equal_to_the_modes_is_still_owed_while_the_mode_holds(self):
        # The owner's 6 W, a level set, then the mode: steamos-manager holds
        # 6 W and puts the run's level back at its end.
        self.set_world(tdp=6)
        power_profile.record(self.power, self.state)
        self.ask("balanced\n")
        self.assertEqual(self.answer(), "balanced")
        self.set_world(tdp=6, handles=1)
        with self.assertRaises(power_profile.ProfileError):
            power_profile.restore(self.power, self.state)
        self.assertTrue(os.path.exists(self.state))
        self.set_world(tdp=self.levels["balanced"])
        self.assertEqual(power_profile.restore(self.power, self.state)["tdpWatts"], 6)
        self.assertEqual(self.tdp(), 6)

    def test_a_steamos_manager_without_the_handle_list_is_read_as_before(self):
        self.set_world(tdp=12)
        self.assertIsNone(power_profile.DeckPower(os.path.join(self.bin, "missing")).download_handles())
        power = power_profile.DeckPower(self.steamosctl)
        self.assertEqual(power.download_handles(), 0)
        self.set_world(tdp=12, handles=3)
        self.assertEqual(power.download_handles(), 3)

    def test_a_record_with_a_download_mode_flag_not_this_one_wrote_is_refused(self):
        for record in ({"profile": "custom", "tdpWatts": 6, "downloadMode": False},
                       {"profile": "custom", "tdpWatts": 6, "downloadMode": 1}):
            with open(self.state, "w", encoding="utf-8") as handle:
                json.dump(record, handle)
            with self.assertRaises(power_profile.ProfileError):
                power_profile.restore(self.power, self.state)

    def test_power_deck_profile_passes_when_each_level_took_and_the_limit_came_back(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.assertEqual(self.a_run(journal, ["performance", "balanced"]), 0)
        check = self.check(journal)
        self.assertEqual((check["id"], check["result"], check["reason"]), ("power.deck-profile", "pass", None))
        self.assertEqual(check["metrics"], {"beforeWatts": 12, "afterWatts": 12, "levelsAsked": 2,
                                            "levelsApplied": 2,
                                            "seenWatts": "performance:15 balanced:10",
                                            "steamLimit": None, "downloadHandles": 0})

    def test_power_deck_profile_shows_a_set_that_never_took(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.set_world(tdp=6)
        self.run_cli("record", "--state", self.state, "--journal", journal)
        self.set_world(tdp=6, stuck=True)
        self.ask("performance\n")
        self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                     "--journal", journal, "--allow", "performance")
        self.run_cli("restore", "--state", self.state, "--journal", journal)
        check = self.check(journal)
        self.assertEqual(check["reason"], "level-not-applied")
        self.assertEqual(check["metrics"]["seenWatts"], "performance:6")

    def test_power_deck_profile_shows_a_set_that_took_and_was_undone(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.set_world(tdp=6)
        self.run_cli("record", "--state", self.state, "--journal", journal)
        self.set_world(tdp=6, undo=6)
        for name in ("performance", "balanced"):
            self.ask(f"{name}\n")
            self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                         "--journal", journal, "--allow", name)
            self.assertEqual(self.said(), "unchanged:6W\n")
            for left in ("want-profile", "profile-set"):
                os.unlink(os.path.join(self.handshake, left))
        self.run_cli("restore", "--state", self.state, "--journal", journal)
        check = self.check(journal)
        self.assertEqual(check["reason"], "level-not-applied")
        self.assertEqual(check["metrics"]["levelsApplied"], 0)
        self.assertEqual(check["metrics"]["seenWatts"], "performance:15>6 balanced:10>6")

    def test_an_unreadable_final_limit_never_confirms_balanced(self):
        power_profile.record(self.power, self.state)
        self.ask("balanced\n")
        with unittest.mock.patch.object(self.power, "limit", side_effect=[
                12, 10, power_profile.ProfileError("limit unavailable")]):
            self.assertEqual(self.answer(), "unchanged:unknown")

    def test_seen_watts_carries_only_level_names_and_numbers(self):
        asked = [
            {"profile": "performance", "seen": [15, "x; rm", True, 6]},
            {"profile": "eco", "seen": [3]},
            {"profile": "balanced", "seen": "10"},
            "not an entry",
        ]
        self.assertEqual(power_profile._seen_watts(asked), "performance:15>6 balanced:-")
        self.assertIsNone(power_profile._seen_watts([]))

    def test_power_deck_profile_fails_when_a_level_did_not_take(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.run_cli("record", "--state", self.state, "--journal", journal)
        self.set_world(tdp=12, stuck=True)
        self.ask("performance\n")
        self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                     "--journal", journal, "--allow", "performance")
        self.run_cli("restore", "--state", self.state, "--journal", journal)
        check = self.check(journal)
        self.assertEqual((check["result"], check["reason"]), ("fail", "level-not-applied"))
        self.assertEqual(check["metrics"]["levelsApplied"], 0)

    def test_power_deck_profile_fails_when_the_limit_was_not_put_back(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.assertEqual(self.a_run(journal, ["performance"], stuck_after=self.levels["performance"]),
                         power_profile.ERROR_EXIT)
        check = self.check(journal)
        self.assertEqual((check["result"], check["reason"]), ("fail", "limit-not-restored"))
        self.assertEqual(check["metrics"]["afterWatts"], self.levels["performance"])

    def test_power_deck_profile_is_a_skip_without_a_record_or_a_request_never_a_pass(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.assertEqual(self.check(journal)["reason"], "not-recorded")
        self.set_world(tdp=12, broken=True)
        self.assertEqual(self.run_cli("record", "--state", self.state, "--journal", journal)[0],
                         power_profile.ERROR_EXIT)
        self.assertEqual((self.check(journal)["result"], self.check(journal)["reason"]), ("skip", "not-recorded"))
        self.set_world(tdp=12)
        self.assertEqual(self.a_run(journal, []), 0)
        self.assertEqual((self.check(journal)["result"], self.check(journal)["reason"]), ("skip", "no-level-asked"))

    def test_a_new_run_starts_its_own_journal(self):
        journal = os.path.join(self.tmp.name, "deck-power.json")
        self.a_run(journal, ["performance"])
        self.set_world(tdp=12, broken=True)
        self.run_cli("record", "--state", self.state, "--journal", journal)
        self.assertEqual(self.check(journal)["reason"], "not-recorded")

    def test_armadas_runs_note_nothing(self):
        armada = os.path.join(self.bin, "armada-power")
        with open(armada, "w", encoding="utf-8") as handle:
            handle.write("#!/bin/sh\necho Balanced\n")
        os.chmod(armada, 0o755)
        journal = os.path.join(self.tmp.name, "deck-power.json")
        with contextlib.redirect_stdout(io.StringIO()):
            code = power_profile.main(["--armada-power", armada, "--steamosctl", self.steamosctl,
                                       "record", "--state", self.state, "--journal", journal])
        self.assertEqual(code, 0)
        self.assertFalse(os.path.exists(journal))

    def test_command_line_through_cleanup(self):
        def run(*args):
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = power_profile.main(["--armada-power", self.missing, "--steamosctl", self.steamosctl, *args])
            return code, out.getvalue(), err.getvalue()

        self.assertEqual(run("record", "--state", self.state)[:2], (0, "recorded profile custom\n"))
        self.ask("balanced\n")
        code, out, _ = run("answer", "--state", self.state, "--handshake", self.handshake,
                           "--allow", "balanced")
        self.assertEqual((code, out), (0, "profile request answered balanced\n"))
        # What run.sh --cleanup runs after a stopped run.
        self.assertEqual(run("restore", "--state", self.state)[:2], (0, "restored profile custom\n"))
        self.assertEqual(self.tdp(), 12)
        self.set_world(tdp=12, broken=True)
        code, _, err = run("record", "--state", self.state)
        self.assertEqual(code, power_profile.ERROR_EXIT)
        self.assertIn("steamosctl get-tdp-limit exited 1", err)


class SteamHeldLimitTest(unittest.TestCase):
    """The Deck with Steam's own TDP limit on, which the run switches off and back on (ADR 0032)."""

    CEF = "http://127.0.0.1:1"

    def setUp(self):
        DeckProfileTest.setUp(self)
        self.set_world(tdp=6, stuck=True)
        self.steam = FakeSteam(enabled=True, limit=6)

        def evaluate(cef, expression):
            # Steam as steamosctl sees it: while its limit is on, that limit holds.
            self.cefs.append(cef)
            answer = self.steam.evaluate(cef, expression)
            held = self.steam.profiles[self.steam.gameid]
            if held["enabled"]:
                self.set_world(tdp=held["limit"], stuck=True)
            else:
                self.set_world(tdp=self.tdp(), stuck=False)
            return answer

        self.cefs = []
        real = steamtdp.SteamTdp
        self.factory = unittest.mock.patch.object(
            steamtdp, "SteamTdp", lambda cef: real(cef, evaluate=evaluate))
        self.factory.start()
        self.journal = os.path.join(self.tmp.name, "deck-power.json")

    def tearDown(self):
        self.factory.stop()
        DeckProfileTest.tearDown(self)

    # The Deck's fakes and helpers, without DeckProfileTest's own tests.
    run_cli = DeckProfileTest.run_cli
    check = DeckProfileTest.check
    ask = DeckProfileTest.ask
    set_world = DeckProfileTest.set_world
    tdp = DeckProfileTest.tdp

    def a_run(self, *record_args, started=None, quit=None):
        """What run.sh does on the Deck; `started` and `quit` change Steam as the app starts and quits."""
        self.assertEqual(self.run_cli("record", "--state", self.state, "--journal", self.journal,
                                      *record_args)[0], 0)
        if started:
            started()
        self.answers = []
        for name in ("performance", "balanced"):
            self.ask(f"{name}\n")
            self.answers.append(self.run_cli(
                "answer", "--state", self.state, "--handshake", self.handshake,
                "--journal", self.journal, "--allow", "performance", "--allow", "balanced",
                *record_args))
            for left in ("want-profile", "profile-set"):
                os.unlink(os.path.join(self.handshake, left))
        if quit:
            quit()
        return self.run_cli("restore", "--state", self.state, "--journal", self.journal, *record_args)

    SHORTCUT = 10_209_633_163_844_517_888

    def shortcut_in_force(self):
        # Steam swaps in the shortcut's own profile once it has started it, and applies its limit.
        self.steam.gameid = self.SHORTCUT
        held = self.steam.profiles[self.SHORTCUT]
        self.set_world(tdp=held["limit"] if held["enabled"] else self.tdp(), stuck=held["enabled"])

    def default_in_force(self):
        self.steam.gameid = 0

    def test_the_shortcuts_own_profile_is_lifted_once_the_app_asks_for_a_level(self):
        # 871d1ff's Deck run: no limit at the library, and 6 W held by the shortcut's profile.
        self.steam = FakeSteam(enabled=False, limit=6)
        self.steam.profiles[self.SHORTCUT] = {"enabled": True, "limit": 6}
        code, out, err = self.a_run("--steam-cef", self.CEF, started=self.shortcut_in_force,
                                    quit=self.default_in_force)
        self.assertEqual(code, 0, err)
        check = self.check(self.journal)
        self.assertEqual((check["result"], check["reason"]), ("pass", None))
        self.assertEqual(check["metrics"]["seenWatts"], "performance:15 balanced:10")
        self.assertEqual(check["metrics"]["steamLimit"], "lifted")
        self.assertIn(f"Steam's profile in force: game {self.SHORTCUT}, limit on (6 W)",
                      self.answers[0][1])
        # The next level finds the shortcut's limit already off and records nothing more.
        self.assertIn(f"Steam's profile in force: game {self.SHORTCUT}, limit off (6 W)\n"
                      "Steam's TDP limit: lifted", self.answers[1][1])
        self.assertEqual(self.steam.profiles, {0: {"enabled": False, "limit": 6},
                                               self.SHORTCUT: {"enabled": True, "limit": 6}})
        self.assertTrue(all(update["skipStorage"] == 1 for update in self.steam.updates))
        self.assertFalse(os.path.lexists(steamtdp.record_path(self.state)))
        self.assertEqual(self.tdp(), 6)

    def test_without_the_cef_address_the_shortcuts_profile_keeps_the_levels_from_taking(self):
        self.steam = FakeSteam(enabled=False, limit=6)
        self.steam.profiles[self.SHORTCUT] = {"enabled": True, "limit": 6}
        self.a_run(started=self.shortcut_in_force, quit=self.default_in_force)
        check = self.check(self.journal)
        self.assertEqual(check["reason"], "level-not-applied")
        self.assertEqual(self.steam.updates, [])

    def test_no_lift_is_made_for_a_request_without_a_record_to_put_back(self):
        self.ask("performance\n")
        self.run_cli("answer", "--state", self.state, "--handshake", self.handshake,
                     "--journal", self.journal, "--allow", "performance", "--steam-cef", self.CEF)
        self.assertEqual((self.steam.updates, self.cefs), ([], []))
        self.assertFalse(os.path.lexists(steamtdp.record_path(self.state)))

    def test_the_levels_take_once_steams_limit_is_off_and_it_is_on_again_after(self):
        code, out, _ = self.a_run("--steam-cef", self.CEF)
        self.assertEqual(code, 0, out)
        check = self.check(self.journal)
        self.assertEqual((check["result"], check["reason"]), ("pass", None))
        self.assertEqual(check["metrics"], {"beforeWatts": 6, "afterWatts": 6, "levelsAsked": 2,
                                            "levelsApplied": 2,
                                            "seenWatts": "performance:15 balanced:10",
                                            "steamLimit": "lifted", "downloadHandles": 0})
        self.assertEqual(self.steam.profiles[0], {"enabled": True, "limit": 6})
        self.assertEqual(self.tdp(), 6)
        self.assertFalse(os.path.lexists(steamtdp.record_path(self.state)))
        self.assertEqual(set(self.cefs), {self.CEF})

    def test_without_the_cef_address_steam_is_left_alone(self):
        self.a_run()
        check = self.check(self.journal)
        self.assertEqual(check["reason"], "level-not-applied")
        self.assertIsNone(check["metrics"]["steamLimit"])
        self.assertEqual(self.steam.updates, [])

    def test_steam_not_answering_leaves_the_levels_unapplied_and_the_run_going(self):
        self.steam.down = True
        code, _, _ = self.a_run("--steam-cef", self.CEF)
        self.assertEqual(code, 0)
        check = self.check(self.journal)
        self.assertEqual(check["reason"], "level-not-applied")
        self.assertEqual(check["metrics"]["steamLimit"], "unavailable")

    def test_steam_left_off_fails_the_check_and_the_restore(self):
        self.run_cli("record", "--state", self.state, "--journal", self.journal, "--steam-cef", self.CEF)
        self.steam.ignores_updates = True
        code, _, err = self.run_cli("restore", "--state", self.state, "--journal", self.journal,
                                    "--steam-cef", self.CEF)
        self.assertEqual(code, power_profile.ERROR_EXIT)
        self.assertIn("Steam's TDP limit was not switched on again", err)
        self.assertTrue(os.path.lexists(steamtdp.record_path(self.state)))
        self.assertEqual(self.check(self.journal)["reason"], "limit-not-restored")

    def test_steams_limit_is_left_alone_when_the_download_mode_holds_the_limit(self):
        self.set_world(tdp=6, stuck=True, handles=1)
        code, out, err = self.a_run("--steam-cef", self.CEF)
        self.assertEqual(code, 0, err)
        self.assertEqual((self.steam.updates, self.cefs), ([], []))
        self.assertNotIn("Steam's TDP limit", out)
        check = self.check(self.journal)
        self.assertEqual((check["result"], check["reason"]), ("fail", "download-mode"))
        self.assertIsNone(check["metrics"]["steamLimit"])

    def test_a_cleanup_puts_steams_limit_back_without_being_told_where_steam_is(self):
        self.run_cli("record", "--state", self.state, "--steam-cef", self.CEF)
        self.assertFalse(self.steam.profiles[0]["enabled"])
        self.assertEqual(self.run_cli("restore", "--state", self.state)[0], 0)
        self.assertEqual(self.steam.profiles[0], {"enabled": True, "limit": 6})
        self.assertEqual(self.cefs[-1], steamtdp.steamcef.CEF)


if __name__ == "__main__":
    unittest.main()
