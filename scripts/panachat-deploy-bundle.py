#!/usr/bin/env python3
"""Build, install and run the operational files for a PanaChat server release."""

import argparse
import contextlib
import fcntl
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

# All entries are individual tracked regular files. Adding a directory would
# inadvertently ship any new source or secret placed below it in a later release.
FILES = (
    "scripts/panachat-deploy-bundle.py",
    "scripts/panachat-deploy-remote.sh",
    "scripts/panachat-backup.sh",
    "scripts/moz-pgdata-guards.sh",
    "scripts/panachat-offsite-pull.sh",
    "scripts/panachat-restore-drill.sh",
    ".agents/skills/self-host-deploy/scripts/verify-deployment.sh",
    ".env.example.panachat",
    ".env.example.preview",
    "docker-compose/deploy/.env.example.panachat",
    "docker-compose/deploy/.env.example.preview",
    "docker-compose/deploy/docker-compose.panachat.yml",
    "docker-compose/deploy/docker-compose.panaken.yml",
    "docker-compose/deploy/searxng-settings.yml",
    "docker-compose/deploy/nginx/panachat-upstream.blue.conf",
    "docker-compose/deploy/nginx/panachat-upstream.green.conf",
    "docker-compose/deploy/nginx/panachat-upstream.conf",
    "docker-compose/deploy/nginx/panachat-preview-upstream.blue.conf",
    "docker-compose/deploy/nginx/panachat-preview-upstream.green.conf",
    "docker-compose/deploy/nginx/panachat-preview-upstream.conf",
    "docker-compose/deploy/nginx/panachat-site.example.conf",
    "docker-compose/deploy/nginx/panachat-preview-site.example.conf",
    "docker-compose/deploy/nginx/panachat-admin-site.example.conf",
    "docker-compose/deploy/nginx/panachat-s3-site.example.conf",
    "docker-compose/deploy/nginx/panachat-mailer-site.example.conf",
)
CHANNELS = ("canary", "preview")
REVISION_FILE = "RELEASE"
LIMIT = 4 * 1024 * 1024


def revision(value):
    if not re.fullmatch("[0-9a-f]{40}", value):
        raise ValueError("expected the full Git commit SHA")
    return value


def put(archive, name, content, mode):
    entry = tarfile.TarInfo(name)
    entry.mode, entry.size = mode, len(content)
    archive.addfile(entry, io.BytesIO(content))


def pack(sha, target):
    # Read the commit rather than untracked or locally modified files.
    tree = subprocess.check_output(["git", "ls-tree", "-rz", sha, "--", *FILES])
    tracked = {}
    for line in tree.split(b"\0"):
        if line:
            metadata, name = line.split(b"\t", 1)
            mode, kind, oid = metadata.split()
            if kind != b"blob" or mode not in (b"100644", b"100755"):
                raise ValueError(f"unexpected Git object for {name!r}")
            tracked[name.decode()] = (int(mode, 8) & 0o777, oid.decode())
    if set(tracked) != set(FILES):
        raise ValueError("release allowlist differs from tracked regular files")
    with target.open("wb") as dest, gzip.GzipFile(filename="", fileobj=dest, mode="wb", mtime=0) as zipped:
        with tarfile.open(mode="w|", fileobj=zipped, format=tarfile.USTAR_FORMAT) as archive:
            put(archive, REVISION_FILE, (sha + "\n").encode(), 0o644)
            for name in sorted(FILES):
                mode, oid = tracked[name]
                put(archive, name, subprocess.check_output(["git", "cat-file", "blob", oid]), mode)


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(64 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


@contextlib.contextmanager
def lock(directory, name):
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / name).open("a") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def extract(archive_path, sha, destination):
    expected = set(FILES) | {REVISION_FILE}
    seen = set()
    size = 0
    with gzip.open(archive_path, "rb") as zipped:
        content = zipped.read(LIMIT + 1)
    if len(content) > LIMIT:
        raise ValueError("uncompressed deployment bundle exceeds size limit")
    with tarfile.open(fileobj=io.BytesIO(content), mode="r:") as archive:
        for item in archive:
            size += item.size
            if (not item.isfile() or item.name not in expected or item.name in seen
                    or item.mode not in (0o644, 0o755) or item.size < 0 or size > LIMIT):
                raise ValueError(f"unexpected deployment bundle entry {item.name!r}")
            content = archive.extractfile(item).read()
            if item.name == REVISION_FILE and content != (sha + "\n").encode():
                raise ValueError("deployment revision mismatch")
            out = destination / item.name
            out.parent.mkdir(parents=True, exist_ok=True)
            with out.open("xb") as handle:
                handle.write(content)
            out.chmod(item.mode)
            seen.add(item.name)
    if seen != expected:
        raise ValueError("deployment bundle is incomplete")


