import threading
import time

from .constants import BUS_BLUETOOTH, BUS_USB, SONY_VID, SUPPORTED_PIDS
from .reports import (
    build_ds4_output,
    build_ds5_output,
    parse_ds4_fw_report,
    parse_ds4_input,
    parse_ds5_fw_report,
    parse_ds5_input,
)
from ..diagnostics.metrics import CircularityTracker, PollingStats

try:
    import hid as _hidapi  # type: ignore
except Exception:
    _hidapi = None


def discover_devices_win() -> list[dict]:
    if _hidapi is None:
        return []
    found: list[dict] = []
    seen_paths: set[str] = set()
    for info in _hidapi.enumerate():
        vid = int(info.get("vendor_id", 0))
        pid = int(info.get("product_id", 0))
        if vid != SONY_VID or pid not in SUPPORTED_PIDS:
            continue
        path = info.get("path")
        path_str = path.decode("utf-8", errors="ignore") if isinstance(path, bytes) else str(path or "")
        if not path_str or path_str in seen_paths:
            continue
        seen_paths.add(path_str)
        label, family, variant, probe_report = SUPPORTED_PIDS[pid]
        serial = str(info.get("serial_number") or "").strip().upper()
        is_bt = ":" in serial or "BTHENUM" in path_str.upper() or "BTHLE" in path_str.upper()
        found.append({
            "devnode": path_str,
            "sys_name": path_str[-16:],
            "bus": BUS_BLUETOOTH if is_bt else BUS_USB,
            "vid": f"{vid:04x}",
            "pid": f"{pid:04x}",
            "name": label,
            "family": family,
            "variant": variant,
            "probeReport": probe_report,
            "transport": "Bluetooth" if is_bt else "USB",
            "mac": serial or f"WIN:{pid:04X}",
            "readable": True,
            "writable": True,
        })
    return found


class ControllerHandleWin:
    def __init__(self, meta: dict):
        self.meta = dict(meta)
        self.is_bt = meta["bus"] == BUS_BLUETOOTH
        self.family = meta["family"]
        self._dev = None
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
        if _hidapi is None:
            return False
        dev = _hidapi.device()
        try:
            raw_path = self.meta["devnode"].encode("utf-8")
            dev.open_path(raw_path)
            dev.set_nonblocking(True)
        except Exception:
            try:
                dev.open(SONY_VID, int(self.meta["pid"], 16))
                dev.set_nonblocking(True)
            except Exception:
                return False
        self._dev = dev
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
        if self._dev is not None:
            try:
                self._dev.close()
            except Exception:
                pass
            self._dev = None

    def get_feature(self, report_id: int, length: int) -> bytes | None:
        if self._dev is None:
            return None
        try:
            data = self._dev.get_feature_report(report_id, length)
            return bytes(data) if data else None
        except Exception:
            return None

    def set_feature_usb_only(self, payload: bytes) -> bool:
        if self.is_bt or self.meta["bus"] != BUS_USB:
            raise RuntimeError("Feature writes are restricted to USB transport only.")
        if self._dev is None:
            return False
        try:
            self._dev.send_feature_report(list(payload))
            return True
        except Exception:
            return False

    def probe_identity(self) -> None:
        if self.family == "ds4":
            if self.is_bt:
                self.get_feature(0x02, 37)
            else:
                mac_rep = self.get_feature(0x12, 16)
                if mac_rep and len(mac_rep) >= 7:
                    self.meta["mac"] = ":".join(f"{b:02X}" for b in reversed(mac_rep[1:7]))
                fw_rep = self.get_feature(0xA3, 49)
                if fw_rep:
                    self.fw, self.genuine = parse_ds4_fw_report(fw_rep)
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
        while not self._stop.is_set() and self._dev is not None:
            try:
                raw = self._dev.read(128)
            except Exception:
                break
            if not raw:
                time.sleep(0.004)
                continue
            parsed = parser(bytes(raw))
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
        if self._dev is None:
            return False
        lr, lg, lb = self._led
        rl, rr = self._rumble
        pkt = (
            build_ds4_output(self.is_bt, lr, lg, lb, rl, rr)
            if self.family == "ds4"
            else build_ds5_output(
                self.is_bt, lr, lg, lb, rl, rr,
                player_led=self._player_led,
                mute_led=self._mute_led,
                trigger_l=self._trigger_l,
                trigger_r=self._trigger_r,
                send_triggers=send_triggers,
            )
        )
        try:
            self._dev.write(list(pkt))
            return True
        except Exception:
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
