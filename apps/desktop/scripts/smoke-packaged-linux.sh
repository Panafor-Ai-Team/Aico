#!/usr/bin/env bash
# Use the already-built Linux app. Give Electron a disposable profile and a
# private loopback network with only the fixture server reachable.
set -euo pipefail
desktop_root="$(cd "$(dirname "$0")/.." && pwd)"
package_name="$(node -p "require(process.argv[1]).name" "$desktop_root/package.json")"
binary="${1:-$desktop_root/release/linux-unpacked/$package_name}"
[[ -x "$binary" ]] || { echo "Packaged executable missing: $binary" >&2; exit 1; }
script="$desktop_root/scripts/panabot-smoke.mjs"
if unshare -Urn true 2>/dev/null; then
  exec unshare -Urn bash -ec 'ip link set lo up; exec xvfb-run -a node "$1" "$2"' _ "$script" "$binary"
fi
# Some hosted Ubuntu kernels restrict unprivileged user namespaces. Keep the
# private network and drop back to the original user before running Chromium.
exec sudo -n unshare --net bash -ec 'ip link set lo up; exec runuser -u "$1" -- xvfb-run -a "$2" "$3" "$4"' \
  _ "$(id -un)" "$(command -v node)" "$script" "$binary"
