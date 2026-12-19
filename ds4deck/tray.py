import sys
import threading
import time
from typing import Callable

from .storage.profiles import list_profiles

if sys.platform != "win32":
    import gi

    gi.require_version("Gtk", "3.0")
    from gi.repository import GLib, Gtk

    _APP_INDICATOR = None
    for _mod in ("AyatanaAppIndicator3", "AppIndicator3"):
        try:
            gi.require_version(_mod, "0.1")
            _APP_INDICATOR = __import__(f"gi.repository.{_mod}", fromlist=[_mod])
            break
        except Exception:
            _APP_INDICATOR = None
else:
    GLib = None
    Gtk = None
    _APP_INDICATOR = None


class _LinuxTrayController:
    def __init__(
        self,
        api,
        on_show: Callable[[], None],
        on_quit: Callable[[], None],
    ):
        self.api = api
        self.on_show = on_show
        self.on_quit = on_quit
        self._menu = Gtk.Menu()
        self._status_item = Gtk.MenuItem(label="Ds4Deck: Scanning...")
        self._status_item.set_sensitive(False)
        self._menu.append(self._status_item)
        self._menu.append(Gtk.SeparatorMenuItem())

        show_item = Gtk.MenuItem(label="Show / Focus Window")
        show_item.connect("activate", lambda *_: self.on_show())
        self._menu.append(show_item)

        rescan_item = Gtk.MenuItem(label="Rescan Controllers")
        rescan_item.connect("activate", lambda *_: self._refresh_status())
        self._menu.append(rescan_item)

        prof_item = Gtk.MenuItem(label="Apply Profile")
        prof_menu = Gtk.Menu()
        for prof in list_profiles():
            slug = prof.get("slug", "default")
            mi = Gtk.MenuItem(label=prof.get("name", slug))
            mi.connect("activate", lambda _w, s=slug: self.api.apply_profile(s, None))
            prof_menu.append(mi)
        prof_item.set_submenu(prof_menu)
        self._menu.append(prof_item)

        self._menu.append(Gtk.SeparatorMenuItem())
        credit_item = Gtk.MenuItem(label="Credits: Andrew Zein (Arnem27)")
        credit_item.set_sensitive(False)
        self._menu.append(credit_item)

        quit_item = Gtk.MenuItem(label="Quit Ds4Deck")
        quit_item.connect("activate", lambda *_: self.on_quit())
        self._menu.append(quit_item)
        self._menu.show_all()

        self._indicator = None
        self._status_icon = None
        if _APP_INDICATOR is not None:
            ind_cls = getattr(_APP_INDICATOR, "Indicator")
            cat = getattr(_APP_INDICATOR, "IndicatorCategory").HARDWARE
            self._indicator = ind_cls.new("ds4deck", "input-gaming", cat)
            self._indicator.set_status(getattr(_APP_INDICATOR, "IndicatorStatus").ACTIVE)
            self._indicator.set_menu(self._menu)
        else:
            self._status_icon = Gtk.StatusIcon.new_from_icon_name("input-gaming")
            self._status_icon.set_tooltip_text("Ds4Deck")
            self._status_icon.connect("activate", lambda *_: self.on_show())
            self._status_icon.connect(
                "popup-menu",
                lambda _icon, btn, tm: self._menu.popup(None, None, None, None, btn, tm),
            )

        self._poll_id = GLib.timeout_add_seconds(5, self._refresh_status)
        self._refresh_status()

    def _refresh_status(self) -> bool:
        def _worker():
            ctrls = self.api.list_controllers()
            if ctrls:
                c = ctrls[0]
                chg = " (charging)" if c.get("charging") else ""
                text = f"{c.get('name', 'PS4')} · {c.get('batteryPct', 0)}%{chg}"
            else:
                text = "No controller connected"
            GLib.idle_add(self._apply_label, text)

        threading.Thread(target=_worker, daemon=True).start()
        return True

    def _apply_label(self, text: str) -> bool:
        self._status_item.set_label(text)
        if self._indicator is not None:
            self._indicator.set_label(text, "Ds4Deck")
        elif self._status_icon is not None:
            self._status_icon.set_tooltip_text(text)
        return False

    def stop(self) -> None:
        if self._poll_id:
            GLib.source_remove(self._poll_id)
            self._poll_id = 0
        if self._indicator is not None:
            self._indicator.set_status(getattr(_APP_INDICATOR, "IndicatorStatus").PASSIVE)
        elif self._status_icon is not None:
            self._status_icon.set_visible(False)


class _WindowsTrayController:
    def __init__(
        self,
        api,
        on_show: Callable[[], None],
        on_quit: Callable[[], None],
    ):
        import pystray
        from PIL import Image, ImageDraw

        self.api = api
        self.on_show = on_show
        self.on_quit = on_quit
        self._status_text = "Ds4Deck: Scanning..."
        self._running = True

        # Generate sleek gamepad-inspired tray icon
        image = Image.new("RGBA", (64, 64), (16, 20, 28, 255))
        draw = ImageDraw.Draw(image)
        draw.rounded_rectangle((6, 16, 58, 48), radius=12, fill=(0, 170, 255, 255))
        draw.ellipse((14, 26, 24, 36), fill=(16, 20, 28, 255))
        draw.ellipse((40, 26, 50, 36), fill=(16, 20, 28, 255))

        def _make_profile_action(slug: str):
            return lambda _icon, _item: self.api.apply_profile(slug, None)

        profile_items = [
            pystray.MenuItem(
                prof.get("name", prof.get("slug", "default")),
                _make_profile_action(prof.get("slug", "default")),
            )
            for prof in list_profiles()
        ]

        menu = pystray.Menu(
            pystray.MenuItem(lambda _item: self._status_text, None, enabled=False),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Show / Focus Window", lambda *_: self.on_show(), default=True),
            pystray.MenuItem("Rescan Controllers", lambda *_: self._refresh_once()),
            pystray.MenuItem("Apply Profile", pystray.Menu(*profile_items))
            if profile_items
            else pystray.MenuItem("No Profiles", None, enabled=False),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Credits: Andrew Zein (Arnem27)", None, enabled=False),
            pystray.MenuItem("Quit Ds4Deck", lambda *_: self._handle_quit()),
        )

        self._icon = pystray.Icon("ds4deck", image, "Ds4Deck", menu)
        threading.Thread(target=self._icon.run, daemon=True).start()
        threading.Thread(target=self._poll_loop, daemon=True).start()

    def _refresh_once(self) -> None:
        try:
            ctrls = self.api.list_controllers()
            if ctrls:
                c = ctrls[0]
                chg = " (charging)" if c.get("charging") else ""
                text = f"{c.get('name', 'PS4')} · {c.get('batteryPct', 0)}%{chg}"
            else:
                text = "No controller connected"
            self._status_text = text
            self._icon.title = f"Ds4Deck — {text}"
            self._icon.update_menu()
        except Exception:
            pass

    def _poll_loop(self) -> None:
        while self._running:
            self._refresh_once()
            time.sleep(5)

    def _handle_quit(self) -> None:
        self.stop()
        self.on_quit()

    def stop(self) -> None:
        self._running = False
        try:
            self._icon.stop()
        except Exception:
            pass


if sys.platform == "win32":
    TrayController = _WindowsTrayController
else:
    TrayController = _LinuxTrayController
