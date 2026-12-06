#!/usr/bin/env bash
# StepNav 서버 밖 백업 (Phase 11). 서버(호스트)에서 하루 한 번 실행합니다: deploy/systemd/stepnav-offsite-backup.timer
#
# 하는 일
#   1. ops 컨테이너가 만든 가장 최근 백업 파일을 고릅니다. 없거나 STEPNAV_OFFSITE_MAX_AGE_HOURS(기본 26)보다 오래됐으면 새로 만듭니다.
#   2. 그 파일을 컨테이너 안에서 검증합니다(backup verify). 검증에 실패하면 올리지 않습니다.
#   3. rclone 컨테이너로 외부 저장소(S3 호환: Cloudflare R2, Backblaze B2 등)에 올립니다. 데이터 볼륨은 읽기 전용으로 붙이고,
#      파일은 올리기 전에 rclone crypt 로 암호화됩니다(저장소에는 암호문만 남습니다).
#   4. 올린 파일을 원본과 대조합니다(cryptcheck). 맞지 않으면 실패로 끝납니다.
#   5. STEPNAV_OFFSITE_KEEP_DAYS(기본 90)일이 지난 외부 사본을 지웁니다. 단, 사본이 STEPNAV_OFFSITE_MIN_KEEP(기본 7)개
#      이하이면 지우지 않습니다.
# 성공하면 마지막 줄에 JSON 한 줄을 남기고 0 으로 끝납니다. 어느 단계든 실패하면 0 이 아닌 값으로 끝나며 아무것도 지우지 않습니다.
#
# 설정: /etc/stepnav/offsite.env (deploy/offsite.env.example 참고, 소유자만 읽기). 비밀 값은 이 스크립트와 저장소에 두지 않습니다.
# 이 스크립트는 서버 밖으로 "보내기만" 합니다. 되찾아 오는 것은 deploy/offsite-restore.sh 입니다.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
ENV_FILE=${STEPNAV_OFFSITE_ENV:-/etc/stepnav/offsite.env}
COMPOSE_ENV=${STEPNAV_COMPOSE_ENV:-$here/stepnav.env}
PROJECT=${STEPNAV_COMPOSE_PROJECT:-stepnav}
RCLONE_IMAGE=${STEPNAV_RCLONE_IMAGE:-rclone/rclone:1.76.0}
NETWORK=${STEPNAV_OFFSITE_DOCKER_NETWORK:-}          # 검증용: 저장소 대역이 도커 네트워크 안에 있을 때만
MAX_AGE_HOURS=${STEPNAV_OFFSITE_MAX_AGE_HOURS:-26}
KEEP_DAYS=${STEPNAV_OFFSITE_KEEP_DAYS:-90}
MIN_KEEP=${STEPNAV_OFFSITE_MIN_KEEP:-7}
REMOTE=stepnavoffsite:
BACKUPS=/srv/stepnav/.run/backups

fail() { echo "offsite-backup: $*" >&2; exit 1; }
[ -r "$ENV_FILE" ] || fail "설정 파일을 읽을 수 없습니다: $ENV_FILE"
[ -r "$COMPOSE_ENV" ] || fail "compose 설정 파일을 읽을 수 없습니다: $COMPOSE_ENV"
# 저장소 열쇠와 암호가 든 파일입니다. 다른 계정이 읽을 수 있으면 실행하지 않습니다.
mode=$(stat -c '%a' "$ENV_FILE" 2>/dev/null || stat -f '%Lp' "$ENV_FILE")
case "$mode" in *00) ;; *) fail "$ENV_FILE 의 권한이 $mode 입니다. chmod 600 으로 바꾸세요." ;; esac
grep -q '^RCLONE_CONFIG_STEPNAVOFFSITE_TYPE=crypt$' "$ENV_FILE" || fail "외부 사본은 암호화해야 합니다: RCLONE_CONFIG_STEPNAVOFFSITE_TYPE=crypt 가 필요합니다."

compose() { docker compose -p "$PROJECT" -f "$here/compose.yaml" --env-file "$COMPOSE_ENV" "$@"; }
cli() { compose exec -T ops node /app/pipeline/cli.mjs "$@"; }
rclone() { docker run --rm --env-file "$ENV_FILE" ${NETWORK:+--network "$NETWORK"} -v "${PROJECT}_stepnav-data:/data:ro" "$RCLONE_IMAGE" --config "" "$@"; }
# 가장 최근 백업의 이름과 만든 지 몇 시간 됐는지. 호스트에 node 가 없어도 되도록 컨테이너의 node 로 읽습니다.
newest() { cli backup list --out "$BACKUPS" | compose exec -T ops node -e '
  let text = ""; process.stdin.on("data", chunk => text += chunk).on("end", () => {
    const list = JSON.parse(text), last = list.at(-1);
    console.log(last ? last.name + " " + Math.floor((Date.now() - Date.parse(last.createdAt)) / 3600000) : "");
  });'; }

read -r name age <<<"$(newest)" || true
if [ -z "${name:-}" ] || [ "${age:-999}" -ge "$MAX_AGE_HOURS" ]; then
  cli backup --out "$BACKUPS" >/dev/null || fail "새 백업을 만들지 못했습니다."
  read -r name age <<<"$(newest)"
fi
[ -n "${name:-}" ] || fail "올릴 백업 파일이 없습니다."
case "$name" in stepnav-backup-*.tar.gz) ;; *) fail "백업 파일 이름이 예상과 다릅니다: $name" ;; esac

cli backup verify "$BACKUPS/$name" >/dev/null || fail "백업 검증에 실패했습니다. 올리지 않습니다: $name"
rclone copy /data/.run/backups "$REMOTE" --include "$name" --immutable --retries 3 --low-level-retries 5 >/dev/null || fail "올리기에 실패했습니다: $name"
rclone cryptcheck /data/.run/backups "$REMOTE" --include "$name" --one-way >/dev/null 2>&1 || fail "올린 사본이 원본과 다릅니다: $name"

count=$(rclone lsf "$REMOTE" --files-only --include 'stepnav-backup-*.tar.gz' | wc -l | tr -d ' ')
removed=0
if [ "$count" -gt "$MIN_KEEP" ]; then
  old=$(rclone lsf "$REMOTE" --files-only --include 'stepnav-backup-*.tar.gz' --min-age "${KEEP_DAYS}d" | wc -l | tr -d ' ')
  # 오래된 것을 지운 뒤에도 MIN_KEEP 개가 남을 때만 지웁니다.
  if [ "$old" -gt 0 ] && [ $((count - old)) -ge "$MIN_KEEP" ]; then
    rclone delete "$REMOTE" --include 'stepnav-backup-*.tar.gz' --min-age "${KEEP_DAYS}d" >/dev/null || fail "오래된 외부 사본을 지우지 못했습니다."
    removed=$old
  fi
fi
printf '{"event":"offsite-backup","at":"%s","file":"%s","remoteCopies":%s,"removed":%s,"verified":true}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$name" "$((count - removed))" "$removed"
