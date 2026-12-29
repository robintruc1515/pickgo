#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Auto-detect JDK 17 (prefer ~/.bubblewrap/jdk)
if [[ -z "${JAVA_HOME:-}" ]] && [[ -d "$HOME/.bubblewrap/jdk" ]]; then
  FOUND_JDK="$(find "$HOME/.bubblewrap/jdk" -maxdepth 4 -type d -name Home 2>/dev/null | head -n 1 || true)"
  if [[ -n "$FOUND_JDK" ]]; then
    export JAVA_HOME="$FOUND_JDK"
  fi
fi

if [[ -z "${JAVA_HOME:-}" ]]; then
  echo "ERROR: JAVA_HOME is not set and no JDK found in ~/.bubblewrap/jdk" >&2
  exit 1
fi
export PATH="$JAVA_HOME/bin:$PATH"

# Auto-detect Android SDK
if [[ -z "${ANDROID_HOME:-}" ]]; then
  if [[ -d "$HOME/.bubblewrap/android_sdk" ]]; then
    export ANDROID_HOME="$HOME/.bubblewrap/android_sdk"
  elif [[ -d "$HOME/Library/Android/sdk" ]]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
  elif [[ -d "$HOME/Android/Sdk" ]]; then
    export ANDROID_HOME="$HOME/Android/Sdk"
  fi
fi
export ANDROID_SDK_ROOT="${ANDROID_HOME:-}"

if [[ -z "${ANDROID_HOME:-}" ]] || [[ ! -d "$ANDROID_HOME" ]]; then
  echo "ERROR: ANDROID_HOME not found. Install Android SDK 36 first." >&2
  exit 1
fi

export PICKGO_KEYSTORE_PATH="${PICKGO_KEYSTORE_PATH:-./android.keystore}"
export PICKGO_KEYSTORE_ALIAS="${PICKGO_KEYSTORE_ALIAS:-android}"

# Load password from env, or local gitignored backup file, or prompt
if [[ -z "${PICKGO_KEYSTORE_PASSWORD:-}" ]] && [[ -f "$SCRIPT_DIR/KEYSTORE_BACKUP_DO_NOT_COMMIT.txt" ]]; then
  PICKGO_KEYSTORE_PASSWORD="$(grep -E '^STORE_PASSWORD=' "$SCRIPT_DIR/KEYSTORE_BACKUP_DO_NOT_COMMIT.txt" | head -n 1 | cut -d'=' -f2- || true)"
  export PICKGO_KEYSTORE_PASSWORD
fi

if [[ -z "${PICKGO_KEYSTORE_PASSWORD:-}" ]]; then
  read -r -s -p "Enter keystore password for $PICKGO_KEYSTORE_PATH: " PICKGO_KEYSTORE_PASSWORD
  echo ""
  export PICKGO_KEYSTORE_PASSWORD
fi

export PICKGO_KEY_PASSWORD="${PICKGO_KEY_PASSWORD:-$PICKGO_KEYSTORE_PASSWORD}"

if [[ ! -f "$PICKGO_KEYSTORE_PATH" ]]; then
  echo "ERROR: Keystore not found at $PICKGO_KEYSTORE_PATH" >&2
  exit 1
fi

chmod +x "$SCRIPT_DIR/gradlew"
"$SCRIPT_DIR/gradlew" --no-daemon bundleRelease

OUT_AAB="$SCRIPT_DIR/app/build/outputs/bundle/release/app-release.aab"
FINAL_AAB="$SCRIPT_DIR/app-release-bundle.aab"
if [[ ! -f "$OUT_AAB" ]]; then
  echo "ERROR: Expected bundle not found at $OUT_AAB" >&2
  exit 1
fi

cp -f "$OUT_AAB" "$FINAL_AAB"
echo "=== Build succeeded ==="
ls -lh "$FINAL_AAB"
"$JAVA_HOME/bin/jarsigner" -verify "$FINAL_AAB"
echo "=== Upload Key SHA-256 ==="
"$JAVA_HOME/bin/keytool" -list -v -keystore "$PICKGO_KEYSTORE_PATH" -alias "$PICKGO_KEYSTORE_ALIAS" -storepass "$PICKGO_KEYSTORE_PASSWORD" | grep -E "SHA256:"
