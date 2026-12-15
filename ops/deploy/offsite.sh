#!/usr/bin/env bash
# Sends the newest daily backup to an S3 bucket such as Cloudflare R2, each file encrypted with age
# before it leaves the server. The server holds only the public key, so neither the bucket nor the
# server can read what was sent: restoring needs the private key the owner keeps.
#   ./offsite.sh /root/backups [config]
# The config, written by offsite-setup.sh, sets S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID,
# S3_SECRET_ACCESS_KEY and AGE_RECIPIENT. S3_REGION is `auto` unless set.
set -euo pipefail
dir="${1:?usage: offsite.sh <directory> [config]}"
config="${2:-/etc/loopgtm-offsite.env}"
umask 077
# shellcheck source=/dev/null
. "$config"
: "${S3_ENDPOINT:?}" "${S3_BUCKET:?}" "${S3_ACCESS_KEY_ID:?}" "${S3_SECRET_ACCESS_KEY:?}" "${AGE_RECIPIENT:?}"

# The credentials reach curl through a file descriptor, so they never show in the process list.
s3() {
  curl --silent --show-error --fail --retry 3 --max-time 3600 \
    --aws-sigv4 "aws:amz:${S3_REGION:-auto}:s3" \
    --header 'x-amz-content-sha256: UNSIGNED-PAYLOAD' \
    --config <(printf 'user = "%s:%s"\n' "$S3_ACCESS_KEY_ID" "$S3_SECRET_ACCESS_KEY") "$@"
}

newest="$(find "$dir" -maxdepth 1 -type f -name 'loopgtm-daily-*.sql.gz' -printf '%f\n' | sort | tail -n 1)"
if [ -z "$newest" ]; then
  echo "offsite: no daily backup in $dir" >&2
  exit 1
fi
stamp="${newest#loopgtm-daily-}"
stamp="${stamp%.sql.gz}"
# Yesterday's copy must not pass for today's when the backup itself failed.
if [ -z "$(find "$dir/$newest" -mmin -1440)" ]; then
  echo "offsite: the newest daily backup, $newest, is more than a day old" >&2
  exit 1
fi

work="$(mktemp -d "$dir/.offsite-XXXXXX")"
trap 'rm -rf "$work"' EXIT
for name in "loopgtm-daily-$stamp.sql.gz" "loopmem-daily-$stamp.sql.gz" "browser-profiles-daily-$stamp.tar.gz"; do
  age --encrypt --recipient "$AGE_RECIPIENT" --output "$work/$name.age" "$dir/$name"
  url="$S3_ENDPOINT/$S3_BUCKET/$stamp/$name.age"
  s3 --upload-file "$work/$name.age" "$url"
  sent="$(stat -c %s "$work/$name.age")"
  stored="$(s3 --head "$url" | tr -d '\r' | awk 'tolower($1) == "content-length:" { print $2 }')"
  if [ "$sent" != "$stored" ]; then
    echo "offsite: $name.age has ${stored:-no} bytes in the bucket, expected $sent" >&2
    exit 1
  fi
  rm "$work/$name.age"
  echo "offsite: sent $stamp/$name.age, $sent bytes"
done
