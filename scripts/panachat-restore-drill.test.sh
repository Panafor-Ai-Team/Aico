#!/usr/bin/env bash
set -euo pipefail
drill="$(cd "$(dirname "$0")" && pwd)/panachat-restore-drill.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/rustfs"
cat >"$tmp/bin/docker" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$1" in
  run) echo fixture ;;
  rm) [[ "$2" == -fv ]] && touch "$PROBE_DIR/cleaned"; exit 0 ;;
  exec)
    case "$*" in
      *pg_isready*)
        # The bootstrap server accepts Unix sockets while initializing extensions.
        [[ "$*" == *" -h 127.0.0.1 "* ]] || exit 0
        [[ "${DRILL_TIMEOUT:-0}" != 1 ]] || exit 1
        if [[ ! -e "$PROBE_DIR/waiting" ]]; then touch "$PROBE_DIR/waiting"; exit 1; fi
        touch "$PROBE_DIR/ready"
        ;;
      *createdb*)
        touch "$PROBE_DIR/created"
        [[ -e "$PROBE_DIR/ready" ]] || { echo "bootstrap server is shutting down" >&2; exit 1; }
        ;;
      *' -i '*) cat >/dev/null ;;
      *'SELECT count('* ) echo "2 3 1 ${FILE_COUNT:-1}" ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
MOCK
printf '#!/bin/sh\nexit 0\n' >"$tmp/bin/sleep"
chmod +x "$tmp"/bin/*
export PATH="$tmp/bin:$PATH" PROBE_DIR="$tmp"
base="$tmp/panachat-fixture-pre-deploy"
printf 'SELECT 1;\n' | gzip >"$base.sql.gz"
archive="$base.rustfs.tar.gz"
deny() {
  if bash "$drill" "$base.sql.gz" >"$tmp/log" 2>&1 || grep -q 'Drill passed' "$tmp/log"; then
    echo "FAIL: accepted $1" >&2
    exit 1
  fi
}
tar -czf "$tmp/panachat-other.rustfs.tar.gz" -C "$tmp" rustfs
deny 'missing matching uploads'
printf 'invalid' | gzip >"$archive"
deny 'invalid tar in a valid gzip'
tar -czf "$archive" -C "$tmp" rustfs
deny 'empty archive with file records'
FILE_COUNT=0 bash "$drill" "$base.sql.gz" | grep -q 'Drill passed'
echo example >"$tmp/rustfs/file"
tar -czf "$archive" -C "$tmp" rustfs
bash "$drill" "$base.sql.gz" | grep -q 'Drill passed'
[[ -e "$tmp/cleaned" ]]
rm -f "$tmp/ready" "$tmp/created" "$tmp/cleaned"
DRILL_TIMEOUT=1 deny 'a database that never completes startup'
[[ ! -e "$tmp/created" ]] || { echo "FAIL: createdb ran after timeout" >&2; exit 1; }
[[ -e "$tmp/cleaned" ]]
grep -qi 'timed out' "$tmp/log"
echo 'OK: restore drill pairs and checks the upload archive'
