"""Unit tests for steamtdp.py: python3 -m unittest discover -s test/device"""

import base64
import json
import os
import re
import tempfile
import unittest

import steamcef
import steamtdp

F = steamtdp.FIELDS


def state_message(enabled, limit, gameid=0, current=None):
    """A CMsgSystemPerfState as Steam sends it, with fields this never reads around the ones it does."""
    per_app = (steamtdp._field(2, 60)  # fps_limit
               + steamtdp._field(F["per_app.tdp_limit"], limit)
               + steamtdp._field(F["per_app.is_tdp_limit_enabled"], enabled)
               + steamtdp._field(13, 60))
    settings = steamtdp._field(1, steamtdp._field(7, True)) + steamtdp._field(F["settings.per_app"], per_app)
    limits = steamtdp._field(13, 30) + steamtdp._field(14, 3) + steamtdp._field(15, 15)
    message = steamtdp._field(1, limits) + steamtdp._field(F["state.settings"], settings)
    if current is not None:
        message += steamtdp._field(3, current)
    return message + steamtdp._field(F["state.active_profile_game_id"], gameid)


class FakeSteam:
    """Steam's shared context as far as steamtdp.py evaluates in it.

    It keeps a TDP limit per profile and applies the update messages it is
    sent, so a test sees what Steam would hold afterwards.
    """

    def __init__(self, enabled=True, limit=6, gameid=0, ignores_updates=False, down=False):
        self.profiles = {gameid: {"enabled": enabled, "limit": limit}}
        self.gameid = gameid
        self.ignores_updates = ignores_updates
        self.down = down
        self.updates = []

    def evaluate(self, cef, expression):
        if self.down:
            raise steamcef.CefUnavailable("no connection")
        if expression == steamtdp.STATE_JS:
            held = self.profiles[self.gameid]
            return base64.b64encode(state_message(held["enabled"], held["limit"], self.gameid)).decode()
        sent = re.search(r'UpdateSettings\("([A-Za-z0-9+/=]+)"\)', expression)
        if not sent:
            raise AssertionError(f"not an expression steamtdp.py sends: {expression}")
        message = dict(steamtdp.fields(base64.b64decode(sent.group(1))))
        settings = dict(steamtdp.fields(message[F["update.settings_delta"]]))
        per_app = dict(steamtdp.fields(settings[F["settings.per_app"]]))
        self.updates.append({"gameid": message[F["update.gameid"]],
                             "skipStorage": message.get(F["update.skip_storage_update"]),
                             **per_app})
        if not self.ignores_updates:
            held = self.profiles.setdefault(message[F["update.gameid"]], {"enabled": False, "limit": None})
            held["enabled"] = bool(per_app[F["per_app.is_tdp_limit_enabled"]])
            if F["per_app.tdp_limit"] in per_app:
                held["limit"] = per_app[F["per_app.tdp_limit"]]
        return True


class MessageTest(unittest.TestCase):
    def test_the_profile_in_force_is_read_from_steams_state(self):
        found = steamtdp.parse_state(state_message(True, 6, gameid=7_283_154_637_423_312_896, current=5))
        self.assertEqual(found, {"gameid": 7_283_154_637_423_312_896, "enabled": True, "limit": 6})

    def test_a_state_without_a_tdp_setting_reads_as_none(self):
        self.assertEqual(steamtdp.parse_state(b""), {"gameid": 0, "enabled": None, "limit": None})

    def test_a_cut_message_is_refused(self):
        whole = state_message(True, 6)
        with self.assertRaises(steamtdp.SteamTdpError):
            steamtdp.parse_state(whole[:-1] + b"\xff")
        with self.assertRaises(steamtdp.SteamTdpError):
            list(steamtdp.fields(steamtdp._varint(F["state.settings"] << 3 | 2) + b"\x10\x01"))

    def test_the_update_switches_only_the_tdp_limit_and_is_never_saved(self):
        message = dict(steamtdp.fields(steamtdp.update_message(12, False)))
        self.assertEqual(set(message), {F["update.gameid"], F["update.settings_delta"],
                                        F["update.skip_storage_update"]})
        self.assertEqual(message[F["update.gameid"]], 12)
        self.assertEqual(message[F["update.skip_storage_update"]], 1)
        settings = dict(steamtdp.fields(message[F["update.settings_delta"]]))
        self.assertEqual(set(settings), {F["settings.per_app"]})
        self.assertEqual(dict(steamtdp.fields(settings[F["settings.per_app"]])),
                         {F["per_app.is_tdp_limit_enabled"]: 0})

    def test_the_put_back_carries_the_recorded_limit(self):
        message = dict(steamtdp.fields(steamtdp.update_message(0, True, 6)))
        settings = dict(steamtdp.fields(message[F["update.settings_delta"]]))
        self.assertEqual(dict(steamtdp.fields(settings[F["settings.per_app"]])),
                         {F["per_app.is_tdp_limit_enabled"]: 1, F["per_app.tdp_limit"]: 6})

    def test_varints_round_trip_up_to_64_bits(self):
        for value in (0, 1, 127, 128, 300, 1 << 63, (1 << 64) - 1):
            self.assertEqual(steamtdp._read_varint(steamtdp._varint(value), 0)[0], value)


class LiftTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.tmp.name, steamtdp.RECORD)

    def tearDown(self):
        self.tmp.cleanup()

    def steam(self, fake):
        return steamtdp.SteamTdp("http://127.0.0.1:1", evaluate=fake.evaluate)

    def test_a_held_limit_is_switched_off_and_put_back_as_it_was(self):
        fake = FakeSteam(enabled=True, limit=6, gameid=42)
        steam = self.steam(fake)
        self.assertEqual(steamtdp.lift(steam, self.path),
                         ("lifted", {"gameid": 42, "enabled": True, "limit": 6}))
        self.assertEqual(fake.profiles[42], {"enabled": False, "limit": 6})
        with open(self.path, encoding="utf-8") as handle:
            self.assertEqual(json.load(handle), {"profiles": [{"gameid": "42", "limit": 6}]})
        self.assertTrue(steamtdp.put_back(steam, self.path))
        self.assertEqual(fake.profiles[42], {"enabled": True, "limit": 6})
        self.assertFalse(os.path.lexists(self.path))
        self.assertTrue(all(update["skipStorage"] == 1 for update in fake.updates))

    def test_nothing_is_sent_when_steam_holds_no_limit(self):
        fake = FakeSteam(enabled=False, limit=15)
        self.assertEqual(steamtdp.lift(self.steam(fake), self.path)[0], "not-held")
        self.assertEqual(fake.updates, [])
        self.assertFalse(os.path.lexists(self.path))
        self.assertFalse(steamtdp.put_back(self.steam(fake), self.path))

    def test_a_record_already_there_is_kept_and_nothing_is_sent(self):
        # A stopped run's record holds the owner's setting; Steam now shows the run's.
        with open(self.path, "w", encoding="utf-8") as handle:
            json.dump({"gameid": "0", "limit": 6}, handle)
        fake = FakeSteam(enabled=False, limit=6)
        self.assertEqual(steamtdp.lift(self.steam(fake), self.path)[0], "lifted")
        self.assertEqual(fake.updates, [])
        steamtdp.put_back(self.steam(fake), self.path)
        self.assertEqual(fake.profiles[0], {"enabled": True, "limit": 6})

    def test_the_shortcuts_profile_swapped_in_later_is_lifted_and_both_are_put_back(self):
        # Steam holds no limit at the library, and the shortcut's own profile holds one once it runs.
        fake = FakeSteam(enabled=False, limit=15)
        fake.profiles[77] = {"enabled": True, "limit": 6}
        steam = self.steam(fake)
        self.assertEqual(steamtdp.lift(steam, self.path)[0], "not-held")
        self.assertFalse(os.path.lexists(self.path))
        fake.gameid = 77
        self.assertEqual(steamtdp.lift(steam, self.path),
                         ("lifted", {"gameid": 77, "enabled": True, "limit": 6}))
        self.assertEqual(fake.profiles[77], {"enabled": False, "limit": 6})
        # Asked again for the next level: already lifted, nothing more is recorded.
        self.assertEqual(steamtdp.lift(steam, self.path)[0], "lifted")
        fake.gameid = 0
        self.assertEqual(steamtdp.lift(steam, self.path)[0], "lifted")
        with open(self.path, encoding="utf-8") as handle:
            self.assertEqual(json.load(handle), {"profiles": [{"gameid": "77", "limit": 6}]})
        self.assertTrue(steamtdp.put_back(steam, self.path))
        self.assertEqual(fake.profiles, {0: {"enabled": False, "limit": 15},
                                         77: {"enabled": True, "limit": 6}})
        self.assertFalse(os.path.lexists(self.path))

    def test_every_profile_lifted_is_recorded_and_put_back(self):
        fake = FakeSteam(enabled=True, limit=8)
        fake.profiles[77] = {"enabled": True, "limit": 6}
        steam = self.steam(fake)
        steamtdp.lift(steam, self.path)
        fake.gameid = 77
        steamtdp.lift(steam, self.path)
        with open(self.path, encoding="utf-8") as handle:
            self.assertEqual(json.load(handle), {"profiles": [{"gameid": "0", "limit": 8},
                                                              {"gameid": "77", "limit": 6}]})
        fake.gameid = 0
        self.assertTrue(steamtdp.put_back(steam, self.path))
        self.assertEqual(fake.profiles, {0: {"enabled": True, "limit": 8},
                                         77: {"enabled": True, "limit": 6}})

    def test_a_recorded_limit_steam_shows_on_again_is_switched_off_and_its_record_kept(self):
        # Steam reloaded its settings mid-run: the record still holds the owner's limit.
        with open(self.path, "w", encoding="utf-8") as handle:
            json.dump({"profiles": [{"gameid": "0", "limit": 6}]}, handle)
        fake = FakeSteam(enabled=True, limit=9)
        self.assertEqual(steamtdp.lift(self.steam(fake), self.path)[0], "lifted")
        self.assertEqual(fake.profiles[0], {"enabled": False, "limit": 9})
        steamtdp.put_back(self.steam(fake), self.path)
        self.assertEqual(fake.profiles[0], {"enabled": True, "limit": 6})

    def test_a_record_of_one_profile_alone_is_put_back(self):
        # The shape a stopped run of an earlier bundle leaves.
        with open(self.path, "w", encoding="utf-8") as handle:
            json.dump({"gameid": "0", "limit": 6}, handle)
        fake = FakeSteam(enabled=False, limit=6)
        self.assertTrue(steamtdp.put_back(self.steam(fake), self.path))
        self.assertEqual(fake.profiles[0], {"enabled": True, "limit": 6})

    def test_a_switch_steam_ignores_is_an_error_and_its_record_stays(self):
        fake = FakeSteam(enabled=True, limit=6, ignores_updates=True)
        with self.assertRaises(steamtdp.SteamTdpError):
            steamtdp.lift(self.steam(fake), self.path)
        self.assertTrue(os.path.lexists(self.path))

    def test_a_put_back_steam_ignores_keeps_the_record(self):
        fake = FakeSteam(enabled=True, limit=6)
        steamtdp.lift(self.steam(fake), self.path)
        fake.ignores_updates = True
        with self.assertRaises(steamtdp.SteamTdpError):
            steamtdp.put_back(self.steam(fake), self.path)
        self.assertTrue(os.path.lexists(self.path))

    def test_steam_not_answering_is_an_error_and_writes_nothing(self):
        with self.assertRaises(steamtdp.SteamTdpError):
            steamtdp.lift(self.steam(FakeSteam(down=True)), self.path)
        self.assertFalse(os.path.lexists(self.path))

    def test_a_record_this_did_not_write_is_refused(self):
        entry = {"gameid": "0", "limit": 6}
        for kept in ({"gameid": 0, "limit": 6}, {"gameid": "0", "limit": True},
                     {"gameid": "0", "limit": 6, "extra": 1}, ["0", 6],
                     {"profiles": []}, {"profiles": entry}, {"profiles": [entry, entry]},
                     {"profiles": [{"gameid": str(n), "limit": 6} for n in range(5)]},
                     {"profiles": [entry], "extra": 1}):
            with open(self.path, "w", encoding="utf-8") as handle:
                json.dump(kept, handle)
            with self.assertRaises(steamtdp.SteamTdpError):
                steamtdp.put_back(self.steam(FakeSteam()), self.path)

    def test_the_record_sits_beside_the_power_profiles(self):
        state = os.path.join(self.tmp.name, "profile.json")
        self.assertEqual(steamtdp.record_path(state), self.path)


if __name__ == "__main__":
    unittest.main()
