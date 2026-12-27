#!/usr/bin/env bash
# Siapkan project iOS buat dibuild lokal di Xcode, sekali jalan.
#
# Bedanya sama build-apk.sh: Android bisa sampai jadi file APK lewat Gradle di
# terminal, iOS nggak. Penandatanganan pakai Apple ID gratis cuma bisa lewat
# Xcode -- nggak ada profil provisioning yang bisa dipanggil dari CLI. Jadi
# script ini ngerjain semua yang bisa diotomasi, lalu bukain Xcode-nya.
#
# Yang diurus:
#   1. versi + buildNumber dinaikin, dicerminkan ke version.js web & mobile
#   2. `expo prebuild --clean` -- folder ios/ digenerate ulang dari app.json
#   3. `pod install` -- tanpa ini nggak ada file .xcworkspace, dan buka
#      .xcodeproj langsung bakal gagal link
#   4. Xcode dibuka di workspace yang bener

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MOBILE="$REPO/mobile"

# --- 0. cek prasyarat -------------------------------------------------------
DEV_DIR="$(xcode-select -p 2>/dev/null || true)"
case "$DEV_DIR" in
  *Xcode.app*) ;;
  *)
    echo "xcode-select masih nunjuk ke '$DEV_DIR'." >&2
    echo "Jalanin dulu:" >&2
    echo "  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer" >&2
    exit 1
    ;;
esac

command -v pod >/dev/null || { echo "CocoaPods belum ada. Jalanin: brew install cocoapods" >&2; exit 1; }

# --- 1. naikkan versi -------------------------------------------------------
python3 - "$MOBILE" <<'PY'
import collections, json, re, sys, datetime, pathlib

mobile = pathlib.Path(sys.argv[1])
cfg_path = mobile / "app.json"
cfg = json.loads(cfg_path.read_text(), object_pairs_hook=collections.OrderedDict)
expo = cfg["expo"]

major, minor, patch = (list(map(int, expo["version"].split("."))) + [0, 0, 0])[:3]
version = f"{major}.{minor}.{patch + 1}"
build = str(int(expo.get("ios", {}).get("buildNumber", "0")) + 1)
today = datetime.date.today().isoformat()

expo["version"] = version
expo.setdefault("ios", collections.OrderedDict())["buildNumber"] = build
cfg_path.write_text(json.dumps(cfg, indent=2) + "\n")

for rel in ("src/constants/version.js", "../src/constants/version.js"):
    p = mobile / rel
    s = p.read_text()
    s = re.sub(r'(APP_VERSION = ")[^"]*(")', rf'\g<1>{version}\g<2>', s)
    s = re.sub(r'(BUILD_DATE = ")[^"]*(")', rf'\g<1>{today}\g<2>', s)
    p.write_text(s)
PY

read -r VERSION BUILD < <(
  python3 -c "import json;c=json.load(open('$MOBILE/app.json'))['expo'];print(c['version'],c['ios']['buildNumber'])"
)
echo "==> siapin v$VERSION (build $BUILD)"

# --- 2. prebuild ------------------------------------------------------------
cd "$MOBILE"
# Lihat catatan yang sama di build-apk.sh: prebuild nulis ulang package.json,
# dan mengembalikannya lewat git ikut ngebuang perubahan dependensi yang belum
# di-commit.
cp "$MOBILE/package.json" "$MOBILE/.package.json.bak"
npx expo prebuild --platform ios --clean --no-install
mv "$MOBILE/.package.json.bak" "$MOBILE/package.json"

# --- 3. pod install ---------------------------------------------------------
cd "$MOBILE/ios"
pod install

WORKSPACE="$MOBILE/ios/ryanilhamsept.xcworkspace"
[ -d "$WORKSPACE" ] || { echo "Workspace nggak kebentuk: $WORKSPACE" >&2; exit 1; }

# --- 4. buka Xcode ----------------------------------------------------------
open "$WORKSPACE"

cat <<INFO

Workspace: $WORKSPACE
Versi    : v$VERSION (build $BUILD)

Sisanya di Xcode, sekali doang buat pertama kali:
  1. Xcode > Settings > Accounts > + > Apple ID, masuk pakai Apple ID gratis
  2. Pilih target "ryanilhamsept" > Signing & Capabilities
     - centang "Automatically manage signing"
     - Team = nama lo (Personal Team)
  3. Colok iPhone, pilih di dropdown device sebelah tombol Run
  4. Tekan Run

Di iPhone: Settings > General > VPN & Device Management > percayai developernya.

Catatan: Apple ID gratis bikin app mati tiap 7 HARI. Kalau mati tinggal
tekan Run lagi dari Xcode -- nggak perlu uninstall, data tetap aman.
INFO
