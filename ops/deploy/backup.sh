#!/bin/sh
# Dumps both databases, LoopGTM's and loopmem's, side by side. Run on the server from this
# directory before every deploy, and daily:
#   ./backup.sh /root/backups before-<revision>
set -eu
dir="${1:?usage: backup.sh <directory> [label]}"
label="${2:-daily}"
stamp="$(date +%F-%H%M)"
mkdir -p "$dir"
docker compose exec -T postgres pg_dump -U loopgtm loopgtm | gzip > "$dir/loopgtm-$label-$stamp.sql.gz"
docker compose exec -T loopmem-db pg_dump -U postgres loopmem | gzip > "$dir/loopmem-$label-$stamp.sql.gz"
ls -l "$dir/loopgtm-$label-$stamp.sql.gz" "$dir/loopmem-$label-$stamp.sql.gz"
