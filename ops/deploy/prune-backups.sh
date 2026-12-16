#!/usr/bin/env bash
# Deletes the backups taken before a deploy except the newest <keep> of each kind (loopgtm,
# loopmem, browser-profiles). Daily backups and any other file are left alone: backup.sh prunes
# the daily ones by age. Called by backup.sh after a deploy backup is complete.
#   ./prune-backups.sh <directory> [keep]
set -euo pipefail
dir="${1:?usage: prune-backups.sh <directory> [keep]}"
keep="${2:-5}"
for kind in loopgtm loopmem browser-profiles; do
  find "$dir" -maxdepth 1 -type f \( -name "$kind-before-*.sql.gz" -o -name "$kind-before-*.tar.gz" \) \
    -printf '%T@ %p\n' | sort -rn | tail -n "+$((keep + 1))" | cut -d' ' -f2- |
    while IFS= read -r old; do rm -f -- "$old"; done
done
