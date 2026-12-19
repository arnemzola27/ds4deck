import math
import statistics
import time

DS4_BUTTONS = (
    "du", "dr", "dd", "dl",
    "triangle", "circle", "cross", "square",
    "l1", "r1", "share", "options",
    "ps", "tpad", "l3", "r3",
)
DS5_BUTTONS = DS4_BUTTONS + ("mute",)


class DriftAnalyzer:
    def __init__(self):
        self.reset()

    def reset(self) -> None:
        self._samples: dict[str, list[int]] = {"lx": [], "ly": [], "rx": [], "ry": []}

    def sample(self, sticks: dict) -> None:
        for k in ("lx", "ly", "rx", "ry"):
            self._samples[k].append(int(sticks.get(k, 128)))

    def _side(self, xk: str, yk: str) -> dict:
        xs, ys = self._samples[xk], self._samples[yk]
        if not xs or not ys:
            return {
                "meanX": 128.0, "meanY": 128.0,
                "offsetX": 0.0, "offsetY": 0.0,
                "driftPct": 0.0, "noiseX": 0.0, "noiseY": 0.0,
                "verdict": "PENDING",
            }
        mx = sum(xs) / len(xs)
        my = sum(ys) / len(ys)
        ox, oy = mx - 128.0, my - 128.0
        drift = round((math.hypot(ox, oy) / 127.0) * 100.0, 2)
        nx = round(statistics.pstdev(xs), 2) if len(xs) > 1 else 0.0
        ny = round(statistics.pstdev(ys), 2) if len(ys) > 1 else 0.0
        verdict = "PASS" if drift < 3.0 else ("WARN" if drift < 8.0 else "FAIL")
        return {
            "meanX": round(mx, 2), "meanY": round(my, 2),
            "offsetX": round(ox, 2), "offsetY": round(oy, 2),
            "driftPct": drift, "noiseX": nx, "noiseY": ny,
            "verdict": verdict,
        }

    def result(self) -> dict:
        l_res = self._side("lx", "ly")
        r_res = self._side("rx", "ry")
        order = {"FAIL": 3, "WARN": 2, "PASS": 1, "PENDING": 0}
        worst = max((l_res["verdict"], r_res["verdict"]), key=lambda v: order[v])
        return {"samples": len(self._samples["lx"]), "l": l_res, "r": r_res, "verdict": worst}


class CircularityAnalyzer:
    def __init__(self, bins: int = 36):
        self._bins = bins
        self.reset()

    def reset(self) -> None:
        self._max_r = [0.0] * self._bins

    def sample(self, x: int, y: int) -> None:
        r = math.hypot((x - 128) / 127.0, (y - 128) / 127.0)
        if r < 0.72:
            return
        angle = math.atan2(y - 128, x - 128)
        idx = int(((angle + math.pi) / (2.0 * math.pi)) * self._bins) % self._bins
        if r > self._max_r[idx]:
            self._max_r[idx] = min(r, 1.4)

    def result(self) -> dict:
        vals = [r for r in self._max_r if r >= 0.72]
        coverage = round((len(vals) / self._bins) * 100.0, 1)
        if len(vals) < 12:
            return {
                "bins": self._bins, "coveragePct": coverage,
                "avgRadius": 0.0, "maxRadius": 0.0, "errorPct": 0.0,
                "verdict": "PENDING",
                "radii": [round(r, 3) for r in self._max_r],
            }
        rms = round(math.sqrt(sum((v - 1.0) ** 2 for v in vals) / len(vals)) * 100.0, 1)
        if coverage < 66.0:
            verdict = "PENDING"
        elif rms < 8.0:
            verdict = "PASS"
        elif rms < 14.0:
            verdict = "WARN"
        else:
            verdict = "FAIL"
        return {
            "bins": self._bins,
            "coveragePct": coverage,
            "avgRadius": round(sum(vals) / len(vals), 3),
            "maxRadius": round(max(vals), 3),
            "errorPct": rms,
            "verdict": verdict,
            "radii": [round(r, 3) for r in self._max_r],
        }


