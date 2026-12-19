import colorsys
import json
import math
import threading
import time

from .diagnostics.calibration import (
    backup_hardware_calibration,
    list_calibration_backups,
    load_sw_calibration,
    save_sw_calibration,
)
from .diagnostics.health import BuyerCheckWizard, DiagnosticSession
from .hid.device import ControllerHandle, discover_devices
from .storage.history import list_reports, save_report
from .storage.profiles import delete_profile as _del_profile, list_profiles as _list_profiles, save_profile as _save_profile


class DS4DeckAPI:
    def __init__(self, demo: bool = False):
        self.demo = demo
        self._handles: dict[str, ControllerHandle] = {}
        self._active_mac: str | None = None
        self._led = {"r": 0, "g": 168, "b": 255, "mode": "solid", "brightness": 100}
        self._ds5 = {
            "playerLed": 1,
            "muteLed": False,
            "triggerL": {"mode": "off", "start": 2, "strength": 6},
            "triggerR": {"mode": "off", "start": 2, "strength": 6},
        }
        self._rumble = {"left": 0, "right": 0}
        self._lock = threading.Lock()
        self._diag_lock = threading.Lock()
        self._diag: DiagnosticSession | None = None
        self._diag_drift_active = False
        self._buyer: BuyerCheckWizard | None = None
        self._buyer_saved = False
        self._stop = threading.Event()
        self._window = None
        self.rescan()

    def attach_window(self, window) -> None:
        self._window = window

    def get_capabilities(self) -> dict:
        return {
            "phase": 3,
            "liveHid": True,
            "diagnostics": True,
            "buyerCheck": True,
            "calibrationBackupReadOnly": True,
            "softwareCalibration": True,
            "hardwareFlashWrites": False,
            "historySqlite": True,
        }

    def rescan(self) -> list[dict]:
        metas = discover_devices()
        seen_nodes = {m["devnode"] for m in metas}
        with self._lock:
            for mac, h in list(self._handles.items()):
                if h.meta["devnode"] not in seen_nodes:
                    h.close()
                    del self._handles[mac]
            existing_nodes = {h.meta["devnode"] for h in self._handles.values()}
            for m in metas:
                if m["devnode"] in existing_nodes:
                    continue
                h = ControllerHandle(m)
                if h.open():
                    self._handles[h.meta["mac"]] = h
            if self._active_mac not in self._handles:
                self._active_mac = next(iter(self._handles), None)
        return self.list_controllers()

    def list_controllers(self) -> list[dict]:
        with self._lock:
            return [h.summary() for h in self._handles.values()]

    def select_controller(self, mac: str) -> dict:
        with self._lock:
            if mac in self._handles:
                self._active_mac = mac
                return {"ok": True}
        return {"ok": False, "error": f"Controller {mac} not connected"}

    def _active(self) -> ControllerHandle | None:
        with self._lock:
            return self._handles.get(self._active_mac) if self._active_mac else None

    def _target(self, mac: str | None) -> ControllerHandle | None:
        if mac:
            with self._lock:
                if mac in self._handles:
                    return self._handles[mac]
        return self._active()

    def _effective_rgb(self, t: float, battery_pct: int) -> tuple[int, int, int]:
        scale = max(0, min(100, int(self._led["brightness"]))) / 100.0
        mode = self._led["mode"]
        r, g, b = self._led["r"], self._led["g"], self._led["b"]
        if mode == "pulse":
            p = 0.22 + 0.78 * (0.5 + 0.5 * math.sin(t * 2.8))
            r, g, b = r * p, g * p, b * p
        elif mode == "rainbow":
            rf, gf, bf = colorsys.hls_to_rgb(((t * 60.0) % 360.0) / 360.0, 0.52, 1.0)
            r, g, b = rf * 255.0, gf * 255.0, bf * 255.0
        elif mode == "battery":
            if battery_pct >= 60:
                r, g, b = 134, 190, 67
            elif battery_pct >= 30:
                r, g, b = 210, 153, 34
            else:
                r, g, b = 248, 81, 73
        return int(round(r * scale)), int(round(g * scale)), int(round(b * scale))

    def set_lightbar(self, mac, r=None, g=None, b=None, mode=None, brightness=None) -> dict:
        if isinstance(r, (int, float)): self._led["r"] = int(r)
        if isinstance(g, (int, float)): self._led["g"] = int(g)
        if isinstance(b, (int, float)): self._led["b"] = int(b)
        if mode: self._led["mode"] = str(mode)
        if isinstance(brightness, (int, float)): self._led["brightness"] = int(brightness)
        h = self._target(mac)
        if h:
            rgb = self._effective_rgb(time.monotonic(), h.summary()["batteryPct"])
            ok = h.write_output(r=rgb[0], g=rgb[1], b=rgb[2])
            return {"ok": ok}
        return {"ok": True, "demo": self.demo}

    def set_rumble(self, mac, left=0, right=0) -> dict:
        self._rumble = {"left": int(left or 0), "right": int(right or 0)}
        h = self._target(mac)
        if h:
            ok = h.write_output(rumble_l=self._rumble["left"], rumble_r=self._rumble["right"])
            return {"ok": ok}
        return {"ok": True, "demo": self.demo}

    def set_ds5_leds(self, mac, player_led=None, mute_led=None) -> dict:
        if isinstance(player_led, int): self._ds5["playerLed"] = player_led
        if isinstance(mute_led, bool): self._ds5["muteLed"] = mute_led
        h = self._target(mac)
        if h:
            ok = h.write_output(player_led=self._ds5["playerLed"], mute_led=self._ds5["muteLed"])
            return {"ok": ok}
        return {"ok": True, "demo": self.demo}

    def set_adaptive_trigger(self, mac, side="left", cfg=None) -> dict:
        cfg = dict(cfg or {"mode": "off", "start": 2, "strength": 6})
        key = "triggerL" if side == "left" else "triggerR"
        self._ds5[key] = cfg
        h = self._target(mac)
        if h:
            kw = {"trigger_l": cfg} if side == "left" else {"trigger_r": cfg}
            ok = h.write_output(**kw)
            return {"ok": ok}
        return {"ok": True, "demo": self.demo}

    # --- Phase 3: Diagnostics, Buyer Check, Calibration & History ---

    def start_diagnostics(self, capture_drift: bool = False) -> dict:
        h = self._active()
        family = h.family if h else "ds4"
        with self._diag_lock:
            self._diag = DiagnosticSession(family=family)
            self._diag_drift_active = bool(capture_drift)
        return {"ok": True, "family": family}

    def set_diag_drift_capture(self, enabled: bool) -> dict:
        with self._diag_lock:
            if self._diag and enabled:
                self._diag.drift.reset()
            self._diag_drift_active = bool(enabled)
        return {"ok": True, "capturing": bool(enabled)}

    def get_diagnostics(self) -> dict:
        with self._diag_lock:
            if not self._diag:
                return {"ok": False, "error": "No active diagnostic session"}
            return {"ok": True, "data": self._diag.snapshot()}

    def stop_diagnostics(self, save: bool = True) -> dict:
        with self._diag_lock:
            if not self._diag:
                return {"ok": False, "error": "No active diagnostic session"}
            snap = self._diag.snapshot()
            self._diag = None
            self._diag_drift_active = False
        report_id = None
        h = self._active()
        if save and h:
            verdict = "WARN" if snap["drift"]["verdict"] == "WARN" else ("FAIL" if snap["drift"]["verdict"] == "FAIL" else "INFO")
            report_id = save_report(
                h.meta["mac"], h.meta["name"], h.family, h.meta["transport"],
                h.fw, h.genuine, "diagnostics", verdict, snap,
            )
        return {"ok": True, "reportId": report_id, "data": snap}

    def start_buyer_check(self, duration_sec: int = 60) -> dict:
        h = self._active()
        family = h.family if h else "ds4"
        with self._diag_lock:
            self._buyer = BuyerCheckWizard(family=family, duration_sec=duration_sec)
            self._buyer_saved = False
            status = self._buyer.status()
        return {"ok": True, "data": status}

    def get_buyer_check(self) -> dict:
        with self._diag_lock:
            if not self._buyer:
                return {"ok": False, "error": "No buyer check running"}
            return {"ok": True, "data": self._buyer.status()}

    def stop_buyer_check(self, save: bool = True) -> dict:
        with self._diag_lock:
            if not self._buyer:
                return {"ok": False, "error": "No buyer check running"}
            self._buyer.finalize()
            status = self._buyer.status()
            already_saved = self._buyer_saved
            self._buyer_saved = True
        report_id = None
        h = self._active()
        if save and h and not already_saved:
            report_id = save_report(
                h.meta["mac"], h.meta["name"], h.family, h.meta["transport"],
                h.fw, h.genuine, "buyer_check", status["verdict"], status,
            )
        return {"ok": True, "reportId": report_id, "data": status}

    def backup_calibration(self, mac: str | None = None) -> dict:
        h = self._target(mac)
        if not h:
            return {"ok": False, "error": "No controller connected"}
        return backup_hardware_calibration(h)

    def list_calibration_backups(self, mac: str | None = None) -> list[dict]:
        return list_calibration_backups(mac)

    def get_sw_calibration(self, mac: str | None = None) -> dict:
        h = self._target(mac)
        target_mac = mac or (h.meta["mac"] if h else "DEMO")
        return {"ok": True, "mac": target_mac, "calibration": load_sw_calibration(target_mac)}

    def save_sw_calibration(self, mac: str | None = None, cfg: dict | None = None) -> dict:
        h = self._target(mac)
        target_mac = mac or (h.meta["mac"] if h else "DEMO")
        return save_sw_calibration(target_mac, cfg)


    # --- Phase 4: Software Profiles ---

    def list_profiles(self) -> list[dict]:
        return _list_profiles()

    def save_profile(self, name: str, cfg: dict | None = None) -> dict:
        return _save_profile(name, cfg)

    def delete_profile(self, slug: str) -> dict:
        return _del_profile(slug)

    def apply_profile(self, slug: str, mac: str | None = None) -> dict:
        items = _list_profiles()
        prof = next((x for x in items if x.get("slug") == slug), None)
        if not prof:
            return {"ok": False, "error": f"Profile {slug} not found"}
        lb = prof.get("lightbar") or {}
        self.set_lightbar(mac, lb.get("r"), lb.get("g"), lb.get("b"), lb.get("mode"), lb.get("brightness"))
        cal = prof.get("calibration")
        if cal:
            self.save_sw_calibration(mac, cal)
        return {"ok": True, "applied": prof["name"]}

    def get_history(self, mac: str | None = None, limit: int = 50) -> list[dict]:
        return list_reports(mac=mac, limit=limit)

    def _demo_frame(self, t: float) -> dict:
        rgb = self._effective_rgb(t, 72)
        phase = int(t * 2) % 14
        return {
            "simulated": True,
            "mac": "A4:AE:12:34:56:78",
            "name": "DualShock 4 v2 (Python --demo)",
            "family": "ds4",
            "variant": "v2",
            "probeReport": "0xA3",
            "transport": "USB",
            "genuine": True,
            "fw": "0x0100 (Demo Feed)",
            "batteryPct": 72,
            "charging": True,
            "pollHz": 250,
            "drops": 0,
            "jitterMs": 0.14,
            "sticks": {
                "lx": max(0, min(255, int(128 + 112 * math.cos(t * 1.4)))),
                "ly": max(0, min(255, int(128 + 108 * math.sin(t * 1.4)))),
                "rx": max(0, min(255, int(128 + 80 * math.sin(t * 0.9)))),
                "ry": max(0, min(255, int(128 + 76 * math.cos(t * 1.2)))),
            },
            "triggers": {
                "l2": int(127.5 + 127.5 * math.sin(t * 1.9)),
                "r2": int(127.5 + 127.5 * math.cos(t * 1.9)),
            },
            "buttons": {
                "du": phase == 0, "dr": phase == 1, "dd": phase == 2, "dl": phase == 3,
                "triangle": phase == 4, "circle": phase == 5, "cross": phase == 6, "square": phase == 7,
                "l1": phase == 8, "r1": phase == 9, "share": phase == 10, "options": phase == 11,
                "ps": phase == 12, "tpad": phase == 13, "mute": self._ds5["muteLed"],
                "l3": False, "r3": False,
            },
            "touch": [
                {"active": True, "x": int(960 + 520 * math.sin(t * 1.1)), "y": int(470 + 250 * math.cos(t * 1.5))},
                {"active": False, "x": 0, "y": 0},
            ],
            "gyro": {"x": int(math.sin(t * 1.4) * 200), "y": int(math.cos(t * 1.1) * 160), "z": 0},
            "lightbar": {"r": rgb[0], "g": rgb[1], "b": rgb[2], "mode": self._led["mode"], "brightness": self._led["brightness"]},
            "ds5": dict(self._ds5),
            "rumble": dict(self._rumble),
        }

    def start_stream(self) -> None:
        t0 = time.monotonic()
        last_led_push = 0.0
        last_scan = 0.0

        def loop():
            nonlocal last_led_push, last_scan
            while not self._stop.is_set():
                now = time.monotonic()
                if now - last_scan > 2.0:
                    self.rescan()
                    last_scan = now
                h = self._active()
                frame = None
                if h is not None:
                    rgb = self._effective_rgb(now - t0, h.summary()["batteryPct"])
                    if self._led["mode"] != "solid" and now - last_led_push > 0.06:
                        h.write_output(r=rgb[0], g=rgb[1], b=rgb[2])
                        last_led_push = now
                    frame = h.frame(rgb, self._led["mode"], self._led["brightness"])
                elif self.demo:
                    frame = self._demo_frame(now - t0)

                if frame is not None:
                    to_save = None
                    with self._diag_lock:
                        if self._diag:
                            self._diag.feed(frame, capture_drift=self._diag_drift_active)
                        if self._buyer:
                            self._buyer.feed(frame)
                            if self._buyer.finished and not self._buyer_saved and h is not None:
                                self._buyer_saved = True
                                to_save = (h.meta, h.family, h.fw, h.genuine, self._buyer.status())
                    if to_save is not None:
                        meta, fam, fw, genuine, st = to_save
                        save_report(meta["mac"], meta["name"], fam, meta["transport"], fw, genuine, "buyer_check", st["verdict"], st)

                    if self._window is not None:
                        try:
                            payload = json.dumps(frame)
                            self._window.evaluate_js(f"window.DS4Bridge && window.DS4Bridge.pushState({payload})")
                        except Exception:
                            break
                time.sleep(1.0 / 60.0)

        threading.Thread(target=loop, daemon=True).start()

    def shutdown(self) -> None:
        self._stop.set()
        with self._lock:
            for h in self._handles.values():
                h.close()
            self._handles.clear()
