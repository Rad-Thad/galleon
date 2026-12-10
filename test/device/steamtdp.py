#!/usr/bin/env python3
"""Steam's own TDP limit on the Deck, switched off for a run and put back after (ADR 0032).

Steam's Quick Access performance settings can hold a TDP limit, and Steam
applies it again over any limit steamos-manager is given, so the levels
power.deck-profile asks for never take while it is on. The owner allowed the
harness to switch that setting off for the length of a run (ADR 0032). This
reads Steam's performance state through its CEF debugger (steamcef.py),
switches the limit off for the profile in force, and keeps what it found in a
record beside the power profile's, so the run's restore, or `run.sh
--cleanup` after a stopped run, switches it on again at the same limit. The
profile in force is read before the app starts and again whenever the app
asks for a level: Steam swaps in the test shortcut's own profile once it has
started it, and that profile's limit is the one that holds while the app runs.

Every change is sent with `skip_storage_update`, so Steam applies it without
saving it: the owner's stored setting never changes, and a Steam restart
brings it back even if the put-back never ran.

The state and the change are protobuf messages (CMsgSystemPerfState and
CMsgSystemPerfUpdateSettings, field numbers in FIELDS); only the fields read
or sent here are handled.
"""

import base64
import json
import os

import steamcef

# Field numbers of the messages Steam's performance settings use.
FIELDS = {
    "state.settings": 2,
    "state.active_profile_game_id": 4,
    "settings.per_app": 2,
    "per_app.tdp_limit": 5,
    "per_app.is_tdp_limit_enabled": 11,
    "update.gameid": 1,
    "update.settings_delta": 3,
    "update.skip_storage_update": 4,
}

RECORD = "steam-tdp.json"
# The default profile and the test shortcut's are the ones a run meets; more
# than a few is a record this did not write.
MAX_PROFILES = 4
# How long Steam is given to report its performance state once asked.
STATE_WAIT_MS = 3000
# A state message is a few dozen bytes; anything far larger is not one.
STATE_LIMIT = 1 << 16

# Steam reports its performance state to a listener as soon as one registers.
STATE_JS = (
    "new Promise((resolve, reject) => {"
    " const perf = SteamClient.System && SteamClient.System.Perf;"
    " if (!perf || !perf.RegisterForStateChanges) {"
    "  reject(new Error('no SteamClient.System.Perf.RegisterForStateChanges')); return; }"
    " let done = false; let handle = null;"
    " const finish = (value, error) => { if (done) return; done = true;"
    "  setTimeout(() => { if (handle && handle.unregister) handle.unregister(); }, 0);"
    "  error ? reject(error) : resolve(value); };"
    f" setTimeout(() => finish(null, new Error('no state')), {STATE_WAIT_MS});"
    " handle = perf.RegisterForStateChanges((data) => {"
    "  if (typeof data === 'string') { finish(data); return; }"
    "  const bytes = ArrayBuffer.isView(data)"
    "   ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);"
    "  let text = ''; for (const b of bytes) text += String.fromCharCode(b);"
    "  finish(btoa(text)); });"
    "})"
)


class SteamTdpError(RuntimeError):
    pass


def _varint(value):
    out = bytearray()
    value &= (1 << 64) - 1
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def _read_varint(data, at):
    value = shift = 0
    while True:
        if at >= len(data) or shift > 63:
            raise SteamTdpError("a varint runs past the message")
        byte = data[at]
        at += 1
        value |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            return value, at


def fields(data):
    """Each (field number, value) of a message: an int for a varint, bytes for a length-delimited field."""
    at = 0
    while at < len(data):
        key, at = _read_varint(data, at)
        number, wire = key >> 3, key & 7
        if wire == 0:
            value, at = _read_varint(data, at)
        elif wire == 2:
            size, at = _read_varint(data, at)
            if at + size > len(data):
                raise SteamTdpError("a field runs past the message")
            value, at = data[at:at + size], at + size
        elif wire == 1:
            value, at = data[at:at + 8], at + 8
        elif wire == 5:
            value, at = data[at:at + 4], at + 4
        else:
            raise SteamTdpError(f"wire type {wire} is not one Steam sends here")
        if at > len(data):
            raise SteamTdpError("a field runs past the message")
        yield number, value


def _last(data, number, kind):
    found = None
    for got, value in fields(data):
        if got == number and isinstance(value, kind):
            found = value
    return found


def parse_state(data):
    """{gameid, enabled, limit} of the profile in force, from a CMsgSystemPerfState."""
    gameid = _last(data, FIELDS["state.active_profile_game_id"], int) or 0
    settings = _last(data, FIELDS["state.settings"], bytes) or b""
    per_app = _last(settings, FIELDS["settings.per_app"], bytes) or b""
    enabled = _last(per_app, FIELDS["per_app.is_tdp_limit_enabled"], int)
    limit = _last(per_app, FIELDS["per_app.tdp_limit"], int)
    return {
        "gameid": gameid,
        "enabled": None if enabled is None else bool(enabled),
        "limit": limit,
    }


def _field(number, value):
    if isinstance(value, bytes):
        return _varint(number << 3 | 2) + _varint(len(value)) + value
    return _varint(number << 3) + _varint(int(value))


def update_message(gameid, enabled, limit=None):
    """A CMsgSystemPerfUpdateSettings that switches the TDP limit for `gameid`'s profile, unsaved."""
    per_app = _field(FIELDS["per_app.is_tdp_limit_enabled"], bool(enabled))
    if limit is not None:
        per_app += _field(FIELDS["per_app.tdp_limit"], limit)
    settings = _field(FIELDS["settings.per_app"], per_app)
    return (_field(FIELDS["update.gameid"], gameid)
            + _field(FIELDS["update.settings_delta"], settings)
            + _field(FIELDS["update.skip_storage_update"], True))