def link(path, target):
    with tempfile.TemporaryDirectory(dir=path.parent) as staging:
        temp = Path(staging) / "link"
        temp.symlink_to(target)
        temp.replace(path)


def install(root, channel, sha, checksum, archive):
    if not re.fullmatch("[0-9a-f]{64}", checksum) or archive.stat().st_size > LIMIT or digest(archive) != checksum:
        raise ValueError("deployment bundle size or SHA-256 mismatch")
    base = root / ".panachat-deploy" / channel
    versions = base / "releases"
    with lock(base, "install.lock"):
        versions.mkdir(exist_ok=True)
        dest = versions / sha
        if dest.exists():
            if (dest / "SHA256").read_text().strip() != checksum:
                raise ValueError("different deployment content already installed for this revision")
        else:
            with tempfile.TemporaryDirectory(dir=versions) as stage:
                new = Path(stage) / "release"
                new.mkdir()
                extract(archive, sha, new)
                (new / "SHA256").write_text(checksum + "\n")
                new.rename(dest)
        if not (base / "manage").exists():
            link(base / "manage", Path("releases") / sha / "scripts/panachat-deploy-bundle.py")
    print(f"Installed {channel} deployment bundle {sha} ({checksum})")


def load_state(path):
    if not path.exists():
        return {}
    return json.loads(path.read_text())


def write_state(path, value):
    with tempfile.TemporaryDirectory(dir=path.parent) as stage:
        temp = Path(stage) / "state"
        temp.write_text(json.dumps(value, sort_keys=True) + "\n")
        temp.replace(path)


def launch(root, base, channel, entry, operation, transition=None):
    installed = base / "releases" / revision(entry["revision"])
    if (installed / "RELEASE").read_text().strip() != entry["revision"]:
        raise ValueError("installed deployment revision mismatch")
    # Execute this check in the current manager before delegating to a bundle
    # that may predate credential isolation. Covers automatic and manual recovery.
    state = Path(os.environ.get("PANACHAT_STATE_DIR") or "/var/lib/panachat")
    if (channel == "canary" and (state / "panaken.enabled").is_file()
            and not (installed / "docker-compose/deploy/docker-compose.panaken.yml").is_file()):
        raise ValueError("This release cannot serve Panaken credentials")
    env = dict(os.environ)
    env.update(PANACHAT_ROOT=str(installed), PANACHAT_HOST_ROOT=str(root), PANACHAT_ENV=channel)
    env.pop("PANACHAT_TRANSITION_DIR", None)
    if transition:
        env["PANACHAT_TRANSITION_DIR"] = str(transition)
    if operation in ("deploy", "bootstrap"):
        env["PANACHAT_CONTROL_PLANE_IMAGE"] = entry.get("controlPlaneImage", "")
    command = [str(installed / "scripts/panachat-deploy-remote.sh"), operation]
    if operation in ("deploy", "bootstrap"):
        command.append(entry["image"])
    return subprocess.run(command, env=env, cwd=installed).returncode


def receipt(transition, key):
    path = transition / key
    return path.read_text().strip() if path.is_file() else ""


