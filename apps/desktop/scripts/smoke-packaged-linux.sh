#!/usr/bin/env bash
# Use the already-built Linux app. Give Electron a disposable profile and a
# private loopback network with only the fixture server reachable.
set -euo pipefail
desktop_root="$(cd "$(dirname "$0")/.." && pwd)"
package_name="$(node -p "require(process.argv[1]).name" "$desktop_root/package.json")"
binary="${1:-$desktop_root/release/linux-unpacked/$package_name}"
[[ -x "$binary" ]] || { echo "Packaged executable missing: $binary" >&2; exit 1; }
script="$desktop_root/scripts/panabot-smoke.mjs"
smoke_user="$(id -un)"
if [[ "$(id -u)" == 0 ]]; then smoke_user=nobody; fi
if unshare -Urn true 2>/dev/null; then
  # Bring up loopback with namespace capabilities, then restore the calling
  # user's IDs in a child namespace. Chromium can run its normal sandbox there.
  exec unshare -Urn bash -ec '
    ip link set lo up
    exec unshare --user --map-user="$1" --map-group="$2" xvfb-run -a node "$3" "$4"
  ' _ "$(id -u "$smoke_user")" "$(id -g "$smoke_user")" "$script" "$binary"
fi
# Some hosted Ubuntu kernels restrict unprivileged user namespaces. Keep the
# private network and drop back to the original user before running Chromium.
exec sudo -n unshare --net bash -ec 'ip link set lo up; exec runuser -u "$1" -- xvfb-run -a "$2" "$3" "$4"' \
  _ "$smoke_user" "$(command -v node)" "$script" "$binary"
