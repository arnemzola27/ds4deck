import json
import re
from datetime import datetime, timezone
from pathlib import Path

PROFILES_DIR = Path.home() / ".local" / "share" / "ds4deck" / "profiles"

DEFAULT_PROFILE = {
    "name": "Default",
    "description": "Balanced stock profile for DS4 / DualSense",
    "lightbar": {"r": 0, "g": 168, "b": 255, "mode": "solid", "brightness": 100},
    "calibration": {
        "centerOffset": {"lx": 0, "ly": 0, "rx": 0, "ry": 0},
        "innerDeadzone": {"l": 0.04, "r": 0.04},
        "outerDeadzone": {"l": 0.98, "r": 0.98},
    },
    "remap": {
        "cross": "cross",
        "circle": "circle",
        "square": "square",
        "triangle": "triangle",
        "l1": "l1",
        "r1": "r1",
        "l2": "l2",
        "r2": "r2",
    },
    "updatedUtc": "",
}


def _slug(name: str) -> str:
    s = re.sub(r"[^A-Za-z0-9_-]+", "_", (name or "default").strip()).strip("_").lower()
    return s or "default"


def list_profiles() -> list[dict]:
    PROFILES_DIR.mkdir(parents=True, exist_ok=True)
    items = []
    for p in sorted(PROFILES_DIR.glob("*.json")):
        try:
            data = json.loads(p.read_text(encoding="utf-8"))
            data["slug"] = p.stem
            items.append(data)
        except (OSError, json.JSONDecodeError):
            continue
    if not items:
        save_profile("Default", DEFAULT_PROFILE)
        return list_profiles()
    return items


def save_profile(name: str, cfg: dict | None = None) -> dict:
    PROFILES_DIR.mkdir(parents=True, exist_ok=True)
    cfg = cfg or {}
    slug = _slug(name)
    merged = {
        "name": (name or cfg.get("name") or "Default").strip(),
        "slug": slug,
        "description": str(cfg.get("description", "")).strip(),
        "lightbar": {**DEFAULT_PROFILE["lightbar"], **(cfg.get("lightbar") or {})},
        "calibration": {
            "centerOffset": {
                **DEFAULT_PROFILE["calibration"]["centerOffset"],
                **((cfg.get("calibration") or {}).get("centerOffset") or {}),
            },
            "innerDeadzone": {
                **DEFAULT_PROFILE["calibration"]["innerDeadzone"],
                **((cfg.get("calibration") or {}).get("innerDeadzone") or {}),
            },
            "outerDeadzone": {
                **DEFAULT_PROFILE["calibration"]["outerDeadzone"],
                **((cfg.get("calibration") or {}).get("outerDeadzone") or {}),
            },
        },
        "remap": {**DEFAULT_PROFILE["remap"], **(cfg.get("remap") or {})},
        "updatedUtc": datetime.now(timezone.utc).isoformat(),
    }
    path = PROFILES_DIR / f"{slug}.json"
    path.write_text(json.dumps(merged, indent=2), encoding="utf-8")
    return {"ok": True, "path": str(path), "profile": merged}


def delete_profile(slug: str) -> dict:
    p = PROFILES_DIR / f"{_slug(slug)}.json"
    if not p.exists():
        return {"ok": False, "error": "Profile not found"}
    if p.stem == "default":
        return {"ok": False, "error": "Cannot delete Default profile"}
    p.unlink()
    return {"ok": True, "deleted": p.stem}
