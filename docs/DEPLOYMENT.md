# 배포·백업·복구 절차

[deploy/compose.yaml](../deploy/compose.yaml)이 가리키는 운영 절차 문서입니다. 아래 순서는 코드([scripts/ops.mjs](../scripts/ops.mjs), [scripts/workspace.mjs](../scripts/workspace.mjs), [pipeline/backup.mjs](../pipeline/backup.mjs), [pipeline/cli.mjs](../pipeline/cli.mjs))에서 확인한 동작을 기준으로 정리했습니다. 이 공개 저장소에는 운영 카탈로그와 출처 레지스트리가 없으므로 운영 이미지는 이 저장소만으로 빌드되지 않습니다(`deploy/Dockerfile`의 `node scripts/build.mjs`가 `data/catalog.json`을 요구합니다). 실제 배포는 대학·기관 자료의 이용과 재게시 권한을 확인한 뒤 별도 승인을 받아 진행합니다.

## 구성

| 프로세스 | 실행 명령 | 쓰는 것 | 상태 확인 |
| --- | --- | --- | --- |
| `web` 학생 서비스 | `ops.mjs --role service --edition public` | 없음(데이터 볼륨을 읽기 전용으로 연결) | `GET /api/health` |
| `ops` 예약 수집·운영자 콘솔 | `workspace.mjs` 후 `ops.mjs --role ops --accounts` | `/srv/stepnav` 아래 `data/`·`.run/` | `GET /healthz` (200 정상, 503 지연·정지) |
| `caddy` (선택) | `--profile tls` | 인증서 볼륨 | — |

데이터 디렉터리(`/srv/stepnav`)의 내용은 다음과 같습니다.

| 경로 | 내용 | 백업 포함 |
| --- | --- | --- |
| `data/catalog.json`, `data/catalog-changelog.json`, `data/pipeline/reviewed.json` | 마지막 발행 결과 | 포함 |
| `data/` 나머지(레지스트리·이용 정책 등) | 릴리스와 함께 배포되는 기준 자료. 시작할 때마다 코드에서 다시 복사됨 | 제외(코드에서 복원) |
| `.run/welfare/` | 수집 원문, 후보, 검토 결정, 실행 기록, 발행 기록 | 포함 |
| `.run/published/` | 내부 카탈로그 저장소(버전 파일, 현재 포인터, 활성화 이력) | 포함 |
| `.run/public/` | 공개용 카탈로그 저장소 | **제외** — `ops`가 시작할 때 내부 저장소에서 다시 만듭니다. 공개 저장소의 활성화 이력(`history.jsonl`)은 복구 후 새로 시작합니다. |
| `.run/ops/operators.json`, `audit.log*` | 운영자 계정(scrypt 해시)과 감사 기록 | 포함 |
| `.run/ops/admin-token`, `status.json`, `ops.log` | 시작 토큰, 프로세스 상태, 운영 로그 | 제외 |
| `.run/backups/` | 예약 백업 파일 | 해당 없음 |

## 첫 배포

1. 운영 작업본에서 `npm ci`, `npm run test:operational`, `npm run test:backend:operational`, `npm run data:audit`를 통과시킵니다.
2. `cp deploy/stepnav.env.example deploy/stepnav.env` 후 값을 채웁니다. 파일은 `.gitignore` 대상입니다. 온통청년 API 키는 이 파일에만 두고, 수집은 `STEPNAV_YOUTH_COLLECTION=disabled`로 시작합니다.
3. `docker compose -f deploy/compose.yaml --env-file deploy/stepnav.env up -d --build`
4. 운영자 계정을 만듭니다: `docker compose -f deploy/compose.yaml --env-file deploy/stepnav.env exec ops node /app/pipeline/cli.mjs operator add 이름`
5. `curl -fsS http://127.0.0.1:8080/api/health`와 `curl -fsS http://127.0.0.1:8090/healthz`로 두 프로세스를 확인합니다.

## 새 릴리스

새 이미지가 시작되면 `workspace.mjs`가 기준 자료를 새 릴리스 것으로 바꾸고, 발행 결과 세 파일은 그대로 둡니다. 출처 레지스트리의 로컬 상태 결정(수집 중단 등)은 새 레지스트리로 옮겨집니다. 교체 전에 아래 "수동 백업"을 먼저 만듭니다.

## 백업

