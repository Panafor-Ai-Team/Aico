#!/usr/bin/env bash
# Tests for panachat-ship-release.sh.
# Bug (prod, 2026-11-09): the deploy host could not resolve github.com, so the
# deploy failed at `git fetch origin canary` before it pulled anything; the day
# before, the host could not reach ghcr.io. CI now ships an operational bundle
# and, when the registry is unreachable, the images over SSH.
#
# Fakes: `ssh` runs the remote command locally with HOME=$tmp/host; `docker`
# keeps host images in $tmp/host-images and logs runner pulls; `curl` answers
# the registry probe with $FAKE_REGISTRY_CODE. git, gzip and timeout are real.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SHIP="$SCRIPT_DIR/panachat-ship-release.sh"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/host"

cat >"$tmp/bin/ssh" <<'EOF'
#!/usr/bin/env bash
while (($#)); do
  case "$1" in
    -o | -i) shift 2 ;;
    -*) shift ;;
    *) break ;;
  esac
done
echo "$1" >>"$FAKE_DIR/ssh-targets"
shift
HOME="$FAKE_DIR/host" FAKE_SIDE=host exec bash -c "$*"
EOF

cat >"$tmp/bin/docker" <<'EOF'
#!/usr/bin/env bash
if [[ "${FAKE_SIDE:-runner}" == host ]]; then
  case "$1 ${2:-}" in
    "image inspect") grep -qxF "$3" "$FAKE_DIR/host-images" 2>/dev/null ;;
    "load "*)
      ref="$(sed -n 's/^IMAGE://p')"
      [[ -n "$ref" ]] || exit 1
      echo "$ref" >>"$FAKE_DIR/host-images"
      echo "Loaded image: $ref"
      ;;
    *) echo "unexpected host docker $*" >&2; exit 1 ;;
  esac
  exit
fi
case "$1" in
  pull) echo "$3" >>"$FAKE_DIR/runner-pulls" ;; # docker pull --quiet <ref>
  save) echo "IMAGE:$2" ;;
  *) echo "unexpected runner docker $*" >&2; exit 1 ;;
esac
EOF

cat >"$tmp/bin/curl" <<'EOF'
#!/usr/bin/env bash
printf '%s' "${FAKE_REGISTRY_CODE:-000}"
EOF
cat >"$tmp/bin/sudo" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$FAKE_DIR/sudo-calls"
EOF
chmod +x "$tmp/bin/"*
export PATH="$tmp/bin:$PATH" FAKE_DIR="$tmp"
unset GITHUB_ACTIONS
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com

APP=ghcr.io/example-org/panachat:c0ffee12
CP=ghcr.io/example-org/panachat-control-plane:c0ffee12
export DEPLOY_SSH_TARGET=deploy@deploy-host.test IMAGE="$APP" CONTROL_PLANE_IMAGE="$CP"

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null PANACHAT_ENV=canary
runner="$tmp/runner"
host="$tmp/host/panachat"
manager="$SCRIPT_DIR/panachat-deploy-bundle.py"
mkdir -p "$host/docker-compose/deploy"
git init -q -b canary "$runner"
python3 - "$SCRIPT_DIR" "$runner" <<'PY'
import runpy, shutil, sys
from pathlib import Path
source, runner = map(Path, sys.argv[1:])
files = runpy.run_path(str(source / "panachat-deploy-bundle.py"))["FILES"]
for name in files:
    dest = runner / name
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source.parent / name, dest)
PY
# A simulated blue/green worker records the actual release, health result and
# control-plane pin. The real worker's Docker/health paths have their own tests.
cat >"$runner/scripts/panachat-deploy-remote.sh" <<'SH'
#!/usr/bin/env bash
set -eu
dir="$PANACHAT_HOST_ROOT"
revision="$(cat "$PANACHAT_ROOT/RELEASE")"
printf '%s %s %s %s %s\n' "$PANACHAT_ENV" "$1" "$revision" "${2:-}" "${PANACHAT_CONTROL_PLANE_IMAGE:-}" >>"$dir/events"
[[ "$1" == deploy || "$1" == bootstrap ]] || exit 0
if [[ "${2:-}" == *:unhealthy ]]; then exit 1; fi
if [[ -n "${PANACHAT_TRANSITION_DIR:-}" ]]; then
  printf '%s' "${PANACHAT_CONTROL_PLANE_IMAGE:-}" >"$PANACHAT_TRANSITION_DIR/control"
  touch "$PANACHAT_TRANSITION_DIR/switched"
