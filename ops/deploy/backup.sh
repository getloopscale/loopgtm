#!/bin/sh
# Dumps both databases, LoopGTM's and loopmem's, side by side, and archives the bots' browser
# profiles (their sign-ins), readable by root only. Run on the server from this directory before
# every deploy, and daily:
#   ./backup.sh /root/backups before-<revision>
set -eu
dir="${1:?usage: backup.sh <directory> [label]}"
label="${2:-daily}"
stamp="$(date +%F-%H%M)"
mkdir -p "$dir"
docker compose exec -T postgres pg_dump -U loopgtm loopgtm | gzip > "$dir/loopgtm-$label-$stamp.sql.gz"
docker compose exec -T loopmem-db pg_dump -U postgres loopmem | gzip > "$dir/loopmem-$label-$stamp.sql.gz"
# The profiles hold live sessions: the archive is made private before anything is written to it.
profiles="$dir/browser-profiles-$label-$stamp.tar.gz"
( umask 077 && docker compose exec -T browser tar -C /profiles -czf - . > "$profiles" )
ls -l "$dir/loopgtm-$label-$stamp.sql.gz" "$dir/loopmem-$label-$stamp.sql.gz" "$profiles"
