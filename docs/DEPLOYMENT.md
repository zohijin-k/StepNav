# 배포 아키텍처와 절차

> 공개용 기록: rc.2 시점에 수행한 검증/설계를 보존합니다. 운영 카탈로그·원문·검수 이미지·개인 작업 자료와 아카이브는 공개 저장소에 포함하지 않았습니다. 기재된 과거 배포/업로드 여부는 해당 단계 시점의 기록입니다. 현재 공개 범위는 [README](../README.md) 참조.

대상 독자: StepNav를 실제로 올리고 운영할 사람. 이 문서의 절차는 **로컬에서 재현·검증한 범위**와 **아직 실행하지 않은 범위**를 구분합니다. 실제 호스팅 계정에 배포한 적은 없습니다.

## 1. 구성 요소의 역할

```mermaid
flowchart LR
  subgraph Operator["운영자 작업 공간 (비공개)"]
    Pipeline["Welfare Data Pipeline\n수집 · 검토 · 승인 · 게시 · 철회"]
    Archive[".run/welfare\n원문 보관소"]
    Pipeline <--> Archive
  end
  Pipeline -- "승인본만" --> Catalog["data/catalog.json\ndata/catalog-changelog.json"]
  Catalog --> Build["npm run build\n재현 가능한 번들"]
  Build --> Worker["Worker (운영)\n화면 파일 + 읽기 전용 API"]
  Catalog --> FastAPI["FastAPI + SQLite\n개발 · 검증용 기준 구현"]
  Worker --> Browser["브라우저\n탐색 · 자격 판정 · 경로 계산 · 기록 저장"]
  FastAPI -. "개발 서버에서만" .-> Browser
  Browser --> Official["기관 공식 페이지 (새 탭)"]
```

| 구성 요소 | 역할 | 상태 저장 | 운영에서의 위치 |
| --- | --- | --- | --- |
| **브라우저(프런트엔드)** | 내 상황 저장, 탐색, 자격 판정, 복합 경로 계산, 안내 상태 머신, 지도. 학생 정보는 이 기기 밖으로 나가지 않음 | `localStorage`(기록 `stepnav-v2`, 화면 모드 `stepnav-theme`) | 운영 |
| **Worker** | 화면 파일과 검토된 카탈로그를 한 모듈에 담아 제공. 읽기 전용 조회 API와, 저장하지 않는 판정·경로 계산 API | 없음(무상태) | **운영 호스트** |
| **FastAPI + SQLite** | 같은 API의 Python 기준 구현. JavaScript 엔진과 응답을 교차 검증하고, 카탈로그 파일이 바뀌면 다음 요청에서 다시 읽음 | 공개 카탈로그의 SQLite 캐시(학생 데이터 없음) | 개발·검증. 자체 서버 운영 시 선택 사항 |
| **Welfare Data Pipeline** | 공식 자료 수집, 사람 검토, 승인본 게시, 승인 철회 | 운영자 보관소 `.run/welfare`(비공개) | 운영자 PC. 공개 산출물에 포함하지 않음 |

결정 근거:

- 운영 호스트를 Worker 하나로 둔 이유: 프로필을 서버로 보내지 않는 구조라 서버가 할 일은 파일과 공개 데이터 제공뿐이고, 무상태 모듈 하나는 장애 지점과 운영 부담이 가장 적습니다. 기존 구조를 그대로 확정한 것이며 새로 만든 구성 요소는 없습니다.
- FastAPI를 남긴 이유: JavaScript와 Python 두 구현의 응답 대조가 자격 판정 오류를 잡는 검증 수단이기 때문입니다(`tests/test_api.py`). 운영에 반드시 필요하지는 않습니다.
- 정적 호스팅만으로도 화면은 동작합니다(`dist/web`). 이 경우 API가 없어 화면에 "기본 데이터" 안내가 계속 표시되고 데이터 갱신은 재배포로만 반영됩니다. 가능하면 Worker를 사용하세요.

## 2. 환경 분리

환경은 **빌드가 아니라 실행 시 값**(`STEPNAV_ENV`)으로 정합니다. 검증 환경에서 확인한 번들과 바이트 단위로 같은 파일을 운영에 올리기 위해서입니다.

| | development | staging (검증) | production (운영) |
| --- | --- | --- | --- |
| 실행 방법 | `npm run dev` | `npm run preview` 또는 호스팅의 검증 환경 | 호스팅의 운영 환경 |
| 화면 파일 | 작업 중인 소스 | 빌드된 번들 | 같은 번들 |
| API | FastAPI(프록시) | Worker | Worker |
| API 문서(`/docs`) | 켜짐 | FastAPI일 때 켜짐 | **꺼짐** |
| 검색 엔진 수집 | 차단(`X-Robots-Tag: noindex`) | 차단 | 허용 |
| 보안 헤더·CSP | 적용 | 적용 | 적용(+HTTPS에서 HSTS) |
| 데이터 | `data/catalog.json` | 같은 파일(번들에 포함) | 같은 파일(번들에 포함) |

