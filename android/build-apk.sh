#!/usr/bin/env bash
#
# Builds a signed, installable DropBeam APK without Gradle.
#
# Toolchain (override with env vars):
#   JAVA_HOME          JDK 17+                      default /tmp/android/jdk
#   ANDROID_SDK_ROOT   SDK with build-tools+platform default /tmp/android/sdk
#
# Output: apk/dropbeam-<version>.apk
#
# The signing key is a self-signed key created on first run and kept in
# android/keystore so later builds can update the app in place. It is a local
# sideload key, not a Play Store key.

set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/.." && pwd)"
sdk="${ANDROID_SDK_ROOT:-/tmp/android/sdk}"
java_home="${JAVA_HOME:-/tmp/android/jdk}"

build_tools="$(ls -d "$sdk"/build-tools/* 2>/dev/null | sort -V | tail -1 || true)"
platform="$(ls -d "$sdk"/platforms/android-* 2>/dev/null | sort -V | tail -1 || true)"
if [ -z "$build_tools" ] || [ -z "$platform" ]; then
  echo "Android SDK not found under $sdk (need build-tools and platforms/android-*)." >&2
  exit 1
fi
export PATH="$java_home/bin:$build_tools:$PATH"

version="$(node -p "require('$root/package.json').version" 2>/dev/null || echo 1.0.0)"
code="$(printf '%s' "$version" | awk -F. '{print $1*10000 + $2*100 + $3}')"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/gen" "$work/dex"

echo "==> 1/6 compiling resources"
aapt2 compile --dir "$here/res" -o "$work/res.zip"

echo "==> 2/6 linking resources"
aapt2 link \
  -o "$work/base.apk" \
  -I "$platform/android.jar" \
  --manifest "$here/AndroidManifest.xml" \
  -R "$work/res.zip" \
  --java "$work/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code "$code" \
  --version-name "$version" \
  --auto-add-overlay

echo "==> 3/6 compiling java"
mapfile -t sources < <(find "$here/src" "$work/gen" -name '*.java')
javac -nowarn -source 8 -target 8 \
  -bootclasspath "$platform/android.jar" \
  -classpath "$platform/android.jar" \
  -d "$work/classes" \
  "${sources[@]}"

echo "==> 4/6 dexing"
find "$work/classes" -name '*.class' > "$work/classes.txt"
d8 --release --min-api 24 --lib "$platform/android.jar" --output "$work/dex" \
  @"$work/classes.txt"

echo "==> 5/6 packaging"
python3 - "$work/base.apk" "$work/dex/classes.dex" "$work/unsigned.apk" <<'PY'
import sys
import zipfile

src, dex, out = sys.argv[1:4]
with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        if item.filename == "classes.dex":
            continue
        zout.writestr(item, zin.read(item.filename))
    zout.write(dex, "classes.dex")
PY
zipalign -f -p 4 "$work/unsigned.apk" "$work/aligned.apk"

echo "==> 6/6 signing"
keystore="$here/keystore/dropbeam.jks"
if [ ! -f "$keystore" ]; then
  mkdir -p "$here/keystore"
  keytool -genkeypair \
    -keystore "$keystore" \
    -storepass dropbeam \
    -keypass dropbeam \
    -alias dropbeam \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10950 \
    -dname "CN=DropBeam, OU=Mobile, O=DropBeam, C=US" >/dev/null
fi

mkdir -p "$root/apk"
out="$root/apk/dropbeam-$version.apk"
apksigner sign \
  --ks "$keystore" \
  --ks-key-alias dropbeam \
  --ks-pass pass:dropbeam \
  --key-pass pass:dropbeam \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --out "$out" "$work/aligned.apk"

apksigner verify --print-certs "$out" | head -4
aapt2 dump badging "$out" | head -3
echo "APK ready: $out ($(du -h "$out" | cut -f1))"
