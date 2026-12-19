# Ds4Deck

A lightweight, cross-platform controller diagnostics and management utility for **Sony DualShock 4** and **DualSense** controllers, built with **Python (`pywebview`)** and **Three.js**.

**Credits:** Andrew Zein (`Arnem27`)

---

## Screenshots

![Live Controller Tester](docs/dashboard.png)
![Health and Drift Diagnostics](docs/health-drift.png)

## Features

- **Real-Time 3D & 2D Controller Visualizer**: Interactive Three.js 3D model and SVG telemetry view showing live button states, analog stick axes, triggers, touchpad input, and gyroscope/accelerometer motion data.
- **Diagnostics & Health Metrics**: Live polling rate monitor, input latency/jitter stats, stick circularity/error testing, and controller health checks.
- **Safe Calibration & Profiles**:
  - Read-only controller calibration backups (hardware flash writes are intentionally disabled for safety).
  - Software deadzones, axis offsets, lightbar colors, and rumble testing (USB-only safety guards on feature writes).
  - Save, manage, and switch custom profiles from the UI or system tray.
- **Session History**: Local SQLite logging of controller sessions, battery status, and diagnostics.
- **Cross-Platform System Tray (`--tray`)**:
  - **Linux**: Native GTK / AppIndicator3 tray applet.
  - **Windows**: Native notification area tray icon via `pystray` + `Pillow`.

---

## Supported Controllers

- **Sony DualShock 4** (CUH-ZCT1x / CUH-ZCT2x — USB & Bluetooth)
- **Sony DualSense** (CFI-ZCT1W — USB & Bluetooth)
- **Demo Mode (`--demo`)**: Built-in simulated controller stream for testing without hardware attached.

---

## Installation

### Windows (Windows 10 / 11 x64)
1. Download the latest **`ds4deck-windows-x64`** artifact from the [GitHub Actions](https://github.com) tab (or Releases).
2. Extract the archive and choose either:
   - **Installer**: Run `ds4deck-0.4.0-win64-setup.exe` to install Ds4Deck with Start Menu and optional Desktop shortcuts.
   - **Portable**: Extract `ds4deck-0.4.0-win64.zip` anywhere and launch `ds4deck.exe` (or `ds4deck.exe --tray`).
3. *(Note: On first launch, Windows SmartScreen may prompt for unsigned apps—click **More info → Run anyway**.)*

### Linux (Debian / Ubuntu / Linux Mint)
Install the `.deb` package built via `scripts/build_deb.sh`:
```bash
sudo dpkg -i dist/ds4deck_0.4.0_amd64.deb
```
To allow non-root access to `/dev/hidraw*` devices, install the included udev rules:
```bash
sudo cp udev/60-ds4deck.rules /etc/udev/rules.d/
sudo udevadm control --reload-rules && sudo udevadm trigger
```

---

## Running from Source

### Linux
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install pywebview PyGObject
python main.py          # Standard launch
python main.py --tray   # Launch with system tray icon
python main.py --demo   # Launch with simulated controller data
```

### Windows
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install pywebview hidapi pystray pillow
python main.py
```

---

## Building Packages

- **Windows (`.exe` Installer + Portable `.zip`)**: Run `.\scripts\build_windows.ps1` on Windows (or push to `main` to build automatically via `.github/workflows/windows-build.yml`). See [`WINDOWS_BUILD.md`](WINDOWS_BUILD.md) for full details.
- **Debian / Ubuntu / Mint (`.deb`)**: Run `./scripts/build_deb.sh`.
- **Tarball / RPM / Arch PKGBUILD / Flatpak**: Run `./scripts/build_packages.sh`.

---

## Safety Architecture

- **Hardware Flash Protection**: Writing directly to controller NVS/flash calibration memory is permanently disabled to prevent bricking or corrupting factory stick calibration.
- **USB-Only Feature Guards**: Configuration and output feature reports are restricted to wired USB connections where required by Sony HID specifications.
