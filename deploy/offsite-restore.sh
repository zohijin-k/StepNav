#!/usr/bin/env bash
# StepNav 서버 밖 백업을 되찾아 옵니다 (Phase 11). 내려받고 검증하는 데까지만 하며, 운영 데이터를 바꾸지 않습니다.
#
#   deploy/offsite-restore.sh list                  외부 저장소에 있는 사본 목록
#   deploy/offsite-restore.sh fetch 폴더 [파일이름]   사본(생략하면 가장 최근 것)을 폴더에 내려받아 복호화하고 검증
#
# 검증까지 통과하면 복원 명령을 화면에 보여 줍니다. 복원은 있던 데이터를 옆으로 옮기고 덮어쓰는 일이라 운영자가 직접 실행합니다.
# 설정은 offsite-backup.sh 와 같습니다(/etc/stepnav/offsite.env). 새 서버에서는 이 파일과 암호 문구를 먼저 되살려야 합니다:
# 암호 문구가 없으면 외부 사본은 읽을 수 없습니다.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
ENV_FILE=${STEPNAV_OFFSITE_ENV:-/etc/stepnav/offsite.env}
COMPOSE_ENV=${STEPNAV_COMPOSE_ENV:-$here/stepnav.env}
PROJECT=${STEPNAV_COMPOSE_PROJECT:-stepnav}
RCLONE_IMAGE=${STEPNAV_RCLONE_IMAGE:-rclone/rclone:1.76.0}
NETWORK=${STEPNAV_OFFSITE_DOCKER_NETWORK:-}
REMOTE=stepnavoffsite:

fail() { echo "offsite-restore: $*" >&2; exit 1; }
[ -r "$ENV_FILE" ] || fail "설정 파일을 읽을 수 없습니다: $ENV_FILE"
rclone() { docker run --rm --env-file "$ENV_FILE" ${NETWORK:+--network "$NETWORK"} "$@"; }
compose() { docker compose -p "$PROJECT" -f "$here/compose.yaml" --env-file "$COMPOSE_ENV" "$@"; }

case "${1:-}" in
  list)
    rclone "$RCLONE_IMAGE" --config "" lsf "$REMOTE" --files-only --include 'stepnav-backup-*.tar.gz' --format tsp | sort -k1
    ;;
  fetch)
    dest=${2:-}; name=${3:-}
    [ -n "$dest" ] || fail "내려받을 폴더를 적어 주세요: offsite-restore.sh fetch 폴더 [파일이름]"
    mkdir -p "$dest"; dest=$(cd "$dest" && pwd)
    if [ -z "$name" ]; then
      name=$(rclone "$RCLONE_IMAGE" --config "" lsf "$REMOTE" --files-only --include 'stepnav-backup-*.tar.gz' | sort | tail -1)
    fi
    case "$name" in stepnav-backup-*.tar.gz) ;; *) fail "외부 저장소에서 백업 파일을 찾지 못했습니다." ;; esac
    rclone -v "$dest:/out" "$RCLONE_IMAGE" --config "" copy "$REMOTE" /out --include "$name" --retries 3 >/dev/null || fail "내려받기에 실패했습니다: $name"
    [ -s "$dest/$name" ] || fail "내려받은 파일이 없습니다: $dest/$name"
    # 운영 이미지의 검증 명령으로 확인합니다(파일 목록과 SHA-256). 내려받은 파일만 읽으며 운영 데이터는 바꾸지 않습니다.
    compose run --rm -T --no-deps -v "$dest:/in:ro" --entrypoint node ops /app/pipeline/cli.mjs backup verify "/in/$name" || fail "내려받은 백업이 검증에 실패했습니다: $name"
    cat <<MSG

검증을 통과했습니다: $dest/$name
복원하려면(있던 운영 데이터는 .replaced-<시각> 으로 옮겨집니다) 운영자가 직접 실행하세요:
  docker compose -p $PROJECT -f $here/compose.yaml --env-file $COMPOSE_ENV stop ops web
  docker compose -p $PROJECT -f $here/compose.yaml --env-file $COMPOSE_ENV run --rm -T --no-deps -v "$dest:/in:ro" ops node /app/pipeline/cli.mjs restore "/in/$name" --force
  docker compose -p $PROJECT -f $here/compose.yaml --env-file $COMPOSE_ENV up -d
MSG
    ;;
  *) fail "사용법: offsite-restore.sh list | fetch 폴더 [파일이름]" ;;
esac
