#!/usr/bin/env bash
# Explicit backup output and recipient. Never restore into an existing database.
set -euo pipefail
umask 077
case "${1:-}" in
  backup)
    : "${SITEOPS_MYSQL_CNF:?private MySQL client option file}"
    : "${SITEOPS_DB_NAME:?database name}"
    : "${SITEOPS_RECIPIENT:?full GPG recipient fingerprint}"
    : "${SITEOPS_BACKUP_DIR:?private, persistent output directory}"
    [[ "$SITEOPS_DB_NAME" =~ ^[a-zA-Z0-9_]+$ && "$SITEOPS_RECIPIENT" =~ ^[A-Fa-f0-9]{40,64}$ ]]
    [[ -f "$SITEOPS_MYSQL_CNF" && -d "$SITEOPS_BACKUP_DIR" ]]
    file=$(mktemp "$SITEOPS_BACKUP_DIR/.siteops.XXXXXXXX")
    trap 'rm -f -- "$file"' EXIT
    mysqldump --defaults-file="$SITEOPS_MYSQL_CNF" --single-transaction --quick --hex-blob \
      --no-tablespaces --set-gtid-purged=OFF --skip-add-drop-table "$SITEOPS_DB_NAME" |
      gzip -c | gpg --batch --encrypt --recipient "$SITEOPS_RECIPIENT" >"$file"
    test -s "$file"
    out="$SITEOPS_BACKUP_DIR/siteops-$(date -u +%Y%m%dT%H%M%SZ).sql.gz.gpg"
    ln "$file" "$out"
    printf 'Backup saved to %s\n' "$out"
    ;;
  verify)
    [[ -f "${2:-}" ]]
    # No published ports, volumes or outbound network. Container dies with the test.
    db=$(docker run --network none --rm -d --tmpfs /var/lib/mysql \
      -e MYSQL_ALLOW_EMPTY_PASSWORD=yes -e MYSQL_DATABASE=restore_test mysql:8)
    trap 'docker stop --time 2 "$db" >/dev/null' EXIT
    for attempt in {1..90}; do
      if docker exec "$db" mysql -h127.0.0.1 -uroot restore_test -e 'SELECT 1' >/dev/null 2>&1;then break;fi
      sleep 1
    done
    gpg --batch --decrypt -- "$2" | gzip -dc | docker exec -i "$db" mysql --binary-mode -uroot restore_test
    docker exec "$db" mysqlcheck -uroot --check restore_test >/dev/null
    docker exec "$db" mysql -uroot restore_test -e 'SELECT COUNT(*) AS migrations FROM schema_migrations; SELECT COUNT(*) AS websites FROM sites; SELECT COUNT(*) AS sources FROM security_sources;'
    ;;
  *) echo 'Usage: bash scripts/database-recovery.sh backup | verify archive.sql.gz.gpg' >&2; exit 64 ;;
esac
