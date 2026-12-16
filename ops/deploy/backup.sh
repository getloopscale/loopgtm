#!/usr/bin/env bash
# Dumps both databases, LoopGTM's and loopmem's, side by side, and archives the bots' browser
# profiles (their sign-ins), readable by root only. Run on the server from this directory before
# every deploy; backup.cron runs it daily:
#   ./backup.sh /root/backups before-<revision>
# A daily backup is deleted after KEEP_DAILY_DAYS days, and only once the new one is complete. Of
# the backups taken before a deploy, the newest KEEP_DEPLOY (5) of each kind are kept.
set -euo pipefail
dir="${1:?usage: backup.sh <directory> [label]}"
label="${2:-daily}"
keep="${KEEP_DAILY_DAYS:-7}"
stamp="$(date +%F-%H%M)"
umask 077
mkdir -p "$dir"
# Everything is written under a temporary name first: a dump that fails halfway never looks like a
# backup, and pipefail stops the script on it.
work="$(mktemp -d "$dir/.partial-XXXXXX")"
trap 'rm -rf "$work"' EXIT
docker compose exec -T postgres pg_dump -U loopgtm loopgtm | gzip > "$work/loopgtm-$label-$stamp.sql.gz"
docker compose exec -T loopmem-db pg_dump -U postgres loopmem | gzip > "$work/loopmem-$label-$stamp.sql.gz"
# tar exits 1 when Chrome writes to a profile while it is read; the archive is still usable.
docker compose exec -T browser sh -c 'tar -C /profiles -czf - . || [ $? -eq 1 ]' > "$work/browser-profiles-$label-$stamp.tar.gz"
mv "$work"/* "$dir/"
if [ "$label" = daily ]; then
  find "$dir" -maxdepth 1 -type f -name '*-daily-*.gz' -mtime "+$keep" -delete
else
  "$(dirname "$0")/prune-backups.sh" "$dir" "${KEEP_DEPLOY:-5}"
fi
ls -l "$dir/loopgtm-$label-$stamp.sql.gz" "$dir/loopmem-$label-$stamp.sql.gz" \
  "$dir/browser-profiles-$label-$stamp.tar.gz"
