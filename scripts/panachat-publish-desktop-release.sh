#!/usr/bin/env bash
# Publish the latest packaged desktop release artifacts to the PanaChat server
# over SSH and prune older versions so only the latest release stays on disk.
#
# Required env:
#   DEPLOY_SSH_TARGET   user@host
#   RELEASE_DIR         local directory containing merged electron-builder outputs
#   RELEASE_VERSION     semver string (e.g., 1.0.12)
# Optional env:
#   RELEASE_CHANNEL               stable (default) or canary
#   DEPLOY_SSH_KEY_FILE           path to SSH private key
#   PANACHAT_DESKTOP_RELEASES_DIR remote base dir (default /var/lib/panachat/desktop-releases)

set -euo pipefail

: "${DEPLOY_SSH_TARGET:?DEPLOY_SSH_TARGET is required}"
: "${RELEASE_DIR:?RELEASE_DIR is required}"
: "${RELEASE_VERSION:?RELEASE_VERSION is required}"

RELEASE_CHANNEL="${RELEASE_CHANNEL:-stable}"
REMOTE_BASE_DIR="${PANACHAT_DESKTOP_RELEASES_DIR:-/var/lib/panachat/desktop-releases}"

log() { printf '==> [desktop-publish] %s\n' "$*"; }
err() { printf 'Error: [desktop-publish] %s\n' "$*" >&2; }

case "$RELEASE_CHANNEL" in
  stable | canary) ;;
  *)
    err "RELEASE_CHANNEL must be stable or canary (got: $RELEASE_CHANNEL)"
    exit 1
    ;;
esac

if [[ ! "$RELEASE_VERSION" =~ ^[0-9A-Za-z][0-9A-Za-z._-]*$ ]]; then
  err "invalid RELEASE_VERSION: $RELEASE_VERSION"
  exit 1
fi

if [[ ! -d "$RELEASE_DIR" ]]; then
  err "RELEASE_DIR does not exist: $RELEASE_DIR"
  exit 1
fi

SSH_OPTS=(-o BatchMode=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=6)
if [[ -n "${DEPLOY_SSH_KEY_FILE:-}" ]]; then
  SSH_OPTS+=(-i "$DEPLOY_SSH_KEY_FILE" -o IdentitiesOnly=yes)
fi

stage="$(mktemp -d)"
archive="$(mktemp)"
trap 'rm -rf -- "$stage" "$archive"' EXIT

shopt -s nullglob
copied=0
for pattern in \
  'latest*.yml' 'stable*.yml' 'canary*.yml' \
  '*.exe' '*.dmg' '*.zip' '*.AppImage' '*.deb' '*.rpm' '*.snap' '*.blockmap' \
  'panachat-renderer.tar.gz'; do
  for f in "$RELEASE_DIR"/$pattern; do
    [[ -f "$f" ]] || continue
    cp -p -- "$f" "$stage/"
    copied=$((copied + 1))
  done
done

if (( copied == 0 )); then
  err "no release artifacts found in $RELEASE_DIR"
  exit 1
fi

# electron-builder emits latest*.yml on stable, while electron-updater with
# `channel = 'stable'` and `provider: 'generic'` requests stable*.yml.
if [[ "$RELEASE_CHANNEL" == stable ]]; then
  for yml in "$stage"/latest*.yml; do
    [[ -f "$yml" ]] || continue
    base="$(basename "$yml")"
    stable_name="${base/latest/stable}"
    if [[ ! -f "$stage/$stable_name" ]]; then
      cp -p -- "$yml" "$stage/$stable_name"
      log "Created $stable_name from $base"
    fi
  done
fi

manifest_count=0
for yml in "$stage"/${RELEASE_CHANNEL}*.yml "$stage"/latest*.yml; do
  [[ -f "$yml" && -s "$yml" ]] && manifest_count=$((manifest_count + 1))
done
if (( manifest_count == 0 )); then
  err "no non-empty update manifest (*.yml) staged for channel=$RELEASE_CHANNEL"
  exit 1
fi

# Installers are already compressed; store uncompressed in tar for fast streaming.
tar -C "$stage" -cf "$archive" .
checksum="$(sha256sum "$archive" | cut -d' ' -f1)"
size_human="$(du -h "$archive" | awk '{print $1}')"
log "Uploading desktop $RELEASE_CHANNEL v$RELEASE_VERSION ($size_human, sha256 $checksum)"

# Stream archive to remote, verify SHA-256, swap symlink atomically, and prune older versions.
remote_base_q="$(printf '%q' "$REMOTE_BASE_DIR")"
channel_q="$(printf '%q' "$RELEASE_CHANNEL")"
version_q="$(printf '%q' "$RELEASE_VERSION")"
checksum_q="$(printf '%q' "$checksum")"

remote_script='
base="$1"
channel="$2"
version="$3"
expected_sha="$4"

mkdir -p "$base/releases/$channel"
chmod a+rx "$base" "$base/releases" "$base/releases/$channel"

incoming="$(mktemp "$base/.incoming-${version}.XXXXXX.tar")"
staging="$(mktemp -d "$base/.staging-${version}.XXXXXX")"
cleanup() {
  rm -rf -- "$incoming" "$staging"
}
trap cleanup EXIT

cat >"$incoming"
printf "%s  %s\n" "$expected_sha" "$incoming" | sha256sum --check --status

tar -C "$staging" -xf "$incoming"
rm -f -- "$incoming"

chmod a+rx "$staging"
find "$staging" -type f -exec chmod a+r {} +
find "$staging" -type d -exec chmod a+rx {} +

target="$base/releases/$channel/$version"
old_same=""
if [[ -e "$target" ]]; then
  old_same="$base/releases/$channel/.replaced-${version}-$$"
  mv "$target" "$old_same"
fi
mv "$staging" "$target"

# Atomic symlink swap so readers never see a partially uploaded release.
ln -sfn "releases/$channel/$version" "$base/${channel}.next"
mv -Tf "$base/${channel}.next" "$base/$channel"

# Keep only the latest version on disk.
if [[ -n "$old_same" ]]; then
  rm -rf -- "$old_same"
fi
for entry in "$base/releases/$channel"/*; do
  [[ -e "$entry" ]] || continue
  name="$(basename "$entry")"
  if [[ "$name" != "$version" ]]; then
    rm -rf -- "$entry"
  fi
done

echo "==> [desktop-publish] Live: $base/$channel -> releases/$channel/$version"
ls -lh "$base/$channel/"
'

remote_script_q="$(printf '%q' "$remote_script")"
ssh "${SSH_OPTS[@]}" "$DEPLOY_SSH_TARGET" \
  "bash -euo pipefail -c $remote_script_q _ $remote_base_q $channel_q $version_q $checksum_q" \
  <"$archive"
