#!/bin/sh
# Build the macOS app with tinyjs, then recover from the codesign failure that
# macOS reports when the bundle carries Finder metadata ("resource fork, Finder
# information, or similar detritus not allowed").
#
# The project lives in an iCloud-synced Desktop folder here, so files created
# during the build can immediately get `com.apple.FinderInfo` and
# `com.apple.fileprovider.fpfs#P` attributes back. Clearing them and retrying
# a few times reliably gets the ad-hoc signature applied.
set -u

APP="dist/Remeda Playground.app"

if tinyjs build; then
  exit 0
fi

if [ ! -d "$APP" ] || [ ! -x "$APP/Contents/MacOS/remedajs-playground" ]; then
  exit 1
fi

echo "==> clearing extended attributes and re-signing"
signed=0
for _attempt in 1 2 3 4 5; do
  xattr -cr "$APP"
  xattr -d com.apple.FinderInfo "$APP" 2>/dev/null || true
  xattr -d "com.apple.fileprovider.fpfs#P" "$APP" 2>/dev/null || true
  if codesign --force --deep --sign - "$APP"; then
    signed=1
    break
  fi
  sleep 0.3
done

if [ "$signed" -ne 1 ]; then
  echo "codesign failed after 5 attempts" >&2
  exit 1
fi

codesign --verify --strict --deep "$APP"