fi
if [[ "${2:-}" == *:failed-after-switch ]]; then exit 1; fi
printf '%s\n' "$2" >"$dir/running-$PANACHAT_ENV"
SH
mkdir -p "$runner/openbot/archives" "$runner/src/features/PanaBot" "$runner/apps/desktop/resources/panabot"
for forbidden in '.env' 'openbot/archives/private.tar' 'src/features/PanaBot/Page.tsx' 'apps/desktop/resources/panabot/native'; do
  echo PANABOT_ISOLATION_SENTINEL >"$runner/$forbidden"
done
git -C "$runner" add -A
git -C "$runner" commit -qm first
first="$(git -C "$runner" rev-parse HEAD)"
printf 'HOST_ONLY_TOKEN=test-only\n' >"$host/.env"
printf 'STACK=test-only\n' >"$host/docker-compose/deploy/.env"
unset DEPLOY_PATH IMAGE_TRANSFER FAKE_REGISTRY_CODE

run_ship() {
  (cd "$runner" && "$SHIP") >"$tmp/out.log" 2>&1 || fail "ship failed: $(cat "$tmp/out.log")"
}
manage() {
  (cd "$host" && python3 ".panachat-deploy/$PANACHAT_ENV/manage" run "$PANACHAT_ENV" "$@")
}

# Fresh host, offline registry, no Git clone or production credentials.
run_ship
release="$host/.panachat-deploy/canary/releases/$first"
[[ -f "$release/RELEASE" && ! -e "$host/.git" ]] || fail "fresh host layout"
grep -RFl PANABOT_ISOLATION_SENTINEL "$host/.panachat-deploy" >/dev/null && fail "private source reached host"
[[ "$(cat "$tmp/host-images")" == "$(printf '%s\n' "$APP" "$CP")" ]] || fail "both images must arrive"
[[ "$(cat "$tmp/runner-pulls")" == "$(printf '%s\n' "$APP" "$CP")" ]] || fail "each transferred image is pulled once"
grep -q 'Registry probe from the host: HTTP 000' "$tmp/out.log" || fail "missing probe"
grep -qvxF deploy@deploy-host.test "$tmp/ssh-targets" && fail "unexpected SSH target"
PANACHAT_CONTROL_PLANE_IMAGE="$CP" manage bootstrap "$first" "$APP" >/dev/null
rm "$tmp/runner-pulls"
run_ship
[[ ! -e "$tmp/runner-pulls" ]] || fail "already-present image was pulled"

# Deterministic pack, exact allowlist, immutable releases, authenticated digest
# and handling of malformed archives with a valid outer checksum.
(cd "$runner" && python3 "$manager" pack "$first" "$tmp/one.tar.gz")
echo uncommitted >>"$runner/docker-compose/deploy/searxng-settings.yml"
(cd "$runner" && python3 "$manager" pack "$first" "$tmp/two.tar.gz")
cmp "$tmp/one.tar.gz" "$tmp/two.tar.gz" || fail "pack read the dirty working tree or a timestamp"
python3 - "$manager" "$tmp" "$first" <<'PY'
import hashlib, io, os, runpy, sys, tarfile, tempfile
from pathlib import Path
manager, tmp, first = sys.argv[1:]
m = runpy.run_path(manager)
tmp = Path(tmp)
orig = tmp / "one.tar.gz"
with tarfile.open(orig) as src:
    assert set(src.getnames()) == set(m["FILES"]) | {"RELEASE"}
    records = [(i, src.extractfile(i).read()) for i in src]
expected = m["digest"](orig)
for bad in ("checksum", "extra", "symlink", "missing", "duplicate", "revision", "traversal", "conflict"):
    with tempfile.TemporaryDirectory(dir=tmp) as folder:
        root = Path(folder)
        archive = root / "bad.tar.gz"
        with tarfile.open(archive, "w:gz") as out:
            for i, blob in records:
                if bad == "missing" and i.name == "RELEASE":
                    continue
                entry = tarfile.TarInfo(i.name)
                entry.size, entry.mode = len(blob), i.mode
                if i.name == "RELEASE" and bad == "symlink":
                    entry.type, entry.linkname, entry.size = tarfile.SYMTYPE, ".env", 0
                if i.name == "RELEASE" and bad == "revision":
                    blob = ("0" * 40 + "\n").encode()
                out.addfile(entry, io.BytesIO(blob))
            if bad in ("extra", "traversal", "duplicate"):
                name = {"extra": "openbot/data", "traversal": "../.env", "duplicate": "RELEASE"}[bad]
                out.addfile(tarfile.TarInfo(name), io.BytesIO())
        if bad == "conflict":
            m["install"](root, "preview", first, expected, orig)
        try:
            m["install"](root, "preview", first, "0" * 64 if bad == "checksum" else m["digest"](archive), archive)
        except ValueError:
            pass
        else:
            raise AssertionError("accepted invalid bundle: " + bad)
        if bad != "conflict":
            assert not (root / ".panachat-deploy/preview/manage").exists()
        assert not (root / ".env").exists()
