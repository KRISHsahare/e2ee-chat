#!/bin/sh
# Makes a backup in ./backups, checks it, and deletes those older than 14 days, and what is left of
# interrupted ones. Run it every night with cron, see docs/DEPLOYMENT.md. The server keeps running.
set -eu
cd "$(dirname "$0")/.."
KEEP_DAYS="${KEEP_DAYS:-14}"
mkdir -p backups

docker compose run --rm --no-deps -v "$PWD/backups:/backup" chat \
  node apps/server/dist/backup-command.js create "/backup/$(date +%Y-%m-%d-%H%M)"

# Only after the new one is complete, and only folders with a name from above.
find backups -mindepth 1 -maxdepth 1 -type d -name '20??-??-??-????' -mtime "+$KEEP_DAYS" \
  -exec rm -rf {} +
# Interrupted ones have another name. After a day, none can still be running.
find backups -mindepth 1 -maxdepth 1 -type d -name '20??-??-??-????.part' -mmin +1440 \
  -exec rm -rf {} +
