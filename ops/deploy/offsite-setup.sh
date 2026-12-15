#!/usr/bin/env bash
# Sets up the copy of the backups outside the server. Run it on the owner's machine, in a terminal:
#   ./offsite-setup.sh <ssh host> <s3 endpoint> <bucket> [private key file]
# It creates the private key here, unless the file exists, asks for the bucket's access key without
# showing it, and writes the server's config with the public key only.
set -euo pipefail
host="${1:?usage: offsite-setup.sh <ssh host> <s3 endpoint> <bucket> [private key file]}"
endpoint="${2:?missing the S3 endpoint}"
bucket="${3:?missing the bucket}"
key="${4:-$HOME/loopgtm-backup-key.txt}"
umask 077
[ -e "$key" ] || age-keygen -o "$key" 2>/dev/null
recipient="$(age-keygen -y "$key")"
read -rp 'Access Key ID: ' id
read -rsp 'Secret Access Key (hidden): ' secret
echo
for value in "$endpoint" "$bucket" "$id" "$secret"; do
  if [[ ! "$value" =~ ^[A-Za-z0-9_/+=:.-]+$ ]]; then
    echo 'A value is empty or has a character that does not belong in it. Nothing was written.' >&2
    exit 1
  fi
done
printf 'S3_ENDPOINT=%s\nS3_BUCKET=%s\nS3_ACCESS_KEY_ID=%s\nS3_SECRET_ACCESS_KEY=%s\nAGE_RECIPIENT=%s\n' \
  "$endpoint" "$bucket" "$id" "$secret" "$recipient" |
  ssh "$host" 'umask 077; cat > /etc/loopgtm-offsite.env.new && mv /etc/loopgtm-offsite.env.new /etc/loopgtm-offsite.env'
echo "Done. Keep a copy of $key in your password manager: without it nobody can open the backups."