- 값이 없거나 알 수 없는 값이면 Worker는 **production**으로 동작합니다(설정 누락 시 더 엄격한 쪽). FastAPI는 알 수 없는 값이면 시작을 거부합니다.
- 현재 환경은 `GET /api/health`의 `environment`로 확인합니다. 응답에는 `version`, `dataVersion`, `updatedAt`도 들어 있습니다.
- 세 환경 모두 같은 운영 카탈로그를 씁니다. 테스트용 가상 데이터는 `tests/fixtures/`에만 있고, 운영 카탈로그에 섞이면 계약 검사·빌드·데이터 감사가 실패합니다([데이터 운영](DATA_OPERATIONS.md#5-운영-데이터와-테스트-데이터의-분리)).

## 3. 환경 변수와 민감 설정

**이 서비스에는 비밀 값이 없습니다.** API 키, DB 비밀번호, 분석 ID, 로그인 설정이 없고 외부 서비스로 나가는 서버 요청도 없습니다.

| 변수 | 쓰는 곳 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `STEPNAV_ENV` | Worker, FastAPI, dev, preview | Worker production · dev development · preview staging | 위 표 |
| `STEPNAV_WEB_PORT`, `STEPNAV_API_PORT` | dev, preview, E2E | 8000 / 8001 (preview 8080) | 로컬 포트 |
| `STEPNAV_CATALOG_DB` | FastAPI | `.run/catalog.sqlite3` | 공개 카탈로그 캐시 위치 |
| `STEPNAV_WELFARE_ARCHIVE` | 파이프라인 테스트 | `.run/welfare` | 보관된 원문을 검증하는 테스트가 읽을 보관소 위치. 파이프라인 CLI 자체는 작업 디렉터리의 `.run/welfare`를 사용 |
| `STEPNAV_PLAYWRIGHT_MODULE`, `STEPNAV_BROWSER(S)`, `STEPNAV_AUDIT_*`, `STEPNAV_PERF_*`, `STEPNAV_SCREENSHOTS`, `STEPNAV_PIP_AUDIT` | 검증 도구 | — | 검증 실행 옵션 |

관리 규칙:

- `.env.example`이 전체 목록입니다. `.env`는 `.gitignore`에 있고 어떤 아카이브에도 들어가지 않습니다(소스 아카이브는 허용 목록 방식이고, 운영용 아카이브는 `.env`가 들어 있으면 패키징이 실패).
- 나중에 비밀 값이 생기면 호스팅 플랫폼의 비밀 저장소에 두고 파일에 쓰지 않습니다.
- 운영자 보관소(`.run/`)에는 수집 원문과 검토자 이름이 있으므로 공개 저장소·공개 아카이브에 넣지 않고 별도로 백업합니다.

## 4. 재현 가능한 빌드

필요한 도구: Node.js 22 이상(`.nvmrc`는 26), Python 3.11 이상. 버전이 고정된 의존성은 `package-lock.json`과 `backend/requirements.lock`입니다.

```sh
npm ci
python3 -m venv .venv && .venv/bin/python -m pip install -r backend/requirements.lock
npm run release:verify
```

`release:verify`가 하는 일(결과는 `release/stepnav-<버전>/BUILD_RECORD.json`):

1. 두 번 빌드해 빌드 명세(`dist/build-manifest.json`)가 같은지 확인
2. JavaScript·Python 테스트 전체
3. 운영 데이터 엄격 감사, 운영자 보관소가 있으면 게시 카탈로그 재현 확인
4. (Playwright가 있으면) Chromium·Firefox·WebKit에서 E2E, 운영 번들 여정, 접근성 자동 감사, 성능 예산
5. (`--online`이면) 의존성 취약점 조회
6. 운영용·소스·증빙 아카이브를 두 번 만들어 같은 바이트인지 확인하고 `SHA256SUMS` 작성

재현성의 근거: 빌드는 시간·기기 정보를 넣지 않고, 파일 목록은 `scripts/public-files.mjs`에 고정돼 있으며, 아카이브는 자체 tar 작성기로 정렬된 순서·고정 시각(카탈로그 갱신일)·고정 권한으로 만듭니다. 같은 소스와 같은 Node 버전에서 같은 SHA-256이 나오는 것을 매 실행에서 확인합니다. 다른 Node 주 버전에서는 gzip 구현 차이로 아카이브 해시가 달라질 수 있어 `BUILD_RECORD.json`에 사용한 도구 버전을 남깁니다(압축을 푼 내용은 같아야 합니다).

실행하지 못한 검사는 통과가 아니라 `not-run`으로 기록됩니다.

## 5. 산출물

`release/stepnav-<버전>/`:

| 파일 | 내용 | 용도 |
| --- | --- | --- |
| `…-web.tar.gz` | `dist/web`의 화면 파일 12개 | 정적 호스팅 |
| `…-worker.tar.gz` | `index.js`(Worker 모듈), `build-manifest.json` | **운영 배포** |
| `…-api.tar.gz` | FastAPI 소스, 잠금 파일, 카탈로그 | 자체 서버 운영 시 |
| `…-source.tar.gz` | 개발 소스·테스트·문서 | 개발 인수인계 |
| `…-evidence.tar.gz` | 검수 스크린샷·측정 원본 | 심사·감사 증빙 |
| `SHA256SUMS`, `BUILD_RECORD.json` | 체크섬, 검증 기록 | 무결성 확인 |

운영용 세 아카이브에는 테스트·가상 데이터·파이프라인·검토 기록·조사 메모·문서·스크린샷·환경 파일이 없습니다. 패키징이 경로와 내용을 검사하고 하나라도 있으면 실패합니다(`tests/release.test.mjs`).

받은 쪽의 확인:

```sh
cd release/stepnav-1.0.0-rc.2 && shasum -a 256 -c SHA256SUMS
```

## 6. 배포 절차

> **현재 상태: 미실행.** 아래는 승인 후 수행할 절차입니다. 호스팅 계정·도메인·운영 책임자가 정해지지 않았고, 배포 승인이 없어 실행하지 않았습니다. `deploy/wrangler.toml.example`은 검증되지 않은 예시입니다.

Worker는 `export default { fetch(request, env) }` 형식의 Web 표준 모듈이라 이 형식을 실행하는 호스팅이면 됩니다. 필요한 설정은 `STEPNAV_ENV` 하나입니다.

1. **후보 확정** — `npm run release:verify`가 `passed`인지 확인하고 `BUILD_RECORD.json`과 `SHA256SUMS`를 보관합니다.
2. **검증 환경 배포** — `…-worker.tar.gz`를 `STEPNAV_ENV=staging`으로 올립니다.
3. **검증 환경 확인**
   - `GET /api/health` → `environment: "staging"`, 기대한 `version`·`dataVersion`
   - 응답 헤더에 `content-security-policy`, `x-frame-options: DENY`, `x-robots-tag: noindex`
   - 실제 휴대전화(특히 iOS Safari)로 [QA 문서](QA_REPORT.md#6-실기기-점검표)의 점검표 수행
   - 호스팅이 텍스트 응답을 압축(gzip/br)하는지 확인(안 하면 첫 로딩 전송량이 약 4배)
4. **운영 승인** — [Release Gate](RELEASE_GATE.md)의 외부 승인 항목을 책임자가 확인합니다.
5. **운영 배포** — **같은 파일**을 `STEPNAV_ENV=production`으로 올립니다. 다시 빌드하지 않습니다.
6. **운영 확인** — `environment: "production"`, `x-robots-tag` 없음, HTTPS에서 `strict-transport-security` 있음, 첫 화면·검색·안내·공식 링크 한 번씩.

배포 전 로컬에서 운영 번들을 그대로 실행해 볼 수 있습니다.

```sh
npm run build
STEPNAV_ENV=staging npm run preview     # http://127.0.0.1:8080
```

## 7. 롤백

| 상황 | 방법 |
| --- | --- |
| 새 코드에 문제 | 직전 버전의 `…-worker.tar.gz`를 다시 올립니다. 무상태라 데이터 이전이 없습니다. 학생 기록은 기기에 있고, 기록 형식 버전이 같으면 그대로 읽습니다. |
| 새 데이터에 문제 | `npm run welfare -- revoke …` → `publish` → 빌드 → 배포([데이터 운영](DATA_OPERATIONS.md#4-롤백)). 급하면 직전 버전 번들을 먼저 올립니다. |
| 기록 형식이 바뀐 릴리스 | 새 버전이 저장한 기록을 옛 버전이 읽지 못할 수 있습니다. 1.0.0-rc.1과 1.0.0-rc.2는 Phase 5와 같은 형식(`RECORD_VERSION` 3)이라 해당 없습니다. 형식을 바꾸는 릴리스는 CHANGELOG에 명시합니다. |

## 8. 운영 점검

- **상태 확인**: `GET /api/health`(200, `status: "ok"`). 외부 모니터링을 붙인다면 이 주소만 주기적으로 조회하면 됩니다.
- **로그**: Worker는 요청 본문이나 학생 상황을 기록하지 않습니다. 호스팅 플랫폼이 접속 기록(IP·시각·주소)을 남기는지는 플랫폼 설정에 따르며, 개인정보 처리 안내에 반영해야 합니다([초안](legal/PRIVACY_NOTICE_DRAFT.md)).
- **데이터 최신성**: 30일마다 출처 재확인([데이터 운영](DATA_OPERATIONS.md#2-최신성-정책)). 재확인이 밀리면 화면이 스스로 "확인한 지 오래됨"을 표시합니다.
- **의존성**: 분기마다 `npm run release:verify -- --online`으로 취약점 조회.

## 9. 확인하지 못한 것

- 실제 호스팅 플랫폼에서의 배포, 압축, HTTP/2, 환경 변수 연결, 도메인·HTTPS 설정
- `.openai/hosting.json`은 비어 있어 이전 호스팅 설정을 이어받을 정보가 없습니다
- `deploy/wrangler.toml.example`은 실행해 보지 않은 예시입니다
- 운영 중 접속 기록의 보관 기간과 접근 권한(플랫폼·운영 주체가 정해져야 함)