class SteamTdp:
    """Steam's performance settings through its CEF debugger."""

    def __init__(self, cef=steamcef.CEF, evaluate=steamcef.evaluate):
        self.cef = cef
        self._evaluate = evaluate

    def _call(self, expression):
        try:
            return self._evaluate(self.cef, expression)
        except (steamcef.CefUnavailable, steamcef.CefError) as error:
            raise SteamTdpError(f"Steam did not answer: {error}") from None

    def state(self):
        encoded = self._call(STATE_JS)
        if not isinstance(encoded, str) or len(encoded) > STATE_LIMIT * 2:
            raise SteamTdpError("Steam gave no performance state")
        try:
            data = base64.b64decode(encoded, validate=True)
        except ValueError:
            raise SteamTdpError("the performance state is not base64") from None
        return parse_state(data)

    def update(self, gameid, enabled, limit=None):
        encoded = base64.b64encode(update_message(gameid, enabled, limit)).decode("ascii")
        self._call(
            "(() => { const perf = SteamClient.System && SteamClient.System.Perf;"
            " if (!perf || !perf.UpdateSettings) throw new Error('no UpdateSettings');"
            f" perf.UpdateSettings({json.dumps(encoded)}); return true; }})()"
        )


def record_path(state_file):
    """Where the Steam record lives: beside the power profile's, so the same cleanup finds both."""
    return os.path.join(os.path.dirname(os.path.abspath(state_file)), RECORD)


def _write(path, text):
    temporary = f"{path}.tmp"
    if os.path.lexists(temporary):
        os.unlink(temporary)
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(text)
    os.replace(temporary, path)


def _entry(kept):
    """{gameid, limit} of one recorded profile; SteamTdpError for one this did not write."""
    gameid, limit = (kept.get("gameid"), kept.get("limit")) if isinstance(kept, dict) else (None, None)
    if not (isinstance(kept, dict) and set(kept) == {"gameid", "limit"}
            and isinstance(gameid, str) and gameid.isdigit()
            and (limit is None or (isinstance(limit, int) and not isinstance(limit, bool) and limit > 0))):
        raise SteamTdpError("the Steam record is not one this wrote")
    return {"gameid": int(gameid), "limit": limit}


def _read_record(path):
    """Each profile a run switched off, in the order it did.

    A single `{gameid, limit}` reads as a list of one: a stopped run of an
    earlier bundle may have left a record of that shape, and its profile is
    put back the same way.
    """
    with open(path, encoding="utf-8") as handle:
        kept = json.load(handle)
    if isinstance(kept, dict) and set(kept) == {"profiles"}:
        entries = kept["profiles"]
        if not isinstance(entries, list) or not entries or len(entries) > MAX_PROFILES:
            raise SteamTdpError("the Steam record is not one this wrote")
        found = [_entry(entry) for entry in entries]
        if len({entry["gameid"] for entry in found}) != len(found):
            raise SteamTdpError("the Steam record is not one this wrote")
        return found
    return [_entry(kept)]


def _write_record(path, entries):
    _write(path, json.dumps({"profiles": [
        {"gameid": str(entry["gameid"]), "limit": entry["limit"]} for entry in entries]}))


def profile_name(gameid):
    """The profile a gameid names, as the journal and the log say it."""
    return "default" if gameid == 0 else f"game {gameid}"


def lift(steam, path):
    """Switch off the limit of the profile in force when Steam holds one there.

    Returns (outcome, the profile in force): `lifted` when this run has a
    limit switched off and recorded, `not-held` when it has none. It is called
    again once the app is in front, since Steam swaps in a game's own profile
    when its shortcut starts, and that profile's limit then holds.

    A profile already recorded keeps its record, so the limit put back is
    always the owner's: a stopped run's record may name a profile whose limit
    Steam now shows switched off by that run. Steam shows a recorded profile's
    limit on again only after it reloaded its settings, so it is switched off
    again under the same record.
    """
    kept = _read_record(path) if os.path.lexists(path) else []
    found = steam.state()
    if found["enabled"]:
        if not any(entry["gameid"] == found["gameid"] for entry in kept):
            if len(kept) >= MAX_PROFILES:
                raise SteamTdpError("more profiles held a limit than one run switches off")
            # Recorded before the change, so a run stopped between the two still puts it back.
            _write_record(path, [*kept, {"gameid": found["gameid"], "limit": found["limit"]}])
        steam.update(found["gameid"], False)
        if steam.state()["enabled"]:
            raise SteamTdpError("Steam's TDP limit is still on after it was switched off")
        return "lifted", found
    return ("lifted" if kept else "not-held"), found


def put_back(steam, path):
    """Switch each recorded limit on again; whether there was a record to put back.

    Steam reports only the profile in force, so that one is read back; a
    game's profile, out of force once the app has quit, takes the update
    unread.
    """
    if not os.path.lexists(path):
        return False
    kept = _read_record(path)
    for entry in reversed(kept):
        steam.update(entry["gameid"], True, entry["limit"])
    now = steam.state()
    if any(entry["gameid"] == now["gameid"] for entry in kept) and not now["enabled"]:
        raise SteamTdpError("Steam's TDP limit is still off after it was put back")
    os.unlink(path)
    return True
