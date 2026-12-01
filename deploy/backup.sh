#!/usr/bin/env bash
# 每日备份：crontab 加入 `30 3 * * * /opt/lingda/deploy/backup.sh`
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p ../backups
docker compose exec -T postgres pg_dump -U lingda -Fc lingda > "../backups/lingda-$(date +%F).dump"
find ../backups -name 'lingda-*.dump' -mtime +7 -delete
