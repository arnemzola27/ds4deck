#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PKG_NAME="ds4deck"
VERSION="0.4.0"
ARCH="amd64"
STAGE="${ROOT_DIR}/packaging/build/${PKG_NAME}_${VERSION}_${ARCH}"

rm -rf "${STAGE}"
mkdir -p "${STAGE}/DEBIAN" \
         "${STAGE}/opt/ds4deck" \
         "${STAGE}/usr/bin" \
         "${STAGE}/usr/share/applications" \
         "${STAGE}/etc/udev/rules.d"

cp -r "${ROOT_DIR}/ds4deck" "${ROOT_DIR}/frontend" "${ROOT_DIR}/main.py" "${STAGE}/opt/ds4deck/"
if [ -d "${ROOT_DIR}/.venv" ]; then
  cp -a "${ROOT_DIR}/.venv" "${STAGE}/opt/ds4deck/.venv"
fi

cp "${ROOT_DIR}/udev/60-ds4deck.rules" "${STAGE}/etc/udev/rules.d/60-ds4deck.rules"
cp "${ROOT_DIR}/packaging/99-ds4deck-uinput.rules" "${STAGE}/etc/udev/rules.d/99-ds4deck-uinput.rules"
cp "${ROOT_DIR}/packaging/ds4deck.desktop" "${STAGE}/usr/share/applications/ds4deck.desktop"

cat << 'WRAP' > "${STAGE}/usr/bin/ds4deck"
#!/usr/bin/env bash
PY="/opt/ds4deck/.venv/bin/python"
[ -x "$PY" ] || PY="python3"
exec "$PY" /opt/ds4deck/main.py "$@"
WRAP
chmod 0755 "${STAGE}/usr/bin/ds4deck"

cat << CTRL > "${STAGE}/DEBIAN/control"
Package: ${PKG_NAME}
Version: ${VERSION}
Section: utils
Priority: optional
Architecture: ${ARCH}
Maintainer: Andrew Zein (Arnem27) <noreply@example.invalid>
Depends: python3, python3-gi, gir1.2-gtk-3.0, gir1.2-webkit2-4.1, udev
Description: Ds4Deck - Linux utility for DualShock 4 and DualSense diagnostics
 Includes live HID telemetry, 60s buyer check, read-only calibration backups,
 software profiles, and system tray integration. Credits to Andrew Zein (Arnem27).
CTRL

cat << 'POSTINST' > "${STAGE}/DEBIAN/postinst"
#!/usr/bin/env bash
set -e
if command -v udevadm >/dev/null 2>&1; then
  udevadm control --reload-rules || true
  udevadm trigger || true
fi
POSTINST
chmod 0755 "${STAGE}/DEBIAN/postinst"

dpkg-deb --build --root-owner-group "${STAGE}"
echo "Built: ${STAGE}.deb"