- **예약 백업**: `STEPNAV_BACKUP_DIR`가 설정되면 `ops`가 수집 실행 뒤 가장 최근 백업이 `STEPNAV_BACKUP_HOURS`(기본 24)시간보다 오래됐을 때 백업을 만들고 바로 검증합니다. 검증에 통과하면 최신 `STEPNAV_BACKUP_KEEP`(기본 14)개만 남깁니다. 결과는 `ops.log`의 `backup`·`backup-failed` 줄과 콘솔에 보입니다.
- **수동 백업**: `... exec ops node /app/pipeline/cli.mjs backup` → 파일 경로, 크기, SHA-256, `verified`를 출력합니다.
- **검증**: `... exec ops node /app/pipeline/cli.mjs backup verify 파일` — 매니페스트의 파일별 SHA-256, 원문 누락, 카탈로그의 데이터 버전을 다시 확인합니다. 내용이 맞지 않으면 `"ok": false`와 문제 목록을 출력하고 종료 코드 2입니다. 압축이 깨지거나 잘려서 열 수조차 없는 파일은 오류 메시지(`incorrect data check`, `unexpected end of file` 등)와 종료 코드 1로 끝납니다. 어느 쪽이든 0이 아니면 그 파일로 복구하지 않습니다.
- 백업 파일은 tar.gz이고 암호화되지 않습니다. 권한은 0600입니다. 운영자 계정의 비밀번호 해시와 감사 기록의 접속 주소가 들어 있으므로 호스트 밖으로 옮길 때는 접근이 제한된 곳에 둡니다.

## 복구

1. `ops`를 멈춥니다: `docker compose ... stop ops`. 복구 함수는 잠금이 있으면 거부하지만, 실행과 실행 사이의 예약 수집기는 잠금을 잡고 있지 않으므로 반드시 먼저 멈춥니다.
2. 백업을 검증합니다: `docker compose ... run --rm ops node /app/pipeline/cli.mjs backup verify 파일`
3. 복구합니다: `docker compose ... run --rm ops node /app/pipeline/cli.mjs restore 파일 --force`. 기존 `.run/welfare`·`.run/published`는 `*.replaced-<시각>`으로, 기존 발행 파일은 `data/.replaced-<시각>/`으로 옮겨지고 지워지지 않습니다. 검증에 실패한 백업은 아무것도 바꾸지 않고 거부됩니다.
4. `docker compose ... up -d ops web` — `ops`가 시작할 때 내부 저장소를 발행 파일에 맞추고 공개 저장소를 다시 만듭니다.
5. `/healthz`가 200인지 확인합니다(`/healthz`는 프로세스 상태만 알려 주고 데이터 버전은 담지 않습니다). 데이터 버전은 `docker compose ... exec ops node /app/pipeline/cli.mjs store verify`의 `liveVersion`이 `backup verify`가 출력한 `dataVersion`과 같은지로 확인합니다. 학생 서비스의 `/api/health`에 나오는 `dataVersion`은 외부 제공 권한이 확인된 제도만으로 다시 계산한 공개판 버전이라 내부 버전과 다를 수 있습니다. 공개판 버전은 `cli.mjs editions`의 공개 버전과 비교합니다.

## 공개 저장소에서 재현할 수 있는 복구 연습

`npm test`에 포함된 [tests/public-operations.mjs](../tests/public-operations.mjs)의 `8 recovery drill`이 가상 스테이징 작업본에서 위 3단계를 실행합니다. 발행 → 백업·검증 → 카탈로그 절반 쓰기·상태 파일 비우기·원문 삭제 → 손상된 백업(잘림·변조) 거부 → `--force` 복구 → 바이트 비교 → 수집·발행·롤백 재개 순서입니다. 컨테이너 안의 실제 명령 순서는 Docker 데몬이 필요해 이 저장소의 검증 범위 밖입니다.

## 로컬 연습 기록 (2026-12-14, 합성 데이터)

이 문서의 백업·복구 절차를 컨테이너 없이 같은 CLI 명령으로 따라 했습니다. 데이터 디렉터리는 공개 테스트 하니스(`tests/fixtures/pipeline/synthetic-project.mjs`)로 가상 공지를 수집·승인·발행해 만든 스테이징 작업본이고, 이후 어떤 프로세스도 수집하지 않도록 모든 출처를 `needs-review`로 두었습니다.

