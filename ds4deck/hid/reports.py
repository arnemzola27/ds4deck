import struct
import zlib
from .constants import DS5_PLAYER_LED_MASKS

# D-pad hat nibble: 0=N, 1=NE, 2=E, 3=SE, 4=S, 5=SW, 6=W, 7=NW, 8+=released
_HAT_MAP = {
    0: (True, False, False, False),
    1: (True, True, False, False),
    2: (False, True, False, False),
    3: (False, True, True, False),
    4: (False, False, True, False),
    5: (False, False, True, True),
    6: (False, False, False, True),
    7: (True, False, False, True),
}


def _decode_touch_point(raw: bytes, idx: int) -> dict:
    # 4-byte Sony capacitive touch block
    if idx + 4 > len(raw):
        return {"active": False, "x": 0, "y": 0}
    active = not bool(raw[idx] & 0x80)
    x = raw[idx + 1] | ((raw[idx + 2] & 0x0F) << 8)
    y = ((raw[idx + 2] >> 4) & 0x0F) | (raw[idx + 3] << 4)
    return {"active": active, "x": x, "y": y}


def _parse_ds4_battery(status: int) -> tuple[int, bool]:
    charging = bool(status & 0x10)
    raw = status & 0x0F
    if charging and raw > 10:
        return 100, True
    pct = min(100, raw * 10 + (0 if charging else 5))
    return pct, charging


def parse_ds4_input(data: bytes) -> dict | None:
    if not data:
        return None
    rid = data[0]
    if rid == 0x01 and len(data) >= 10:
        off = 0
        extended = len(data) >= 43
    elif rid == 0x11 and len(data) >= 45:
        off = 2
        extended = True
    else:
        return None

    lx, ly, rx, ry = data[1 + off], data[2 + off], data[3 + off], data[4 + off]
    b0, b1, b2 = data[5 + off], data[6 + off], data[7 + off]
    du, dr, dd, dl = _HAT_MAP.get(b0 & 0x0F, (False, False, False, False))
    l2, r2 = data[8 + off], data[9 + off]
    seq = (b2 >> 2) & 0x3F

    gyro = {"x": 0, "y": 0, "z": 0}
    battery_pct, charging = 0, False
    touch = [{"active": False, "x": 0, "y": 0}, {"active": False, "x": 0, "y": 0}]

    if extended:
        gx, gy, gz = struct.unpack_from("<hhh", data, 13 + off)
        gyro = {"x": gx, "y": gy, "z": gz}
        battery_pct, charging = _parse_ds4_battery(data[30 + off])
        touch = [
            _decode_touch_point(data, 35 + off),
            _decode_touch_point(data, 39 + off),
        ]

    return {
        "seq": seq,
        "seqMod": 64,
        "sticks": {"lx": lx, "ly": ly, "rx": rx, "ry": ry},
        "triggers": {"l2": l2, "r2": r2},
        "buttons": {
            "du": du, "dr": dr, "dd": dd, "dl": dl,
            "square": bool(b0 & 0x10), "cross": bool(b0 & 0x20),
            "circle": bool(b0 & 0x40), "triangle": bool(b0 & 0x80),
            "l1": bool(b1 & 0x01), "r1": bool(b1 & 0x02),
            "share": bool(b1 & 0x10), "options": bool(b1 & 0x20),
            "l3": bool(b1 & 0x40), "r3": bool(b1 & 0x80),
            "ps": bool(b2 & 0x01), "tpad": bool(b2 & 0x02),
            "mute": False,
        },
        "touch": touch,
        "gyro": gyro,
        "batteryPct": battery_pct,
        "charging": charging,
    }


def parse_ds5_input(data: bytes) -> dict | None:
    if not data:
        return None
    rid = data[0]
    if rid == 0x01 and len(data) >= 54:
        off = 0
    elif rid == 0x31 and len(data) >= 55:
        off = 1
    else:
        return None

    lx, ly, rx, ry = data[1 + off], data[2 + off], data[3 + off], data[4 + off]
    l2, r2 = data[5 + off], data[6 + off]
    seq = data[7 + off]
    b0, b1, b2 = data[8 + off], data[9 + off], data[10 + off]
    du, dr, dd, dl = _HAT_MAP.get(b0 & 0x0F, (False, False, False, False))

    gx, gy, gz = struct.unpack_from("<hhh", data, 16 + off)
    touch = [
        _decode_touch_point(data, 33 + off),
        _decode_touch_point(data, 37 + off),
    ]
    batt_byte = data[53 + off]
    batt_raw = batt_byte & 0x0F
    batt_status = (batt_byte >> 4) & 0x0F
    charging = batt_status in (0x01, 0x02)
    battery_pct = 100 if batt_status == 0x02 else min(100, batt_raw * 10 + 5)

    return {
        "seq": seq,
        "seqMod": 256,
        "sticks": {"lx": lx, "ly": ly, "rx": rx, "ry": ry},
        "triggers": {"l2": l2, "r2": r2},
        "buttons": {
            "du": du, "dr": dr, "dd": dd, "dl": dl,
            "square": bool(b0 & 0x10), "cross": bool(b0 & 0x20),
            "circle": bool(b0 & 0x40), "triangle": bool(b0 & 0x80),
            "l1": bool(b1 & 0x01), "r1": bool(b1 & 0x02),
            "share": bool(b1 & 0x10), "options": bool(b1 & 0x20),
            "l3": bool(b1 & 0x40), "r3": bool(b1 & 0x80),
            "ps": bool(b2 & 0x01), "tpad": bool(b2 & 0x02),
            "mute": bool(b2 & 0x04),
        },
        "touch": touch,
        "gyro": {"x": gx, "y": gy, "z": gz},
        "batteryPct": battery_pct,
        "charging": charging,
    }


