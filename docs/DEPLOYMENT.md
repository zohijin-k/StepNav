# 배포·백업·복구 절차

[deploy/compose.yaml](../deploy/compose.yaml)이 가리키는 운영 절차 문서입니다. 아래 순서는 코드([scripts/ops.mjs](../scripts/ops.mjs), [scripts/workspace.mjs](../scripts/workspace.mjs), [pipeline/backup.mjs](../pipeline/backup.mjs), [pipeline/cli.mjs](../pipeline/cli.mjs))에서 확인한 동작을 기준으로 정리했습니다. 이 공개 저장소에는 운영 카탈로그와 출처 레지스트리가 없으므로 운영 이미지는 이 저장소만으로 빌드되지 않습니다(`deploy/Dockerfile`의 `node scripts/build.mjs`가 `data/catalog.json`을 요구합니다). 실제 배포는 대학·기관 자료의 이용과 재게시 권한을 확인한 뒤 별도 승인을 받아 진행합니다(출처별 상태는 [데이터 권리](DATA_RIGHTS.md)).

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

## 공개 가상 데모 (Vercel)

현재 작업 브랜치의 [발행 전 검토](PUBLIC_DEMO_CANDIDATES.md)에서는 `demo/release.json`으로 데이터 종류를 명시합니다. 아래 표는 현재 선택된 자체 작성판 기준입니다. 공개 출처판은 제도별 출처 근거와 해당 버전의 별도 발행 승인이 모두 있어야 빌드됩니다. 검토 후보는 자동으로 포함되지 않습니다.

공개 주소(`step-nav.vercel.app`)에는 운영 서비스가 아니라 정적 가상 데모만 올립니다. 운영 Worker·콘솔·수집기와 코드 경로가 따로입니다.

| 항목 | 값 |
| --- | --- |
| Vercel 설정 | `vercel.json`: 빌드 `npm run build:vercel`, 출력 `dist/vercel`, 설치 `npm ci --ignore-scripts`, `/api/*` 읽기 전용 정적 JSON rewrite, 보안 헤더(페이지 CSP와 같아야 빌드 통과), `develop` 브랜치 배포 끔 |
| 데이터 | `demo/catalog.mjs`의 자체 작성 가상 제도 12건만. `data/` 운영 파일은 읽지 않음 |
| 빌드가 멈추는 경우 | 카탈로그가 `synthetic`·`demo`가 아니거나 ID가 `synthetic-demo-`가 아님, 링크 호스트가 `stepnav-demo.invalid`가 아님, 산출물 파일 목록이 정해진 28개와 다름, JSON에 운영 데이터셋 표시나 실제 학교명, 코드에 허용 목록 밖 외부 호스트, 엔진·CSS 바이트 변경, `vercel.json` 헤더·빌드 설정 불일치 |
| 학생 화면 차이 | 상단 "StepNav 공개 시연용 가상 데이터 · 실제 신청 불가" 띠, 학교명 "가상대학 · 시연", `noindex`, 모든 링크 → `/demo-info.html`, 브라우저 저장 키 `stepnav-demo-v1` |
| 로컬 확인 | `npm run build:vercel && npm run preview:vercel` (Vercel rewrite·헤더를 흉내 내는 로컬 서버) |
| 자동 확인 | `npm test`의 `tests/public-vercel-demo.mjs`(운영 파일 미끼를 둔 사본에서 빌드, 결함 주입 6가지, 미리보기 응답·헤더), `npm run test:e2e`의 `tests/public-vercel-demo.e2e.mjs`(Chromium 데스크톱·모바일 여정, 외부 요청 0) |

이력: 공모전 제출판(`main`, `b3d1a47`)에 있던 빌드를 `develop`(`84fc622`)이 지웠고, 2026-12-15 `portfolio/hardening`에서 현재 화면 코드에 맞춰 되살렸습니다. 카탈로그 설명 문구에서 대회명을 뺐기 때문에 `dataVersion`이 지금 공개 데모와 다릅니다(`2026-12-04.6d54514e6dff` → `2026-12-04.b93875f38b73`). Vercel 대시보드의 Ignored Build Step이 운영(`main`)만 빌드하므로 이 브랜치를 push해도 Preview는 만들어지지 않고, `main`에 병합해야 공개 데모가 새로 빌드됩니다(2026-12-14 설정 조회 기준).

## 운영 작업본에만 두는 파일: 수동 조사 제도

`scripts/prepare-data.mjs`의 운영 카탈로그 생성(`manualCatalog()`)은 조사 원본 `data/research-evidence.json`과 함께 **`data/manual-programs.json`**을 읽습니다. 카탈로그 형태로 직접 작성한 제도를 담는 파일입니다. 이용·재게시 권한이 확인되지 않은 대학 제도 2건이 예전에는 이 스크립트 안에 직접 적혀 있었는데, 공개 소스에서 분리하면서 이 파일로 옮겼습니다.

