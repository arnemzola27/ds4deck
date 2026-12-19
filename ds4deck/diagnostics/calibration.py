import hashlib
import json
import re
import time
from pathlib import Path

DATA_DIR = Path.home() / ".local" / "share" / "ds4deck"
BACKUP_DIR = DATA_DIR / "backups"
SW_CAL_DIR = DATA_DIR / "calibration"

DEFAULT_SW_CAL = {
    "centerOffset": {"lx": 0, "ly": 0, "rx": 0, "ry": 0},
    "innerDeadzone": {"l": 0.04, "r": 0.04},
    "outerDeadzone": {"l": 0.98, "r": 0.98},
}


def _clean_mac(mac: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "_", mac.strip().upper()) or "UNKNOWN"


def backup_hardware_calibration(handle) -> dict:
    # Read-only backup of IMU/sensor calibration feature report; never writes to flash
    if handle.family == "ds4":
        report_id, length = (0x05, 41) if handle.is_bt else (0x02, 37)
    else:
        report_id, length = 0x05, 41

    raw = handle.get_feature(report_id, length)
    if not raw:
        return {"ok": False, "error": f"Failed to read calibration report 0x{report_id:02X}"}

    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y%m%d_%H%M%S", time.gmtime())
    mac_clean = _clean_mac(handle.meta["mac"])
    out_path = BACKUP_DIR / f"{mac_clean}_{ts}.json"
    digest = hashlib.sha256(raw).hexdigest()
    payload = {
        "mac": handle.meta["mac"],
        "name": handle.meta["name"],
        "family": handle.family,
        "transport": handle.meta["transport"],
        "fw": handle.fw,
        "createdUtc": ts,
        "reportId": f"0x{report_id:02X}",
        "length": len(raw),
        "sha256": digest,
        "hex": raw.hex(),
        "note": "Read-only calibration backup. Hardware flash writes are disabled for safety.",
    }
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return {
        "ok": True,
        "path": str(out_path),
        "reportId": payload["reportId"],
        "length": len(raw),
        "sha256": digest,
    }


def list_calibration_backups(mac: str | None = None) -> list[dict]:
    if not BACKUP_DIR.exists():
        return []
    prefix = f"{_clean_mac(mac)}_" if mac else ""
    items = []
    for p in sorted(BACKUP_DIR.glob(f"{prefix}*.json"), reverse=True):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
            items.append({
                "path": str(p),
                "mac": d.get("mac"),
                "createdUtc": d.get("createdUtc"),
                "reportId": d.get("reportId"),
                "length": d.get("length"),
                "sha256": d.get("sha256"),
            })
        except (OSError, json.JSONDecodeError):
            continue
    return items


def _clamp(val, lo, hi, default):
    try:
        return max(lo, min(hi, type(default)(val)))
    except (TypeError, ValueError):
        return default


def load_sw_calibration(mac: str) -> dict:
    p = SW_CAL_DIR / f"{_clean_mac(mac)}.json"
    if not p.exists():
        return json.loads(json.dumps(DEFAULT_SW_CAL))
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return json.loads(json.dumps(DEFAULT_SW_CAL))
    co = data.get("centerOffset") or {}
    id_ = data.get("innerDeadzone") or {}
    od = data.get("outerDeadzone") or {}
    return {
        "centerOffset": {k: _clamp(co.get(k, 0), -30, 30, 0) for k in ("lx", "ly", "rx", "ry")},
        "innerDeadzone": {k: round(_clamp(id_.get(k, 0.04), 0.0, 0.25, 0.04), 3) for k in ("l", "r")},
        "outerDeadzone": {k: round(_clamp(od.get(k, 0.98), 0.75, 1.0, 0.98), 3) for k in ("l", "r")},
    }


def save_sw_calibration(mac: str, cfg: dict | None) -> dict:
    cfg = cfg or {}
    co = cfg.get("centerOffset") or {}
    id_ = cfg.get("innerDeadzone") or {}
    od = cfg.get("outerDeadzone") or {}
    clean = {
        "centerOffset": {k: _clamp(co.get(k, 0), -30, 30, 0) for k in ("lx", "ly", "rx", "ry")},
        "innerDeadzone": {k: round(_clamp(id_.get(k, 0.04), 0.0, 0.25, 0.04), 3) for k in ("l", "r")},
        "outerDeadzone": {k: round(_clamp(od.get(k, 0.98), 0.75, 1.0, 0.98), 3) for k in ("l", "r")},
    }
    SW_CAL_DIR.mkdir(parents=True, exist_ok=True)
    p = SW_CAL_DIR / f"{_clean_mac(mac)}.json"
    p.write_text(json.dumps(clean, indent=2), encoding="utf-8")
    return {"ok": True, "path": str(p), "calibration": clean}
