import sys
import fcntl
import glob
import os
import select
import threading
import time

from .constants import BUS_BLUETOOTH, BUS_USB, SONY_VID, SUPPORTED_PIDS, hidiocgfeature, hidiocsfeature
from .reports import (
    build_ds4_output,
    build_ds5_output,
    parse_ds4_fw_report,
    parse_ds4_input,
    parse_ds5_fw_report,
    parse_ds5_input,
)
from ..diagnostics.metrics import CircularityTracker, PollingStats


def _parse_uevent(path: str) -> dict[str, str]:
    info: dict[str, str] = {}
    try:
        with open(path, "r", encoding="utf-8", errors="ignore") as f:
            for line in f:
                if "=" in line:
                    k, v = line.strip().split("=", 1)
                    info[k] = v
    except OSError:
        pass
    return info


def discover_devices() -> list[dict]:
    if not sys.platform.startswith("linux"):
        from .device_win import discover_devices_win
        return discover_devices_win()
    found: list[dict] = []
    for sys_path in sorted(glob.glob("/sys/class/hidraw/hidraw*")):
        name = os.path.basename(sys_path)
        devnode = f"/dev/{name}"
        uev = _parse_uevent(os.path.join(sys_path, "device", "uevent"))
        hid_id = uev.get("HID_ID", "")
        parts = hid_id.split(":")
        if len(parts) != 3:
            continue
        try:
            bus = int(parts[0], 16)
            vid = int(parts[1], 16)
            pid = int(parts[2], 16)
        except ValueError:
            continue
        if vid != SONY_VID or pid not in SUPPORTED_PIDS:
            continue
        label, family, variant, probe_report = SUPPORTED_PIDS[pid]
        transport = "Bluetooth" if bus == BUS_BLUETOOTH else "USB"
        uniq = uev.get("HID_UNIQ", "").strip().upper()
        found.append({
            "devnode": devnode,
            "sys_name": name,
            "bus": bus,
            "vid": f"{vid:04x}",
            "pid": f"{pid:04x}",
            "name": label,
            "family": family,
            "variant": variant,
            "probeReport": probe_report,
            "transport": transport,
            "mac": uniq or f"DEV:{name.upper()}",
            "readable": os.access(devnode, os.R_OK),
            "writable": os.access(devnode, os.W_OK),
        })
    return found


