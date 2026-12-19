import argparse
import sys
from pathlib import Path
import webview

from ds4deck.api import DS4DeckAPI


def _resource_root() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parent


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo", action="store_true", help="Stream Python demo frames when no controller is attached")
    parser.add_argument("--tray", action="store_true", help="Enable system tray applet")
    args = parser.parse_args()

    api = DS4DeckAPI(demo=args.demo)
    index = _resource_root() / "frontend" / "index.html"
    window = webview.create_window(
        title="ds4deck",
        url=str(index),
        js_api=api,
        width=1200,
        height=760,
        min_size=(960, 620),
        background_color="#111417",
    )
    api.attach_window(window)
    window.events.loaded += api.start_stream

    tray = None

    def _shutdown():
        nonlocal tray
        if tray is not None:
            try:
                tray.stop()
            except Exception:
                pass
            tray = None
        api.shutdown()

    window.events.closed += _shutdown

    is_linux = sys.platform.startswith("linux")
    if args.tray and is_linux:
        try:
            from gi.repository import GLib
            from ds4deck.tray import TrayController

            def _init_tray():
                nonlocal tray
                tray = TrayController(
                    api=api,
                    on_show=lambda: GLib.idle_add(window.show),
                    on_quit=lambda: GLib.idle_add(window.destroy),
                )
                return False

            GLib.idle_add(_init_tray)
        except Exception as exc:
            print(f"Tray unavailable ({exc}); continuing without tray.")
    elif args.tray and sys.platform == "win32":
        try:
            from ds4deck.tray import TrayController

            tray = TrayController(
                api=api,
                on_show=window.show,
                on_quit=window.destroy,
            )
        except Exception as exc:
            print(f"Tray unavailable ({exc}); continuing without tray.")

    if is_linux:
        webview.start(gui="gtk", http_server=True, debug=True)
    else:
        webview.start(http_server=True, debug=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
