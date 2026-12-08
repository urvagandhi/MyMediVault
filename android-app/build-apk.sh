#!/usr/bin/env bash
# MyMediVault - Android Fast Build (Linux/macOS)
# Builds a debug APK as fast as possible using Gradle optimizations.

set -euo pipefail

cd "$(dirname "$0")"

GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m'

MODE="${1:-debug}"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

# --- Preflight checks ---

# Gradle 8.5 (this project's wrapper) supports up to JDK 21. If the active
# Java is newer, prefer an installed JDK 17/21 so the build doesn't fail with
# "Unsupported class file major version ...".
if [ -z "${JAVA_HOME:-}" ] && command -v java &>/dev/null; then
    JAVA_MAJOR=$(java -version 2>&1 | head -1 | sed -E 's/.*version "([0-9]+)(\.[0-9]+.*)?".*/\1/')
    if [ "$JAVA_MAJOR" = "1" ]; then
        JAVA_MAJOR=$(java -version 2>&1 | head -1 | sed -E 's/.*version "1\.([0-9]+).*/\1/')
    fi
    if [ "${JAVA_MAJOR:-0}" -gt 21 ] 2>/dev/null; then
        if command -v /usr/libexec/java_home &>/dev/null; then
            for v in 21 17; do
                if CANDIDATE=$(/usr/libexec/java_home -v "$v" 2>/dev/null); then
                    export JAVA_HOME="$CANDIDATE"
                    export PATH="$JAVA_HOME/bin:$PATH"
                    echo -e "${YELLOW}Active Java ${JAVA_MAJOR} is too new for Gradle 8.5; using JDK ${v} at ${JAVA_HOME}.${NC}"
                    break
                fi
            done
        fi
    fi
fi

if ! command -v java &>/dev/null; then
    echo -e "${RED}Error: Java not found. Install JDK 17 or 21.${NC}"
    exit 1
fi

JAVA_VER=$(java -version 2>&1 | head -1)
echo "Java: $JAVA_VER"

if [ -z "${ANDROID_HOME:-}" ] && [ -z "${ANDROID_SDK_ROOT:-}" ]; then
    # Try common locations
    for candidate in "$HOME/Library/Android/sdk" "$HOME/Android/Sdk" "/usr/local/lib/android/sdk"; do
        if [ -d "$candidate" ]; then
            export ANDROID_HOME="$candidate"
            break
        fi
    done
fi

# local.properties sdk.dir overrides ANDROID_HOME for Gradle. Fix stale
# machine-specific paths (e.g. Linux path committed in repo) when we know a
# valid SDK location on this machine.
if [ -f local.properties ]; then
    EXISTING_SDK=$(grep '^sdk.dir=' local.properties | head -1 | cut -d= -f2- || true)
    if [ -n "${EXISTING_SDK:-}" ] && [ ! -d "$EXISTING_SDK" ]; then
        if [ -n "${ANDROID_HOME:-}" ] && [ -d "${ANDROID_HOME:-}" ]; then
            echo -e "${YELLOW}local.properties sdk.dir is missing ($EXISTING_SDK); using ANDROID_HOME=$ANDROID_HOME${NC}"
            tmp=$(mktemp)
            sed "s|^sdk.dir=.*|sdk.dir=${ANDROID_HOME}|" local.properties > "$tmp" && mv "$tmp" local.properties
        else
            echo -e "${YELLOW}Warning: local.properties sdk.dir points to a missing path: $EXISTING_SDK${NC}"
            echo -e "${YELLOW}Install Android SDK and set ANDROID_HOME, or update android-app/local.properties.${NC}"
        fi
    fi
fi

if [ -z "${ANDROID_HOME:-}" ] && [ -z "${ANDROID_SDK_ROOT:-}" ]; then
    echo -e "${YELLOW}Warning: ANDROID_HOME not set. Gradle may fail if SDK is not found.${NC}"
fi

echo "ANDROID_HOME: ${ANDROID_HOME:-not set}"

# --- Ensure gradlew is executable ---
chmod +x gradlew

# --- Build ---

GRADLE_OPTS=(
    --parallel
    --build-cache
    --configure-on-demand
    -Dorg.gradle.daemon=true
    -Dorg.gradle.caching=true
)

case "$MODE" in
    debug)
        echo ""
        echo "-- Fast debug build --"
        ./gradlew assembleDebug "${GRADLE_OPTS[@]}"
        SRC_PATH="app/build/outputs/apk/debug/app-debug.apk"
        APK_PATH="app/build/outputs/apk/debug/MyMediVault_${TIMESTAMP}.apk"
        ;;
    release)
        echo ""
        echo "-- Release build --"
        ./gradlew assembleRelease "${GRADLE_OPTS[@]}"
        SRC_PATH="app/build/outputs/apk/release/app-release.apk"
        APK_PATH="app/build/outputs/apk/release/MyMediVault_${TIMESTAMP}.apk"
        ;;
    clean)
        echo ""
        echo "-- Clean + debug build --"
        ./gradlew clean assembleDebug "${GRADLE_OPTS[@]}"
        SRC_PATH="app/build/outputs/apk/debug/app-debug.apk"
        APK_PATH="app/build/outputs/apk/debug/MyMediVault_${TIMESTAMP}.apk"
        ;;
    bundle)
        echo ""
        echo "-- App bundle (AAB) build --"
        ./gradlew bundleRelease "${GRADLE_OPTS[@]}"
        SRC_PATH="app/build/outputs/bundle/release/app-release.aab"
        APK_PATH="app/build/outputs/bundle/release/MyMediVault_${TIMESTAMP}.aab"
        ;;
    *)
        echo "Usage: ./build-apk.sh [debug|release|clean|bundle]"
        echo ""
        echo "  debug    Fast debug APK (default)"
        echo "  release  Minified release APK"
        echo "  clean    Clean then debug build"
        echo "  bundle   Release AAB for Play Store"
        exit 1
        ;;
esac

echo ""
if [ -f "$SRC_PATH" ]; then
    mv "$SRC_PATH" "$APK_PATH"
fi
if [ -f "$APK_PATH" ]; then
    SIZE=$(du -h "$APK_PATH" | cut -f1)
    echo -e "${GREEN}BUILD SUCCESSFUL${NC}"
    echo "Output: $APK_PATH ($SIZE)"

    # Offer to install on connected device
    if command -v adb &>/dev/null && [ "$MODE" = "debug" ]; then
        DEVICES=$(adb devices 2>/dev/null | grep -c 'device$' || true)
        if [ "$DEVICES" -gt 0 ]; then
            echo ""
            echo -e "${GREEN}Device detected.${NC} Installing..."
            adb install -r "$APK_PATH"
            echo -e "${GREEN}Installed on device.${NC}"
        fi
    fi
else
    echo -e "${RED}BUILD FAILED - APK not found at $APK_PATH${NC}"
    exit 1
fi
