#!/usr/bin/env bash
# Saves the whole database to one file and keeps the newest 7.
set -euo pipefail
cd "$(dirname "$0")/.."
dir="${BACKUP_DIR:-/var/backups/mirro}"
umask 077
mkdir -p "$dir"
file="$dir/mirro-$(date -u +%Y%m%d-%H%M%S).dump"
trap 'rm -f "$file.part"' EXIT
db() { docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T postgres "$@"; }
db pg_dump -U mirro -d mirro -Fc > "$file.part"
# a cut-off or empty file fails here and never replaces a good backup
db pg_restore --list < "$file.part" > /dev/null
mv "$file.part" "$file"
ls -1t "$dir"/mirro-*.dump | tail -n +8 | xargs -r rm --
echo "$(date -u +%FT%TZ) saved $file ($(du -h "$file" | cut -f1))"
