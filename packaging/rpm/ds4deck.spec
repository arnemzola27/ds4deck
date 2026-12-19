Name:           ds4deck
Version:        0.4.0
Release:        1%{?dist}
Summary:        Ds4Deck - Sony DualShock 4 & DualSense diagnostics, calibration, and profiles
License:        MIT
URL:            https://example.invalid/ds4deck
BuildArch:      noarch
Requires:       python3, python3-gobject, gtk3, webkit2gtk4.1, udev

%description
Diagnostics, 60s buyer check, read-only calibration backups, software profiles,
and system tray integration for DualShock 4 and DualSense controllers.
Credits to Andrew Zein (Arnem27).

%install
mkdir -p %{buildroot}/opt/ds4deck %{buildroot}%{_bindir} \
         %{buildroot}%{_datadir}/applications %{buildroot}%{_udevrulesdir}
cp -r %{_sourcedir}/ds4deck %{_sourcedir}/frontend %{_sourcedir}/main.py %{buildroot}/opt/ds4deck/
install -m 0644 %{_sourcedir}/udev/60-ds4deck.rules %{buildroot}%{_udevrulesdir}/60-ds4deck.rules
install -m 0644 %{_sourcedir}/packaging/99-ds4deck-uinput.rules %{buildroot}%{_udevrulesdir}/99-ds4deck-uinput.rules
install -m 0644 %{_sourcedir}/packaging/ds4deck.desktop %{buildroot}%{_datadir}/applications/ds4deck.desktop
cat << 'WRAP' > %{buildroot}%{_bindir}/ds4deck
#!/usr/bin/env bash
exec python3 /opt/ds4deck/main.py "$@"
WRAP
chmod 0755 %{buildroot}%{_bindir}/ds4deck

%post
udevadm control --reload-rules >/dev/null 2>&1 || :
udevadm trigger >/dev/null 2>&1 || :

%files
/opt/ds4deck
%{_bindir}/ds4deck
%{_datadir}/applications/ds4deck.desktop
%{_udevrulesdir}/60-ds4deck.rules
%{_udevrulesdir}/99-ds4deck-uinput.rules
