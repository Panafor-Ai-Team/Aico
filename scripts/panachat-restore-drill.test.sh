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
  rm) exit 0 ;;
  exec)
    case "$*" in
      *pg_isready*|*createdb*) exit 0 ;;
      *' -i '*) cat >/dev/null ;;
      *'SELECT count('* ) echo "2 3 1 ${FILE_COUNT:-1}" ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
MOCK
printf '#!/bin/sh\nexit 0\n' >"$tmp/bin/sleep"
chmod +x "$tmp"/bin/*
export PATH="$tmp/bin:$PATH"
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
echo 'OK: restore drill pairs and checks the upload archive'
