"""A folder that stands in for armadaOS on the Retroid Pocket Nova.

Device tests run on the Steam Deck (ADR 0011), so the checks about armadaOS
itself are proved against this root instead (M9-02, TESTING.md "armadaOS-only
checks"). Galleon reads it only in a self-test, through `GALLEON_ARMADA_ROOT`
(ADR 0015), and its emulator discovery reads the user's home, so a run against
it sets `HOME` to the home this makes inside the root.

What it holds comes from docs/DEVICE-FACTS.md: Armada's emulator AppImages in
`~/Applications`, its RetroArch flatpak's folders, the SD card at
`/run/media/<user>/NovaSD` in a mount table, the 4:3 panel, the factory power
profiles with an `armada-power` that answers `profile` and `status` for each,
and stock RomMix's sign-in in plain text. Each piece can be left out, so a
check can be shown to fail or skip with its reason when armadaOS lacks it.

    python3 armadafixture.py make ROOT [--user NAME] [--server URL --token T]
        [--window-command CMD] [--no-card] [--no-power] [--no-bios] [--no-rommix]
        [--rommix-client-token]

prints a JSON description of what it made: the root, the home, the folder to
put first on `PATH` for `armada-power`, the card, the screen and the profile
in force. ROOT must be missing or empty.
"""

import argparse
import json
import os
import shlex
import shutil
import stat
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FACTORY_CONF = os.path.join(HERE, "..", "..", "src", "main", "fixtures", "armada", "power-profiles.conf")

USER = "nova"
CARD_LABEL = "NovaSD"
CARD_DEVICE = "mmcblk1p1"
SCREEN = {"width": 1280, "height": 960, "refreshHz": 120}
# The panel's connector name is not on record; the self-test reads the screen
# from the display server, so this only has to look like a connected panel.
CONNECTOR = "card0-DSI-1"

APPIMAGES = ("ARMSX2", "melonDS")
RETROARCH = "org.libretro.RetroArch"
# Armada leaves RetroArch with no gamepad hotkeys (DEVICE-FACTS.md).
RETROARCH_CFG = (
    'input_menu_toggle_gamepad_combo = "0"\n'
    'input_quit_gamepad_combo = "0"\n'
    'input_exit_emulator_btn = "nul"\n'
)

POLICY = "sys/devices/system/cpu/cpufreq/policy7"
GPU = "sys/class/devfreq/3d00000.gpu"
DEFAULT_PROFILE = "balanced"
# The prime core's governor, frequency now and cap under each factory profile.
# Balanced and Performance are as the Nova showed them (DEVICE-FACTS.md,
# "Learned during Phase 0"); Eco's cap is the factory conf's large underclock
# for the Nova's SoC, so Galleon's own inference names it (`profileInForce`).
PROFILES = {
    "eco": {"label": "Eco", "governor": "conservative", "cur": 595200, "max": 1843200},
    "balanced": {"label": "Balanced", "governor": "conservative", "cur": 595200, "max": 2092800},
    "performance": {"label": "Performance", "governor": "performance", "cur": 2956800, "max": 2956800},
}

# Answers as armada-power does, from the state files this root keeps. A switch
# rewrites what the profile changes, so a reader of sysfs sees it take.
ARMADA_POWER = """#!/bin/sh
root=__ROOT__
policy="$root/__POLICY__"
label() {
  case "$1" in
__LABELS__
    *) return 1 ;;
  esac
}
apply() {
  case "$1" in
__APPLY__
    *) return 1 ;;
  esac
}
case "$1" in
  profile)
    if [ -n "$2" ]; then
      apply "$2" || { echo "unknown profile: $2" >&2; exit 2; }
      printf '%s\\n' "$2" > "$root/var/lib/armada/profile"
    fi
    label "$(cat "$root/var/lib/armada/profile")"
    ;;
  status)
    printf 'profile=%s\\ndefault_profile=__DEFAULT__\\ncpu_caps={0: 2016000, 7: %s}\\n' \\
      "$(cat "$root/var/lib/armada/profile")" "$(cat "$policy/scaling_max_freq")"
    ;;
  *) exit 2 ;;
esac
"""

