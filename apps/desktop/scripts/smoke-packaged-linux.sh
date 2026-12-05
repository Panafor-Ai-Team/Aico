#!/usr/bin/env bash
# Use the already-built Linux app. Give Electron a disposable profile and a
# private loopback network with only the fixture server reachable.
set -euo pipefail
if [[ "${1:-}" == "--x11" ]]; then
  shift
  unset WAYLAND_DISPLAY
  export XDG_SESSION_TYPE=x11 GDK_BACKEND=x11
  if [[ "${PANABOT_FILE_CASE:-}" == "computer" ]]; then
    openbox --sm-disable &
    window_manager=$!
    trap 'kill "$window_manager" 2>/dev/null || true' EXIT
    for ((attempt = 0; attempt < 50; attempt++)); do
      if xprop -root _NET_SUPPORTING_WM_CHECK | rg -q 'window id # 0x[1-9a-fA-F]'; then
        break
      fi
      sleep 0.1
    done
    "$@"
    exit
  fi
  exec "$@"
fi
desktop_root="$(cd "$(dirname "$0")/.." && pwd)"
wrapper="$desktop_root/scripts/smoke-packaged-linux.sh"
binary="${1:-}"
if [[ -z "$binary" ]]; then
  package_name="$(node -p "require(process.argv[1]).name" "$desktop_root/package.json")"
  binary="$desktop_root/release/linux-unpacked/$package_name"
fi
[[ -x "$binary" ]] || { echo "Packaged executable missing: $binary" >&2; exit 1; }
script="$desktop_root/scripts/panabot-smoke.mjs"
smoke_user="$(id -un)"
if [[ "$(id -u)" == 0 ]]; then smoke_user=nobody; fi
if unshare -Urn true 2>/dev/null; then
  # Bring up loopback with namespace capabilities, then restore the calling
  # user's IDs in a child namespace. Chromium can run its normal sandbox there.
  exec unshare -Urn bash -ec '
    ip link set lo up
    exec unshare --user --map-user="$1" --map-group="$2" xvfb-run -a bash "$3" --x11 "$4" "$5" "$6"
  ' _ "$(id -u "$smoke_user")" "$(id -g "$smoke_user")" "$wrapper" "$(command -v node)" "$script" "$binary"
fi
# Ubuntu can require a privileged network namespace. Retain the fixture settings
# across sudo and return to the original user before starting the app.
exec sudo -n --preserve-env=DEBUG,PANABOT_EVIDENCE_DIR,PANABOT_FILE_CASE,PANABOT_MOTION_EVIDENCE,PANABOT_SMOKE_SCENARIO,PANABOT_VOICE_FIXTURE \
  unshare --net bash -ec 'ip link set lo up; exec runuser -u "$1" -- xvfb-run -a bash "$2" --x11 "$3" "$4" "$5"' \
  _ "$smoke_user" "$wrapper" "$(command -v node)" "$script" "$binary"
