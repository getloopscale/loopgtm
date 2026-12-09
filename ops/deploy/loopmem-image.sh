#!/bin/sh
# Builds the loopmem image on the server from a release tag of a local loopmem clone, since the
# server pulls from no private registry. Run from a machine that has the clone and SSH access:
#   LOOPMEM_SRC=~/src/loopmem ops/deploy/loopmem-image.sh 0.61.0 loopgtm-vps
set -eu
version="${1:?usage: loopmem-image.sh <version> <ssh-host>}"
host="${2:?usage: loopmem-image.sh <version> <ssh-host>}"
src="${LOOPMEM_SRC:?set LOOPMEM_SRC to a clone of getloopscale/loop-mem}"
# The version is meant to expand here, on the client.
# shellcheck disable=SC2029
git -C "$src" archive "v$version" | ssh "$host" "docker build -q -t loopmem:$version -"
