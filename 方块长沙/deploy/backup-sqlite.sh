#!/bin/sh
set -eu
umask 077

# Usage: sh backup-sqlite.sh /absolute/account.sqlite /absolute/backup-dir
# Run where the account database is mounted. The runtime image includes sqlite3.
# Compose example (from the project root, then copy the reported snapshot out):
# docker compose -f deploy/compose.yaml --profile official exec -T account sh -s -- \
#   /var/lib/block-world/account/account.sqlite /tmp/account-backups < deploy/backup-sqlite.sh
# Copy snapshots to independent encrypted storage. They contain account data and the signing key.
# Restore rehearsal: verify the snapshot with PRAGMA integrity_check, copy it to a
# fresh volume under the original database filename, then start an isolated account
# instance. Match the account UID, verify seat usage, profile revisions and public key.
# For recovery, stop writes and preserve the live database, including its -wal and
# -shm files. Switch volumes after verification. Keep the preserved volume for rollback.

if [ "$#" -ne 2 ] || [ ! -f "$1" ]; then
    echo 'Usage: sh backup-sqlite.sh DATABASE BACKUP_DIR' >&2
    exit 2
fi
case "$1" in
    /*) database=$1 ;;
    *) database=$PWD/$1 ;;
esac
case "$2" in
    /*) destination=$2 ;;
    *) destination=$PWD/$2 ;;
esac
mkdir -p "$destination"
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
staging=$(mktemp -d "$destination/.sqlite-backup.XXXXXXXX")
trap 'rm -f "$staging/snapshot.sqlite" "$staging/snapshot.sqlite-journal" "$staging/snapshot.sqlite-wal" "$staging/snapshot.sqlite-shm"; rmdir "$staging"' EXIT
trap 'exit 1' HUP INT TERM

(
    cd "$staging"
    sqlite3 -batch -bail -readonly "$database" '.timeout 5000' '.backup snapshot.sqlite'
    [ "$(sqlite3 -batch -bail -readonly snapshot.sqlite 'PRAGMA integrity_check;')" = ok ]
)
backup=$destination/account-$timestamp-$$.sqlite
ln "$staging/snapshot.sqlite" "$backup"
printf '%s\n' "$backup"