| 단계 | 결과 |
| --- | --- |
| `cli.mjs backup` | 파일 12개, `verified: true`, 권한 0600 |
| `cli.mjs backup verify` | `ok: true`, 종료 코드 0 |
| 내용을 바꾼 백업 / 압축이 깨진 백업 / 잘린 백업 | 종료 코드 2(`changed: data/catalog.json`) / 1 / 1. 내용을 바꾼 백업으로 `restore --force`를 해도 아무것도 바뀌지 않음 |
| 카탈로그 절반 자르기·상태 파일 비우기 후 `restore` (`--force` 없음) | 거부, 종료 코드 1 |
| 잠금 디렉터리가 있을 때 `restore --force` | 거부(`stop the scheduler before restoring`) |
| `restore --force` | 발행 파일 3개·상태 파일·운영자 계정 SHA-256이 백업 전과 같음, 손상본은 `.run/welfare.replaced-*`, `data/.replaced-*`로 보존 |
| `ops.mjs --role ops --no-scheduler --accounts`가 떠 있는 동안 `restore --force` | **성공함** — 1단계의 "반드시 먼저 멈춘다"가 필요한 이유 |
| `/healthz` | 200, `{"ok":true,"scheduler":"off",...}` — 데이터 버전 없음(5단계를 그에 맞게 고침) |

Compose 경로(3~5단계의 `docker compose ...`)는 합성 데이터로 재현되지 않습니다. 운영 이미지 빌드의 `node scripts/build.mjs`가 운영 카탈로그(`dataset: operational`)만 받으므로 스테이징 데이터를 넣으면 `Catalog dataset does not match the build`로 멈춥니다. 이것은 가상 데이터가 운영 이미지에 들어가지 않게 하는 의도된 차단이며, 합성 데이터를 운영용으로 표시해 우회하지 않았습니다. `docker compose -f deploy/compose.yaml --env-file deploy/stepnav.env.example config -q`(구성 문법 확인)는 통과했습니다.

## 운영 로그

| 파일 | 한 줄의 내용 | 크기 제한 |
| --- | --- | --- |
| `.run/welfare/scheduler.log` | 수집 실행마다 상태, 수집·실패 건수, 실패한 출처의 레지스트리 ID·실패 분류·HTTP 상태(`failedSources`), 신규 후보, 발행 결과, 저장소 버전 | 5 MB마다 새 파일, 이전 3개 보관 |
| `.run/ops/ops.log` | `start`, `tick`, `backup`, `backup-failed`, `lock-cleared`, `stalled`, `stop` | 같음 |
| `.run/ops/audit.log` | 로그인 성공·실패·잠금, 운영자 변경 요청(경로·결정 종류·성공 여부), 로그아웃 | 같음 |
| `.run/published/history.jsonl` | 카탈로그 버전 활성화(시각, 버전, 이전 버전, 계기, 실행자) | 버전 수만큼 |
| 컨테이너 표준 출력 | `tick` 요약 JSON, 예기치 않은 오류 | Docker `json-file` 10 MB × 3 |

로그에는 비밀번호, 세션 ID, 시작 토큰, API 키, 학생 프로필을 쓰지 않습니다. 학생 서비스는 요청 내용을 기록하지 않습니다. 감사 기록에는 운영자의 접속 주소가 남습니다.

## 검토에서 확인한 남은 과제

- 예약 백업은 같은 데이터 볼륨(`/srv/stepnav/.run/backups`)에 만들어집니다. 볼륨이나 디스크를 잃으면 백업도 함께 잃습니다. 호스트 밖 복사 절차는 아직 없습니다.
- `scripts/ops.mjs`와 `tests/production-readiness.test.mjs`는 `deploy/systemd/` 유닛 파일을 가리키지만 현재 브랜치에는 없습니다. 이 파일들(비밀값 없는 템플릿)은 `develop` 이력의 `84fc622`~`f81f41b`에 있었고 `7b1dea8`에서 삭제되었습니다. 운영 회귀 `9 separation`이 이 파일을 읽어 실패하는 원인입니다.
- 복구 후 공개 저장소의 활성화 이력은 이어지지 않습니다(위 표).
- Compose 구성을 실제로 띄워 보는 확인은 운영 데이터가 있는 작업본에서만 할 수 있습니다(위 로컬 연습 기록). 공개 저장소에서는 구성 문법 확인과 README의 합성 Worker 컨테이너 확인까지만 했습니다.