# Stands in for an emulator: notes its arguments beside the root's home, puts
# up the window it is given (or none) and answers a stop as an emulator does,
# exit 0 once that window has gone. The window's own status is not that answer.
# The trap is set before the notes are written, because a caller stops the
# stand-in as soon as they appear and that stop must still exit cleanly. The
# window is watched with short sleeps rather than `wait`: dash can take a stop
# after starting the window but before blocking in `wait`, and then runs the
# trap only once the window ends, while a trap always runs after a sleep. The
# trap signals the window until it has gone, because a stop that reaches the
# window before it has replaced the forked shell is lost.
APPIMAGE = """#!/bin/sh
window=
trap 'if [ -n "$window" ]; then while kill "$window" 2>/dev/null; do sleep 0.05; done; wait "$window" 2>/dev/null; fi; exit 0' TERM
printf '%s\\n' "$@" > __ARGS__
__WINDOW__ &
window=$!
while kill -0 "$window" 2>/dev/null; do sleep 0.05; done
wait "$window"
"""


def _write(root, path, body, mode=None):
    full = os.path.join(root, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w" if isinstance(body, str) else "wb") as handle:
        handle.write(body)
    if mode is not None:
        os.chmod(full, mode)
    return full


def set_profile(root, name):
    """Puts the clocks and Armada's state as they stand under profile NAME."""
    profile = PROFILES[name]
    _write(root, f"{POLICY}/scaling_governor", profile["governor"] + "\n")
    _write(root, f"{POLICY}/scaling_cur_freq", f"{profile['cur']}\n")
    _write(root, f"{POLICY}/scaling_max_freq", f"{profile['max']}\n")
    _write(root, "var/lib/armada/profile", name + "\n")


def _power(root):
    shutil.copyfile(FACTORY_CONF, os.path.join(_dir(root, "usr/share/armada"), "power-profiles.conf"))
    _write(root, f"{GPU}/governor", "msm-adreno-tz\n")
    _write(root, f"{GPU}/cur_freq", "220000000\n")
    _write(root, f"{GPU}/max_freq", "680000000\n")
    set_profile(root, DEFAULT_PROFILE)
    labels = "\n".join(f"    {name}) echo {p['label']} ;;" for name, p in PROFILES.items())
    applies = "\n".join(
        f"    {name}) printf '%s\\n' {p['governor']} > \"$policy/scaling_governor\";"
        f" printf '%s\\n' {p['cur']} > \"$policy/scaling_cur_freq\";"
        f" printf '%s\\n' {p['max']} > \"$policy/scaling_max_freq\" ;;"
        for name, p in PROFILES.items()
    )
    script = (
        ARMADA_POWER.replace("__ROOT__", shlex.quote(root))
        .replace("__POLICY__", POLICY)
        .replace("__LABELS__", labels)
        .replace("__APPLY__", applies)
        .replace("__DEFAULT__", DEFAULT_PROFILE)
    )
    _write(root, "usr/bin/armada-power", script, 0o755)


def _dir(root, path):
    full = os.path.join(root, path)
    os.makedirs(full, exist_ok=True)
    return full


def _emulators(root, home, window_command, bios):
    args = _dir(root, "stub-args")
    for name in APPIMAGES:
        script = APPIMAGE.replace("__ARGS__", shlex.quote(os.path.join(args, name))).replace(
            "__WINDOW__", window_command or "sleep 86400"
        )
        _write(home, f"Applications/{name}.AppImage", script, 0o755)
    if bios:
        # The sandbox asks only that the folder hold a file; this one is no BIOS.
        _write(home, ".config/ARMSX2/bios/fixture-bios.bin", "not a bios\n")


def _retroarch(root, home):
    config = f".var/app/{RETROARCH}/config/retroarch"
    for folder in ("cores", "system", "saves"):
        _dir(home, f"{config}/{folder}")
    _write(home, f"{config}/retroarch.cfg", RETROARCH_CFG)
    # A system flatpak, as Armada installs it.
    _write(
        root,
        f"var/lib/flatpak/app/{RETROARCH}/current/active/metadata",
        f"[Application]\nname={RETROARCH}\n",
    )


def _card(root, user, mounted):
    mounts = "/dev/mmcblk0p9 / ext4 rw 0 0\n"
    if mounted:
        mounts += f"/dev/{CARD_DEVICE} /run/media/{user}/{CARD_LABEL} ext4 rw,nosuid,nodev 0 0\n"
        _dir(root, f"run/media/{user}/{CARD_LABEL}")
        _write(root, f"dev/{CARD_DEVICE}", "")
        os.symlink(f"../../{CARD_DEVICE}", os.path.join(_dir(root, "dev/disk/by-label"), CARD_LABEL))
    _write(root, "proc/self/mounts", mounts)


def _screen(root):
    drm = f"sys/class/drm/{CONNECTOR}"
    _write(root, f"{drm}/status", "connected\n")
    _write(root, f"{drm}/enabled", "enabled\n")
    _write(root, f"{drm}/modes", f"{SCREEN['width']}x{SCREEN['height']}\n")


def _rommix(home, server, token, client_token=False):
    """Stock RomMix signed in by password (an OAuth pair), or with a client token."""
    config = _dir(home, "rommix/config")
    signed_in = {"baseUrl": server, "authMode": "token"} if client_token else \
        {"baseUrl": server, "authMode": "password", "username": "nova"}
    with open(os.path.join(config, "settings.json"), "w", encoding="utf-8") as handle:
        json.dump({"settings": {}, "server": signed_in}, handle)
    if client_token:
        tokens = {"accessToken": None, "refreshToken": None, "clientToken": token, "deviceId": "fixture-device"}
    else:
        tokens = {"accessToken": token, "refreshToken": "fixture-refresh", "clientToken": None,
                  "deviceId": "fixture-device"}
    path = _write(config, "credentials.bin", b"RAW1" + json.dumps(tokens).encode("utf-8"))
    os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)


