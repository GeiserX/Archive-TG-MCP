#!/usr/bin/env bash
# Usage: pack.sh <os> <arch> <binary>
#
# Writes dist/telegram-archive-mcp_<version>_<os>_<arch>.tar.gz (.zip on
# Windows) with the binary, the license and the README at its root.
# postinstall.js downloads the archive by that name and takes the binary out.
set -euo pipefail

os=$1 arch=$2 binary=$3
version=$(sed -n 's/^version = "\(.*\)"$/\1/p' Cargo.toml | head -1)
name="telegram-archive-mcp_${version}_${os}_${arch}"

bin=$(basename "$binary")
mkdir -p dist
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp "$binary" LICENSE README.md "$stage"
chmod 755 "$stage/$bin"

# Name the files: with "." they are stored as "./<file>", and GNU tar then
# does not find the plain name postinstall.js asks for.
if [ "$os" = windows ]; then
  archive="dist/$name.zip"
  (cd "$stage" && 7z a -tzip -bso0 archive.zip "$bin" LICENSE README.md)
  mv "$stage/archive.zip" "$archive"
  tar=$(cygpath -u "$SYSTEMROOT")/System32/tar.exe
else
  archive="dist/$name.tar.gz"
  # Root owns the files, so the archive does not depend on the build machine.
  case "$(tar --version)" in
    *bsdtar*) owner=(--uid 0 --gid 0 --numeric-owner) ;;
    *) owner=(--owner=0 --group=0 --numeric-owner) ;;
  esac
  COPYFILE_DISABLE=1 tar "${owner[@]}" -czf "$archive" -C "$stage" "$bin" LICENSE README.md
  tar=tar
  # GNU tar prints "0/0". bsdtar prints a link count, the user and the group.
  tar --numeric-owner -tvzf "$archive" | awk '
    $2 != "0/0" && !($3 == "0" && $4 == "0") { print "not owned by root: " $0; bad = 1 }
    END { exit bad || NR != 3 }'
fi

# Take the binary out the way postinstall.js does.
mkdir "$stage/out"
cp "$archive" "$stage/out/archive"
(cd "$stage/out" && "$tar" --no-same-owner -xf archive "$bin")
cmp "$binary" "$stage/out/$bin"
ls -l dist