def _bt_crc(report: bytearray) -> bytes:
    crc = zlib.crc32(b"\xa2" + bytes(report[:74])) & 0xFFFFFFFF
    struct.pack_into("<I", report, 74, crc)
    return bytes(report)


def build_ds4_output(is_bt: bool, r: int, g: int, b: int, rumble_l: int, rumble_r: int) -> bytes:
    r, g, b = max(0, min(255, int(r))), max(0, min(255, int(g))), max(0, min(255, int(b)))
    rl, rr = max(0, min(255, int(rumble_l))), max(0, min(255, int(rumble_r)))
    if not is_bt:
        buf = bytearray(32)
        buf[0] = 0x05
        buf[1] = 0x07  # rumble | lightbar | blink
        buf[4] = rr
        buf[5] = rl
        buf[6], buf[7], buf[8] = r, g, b
        return bytes(buf)
    buf = bytearray(78)
    buf[0] = 0x11
    buf[1] = 0xC0
    buf[2] = 0x00
    buf[3] = 0x07
    buf[6] = rr
    buf[7] = rl
    buf[8], buf[9], buf[10] = r, g, b
    return _bt_crc(buf)


def _encode_trigger_effect(cfg: dict | None) -> bytes:
    out = bytearray(11)
    if not cfg:
        out[0] = 0x05
        return bytes(out)
    mode = str(cfg.get("mode", "off")).lower()
    start = max(0, min(255, int(round(float(cfg.get("start", 2)) * 255 / 9))))
    strength = max(0, min(255, int(round(float(cfg.get("strength", 6)) * 255 / 8))))
    if mode in ("rigid", "continuous", "resistance"):
        out[0], out[1], out[2] = 0x01, start, strength
    elif mode in ("weapon", "section", "trigger"):
        out[0], out[1], out[2], out[3] = 0x02, start, min(255, start + 90), strength
    elif mode in ("pulse", "vibration"):
        out[0], out[1], out[2], out[3] = 0x06, start, strength, 24
    else:
        out[0] = 0x05
    return bytes(out)


def build_ds5_output(
    is_bt: bool,
    r: int, g: int, b: int,
    rumble_l: int, rumble_r: int,
    player_led: int = 1,
    mute_led: bool = False,
    trigger_l: dict | None = None,
    trigger_r: dict | None = None,
    send_triggers: bool = False,
) -> bytes:
    p = bytearray(47)
    p[0] = 0x03  # compatible vibration
    if send_triggers:
        p[0] |= 0x04 | 0x08  # right | left trigger motor enable
    p[1] = 0x01 | 0x04 | 0x10  # mute LED | lightbar | player LEDs
    p[2] = max(0, min(255, int(rumble_r)))
    p[3] = max(0, min(255, int(rumble_l)))
    p[8] = 0x01 if mute_led else 0x00
    if send_triggers:
        p[10:21] = _encode_trigger_effect(trigger_r)
        p[21:32] = _encode_trigger_effect(trigger_l)
    p[38] = 0x02  # valid_flag2: lightbar setup
    p[41] = 0x02  # lightbar setup: enable
    p[43] = DS5_PLAYER_LED_MASKS.get(int(player_led), 0x04)
    p[44] = max(0, min(255, int(r)))
    p[45] = max(0, min(255, int(g)))
    p[46] = max(0, min(255, int(b)))

    if not is_bt:
        return bytes([0x02]) + bytes(p)
    buf = bytearray(78)
    buf[0] = 0x31
    buf[1] = 0x02
    buf[2:49] = p
    return _bt_crc(buf)


def parse_ds4_fw_report(data: bytes) -> tuple[str, bool]:
    if len(data) < 43 or data[0] != 0xA3:
        return "Unavailable (clone/BT?)", False
    date_s = data[1:17].split(b"\x00", 1)[0].decode("ascii", "ignore").strip()
    time_s = data[17:33].split(b"\x00", 1)[0].decode("ascii", "ignore").strip()
    sw_ver = struct.unpack_from("<I", data, 37)[0]
    if not date_s and sw_ver == 0:
        return "0x0000 (Unverified)", False
    return f"0x{sw_ver:04x} ({date_s} {time_s})".strip(), True


def parse_ds5_fw_report(data: bytes) -> tuple[str, bool]:
    if len(data) < 48 or data[0] != 0x20:
        return "Unavailable", False
    date_s = data[1:12].split(b"\x00", 1)[0].decode("ascii", "ignore").strip()
    time_s = data[12:20].split(b"\x00", 1)[0].decode("ascii", "ignore").strip()
    main_fw = struct.unpack_from("<H", data, 44)[0]
    if not date_s and main_fw == 0:
        return "0x0000 (Unverified)", False
    return f"0x{main_fw:04x} ({date_s} {time_s})".strip(), True
