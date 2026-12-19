# Ds4Deck — Windows Build & Installation Guide
Credits: Andrew Zein (Arnem27)

## What Was Configured for Windows
1. **Cross-Platform Tray (`ds4deck/tray.py`)**: Uses `pystray` + `Pillow` on Windows (`sys.platform == "win32"`) while preserving GTK / AppIndicator3 on Linux.
2. **Frozen Path Resolution (`main.py`)**: Uses `sys._MEIPASS` when packaged via PyInstaller so `frontend/index.html` loads cleanly inside the `.exe`, and wires `--tray` on Windows.
3. **PyInstaller Spec (`packaging/windows/ds4deck.spec`)**: Bundles `frontend/`, `webview`, `pystray`, `PIL`, `hid`, and `ds4deck.hid.device_win`, while excluding Linux-only `gi` and `pyudev`.
4. **Installer & Portable ZIP (`scripts/build_windows.ps1` + `packaging/windows/ds4deck.iss`)**:
   - Portable ZIP: `packaging/dist/windows/ds4deck-0.4.0-win64.zip`
   - Windows Installer: `packaging/dist/windows/ds4deck-0.4.0-win64-setup.exe` (via Inno Setup `iscc`, pre-installed on GitHub Actions `windows-latest`).

## Option A: Build Automatically via GitHub Actions (Recommended from Linux Mint)
1. Commit and push your changes to `main` (or push a tag like `v0.4.0`):
   ```bash
   git add ds4deck/tray.py main.py packaging/windows/ds4deck.spec .github/workflows/windows-build.yml WINDOWS_BUILD.md
   git commit -m "Add Windows tray fallback and finalize Windows installer build"
   git push origin main
   ```
2. Open your repository on **GitHub -> Actions -> Windows Build**.
3. Click the latest workflow run and download the **`ds4deck-windows-x64`** artifact, which contains both:
   - `ds4deck-0.4.0-win64-setup.exe` (standard Windows installer)
   - `ds4deck-0.4.0-win64.zip` (portable no-install folder)

## Option B: Build Directly on a Windows PC
If you copy the source folder onto a Windows 10/11 machine with Python 3.11+ and Inno Setup 6 installed:
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install pywebview pyinstaller hidapi pystray pillow
.\scripts\build_windows.ps1
```
Output files will appear in `packaging\dist\windows\`.

## Windows Runtime Notes
- **WebView2**: Pre-installed on Windows 11 and modern Windows 10 systems (required by `pywebview`).
- **Controller Connection**: DualShock 4 and DualSense controllers work over USB or Bluetooth via `hidapi` (`ds4deck/hid/device_win.py`). Hardware flash writes remain disabled and feature writes remain USB-guarded.
- **System Tray**: Launch `ds4deck.exe --tray` (or create a shortcut with `--tray`) to enable the Windows notification area icon.