PY

# Preview and canary on a shared host. The preview switches and rolls back its
# own app, control-plane image and operational release, leaving canary intact.
git -C "$runner" add docker-compose/deploy/searxng-settings.yml
git -C "$runner" commit -qm second
second="$(git -C "$runner" rev-parse HEAD)"
export FAKE_REGISTRY_CODE=401
export IMAGE_TRANSFER=registry PANACHAT_ENV=preview
(cd "$runner" && git checkout -q "$first")
run_ship
PANACHAT_CONTROL_PLANE_IMAGE=example/control:first manage bootstrap "$first" example/app:first >/dev/null
(cd "$runner" && git checkout -q "$second")
run_ship
PANACHAT_CONTROL_PLANE_IMAGE=example/control:second manage deploy "$second" example/app:second >/dev/null
before="$(cat "$host/.panachat-deploy/preview/active.json")"
for failed in unhealthy failed-after-switch; do
  if manage deploy "$second" "example/app:$failed" >/dev/null; then fail "accepted unhealthy candidate"; fi
  [[ "$(cat "$host/.panachat-deploy/preview/active.json")" == "$before" ]] || fail "failed health published a release"
  [[ "$(cat "$host/running-preview")" == example/app:second ]] || fail "failed cutover lost prior running app"
done
manage rollback >/dev/null
[[ "$(cat "$host/running-preview")" == example/app:first ]] || fail "preview rollback"
grep -q "preview deploy $first example/app:first example/control:first" "$host/events" || fail "rollback did not pin previous bundle and both images"
[[ "$(cat "$host/running-canary")" == "$APP" ]] || fail "preview affected canary"
manage status >/dev/null
manage backup >/dev/null
grep -q "preview status $first" "$host/events" || fail "status used pending release"
grep -q "preview backup $first" "$host/events" || fail "backup used pending release"

# Reachable registry and a legacy host checkout with local changes. Its source
# tree, commit and .env files survive the migration. A custom path may contain spaces.
export DEPLOY_PATH="$tmp/host/deploy dir" PANACHAT_ENV=canary
mkdir -p "$DEPLOY_PATH"
git -C "$DEPLOY_PATH" init -q
echo original >"$DEPLOY_PATH/local"
git -C "$DEPLOY_PATH" add local
git -C "$DEPLOY_PATH" commit -qm incumbent
incumbent="$(git -C "$DEPLOY_PATH" rev-parse HEAD)"
echo dirty >"$DEPLOY_PATH/local"
unset IMAGE_TRANSFER
rm -f "$tmp/host-images" "$tmp/runner-pulls"
run_ship
grep -q 'Registry probe from the host: HTTP 401' "$tmp/out.log" || fail "reachable registry not used"
[[ ! -e "$tmp/runner-pulls" && ! -e "$tmp/host-images" ]] || fail "streamed despite registry"
[[ "$(git -C "$DEPLOY_PATH" rev-parse HEAD)" == "$incumbent" && "$(cat "$DEPLOY_PATH/local")" == dirty ]] || fail "overwrote legacy source"
if git -C "$DEPLOY_PATH" cat-file -e "$second^{commit}" 2>/dev/null; then fail "delivered source history"; fi
IMAGE_TRANSFER=ssh run_ship
[[ "$(wc -l <"$tmp/host-images")" -eq 2 ]] || fail "forced SSH image transfer failed"
[[ "$(cat "$host/.env")" == HOST_ONLY_TOKEN=test-only && "$(cat "$host/docker-compose/deploy/.env")" == STACK=test-only ]] || fail "operator env changed"

# On GitHub Actions runners, only free disk space when streaming images over SSH.
rm -f "$tmp/sudo-calls" "$tmp/host-images" "$tmp/runner-pulls"
GITHUB_ACTIONS=true FAKE_REGISTRY_CODE=401 run_ship
[[ ! -e "$tmp/sudo-calls" ]] || fail "freed runner disk space when registry was reachable"
GITHUB_ACTIONS=true IMAGE_TRANSFER=ssh run_ship
grep -q 'rm -rf /usr/share/dotnet' "$tmp/sudo-calls" || fail "did not free runner disk space before SSH image transfer"
echo 'OK: panachat-ship-release'