class ControllerHandle:
    def __new__(cls, meta: dict):
        if not sys.platform.startswith("linux"):
            from .device_win import ControllerHandleWin
            return ControllerHandleWin(meta)
        return super().__new__(cls)

    def __init__(self, meta: dict):
        self.meta = dict(meta)
        self.is_bt = meta["bus"] == BUS_BLUETOOTH
        self.family = meta["family"]
        self.fd: int | None = None
        self.fw = "Unknown"
        self.genuine = True
        self.polling = PollingStats()
        self.circ_l = CircularityTracker()
        self.circ_r = CircularityTracker()
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.latest_state: dict = {
            "sticks": {"lx": 128, "ly": 128, "rx": 128, "ry": 128},
            "triggers": {"l2": 0, "r2": 0},
            "buttons": {k: False for k in (
                "du", "dr", "dd", "dl", "triangle", "circle", "cross", "square",
                "l1", "r1", "share", "options", "ps", "tpad", "mute", "l3", "r3"
            )},
            "touch": [{"active": False, "x": 0, "y": 0}, {"active": False, "x": 0, "y": 0}],
            "gyro": {"x": 0, "y": 0, "z": 0},
            "batteryPct": 0,
            "charging": False,
        }
        self._rumble = (0, 0)
        self._led = (0, 168, 255)
        self._player_led = 1
        self._mute_led = False
        self._trigger_l = {"mode": "off", "start": 2, "strength": 6}
        self._trigger_r = {"mode": "off", "start": 2, "strength": 6}

    def open(self) -> bool:
        node = self.meta["devnode"]
        try:
            self.fd = os.open(node, os.O_RDWR | os.O_NONBLOCK)
            self.meta["writable"] = True
        except PermissionError:
            try:
                self.fd = os.open(node, os.O_RDONLY | os.O_NONBLOCK)
                self.meta["writable"] = False
            except OSError:
                return False
        except OSError:
            return False

        self.probe_identity()
        self._stop.clear()
        self._thread = threading.Thread(target=self._read_loop, daemon=True)
        self._thread.start()
        return True

    def close(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=0.5)
            self._thread = None
        if self.fd is not None:
            try:
                os.close(self.fd)
            except OSError:
                pass
            self.fd = None

    def get_feature(self, report_id: int, length: int) -> bytes | None:
        if self.fd is None:
            return None
        buf = bytearray(length)
        buf[0] = report_id
        try:
            n = fcntl.ioctl(self.fd, hidiocgfeature(length), buf, True)
            return bytes(buf[:n]) if n > 0 else bytes(buf)
        except OSError:
            return None

    def set_feature_usb_only(self, payload: bytes) -> bool:
        # Safety invariant: never send feature/calibration writes over Bluetooth
        if self.is_bt or self.meta["bus"] != BUS_USB:
            raise RuntimeError("Feature writes are restricted to USB transport only.")
        if self.fd is None or not self.meta.get("writable"):
            return False
        buf = bytearray(payload)
        try:
            fcntl.ioctl(self.fd, hidiocsfeature(len(buf)), buf, True)
            return True
        except OSError:
            return False

    def probe_identity(self) -> None:
        if self.family == "ds4":
            if self.is_bt:
                # Reading 0x02 switches BT DS4 into extended 0x11 reports (safe read-only)
                self.get_feature(0x02, 37)
            else:
                mac_rep = self.get_feature(0x12, 16)
                if mac_rep and len(mac_rep) >= 7:
                    self.meta["mac"] = ":".join(f"{b:02X}" for b in reversed(mac_rep[1:7]))
                fw_rep = self.get_feature(0xA3, 49)
                if fw_rep:
                    self.fw, self.genuine = parse_ds4_fw_report(fw_rep)
                else:
                    self.fw, self.genuine = "0xA3 unsupported", False
        else:
            if self.is_bt:
                self.get_feature(0x05, 41)
            else:
                mac_rep = self.get_feature(0x09, 20)
                if mac_rep and len(mac_rep) >= 7:
                    self.meta["mac"] = ":".join(f"{b:02X}" for b in reversed(mac_rep[1:7]))
                fw_rep = self.get_feature(0x20, 64)
                if fw_rep:
                    self.fw, self.genuine = parse_ds5_fw_report(fw_rep)

    def _read_loop(self) -> None:
        parser = parse_ds5_input if self.family == "ds5" else parse_ds4_input
        while not self._stop.is_set() and self.fd is not None:
            try:
                rlist, _, _ = select.select([self.fd], [], [], 0.05)
                if not rlist:
                    continue
                data = os.read(self.fd, 128)
            except BlockingIOError:
                continue
            except OSError:
                break
            parsed = parser(data)
            if not parsed:
                continue
            self.polling.record(parsed["seq"], parsed["seqMod"])
            st = parsed["sticks"]
            self.circ_l.sample(st["lx"], st["ly"])
            self.circ_r.sample(st["rx"], st["ry"])
            with self._lock:
                self.latest_state = parsed

    def write_output(
        self,
        r: int | None = None, g: int | None = None, b: int | None = None,
        rumble_l: int | None = None, rumble_r: int | None = None,
        player_led: int | None = None, mute_led: bool | None = None,
        trigger_l: dict | None = None, trigger_r: dict | None = None,
    ) -> bool:
        send_triggers = trigger_l is not None or trigger_r is not None
        if r is not None and g is not None and b is not None:
            self._led = (r, g, b)
        if rumble_l is not None and rumble_r is not None:
            self._rumble = (rumble_l, rumble_r)
        if player_led is not None:
            self._player_led = player_led
        if mute_led is not None:
            self._mute_led = bool(mute_led)
        if trigger_l is not None:
            self._trigger_l = dict(trigger_l)
        if trigger_r is not None:
            self._trigger_r = dict(trigger_r)

        if self.fd is None or not self.meta.get("writable"):
            return False
        lr, lg, lb = self._led
        rl, rr = self._rumble
        if self.family == "ds4":
            pkt = build_ds4_output(self.is_bt, lr, lg, lb, rl, rr)
        else:
            pkt = build_ds5_output(
                self.is_bt, lr, lg, lb, rl, rr,
                player_led=self._player_led,
                mute_led=self._mute_led,
                trigger_l=self._trigger_l,
                trigger_r=self._trigger_r,
                send_triggers=send_triggers,
            )
        try:
            os.write(self.fd, pkt)
            return True
        except OSError:
            return False

    def summary(self) -> dict:
        hz, _jit, drops = self.polling.snapshot()
        with self._lock:
            batt = self.latest_state["batteryPct"]
            chg = self.latest_state["charging"]
        return {
            "mac": self.meta["mac"],
            "name": self.meta["name"],
            "family": self.family,
            "variant": self.meta["variant"],
            "pid": self.meta["pid"],
            "probeReport": self.meta["probeReport"],
            "transport": self.meta["transport"],
            "genuine": self.genuine,
            "fw": self.fw,
            "batteryPct": batt,
            "charging": chg,
            "pollHz": hz,
            "drops": drops,
            "circularityErrL": self.circ_l.error_pct(),
            "circularityErrR": self.circ_r.error_pct(),
        }

    def frame(self, rgb: tuple[int, int, int], led_mode: str, brightness: int) -> dict:
        hz, jitter_ms, drops = self.polling.snapshot()
        with self._lock:
            st = self.latest_state
            return {
                "simulated": False,
                "mac": self.meta["mac"],
                "name": self.meta["name"],
                "family": self.family,
                "variant": self.meta["variant"],
                "probeReport": self.meta["probeReport"],
                "transport": self.meta["transport"],
                "genuine": self.genuine,
                "fw": self.fw,
                "batteryPct": st["batteryPct"],
                "charging": st["charging"],
                "pollHz": hz,
                "drops": drops,
                "jitterMs": jitter_ms,
                "sticks": st["sticks"],
                "triggers": st["triggers"],
                "buttons": st["buttons"],
                "touch": st["touch"],
                "gyro": st["gyro"],
                "lightbar": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "mode": led_mode, "brightness": brightness},
                "ds5": {
                    "playerLed": self._player_led,
                    "muteLed": self._mute_led,
                    "triggerL": dict(self._trigger_l),
                    "triggerR": dict(self._trigger_r),
                },
                "rumble": {"left": self._rumble[0], "right": self._rumble[1]},
            }