def make(
    root,
    user=USER,
    server="http://127.0.0.1:1",
    token="fixture-token",
    window_command=None,
    card=True,
    power=True,
    bios=True,
    rommix=True,
    rommix_client_token=False,
):
    """Makes the fixture under ROOT and returns what `make` prints."""
    root = os.path.abspath(root)
    if os.path.lexists(root) and (not os.path.isdir(root) or os.path.islink(root) or os.listdir(root)):
        raise ValueError(f"{root} is not a missing or empty folder")
    os.makedirs(root, exist_ok=True)
    home = _dir(root, f"home/{user}")
    _emulators(root, home, window_command, bios)
    _retroarch(root, home)
    _card(root, user, card)
    _screen(root)
    if power:
        _power(root)
    if rommix:
        _rommix(home, server, token, rommix_client_token)
    return {
        "root": root,
        "home": home,
        "bin": os.path.join(root, "usr", "bin"),
        "card": f"/run/media/{user}/{CARD_LABEL}" if card else None,
        "screen": SCREEN,
        "profile": DEFAULT_PROFILE if power else None,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    made = sub.add_parser("make")
    made.add_argument("root")
    made.add_argument("--user", default=USER)
    made.add_argument("--server", default="http://127.0.0.1:1")
    made.add_argument("--token", default="fixture-token")
    made.add_argument("--window-command")
    for piece in ("card", "power", "bios", "rommix"):
        made.add_argument(f"--no-{piece}", dest=piece, action="store_false")
    made.add_argument("--rommix-client-token", action="store_true")
    profile = sub.add_parser("profile")
    profile.add_argument("root")
    profile.add_argument("name", choices=sorted(PROFILES))
    options = parser.parse_args(argv)
    if options.command == "profile":
        set_profile(os.path.abspath(options.root), options.name)
        return 0
    try:
        described = make(
            options.root,
            user=options.user,
            server=options.server,
            token=options.token,
            window_command=options.window_command,
            card=options.card,
            power=options.power,
            bios=options.bios,
            rommix=options.rommix,
            rommix_client_token=options.rommix_client_token,
        )
    except ValueError as error:
        print(f"armadafixture: {error}", file=sys.stderr)
        return 1
    print(json.dumps(described))
    return 0


if __name__ == "__main__":
    sys.exit(main())
