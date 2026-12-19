import argparse
import sys
import time

from .diagnostics.calibration import backup_hardware_calibration
from .diagnostics.health import BuyerCheckWizard
from .hid.device import ControllerHandle, discover_devices
from .storage.history import list_reports, save_report


def _open_first() -> ControllerHandle | None:
    devices = discover_devices()
    if not devices:
        print("No Sony DS4/DualSense controllers found on /dev/hidraw*.")
        print("Check USB cable / Bluetooth pairing and /etc/udev/rules.d/60-ds4deck.rules.")
        return None
    h = ControllerHandle(devices[0])
    if not h.open():
        print(f"Failed to open {devices[0]['devnode']}.")
        return None
    return h


def cmd_probe(args) -> int:
    devices = discover_devices()
    if not devices:
        print("No Sony DS4/DualSense controllers found on /dev/hidraw*.")
        return 1
    for m in devices:
        print(f"Found: {m['name']} [{m['vid']}:{m['pid']}] via {m['transport']} -> {m['devnode']}")
        print(f"  Permissions: read={m['readable']} write={m['writable']}")
        h = ControllerHandle(m)
        if not h.open():
            print("  Failed to open device node.")
            continue
        try:
            time.sleep(args.seconds)
            s = h.summary()
            print(f"  MAC: {s['mac']} | FW: {s['fw']} | Genuine heuristic: {s['genuine']}")
            print(f"  Battery: {s['batteryPct']}% (charging={s['charging']}) | Poll: {s['pollHz']} Hz | Drops: {s['drops']}")
        finally:
            h.close()
    return 0


def cmd_backup_cal(_args) -> int:
    h = _open_first()
    if not h:
        return 1
    try:
        res = backup_hardware_calibration(h)
        if not res["ok"]:
            print(f"Backup failed: {res['error']}")
            return 1
        print(f"Saved read-only backup ({res['reportId']}, {res['length']} bytes)")
        print(f"  File:   {res['path']}")
        print(f"  SHA256: {res['sha256']}")
        return 0
    finally:
        h.close()


def cmd_check(args) -> int:
    h = _open_first()
    if not h:
        return 1
    wizard = BuyerCheckWizard(family=h.family, duration_sec=args.seconds)
    print(f"Running {args.seconds}s buyer check on {h.meta['name']} ({h.meta['transport']})")
    print("Keep hands off both sticks for the first 3 seconds, then test everything. Ctrl+C finishes early.\n")
    last_print = 0.0
    try:
        while not wizard.finished:
            frame = h.frame((0, 168, 255), "solid", 100)
            wizard.feed(frame)
            now = time.monotonic()
            if now - last_print >= 0.4:
                st = wizard.status()
                line = (
                    f"[{st['remainingSec']:4.1f}s] {st['stage'].upper():11s} | "
                    f"Drift L/R: {st['drift']['l']['driftPct']:4.1f}%/{st['drift']['r']['driftPct']:4.1f}% | "
                    f"Circ L/R: {st['circularityL']['coveragePct']:3.0f}%/{st['circularityR']['coveragePct']:3.0f}% | "
                    f"Btns: {st['buttons']['count']}/{st['buttons']['total']} | "
                    f"Poll: {st['polling']['avgHz']:5.1f}Hz"
                )
                sys.stdout.write("\r" + line.ljust(108))
                sys.stdout.flush()
                last_print = now
            time.sleep(1.0 / 60.0)
    except KeyboardInterrupt:
        wizard.finalize()
    finally:
        print()
        st = wizard.status()
        print("\n=== Buyer Check Summary ===")
        print(f"Overall Verdict: {st['verdict']}")
        print(f"  Identity : {st['identity']['verdict']:10s} ({st['identity']['note']})")
        print(f"  Drift    : {st['drift']['verdict']:10s} (L={st['drift']['l']['driftPct']}% / R={st['drift']['r']['driftPct']}%)")
        print(f"  Circ L   : {st['circularityL']['verdict']:10s} (err={st['circularityL']['errorPct']}%, cov={st['circularityL']['coveragePct']}%)")
        print(f"  Circ R   : {st['circularityR']['verdict']:10s} (err={st['circularityR']['errorPct']}%, cov={st['circularityR']['coveragePct']}%)")
        print(f"  L2 Trig  : {st['triggerL']['verdict']:10s} (min={st['triggerL']['min']}, max={st['triggerL']['max']}, steps={st['triggerL']['bucketsHit']}/16)")
        print(f"  R2 Trig  : {st['triggerR']['verdict']:10s} (min={st['triggerR']['min']}, max={st['triggerR']['max']}, steps={st['triggerR']['bucketsHit']}/16)")
        print(f"  Buttons  : {st['buttons']['verdict']:10s} ({st['buttons']['count']}/{st['buttons']['total']} missing={st['buttons']['missing']})")
        print(f"  Touchpad : {st['touch']['verdict']:10s} (f1={st['touch']['finger1']}, f2={st['touch']['finger2']})")
        print(f"  Polling  : {st['polling']['verdict']:10s} ({st['polling']['avgHz']} Hz, jitter={st['polling']['jitterMs']} ms, drops={st['polling']['drops']})")
        if not args.no_save:
            rid = save_report(
                h.meta["mac"], h.meta["name"], h.family, h.meta["transport"],
                h.fw, h.genuine, "buyer_check", st["verdict"], st,
            )
            print(f"\nSaved to history.db as report #{rid}.")
        h.close()
    return 0


def cmd_history(args) -> int:
    rows = list_reports(limit=args.limit)
    if not rows:
        print("No saved diagnostic reports yet.")
        return 0
    for r in rows:
        print(f"#{r['id']:<3d} {r['createdAt'][:19]}Z | {r['verdict']:10s} | {r['kind']:11s} | {r['name']} ({r['transport']}) | {r['mac']}")
    return 0


def main() -> int:
    p = argparse.ArgumentParser(prog="ds4deck")
    sub = p.add_subparsers(dest="cmd", required=True)

    pr = sub.add_parser("probe", help="Detect Sony controllers and read HID identity")
    pr.add_argument("--seconds", type=float, default=1.0)
    pr.set_defaults(func=cmd_probe)

    bc = sub.add_parser("backup-cal", help="Save read-only IMU/sensor calibration backup")
    bc.set_defaults(func=cmd_backup_cal)

    ck = sub.add_parser("check", help="Run interactive buyer check wizard and save report")
    ck.add_argument("--seconds", type=int, default=60)
    ck.add_argument("--no-save", action="store_true")
    ck.set_defaults(func=cmd_check)

    hs = sub.add_parser("history", help="List saved diagnostic reports from SQLite")
    hs.add_argument("--limit", type=int, default=20)
    hs.set_defaults(func=cmd_history)

    args = p.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