class TriggerAnalyzer:
    def __init__(self, buckets: int = 16):
        self._buckets = buckets
        self.reset()

    def reset(self) -> None:
        self._min = 255
        self._max = 0
        self._seen: set[int] = set()
        self._samples = 0

    def sample(self, val: int) -> None:
        v = max(0, min(255, int(val)))
        self._samples += 1
        if v < self._min:
            self._min = v
        if v > self._max:
            self._max = v
        self._seen.add(min(self._buckets - 1, v // (256 // self._buckets)))

    def result(self) -> dict:
        if self._samples == 0 or self._max < 25:
            return {
                "min": 0 if self._samples == 0 else self._min,
                "max": self._max,
                "bucketsHit": len(self._seen),
                "bucketsTotal": self._buckets,
                "verdict": "PENDING",
            }
        if self._max >= 245 and self._min <= 10 and len(self._seen) >= 12:
            verdict = "PASS"
        elif self._max >= 220 and self._min <= 20:
            verdict = "WARN"
        else:
            verdict = "FAIL"
        return {
            "min": self._min,
            "max": self._max,
            "bucketsHit": len(self._seen),
            "bucketsTotal": self._buckets,
            "verdict": verdict,
        }


class DiagnosticSession:
    def __init__(self, family: str = "ds4"):
        self.family = family
        self.expected_buttons = DS5_BUTTONS if family == "ds5" else DS4_BUTTONS
        self.drift = DriftAnalyzer()
        self.circ_l = CircularityAnalyzer()
        self.circ_r = CircularityAnalyzer()
        self.trig_l = TriggerAnalyzer()
        self.trig_r = TriggerAnalyzer()
        self.reset()

    def reset(self) -> None:
        self.start_t = time.monotonic()
        self.drift.reset()
        self.circ_l.reset()
        self.circ_r.reset()
        self.trig_l.reset()
        self.trig_r.reset()
        self.buttons_seen: set[str] = set()
        self.touch_seen = [False, False]
        self.poll_hz_samples: list[int] = []
        self.last_drops = 0
        self.last_jitter = 0.0
        self.genuine = True
        self.transport = "USB"
        self.fw = "Unknown"

    def feed(self, frame: dict, capture_drift: bool = False) -> None:
        sticks = frame.get("sticks") or {}
        if capture_drift:
            self.drift.sample(sticks)
        self.circ_l.sample(int(sticks.get("lx", 128)), int(sticks.get("ly", 128)))
        self.circ_r.sample(int(sticks.get("rx", 128)), int(sticks.get("ry", 128)))
        trigs = frame.get("triggers") or {}
        self.trig_l.sample(int(trigs.get("l2", 0)))
        self.trig_r.sample(int(trigs.get("r2", 0)))
        btns = frame.get("buttons") or {}
        for name in self.expected_buttons:
            if btns.get(name):
                self.buttons_seen.add(name)
        for idx, pt in enumerate(frame.get("touch") or []):
            if idx < 2 and pt and pt.get("active"):
                self.touch_seen[idx] = True
        hz = int(frame.get("pollHz") or 0)
        if hz > 0:
            self.poll_hz_samples.append(hz)
        self.last_drops = int(frame.get("drops") or 0)
        self.last_jitter = float(frame.get("jitterMs") or 0.0)
        self.genuine = bool(frame.get("genuine", True))
        self.transport = str(frame.get("transport", "USB"))
        self.fw = str(frame.get("fw", "Unknown"))

    def snapshot(self) -> dict:
        drift = self.drift.result()
        cl = self.circ_l.result()
        cr = self.circ_r.result()
        tl = self.trig_l.result()
        tr = self.trig_r.result()
        missing = [b for b in self.expected_buttons if b not in self.buttons_seen]
        avg_hz = round(sum(self.poll_hz_samples) / len(self.poll_hz_samples), 1) if self.poll_hz_samples else 0.0
        if self.transport == "USB":
            id_verdict = "PASS" if self.genuine else "WARN"
            id_note = f"FW {self.fw}" if self.genuine else f"0xA3 missing/unverified ({self.fw})"
        else:
            id_verdict = "INFO"
            id_note = "Connect via USB to run 0xA3/0x20 genuine firmware check"
        poll_verdict = "PENDING"
        if avg_hz > 0:
            min_ok = 200 if self.transport == "USB" else 90
            if avg_hz >= min_ok and self.last_drops <= 5:
                poll_verdict = "PASS"
            elif avg_hz >= min_ok * 0.7:
                poll_verdict = "WARN"
            else:
                poll_verdict = "FAIL"
        return {
            "elapsedSec": round(time.monotonic() - self.start_t, 1),
            "identity": {"verdict": id_verdict, "note": id_note, "transport": self.transport, "fw": self.fw, "genuine": self.genuine},
            "drift": drift,
            "circularityL": cl,
            "circularityR": cr,
            "triggerL": tl,
            "triggerR": tr,
            "buttons": {
                "pressed": sorted(self.buttons_seen),
                "missing": missing,
                "count": len(self.buttons_seen),
                "total": len(self.expected_buttons),
                "verdict": "PASS" if not missing else "PENDING",
            },
            "touch": {
                "finger1": self.touch_seen[0],
                "finger2": self.touch_seen[1],
                "verdict": "PASS" if self.touch_seen[0] else "PENDING",
            },
            "polling": {
                "avgHz": avg_hz,
                "drops": self.last_drops,
                "jitterMs": self.last_jitter,
                "verdict": poll_verdict,
            },
        }


class BuyerCheckWizard(DiagnosticSession):
    def __init__(self, family: str = "ds4", duration_sec: int = 60, drift_window_sec: float = 3.0):
        self.duration_sec = max(10, int(duration_sec))
        self.drift_window_sec = float(drift_window_sec)
        self.finished = False
        super().__init__(family=family)

    def feed(self, frame: dict, capture_drift: bool | None = None) -> None:
        if self.finished:
            return
        elapsed = time.monotonic() - self.start_t
        if capture_drift is None:
            capture_drift = elapsed <= self.drift_window_sec
        super().feed(frame, capture_drift=capture_drift)
        if elapsed >= self.duration_sec:
            self.finished = True

    def finalize(self) -> None:
        self.finished = True

    def status(self) -> dict:
        snap = self.snapshot()
        elapsed = snap["elapsedSec"]
        remaining = max(0.0, round(self.duration_sec - elapsed, 1))
        if elapsed <= self.drift_window_sec and not self.finished:
            stage = "drift"
            instruction = f"Hands off both sticks ({round(self.drift_window_sec - elapsed, 1)}s left)"
        elif not self.finished:
            stage = "interactive"
            instruction = "Rotate both sticks full-circle, pull L2/R2 fully, press every button, swipe touchpad"
        else:
            stage = "done"
            instruction = "Check complete"

        checks = [
            snap["identity"]["verdict"],
            snap["drift"]["verdict"],
            snap["circularityL"]["verdict"],
            snap["circularityR"]["verdict"],
            snap["triggerL"]["verdict"],
            snap["triggerR"]["verdict"],
            snap["buttons"]["verdict"],
            snap["touch"]["verdict"],
            snap["polling"]["verdict"],
        ]
        if "FAIL" in checks:
            verdict = "FAIL"
        elif "WARN" in checks:
            verdict = "WARN"
        elif "PENDING" in checks:
            verdict = "INCOMPLETE" if self.finished else "IN_PROGRESS"
        else:
            verdict = "PASS"

        snap.update({
            "durationSec": self.duration_sec,
            "remainingSec": remaining,
            "stage": stage,
            "instruction": instruction,
            "finished": self.finished,
            "verdict": verdict,
        })
        return snap
