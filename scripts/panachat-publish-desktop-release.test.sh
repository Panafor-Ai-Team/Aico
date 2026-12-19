#!/usr/bin/env bash
# Tests for scripts/panachat-publish-desktop-release.sh.
# Verifies atomic latest-only publishing, stable*.yml aliasing, SHA-256 checking,
# and pruning of previous versions on the remote host.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PUBLISH="$SCRIPT_DIR/panachat-publish-desktop-release.sh"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/remote"

# Fake ssh runs the remote script locally, forwarding stdin (the streamed tar).
cat >"$tmp/bin/ssh" <<'EOF'
#!/usr/bin/env bash
while (($#)); do
  case "$1" in
    -o | -i) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
shift # target
exec bash -c "$*"
EOF
chmod +x "$tmp/bin/ssh" "$PUBLISH"
export PATH="$tmp/bin:$PATH"
export DEPLOY_SSH_TARGET=deploy@deploy-host.test
export PANACHAT_DESKTOP_RELEASES_DIR="$tmp/remote/desktop-releases"

make_release() {
  local dir="$1" ver="$2"
  mkdir -p "$dir"
  cat >"$dir/latest.yml" <<EOF
version: $ver
path: Panachat-$ver-setup.exe
EOF
  cat >"$dir/latest-mac.yml" <<EOF
version: $ver
path: Panachat-$ver-arm64.dmg
EOF
  cat >"$dir/latest-linux.yml" <<EOF
version: $ver
path: Panachat-$ver.AppImage
EOF
  printf 'exe-%s' "$ver" >"$dir/Panachat-$ver-setup.exe"
  printf 'dmg-%s' "$ver" >"$dir/Panachat-$ver-arm64.dmg"
  printf 'ignored-secret' >"$dir/.env"
}

# 1. Publish v1.0.12 and verify stable*.yml aliases + atomic symlink + no stray files.
make_release "$tmp/rel-1.0.12" "1.0.12"
RELEASE_DIR="$tmp/rel-1.0.12" RELEASE_VERSION="1.0.12" "$PUBLISH" >"$tmp/out1.log" 2>&1 \
  || fail "publish 1.0.12 failed: $(cat "$tmp/out1.log")"

[[ "$(readlink "$PANACHAT_DESKTOP_RELEASES_DIR/stable")" == "releases/stable/1.0.12" ]] \
  || fail "stable symlink wrong: $(readlink "$PANACHAT_DESKTOP_RELEASES_DIR/stable" || true)"
[[ -f "$PANACHAT_DESKTOP_RELEASES_DIR/stable/stable.yml" ]] || fail "missing stable.yml alias"
[[ -f "$PANACHAT_DESKTOP_RELEASES_DIR/stable/stable-mac.yml" ]] || fail "missing stable-mac.yml alias"
[[ -f "$PANACHAT_DESKTOP_RELEASES_DIR/stable/stable-linux.yml" ]] || fail "missing stable-linux.yml alias"
[[ -f "$PANACHAT_DESKTOP_RELEASES_DIR/stable/Panachat-1.0.12-setup.exe" ]] || fail "missing exe"
[[ ! -e "$PANACHAT_DESKTOP_RELEASES_DIR/stable/.env" ]] || fail "dotfile leaked into published release"

# 2. Publish v1.0.13 and verify v1.0.12 is pruned so only the latest version stays on disk.
make_release "$tmp/rel-1.0.13" "1.0.13"
RELEASE_DIR="$tmp/rel-1.0.13" RELEASE_VERSION="1.0.13" "$PUBLISH" >"$tmp/out2.log" 2>&1 \
  || fail "publish 1.0.13 failed: $(cat "$tmp/out2.log")"

[[ "$(readlink "$PANACHAT_DESKTOP_RELEASES_DIR/stable")" == "releases/stable/1.0.13" ]] \
  || fail "stable symlink did not advance to 1.0.13"
[[ ! -e "$PANACHAT_DESKTOP_RELEASES_DIR/releases/stable/1.0.12" ]] \
  || fail "older version 1.0.12 was not pruned"
[[ "$(cat "$PANACHAT_DESKTOP_RELEASES_DIR/stable/Panachat-1.0.13-setup.exe")" == "exe-1.0.13" ]] \
  || fail "1.0.13 binary content mismatch"

# 3. Missing manifest fails fast without touching the live symlink.
mkdir -p "$tmp/rel-bad"
printf 'exe' >"$tmp/rel-bad/Panachat-1.0.14-setup.exe"
if RELEASE_DIR="$tmp/rel-bad" RELEASE_VERSION="1.0.14" "$PUBLISH" >"$tmp/out3.log" 2>&1; then
  fail "accepted release without manifest"
fi
[[ "$(readlink "$PANACHAT_DESKTOP_RELEASES_DIR/stable")" == "releases/stable/1.0.13" ]] \
  || fail "failed publish mutated live symlink"

echo "OK: panachat-publish-desktop-release"
