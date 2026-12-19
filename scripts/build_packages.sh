#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/packaging/dist"
mkdir -p "${OUT_DIR}"

echo "[1/4] Building .deb..."
"${ROOT_DIR}/scripts/build_deb.sh"
find "${ROOT_DIR}/packaging/build" -maxdepth 1 -name '*.deb' -exec cp -f {} "${OUT_DIR}/" \;

if command -v rpmbuild >/dev/null 2>&1; then
  echo "[2/4] Building .rpm..."
  mkdir -p "${ROOT_DIR}/packaging/rpmbuild"/{BUILD,RPMS,SOURCES,SPECS,SRPMS}
  rpmbuild --define "_topdir ${ROOT_DIR}/packaging/rpmbuild" \
           --define "_sourcedir ${ROOT_DIR}" \
           -bb "${ROOT_DIR}/packaging/rpm/ds4deck.spec"
  find "${ROOT_DIR}/packaging/rpmbuild/RPMS" -name '*.rpm' -exec cp -f {} "${OUT_DIR}/" \;
else
  echo "[2/4] Skipping .rpm (rpmbuild not installed)"
fi

if command -v flatpak-builder >/dev/null 2>&1; then
  echo "[3/4] Building Flatpak repo..."
  flatpak-builder --force-clean --repo="${OUT_DIR}/repo" \
    "${ROOT_DIR}/packaging/build/flatpak-build" \
    "${ROOT_DIR}/packaging/flatpak/org.arnem27.ds4deck.yml"
else
  echo "[3/4] Skipping Flatpak (flatpak-builder not installed)"
fi

echo "[4/4] Creating portable tarball (AppImage base)..."
TAR_PATH="${OUT_DIR}/ds4deck-0.4.0-linux-any.tar.gz"
tar --exclude="packaging/build" --exclude="packaging/rpmbuild" --exclude="packaging/dist" -czf "${TAR_PATH}" -C "${ROOT_DIR}" ds4deck frontend main.py udev packaging scripts/build_deb.sh
echo "Artifacts in ${OUT_DIR}:"
ls -la "${OUT_DIR}"
