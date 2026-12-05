#!/usr/bin/env bash
# Install the selected package on the disposable Linux test runner.
set -euo pipefail
shopt -s nullglob
packages=("${1:?Pass the build artifact directory}"/*.deb)
if [[ "${#packages[@]}" -ne 1 ]]; then
  echo "::error::Expected exactly one Linux installer" >&2
  exit 1
fi
installer="$(realpath "${packages[0]}")"
package_name="$(dpkg-deb -f "$installer" Package)"
version="$(dpkg-deb -f "$installer" Version)"
if [[ "$version" != "${2:?Pass the expected version}" ]]; then
  echo "::error::Unexpected Linux package version $version" >&2
  exit 1
fi
sha256sum "$installer" >&2
sudo apt-get install --no-install-recommends -y "$installer" >&2
binary="$(dpkg-query -L "$package_name" | awk '/^\/opt\/.*\/panachat-desktop$/')"
test -x "$binary"
printf '%s\n' "$binary"