| 항목 | 내용 |
| --- | --- |
| 위치 | 운영 작업본의 `data/manual-programs.json`. 다른 운영 데이터처럼 `.gitignore` 대상이라 커밋되지 않습니다(`git check-ignore -v data/manual-programs.json`로 확인). |
| 형식 | [`data/manual-programs.example.json`](../data/manual-programs.example.json) — 가상 제도 2건으로 채운 예시입니다. `{"dataset":"operational","prepend":[제도…],"append":[제도…]}`. `prepend`는 조사 원본의 제도 앞에, `append`는 뒤에 붙습니다. 각 제도는 [카탈로그 계약](../lib/catalog.js)을 따르고, 파일에 적힌 그대로 카탈로그에 들어갑니다. |
| 예시를 그대로 복사하면 | 예시의 `dataset`이 `"example"`이라 생성이 거부됩니다. 가상 제도가 운영 카탈로그에 섞이지 않게 하려는 장치입니다. |
| 파일이 없으면 | `node scripts/prepare-data.mjs`와 운영 카탈로그를 쓰는 `pipeline/cli.mjs` 명령이 "`data/manual-programs.json is missing`" 메시지와 함께 종료 코드 1로 멈추고 아무 파일도 쓰지 않습니다. `npm run data:audit`는 같은 메시지를 담은 `reproducible` 오류로 실패합니다. 운영 `ops`의 예약 수집은 실행마다 `status: "error"`와 이 메시지를 `ops.log`에 남기고, 학생 서비스는 마지막 발행본을 그대로 제공합니다. 조사 원본(`data/research-evidence.json`)이 없을 때와 같은 방식입니다. 파일이 없다고 해서 두 제도를 조용히 뺀 카탈로그를 발행하지는 않습니다. |
| 두 제도 없이 발행하려면 | `{"dataset":"operational","prepend":[],"append":[]}`로 파일을 만듭니다. 카탈로그 내용이 바뀌므로 데이터 버전이 바뀌고, `prepare-data.mjs`를 실행하면 변경 이력에 두 제도의 삭제가 기록됩니다. |
| 영향 없는 경로 | `npm run build:fixture`, `npm test`, `npm run test:e2e`, 스테이징 하니스는 이 파일을 읽지 않습니다(`tests/public-manual-programs.mjs`). |
| 이미지·호스트 | `deploy/Dockerfile`은 `data/`를 통째로 복사하고, `workspace.mjs`는 시작할 때마다 이 파일을 다른 기준 자료와 함께 데이터 디렉터리에 복사합니다. 따로 할 일은 없습니다. git에 없는 파일이므로 운영 작업본에서 조사 원본과 함께 따로 보관합니다. |

**운영 작업본으로 옮기는 순서** (한 번만 하면 됩니다)

1. 이 변경을 받기 **전에** 운영 작업본 루트에서, 지금 코드에 적혀 있는 두 제도를 그대로 파일로 옮깁니다. 이 변경이 들어오기 전 커밋이면 `HEAD` 대신 어느 커밋이든 됩니다(예: `4ae7326`).

   ```sh
   git show HEAD:scripts/prepare-data.mjs | node --input-type=module -e '
   import {readFileSync, writeFileSync} from "node:fs";
   const lines = readFileSync(0, "utf8").split("\n").filter(line => /^programs\.(unshift|push)\(\{/.test(line));
   if (lines.length !== 2) throw Error("expected two program lines, found " + lines.length);
   const prepend = [], append = [];
   new Function("programs", lines.join("\n"))({unshift: p => prepend.push(p), push: p => append.push(p)});
   writeFileSync("data/manual-programs.json", JSON.stringify({dataset: "operational", prepend, append}, null, 2) + "\n");
   console.log("prepend", prepend.map(p => p.id), "append", append.map(p => p.id));'
   ```

2. 변경을 받은 뒤 `node scripts/prepare-data.mjs`가 `Catalog … unchanged.`를 출력하는지 확인합니다. 옮긴 내용이 같으면 카탈로그가 바이트 단위로 같고 데이터 버전도 바뀌지 않습니다. 이어서 `npm run data:audit`를 실행합니다.
3. `git status`에 `data/manual-programs.json`이 나오지 않는지 확인합니다.

두 제도의 접수 마감일은 이미 지났습니다. 다음 회차를 싣거나 두 제도를 뺄지는 해당 부서의 재게시 승낙 여부와 함께 운영자가 정합니다.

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
