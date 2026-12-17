#!/usr/bin/env bash
# Build the APK for this project from source, with nothing but a JDK and the
# Android SDK build-tools. No Gradle, no third-party libraries, no prebuilt
# binaries: every byte in the APK comes from this repository.
#
#   ANDROID_JAR    path to android.jar (platforms/android-34/android.jar)
#   BUILD_TOOLS    path to the build-tools directory (34.x)
#   FORGE_KEYSTORE / FORGE_KEYSTORE_PASSWORD / FORGE_KEY_ALIAS  release key
#   VERSION_CODE   integer, must increase between builds (default 1)
#   VERSION_NAME   display version (default 1.0)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(dirname "$HERE")"
WORK="$HERE/build"
# The SDK is found the same way everywhere: CI exports it, F-Droid's build server
# keeps it in ANDROID_HOME, and a person's own machine usually has it there too.
# Nothing is downloaded, so this builds the same with or without a network.
: "${ANDROID_HOME:=${ANDROID_SDK_ROOT:-/opt/android-sdk}}"
if [ -z "${BUILD_TOOLS:-}" ]; then
    BUILD_TOOLS="$(ls -d "$ANDROID_HOME"/build-tools/*/ 2>/dev/null | sort -V | tail -1)"
    BUILD_TOOLS="${BUILD_TOOLS%/}"
fi
if [ -z "${ANDROID_JAR:-}" ]; then
    ANDROID_JAR="$(ls "$ANDROID_HOME"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1)"
fi
if [ ! -x "${BUILD_TOOLS:-/nonexistent}/aapt2" ] || [ ! -f "${ANDROID_JAR:-/nonexistent}" ]; then
    echo "Android SDK not found: set ANDROID_HOME, or BUILD_TOOLS and ANDROID_JAR" >&2
    exit 1
fi
: "${VERSION_CODE:=1}"
: "${VERSION_NAME:=1.0}"

APP="$(grep -o 'APK_NAME="[^"]*"' "$HERE/app.properties" | cut -d'"' -f2)"
SLUG="$(grep -o 'SLUG="[^"]*"' "$HERE/app.properties" | cut -d'"' -f2)"
echo "== $APP ($SLUG) versionCode $VERSION_CODE"

rm -rf "$WORK"
mkdir -p "$WORK/assets/www" "$WORK/gen" "$WORK/classes" "$WORK/dex"

echo "== packing the project's own files"
python3 "$HERE/pack_assets.py" "$ROOT" "$WORK/assets/www"

echo "== resources"
"$BUILD_TOOLS/aapt2" compile --dir "$HERE/app/src/main/res" -o "$WORK/res.zip"

echo "== link"
"$BUILD_TOOLS/aapt2" link \
    -o "$WORK/base.apk" \
    -I "$ANDROID_JAR" \
    --manifest "$HERE/app/src/main/AndroidManifest.xml" \
    -R "$WORK/res.zip" \
    -A "$WORK/assets" \
    --java "$WORK/gen" \
    --min-sdk-version 24 \
    --target-sdk-version 34 \
    --version-code "$VERSION_CODE" \
    --version-name "$VERSION_NAME" \
    --auto-add-overlay

echo "== compile"
javac --release 11 -nowarn -classpath "$ANDROID_JAR" -d "$WORK/classes" \
    $(find "$WORK/gen" "$HERE/app/src/main/java" -name '*.java')

echo "== dex"
"$BUILD_TOOLS/d8" --release --lib "$ANDROID_JAR" --min-api 24 --output "$WORK/dex" \
    $(find "$WORK/classes" -name '*.class')

echo "== package"
python3 - "$WORK/base.apk" "$WORK/dex/classes.dex" <<'PY'
import shutil, sys, zipfile
apk, dex = sys.argv[1], sys.argv[2]
tmp = apk + ".tmp"
with zipfile.ZipFile(apk) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        zout.writestr(item, zin.read(item.filename))
    zout.write(dex, "classes.dex")
shutil.move(tmp, apk)
PY

"$BUILD_TOOLS/zipalign" -f -p 4 "$WORK/base.apk" "$WORK/aligned.apk"

if [ -n "${FORGE_KEYSTORE:-}" ]; then
    echo "== sign with the family release key"
    "$BUILD_TOOLS/apksigner" sign \
        --ks "$FORGE_KEYSTORE" \
        --ks-pass "env:FORGE_KEYSTORE_PASSWORD" \
        --ks-key-alias "${FORGE_KEY_ALIAS:-forgefamily}" \
        --key-pass "env:FORGE_KEYSTORE_PASSWORD" \
        --v1-signing-enabled false \
        --v2-signing-enabled true \
        --v3-signing-enabled true \
        --min-sdk-version 24 \
        --out "$WORK/$APP.apk" \
        "$WORK/aligned.apk"
else
    echo "!! no FORGE_KEYSTORE: writing an unsigned APK, not for release" >&2
    cp "$WORK/aligned.apk" "$WORK/$APP.apk"
fi

echo "== result"
ls -l "$WORK/$APP.apk"
sha256sum "$WORK/$APP.apk" | cut -d' ' -f1 | tee "$WORK/apk.sha256"