def prior_release(current, target, transition):
    if current:
        return current
    # First cutover of a live host using its actual running image references.
    image = receipt(transition, "old-chat")
    if image:
        return {"revision": target["revision"], "image": image,
                "controlPlaneImage": receipt(transition, "old-control")}
    return None


def restore(root, base, channel, transition):
    if not (transition / "switched").is_file():
        return
    intent = load_state(transition / "intent.json")
    prior = prior_release(intent.get("current"), intent["target"], transition)
    if not prior:
        # A fresh bootstrap has no previous deployment. Retrying the same SHA
        # repeats its normal health checks.
        print("No previous running image; retry bootstrap to finish setup.", file=sys.stderr)
        return
    print("Restoring previous release after an interrupted or failed cutover.", file=sys.stderr)
    if launch(root, base, channel, prior, "deploy") != 0:
        raise ValueError("rollback failed; the transition is retained for recovery")
    if not intent.get("current"):
        write_state(base / "active.json", {"current": prior, "previous": None})


def run(root, channel, action, sha, image):
    base = root / ".panachat-deploy" / channel
    state_file = base / "active.json"
    transition = base / "transition"
    with lock(base, "deploy.lock"):
        state = load_state(state_file)
        current = state.get("current")
        if action in ("status", "backup"):
            entry = current or {"revision": revision(sha or "")}
            return launch(root, base, channel, entry, action)
        if transition.exists():
            intent = load_state(transition / "intent.json")
            # A crash can occur after publishing active.json but before cleanup.
            if not intent or state.get("transaction") != intent["transaction"]:
                restore(root, base, channel, transition)
            shutil.rmtree(transition)
            state = load_state(state_file)
            current = state.get("current")
        if action == "rollback":
            target = state.get("previous")
            if not target:
                raise ValueError("no previous release recorded")
            operation = "deploy"
        else:
            if not image or image.startswith("-") or any(ch.isspace() for ch in image):
                raise ValueError("deploy and bootstrap require an image reference")
            target = {"revision": revision(sha or ""), "image": image,
                      "controlPlaneImage": os.environ.get("PANACHAT_CONTROL_PLANE_IMAGE", "")}
            operation = action
        transition.mkdir(mode=0o700)
        transaction = os.urandom(16).hex()
        write_state(transition / "intent.json", {"current": current, "target": target,
                                                  "transaction": transaction})
        if launch(root, base, channel, target, operation, transition) != 0:
            restore(root, base, channel, transition)
            shutil.rmtree(transition)
            return 1
        if (transition / "control").exists():
            target["controlPlaneImage"] = receipt(transition, "control")
        previous = state.get("previous") if current == target else prior_release(current, target, transition)
        write_state(state_file, {"current": target, "previous": previous, "transaction": transaction})
        link(base / "manage", Path("releases") / target["revision"] / "scripts/panachat-deploy-bundle.py")
        shutil.rmtree(transition)
        print(f"Active {channel} deployment: {target['revision']}")
        return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    b = sub.add_parser("pack")
    b.add_argument("sha", type=revision)
    b.add_argument("archive", type=Path)
    i = sub.add_parser("install")
    i.add_argument("channel", choices=CHANNELS)
    i.add_argument("sha", type=revision)
    i.add_argument("checksum")
    i.add_argument("archive", type=Path)
    r = sub.add_parser("run")
    r.add_argument("channel", choices=CHANNELS)
    r.add_argument("action", choices=("bootstrap", "deploy", "status", "rollback", "backup"))
    r.add_argument("sha", nargs="?", type=revision)
    r.add_argument("image", nargs="?")
    args = parser.parse_args()
    if args.command == "pack":
        pack(args.sha, args.archive)
    elif args.command == "install":
        install(Path.cwd(), args.channel, args.sha, args.checksum, args.archive)
    else:
        return run(Path.cwd(), args.channel, args.action, args.sha, args.image)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as error:
        sys.exit(f"Deployment bundle error: {error}")
