> README 간결화 이전의 전체 실행 화면·기술 설명·측정 조건·기여 기록을 보존한 상세 문서입니다. 실행 명령은 저장소 루트 기준입니다. 현재 상태와 최신 검증 요약은 [README](../README.md)를 참고하세요.

<h1 align="center"><img src="../favicon.svg" width="38" height="38" alt=""> StepNav</h1>

<p align="center"><strong>학생의 상황에 맞는 지원정책을 찾아 신청 순서까지 안내하는 정책 길찾기 도구입니다.</strong></p>

<p align="center">
  <img src="screenshots/student-service-overview.webp" width="100%" alt="왼쪽은 정책 검색 결과와 지도 마커를 함께 보여 주는 데스크톱 화면, 오른쪽은 지도와 현재 신청 단계를 보여 주는 모바일 화면">
  <br>
  <sub><a href="screenshots/desktop-search.webp">데스크톱 정책 탐색</a> · <a href="screenshots/mobile-guidance.webp">모바일 신청 안내</a> · 가상 정책 데모</sub>
</p>

교내 지원 제도와 전북·전국 청년정책은 여러 기관에 흩어져 있습니다. 공고를 찾은 뒤에도 자격 요건, 모집 기간, 먼저 해야 할 신청을 각각 확인해야 합니다. StepNav는 조건과 목적에 맞는 정책을 한 화면에서 비교하고, 공식 신청처까지 이어지는 단계를 지도에 표시합니다.

학생 화면은 2026년 12월 7일 KST를 기준으로 실행한 가상 정책 데모입니다. 화면의 지도는 정책과 신청 단계의 관계를 보여줍니다.

> **이 저장소에 있는 것과 없는 것.** 이 저장소는 학생 화면·경로 엔진·데이터 파이프라인의 코드와, 그것을 확인하는 가상 데이터(공개 데모용 가상 카탈로그 12건, 엔진 검증용 합성 카탈로그 9건, `[fixture]` 가상 공지, 운영 파일 형식 예시의 가상 제도 2건)로만 이루어져 있습니다. `[fixture]` 공지의 주소는 실제 대학 도메인에 존재하지 않는 `/fixture/` 경로나 가상 게시물 번호(`9000xx`)를 붙인 가짜 주소이고, 테스트는 이 주소로 네트워크 요청을 보내지 않습니다. README의 화면과 이 저장소에서 실행되는 모든 테스트는 가상 데이터를 씁니다. 실제 기관 자료를 수집·검토한 운영 데이터(카탈로그, 조사 원본과 수동 조사 제도, 출처 레지스트리, 검토 기록, 수집 원문)는 대학·기관 자료의 이용 및 재게시 권한이 확인되지 않아 공개하지 않으며, 이 저장소만으로는 실데이터 서비스를 빌드하거나 실행할 수 없습니다. 실데이터로 운영 중인 공개 서비스는 없고, 공개 주소의 데모는 아래처럼 자체 작성한 가상 데이터만 씁니다.

**포트폴리오 문서:** [StepNav 포트폴리오](STEPNav_PORTFOLIO.md)(문제·사용자 여정·설계 근거·검증과 한계) · [크롤링 근거](CRAWLING_EVIDENCE.md)(수집기 10개 역량의 코드·테스트·실제 실행 기록과 재현 절차) · [데이터 권리](DATA_RIGHTS.md)(출처별 이용 조건, 법령 검토, 공개·운영 데이터 분리)

## 공개 시연 및 데이터 이용 범위

- [StepNav 가상 정책 데모](https://step-nav.vercel.app/)에서 지도형 탐색, 경로 비교, 신청 단계 안내를 체험할 수 있습니다. 지도와 제도 데이터는 시연용이며 실제 기관의 신청·선발과 관계없습니다. 이 데모는 `npm run build:vercel`로 만들며, 빌드 스크립트가 자체 작성 가상 카탈로그(`demo/catalog.mjs`, 가상 제도 12건) 외의 데이터, 비공개 파일, 예약 데모 주소(`stepnav-demo.invalid`) 밖의 링크가 산출물에 들어가면 빌드를 멈춥니다. 모든 링크는 데모 안내 페이지로 이어집니다. 확인: `npm test`(`tests/public-vercel-demo.mjs`), `npm run test:e2e`, 로컬 미리보기 `npm run build:vercel && npm run preview:vercel`.
- 운영자 콘솔의 수집·정규화·발행 기술은 가상 입력으로 재현할 수 있습니다. 실제 출처의 수집 가능성과 원문 재배포 가능성은 별도로 판단하며, 전북대 제도 자료의 이용 권한은 확인되지 않았습니다. 권한 확인이 끝나기 전에는 실제 기관 원문을 포함한 새 공개 카탈로그를 발행하지 않습니다.
- 문서에 언급한 수집 수치·화면은 해당 검증 시점 및 명시된 스냅샷·합성 입력 범위에 한하며, 현재 공개 데모의 실시간 자료라는 의미가 아닙니다.

## 핵심 기능

- **정책 탐색과 자격 판정** — 학적·전공·거주지·연령·고용 상태를 바탕으로 교내·전북·전국 정책을 검색하고 범위를 필터링합니다. 입력과 대조한 결과를 지원 조건 일치, 불일치, 추가 확인으로 나눠 근거를 표시합니다.
- **복합 경로 비교** — 신청 목표에 맞는 단일·복합 경로를 제안하고, 선행 신청과 중복 수혜 제한, 소요일, 한국 시간 모집 마감을 반영합니다. [복합 경로 비교 화면](screenshots/composite-comparison.webp)
- **신청 안내와 재탐색** — 각 단계에서 서류·체크리스트·공식 링크를 확인합니다. 정책이 바뀌거나 마감되면 대안을 제안합니다. 내 상황과 진행 기록은 브라우저에 저장되며, 진행 기록은 파일로 내보내고 복원할 수 있습니다.
- **운영자 콘솔** — 출처 관리, 수집 이력과 오류, 정규화 전후와 유사 정책 비교, 발행 미리보기 및 롤백을 제공합니다. 계정 모드에서는 조회 권한과 변경 권한을 분리합니다. [콘솔 화면](#운영자-콘솔)

<table width="100%">
  <tr>
    <td align="center" valign="top" width="33%">
      <a href="screenshots/mobile-search.webp"><img src="screenshots/mobile-search.webp" width="100%" alt="모바일에서 지원금을 검색해 정책 목록과 조건 판정 결과를 확인하는 화면"></a><br>
      <sub>정책 탐색</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <a href="screenshots/mobile-comparison.webp"><img src="screenshots/mobile-comparison.webp" width="100%" alt="모바일에서 추천 경로의 제도 순서와 소요 단계를 지도에서 비교하는 화면"></a><br>
      <sub>복합 경로</sub>
    </td>
    <td align="center" valign="top" width="33%">
      <a href="screenshots/mobile-guidance.webp"><img src="screenshots/mobile-guidance.webp" width="100%" alt="모바일 지도에서 현재 위치와 다음 단계 안내를 함께 보는 화면"></a><br>
      <sub>신청 안내</sub>
    </td>
  </tr>
</table>


| 데스크톱 정책 탐색 | 데스크톱 복합 경로 비교 |
| --- | --- |
| [![데스크톱에서 정책 검색 결과와 지도를 함께 확인하는 화면](screenshots/desktop-search.webp)](screenshots/desktop-search.webp) | [![데스크톱에서 신청 순서와 복합 경로를 확인하는 화면](screenshots/composite-comparison.webp)](screenshots/composite-comparison.webp) |

## 기술 스택

| 영역 | 기술과 역할 |
| --- | --- |
| 프론트엔드 | HTML, CSS, JavaScript ES Modules로 학생 화면, 반응형 SVG 정책 지도, 운영자 콘솔을 구현합니다. 브라우저 경로 엔진과 `localStorage`가 학생 설정과 안내 상태를 처리합니다. |
| 백엔드 | Python·FastAPI·Uvicorn이 카탈로그와 판정·경로 API를 제공합니다. Worker 번들은 Web Fetch API로 정적 자산과 API를 제공하고 브라우저와 JavaScript 엔진을 공유합니다. |
| 데이터 수집 | Node.js·Fetch·jsdom으로 HTML과 JSON을 처리합니다. CSV의 Windows-949 디코딩에는 Python 표준 라이브러리를 사용합니다. PDF는 원본 해시를 검토 추출본에 연결합니다. |
| 데이터 저장 | 정규화 후보, 승인, 실행 상태와 카탈로그 버전을 파일로 관리합니다. FastAPI는 카탈로그 조회용 SQLite 캐시를 갱신합니다. |
| 테스트 | Node.js 테스트 러너와 Python `unittest`·FastAPI 테스트 클라이언트로 회귀를, Playwright로 브라우저 여정과 UI·접근성·성능을 확인합니다. |
| 인프라 | Docker Compose의 학생 Worker와 운영 프로세스를 분리합니다. Caddy는 학생 서비스의 선택적 TLS 리버스 프록시입니다. FastAPI 개발 서버와 운영 Worker는 별도 실행 경로입니다. |

## 시스템 아키텍처

```mermaid
flowchart TD
  S["예약 스케줄러 · 출처 주기와 백오프"] --> C["출처 레지스트리 · 수집기"]
  O["운영자 콘솔"] -->|수동 수집 요청| C
  C --> H["HTML · 목록과 상세"]
  C --> A["온통청년 Open API"]
  C --> F["CSV · 행과 인코딩"]
  C --> P["PDF · 원본 해시와 검토 추출본"]
  H --> N["공통 정책 필드 정규화 · 원본 해시"]
  A --> N
  F --> N
  P --> N
  N --> D["공식 ID · 서명 · 이전 값 비교"]
  D --> Q["검토 대기열과 수집 이력"]
  Q --> O
  O -->|승인 후 별도 발행| V["카탈로그 컴파일 · 발행 전 감사"]
  V --> R["버전 파일 · 활성 포인터 · 변경 이력"]
  R -. 과거 승인 집합으로 롤백 .-> V
  R --> API["FastAPI · SQLite 캐시"]
  R --> E["외부 이용허락과 공개 발행 승인 확인"]
  E --> W["공개 카탈로그 · Worker"]
  API --> UI["학생 UI · 검색 및 지도"]
  W --> UI
  UI --> JS["브라우저 엔진 · 자격 · 경로 · 재탐색"]
  JS <--> L["기기 내 설정과 단계 기록"]
  API --> PY["명시적 경로 API · Python 엔진"]
```

[기술 설계](ARCHITECTURE.md) · [수집기](../pipeline/adapters.mjs) · [스케줄러](../pipeline/scheduler.mjs) · [발행 저장소](../pipeline/store.mjs) · [복합 경로 엔진](../lib/welfare-router.js)

## 운영자 콘솔

아래는 Mission 05의 격리 실행에서 캡처한 가상 수집·발행 자료입니다. 화면을 선택하면 큰 이미지로 볼 수 있습니다.

<table width="100%">
  <tr>
    <td align="center" valign="top" width="50%">
      <a href="screenshots/console-sources.webp"><img src="screenshots/console-sources.webp" width="100%" alt="출처별 수집 방식, 이용허락과 최근 수집 상태를 보여 주는 운영자 콘솔"></a><br>
      <sub>출처 관리</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <a href="screenshots/console-collection.webp"><img src="screenshots/console-collection.webp" width="100%" alt="예약 수집과 수동 수집의 결과, 정규화 수, 신규 후보와 오류 건수를 보여 주는 이력"></a><br>
      <sub>수집 실행 이력</sub>
    </td>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <a href="screenshots/console-normalization.webp"><img src="screenshots/console-normalization.webp" width="100%" alt="정책 검토 상세에서 이용허락, 발행 승인 상태와 기존 게시값 및 정규화 값을 대조하는 표"></a><br>
      <sub>정규화·검토</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <a href="screenshots/console-releases.webp"><img src="screenshots/console-releases.webp" width="100%" alt="현재 카탈로그 버전, 발행 전 확인 항목 및 발행·되돌림 이력을 보여 주는 화면"></a><br>
      <sub>발행·롤백</sub>
    </td>
  </tr>
</table>

## 데이터 파이프라인과 경로 탐색

정책브리핑 목록·상세 HTML과 온통청년의 페이지별 JSON, 한국장학재단 CSV, 전주시 PDF가 공통 검토 흐름으로 들어갑니다. 제목, 자격, 기간, 지원 내용, 공식 링크를 공통 필드로 옮기고 확인할 수 없는 값은 `Unknown`으로 남깁니다. PDF의 구조화 입력은 검토자가 확인한 원본 해시에 연결합니다. 한 출처에서 불완전한 응답이 오면 기존 후보와 마지막 성공 기록을 보존하고 같은 실행의 다른 출처를 처리합니다. 출처마다 실제로 수집을 실행했는지, 이용 권한이 확인됐는지는 [크롤링 근거](CRAWLING_EVIDENCE.md#1-수집-경로별-실제-실행-기록-운영-기록)와 [데이터 권리](DATA_RIGHTS.md)에 구분해 두었습니다. 대학 공지 HTML은 이용 승낙이 확인되지 않아 실제로 수집하지 않았습니다.

명시적인 조건 불일치가 있으면 제외하고, 입력이나 근거가 부족하면 추가 확인을 표시합니다. 검색 순위는 목적과 정책명의 일치, 분야, 자격 및 모집 기간을 함께 고려합니다. 복합 경로는 확인된 선행 관계와 필요 일수를 적용해 신청 순서를 계산합니다. 정책 버전이나 조건이 바뀌면 남은 경로를 다시 계산하고 완료한 단계 ID를 유지합니다. 일반 학생 화면의 검색·판정·경로 계산은 브라우저에서 실행됩니다. [판정과 검색](../lib/engine.js) · [진행 기록](../lib/navigation.js) · [Python 경로 API](../backend/router.py)

## 기술적 문제 해결

| 문제 | 원인 | 해결 | 이 저장소에서 확인하는 방법 |
| --- | --- | --- | --- |
| 반복 수집의 중복 후보 | 같은 공고가 실행마다 다시 들어옵니다. | 출처·공식 ID의 관찰 기록과 정규화 내용의 서명을 비교합니다. [중복 감지](../pipeline/detect.mjs) | 같은 가상 공지를 6번 다시 수집해도 신규 후보 0건 ([public-pipeline](../tests/public-pipeline.mjs) `2 duplicates`). |
| 같은 제목의 다른 모집 회차 | 제목과 기관이 같아도 기간과 자격이 달라질 수 있습니다. | 공식 ID를 유지하고 기간·자격 등의 비교 근거를 운영자에게 보여줍니다. [후보 비교](../pipeline/catalog-review.mjs) | 이 사례의 공개 테스트는 없습니다. 비교 화면 코드만 공개되어 있습니다. |
| 발행 중 카탈로그 불일치 | 준비한 이력과 서비스의 현재 카탈로그가 서로 다른 시점에 기록될 수 있습니다. | 잠금 안에서 미리보기 버전을 재확인하고, 감사 후 카탈로그와 활성 버전을 전환합니다. [발행 코드](../pipeline/publisher.mjs) | 카탈로그 교체 직전에 디스크 오류를 주입해 발행 파일 3개의 바이트가 그대로인지, 재시도하면 발행되는지 확인합니다 ([public-pipeline](../tests/public-pipeline.mjs) `4 publish`). |
| 이용허락과 발행 승인 혼동 | 검토를 통과해도 외부 제공 조건이 확인되지 않을 수 있습니다. | 출처의 이용 조건과 자료별 공개 발행 승인으로 공개판을 따로 구성합니다. [공개 투영](../pipeline/editions.mjs) | 경로 단위 권한이 없거나 공개 승인 대기인 가상 제도가 공개판과 그 변경 이력에서 빠지는지 확인합니다 ([public-build](../tests/public-build.mjs)). |
| 재탐색·롤백 후 진행 분실 | 모집 마감이나 자격 변경으로 추천 경로의 구성이 바뀝니다. | 브라우저의 진행 상태를 정책·신청 단계 ID로 보존하고 새 경로 계산에 반영합니다. [재탐색 테스트](../tests/public-fixture.mjs) | 제도 삭제·조건 변경 후 재탐색에서 완료한 단계가 유지되는지([public-fixture](../tests/public-fixture.mjs)), 저장 기록의 버전 이전과 손상 처리([public-progress](../tests/public-progress.mjs))를 확인합니다. |


## 테스트 및 성능

### 이 저장소에서 재현할 수 있는 검증

아래는 이 공개 저장소만으로(운영 데이터·API 키·네트워크 없이) 실행되는 테스트입니다. 모든 입력은 합성 카탈로그와 `[fixture]` 가상 공지입니다. 결과는 2026-12-14(성능 표는 2026-12-13), Apple M2·macOS·Node.js 26.13.1·Python 3.14에서 실행한 값입니다.

| 명령 | 내용 | 결과 |
| --- | --- | --- |
| `npm test` | 합성 Worker 번들·API, 경로 엔진 경계 사례, 온통청년 어댑터에 더해 크롤러의 HTML 파싱·요청 간격·수집 주기([public-crawler](../tests/public-crawler.mjs)), 데이터 파이프라인의 실패 경로([public-pipeline](../tests/public-pipeline.mjs)): 출처·원문 해시·버전, 수집 실패와 재시도 간격, 접근 제한, 중복 수집, 변경·삭제 감지, 승인·반려·보류·수정·철회, 발행 장애와 롤백. 복구 연습·저장소 전환·운영 로그([public-operations](../tests/public-operations.mjs)), 손으로 계산한 검색 점수·경로 점수·마감 경계·순환 감지([public-algorithms](../tests/public-algorithms.mjs)), 진행 기록 저장·손상·버전 이전·가져오기([public-progress](../tests/public-progress.mjs)), 검토자·발행자 이름이 브라우저로 가는 파일에 들어가지 않는지, 운영 전용 수동 조사 제도 파일의 분리([public-manual-programs](../tests/public-manual-programs.mjs)) | 62개 통과 |
| `npm run test:backend` | FastAPI 합성 카탈로그 응답·판정·입력 검증 | 3개 통과 |
| `npm run test:e2e` | Chromium 학생 여정(데스크톱·모바일), 손상된 저장값과 저장 공간 부족([public-storage](../tests/public-storage.e2e.mjs)) | 6개 통과 |
| `npm run test:perf:fixture` | 합성 데이터 9건의 엔진·API 응답 시간([perf-fixture](../tests/perf-fixture.mjs)) | 아래 표 |

| 측정 (합성 9건, 200회 중앙값 / p95) | 결과 |
| --- | --- |
| 검색 순위 계산 `recommend` | 0.03 ms / 0.05 ms (같은 9건을 100배 복제한 900건: 2.0 ms / 2.5~3.1 ms, 50회) |
| 복합 경로 계산 `planWelfareRoutes` | 0.12 ms / 0.2~0.3 ms (900건: 1.8~1.9 ms / 2.1~2.2 ms, 50회) |
| Worker `POST /api/routes/plan` 프로세스 내부 / 루프백 HTTP | 0.17 ms / 0.38 ms (중앙값) |
| Worker `GET /api/programs?q=` 프로세스 내부 / 루프백 HTTP | 0.04 ms / 0.15 ms (중앙값) |

세 번 반복 실행한 범위입니다. 합성 데이터가 작아 실제 카탈로그·실제 네트워크의 응답 시간을 뜻하지 않습니다. `npm run test:operational`, `npm run test:backend:operational`, `npm run data:audit`, `npm run test:perf`는 공개 저장소에 없는 운영 데이터(`data/catalog.json`, `data/pipeline/sources.json` 등)를 읽으므로 이 저장소에서는 실패하거나 실행할 테스트가 없습니다(운영 회귀 21개 중 12개가 실패: 11개는 운영 데이터 파일이 없어서, 1개는 이 브랜치에서 삭제된 `deploy/systemd/` 템플릿을 읽어서). 배포·백업·복구 절차와 운영 로그는 [배포 문서](DEPLOYMENT.md), 학생 사용성 평가 계획은 [평가 계획](USABILITY_TEST_PLAN.md)에 있습니다.

### 운영 작업본의 결과를 싣지 않은 이유

실데이터 재생 건수, 운영 데이터 회귀 개수, 저사양 모바일 성능처럼 비공개 운영 작업본에서 기록한 수치는 그 근거 자료(수집 보관본, 운영 카탈로그, 측정 원본)가 이 저장소에 없어 누구도 여기서 다시 확인할 수 없으므로 README에 싣지 않습니다. 측정 방법은 [성능 측정 코드](../tests/perf.e2e.mjs), [학생 접근성 검사](../tests/ui-audit.e2e.mjs), [콘솔 접근성 검사](../tests/admin-audit.e2e.mjs)로 공개되어 있습니다.

## 로컬 실행

### 학생 데모와 합성 테스트

Node.js 22 이상과 Python 3.14 검증 환경을 기준으로 합니다. GitHub에서 `develop` 브랜치를 선택해 소스를 받습니다. GitHub 기본 브랜치는 공모전 제출판입니다.

```bash
git clone --branch develop --single-branch https://github.com/zohijin-k/StepNav.git StepNav
cd StepNav
npm ci --ignore-scripts --no-audit --no-fund
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.lock
npm test
npm run test:backend
npm run preview:fixture
```

출력된 주소(기본 `http://127.0.0.1:8080`)에서 **로컬 검증용 가상 데이터** 표시를 확인합니다. **내 상황**에서 재학을 선택한 뒤 **지원금**을 검색하고 **복합 경로 비교 → 이 경로로 안내 시작**을 엽니다. 단계를 완료한 뒤 **나의 경로**에서 진행 상태를 확인합니다. 화면의 모집 가능 여부는 실행 날짜에 따라 바뀝니다. 마감 경계와 재탐색은 위 합성 테스트에서 고정 시각으로 재현합니다.

합성 미리보기는 환경 파일과 API 키 없이 실행됩니다. 포트가 사용 중이면 `STEPNAV_WEB_PORT=8088 npm run preview:fixture`를 사용합니다. 로컬 환경 변수는 [설정 예시](../.env.example)에 정리되어 있습니다. 운영 계정과 수집 키는 별도 운영 환경에서 관리합니다.

### 공개 브라우저 검증

Chromium을 한 번 설치한 뒤 `npm run test:e2e`로 데스크톱과 모바일 뷰포트에서 정책 검색, 복합 경로 비교, 안내 단계 저장을 검증합니다. 테스트는 합성 Worker를 루프백에서 실행하고 외부 요청을 차단합니다.

```bash
npx playwright install chromium
npm run test:e2e
```

`npm test`는 합성 Worker의 파일 목록과 해시, API 응답, 운영 빌드와 합성 데이터의 분리, 출처별 공개 승인 조건도 검증합니다. [번들 검증 코드](../tests/public-build.mjs) `npm run test:e2e`의 저장소 시험은 `127.0.0.1:8242`를 씁니다(`STEPNAV_STORAGE_E2E_PORT`로 변경).

### 운영자 콘솔 재현

가상 공지와 별도 조회 계정으로 기존 콘솔을 루프백에서 실행합니다. 수집 이력과 정규화 후보를 열 수 있으며 발행과 롤백은 위의 합성 캡처로 확인할 수 있습니다. 데모를 종료하면 임시 계정과 자료가 정리됩니다. [가상 콘솔 실행 명령](ARCHITECTURE.md#가상-데이터로-운영자-콘솔-실행) · [권한 검증](../tests/production-readiness.test.mjs)

기존 검토 자료를 넣은 권한 있는 작업본에서는 `STEPNAV_ENV=development npm run ops -- --role ops --no-scheduler --accounts`로 예약 수집 없이 콘솔을 엽니다. 계정 설정은 [CLI 구현](../pipeline/cli.mjs)을 참고합니다.

### Docker에서 합성 Worker 확인

운영용 이미지는 권한을 확인한 별도 카탈로그가 필요합니다. 아래 명령은 합성 Worker 파일만 읽기 전용으로 연결하고 컨테이너 네트워크를 끈 채 카탈로그 응답을 검증합니다. 이미지가 로컬에 없으면 Docker가 먼저 가져옵니다.

```bash
npm run build:fixture
docker run --rm --network none \
  --mount "type=bind,source=$PWD/dist-fixture/server/index.js,target=/fixture.mjs,readonly" \
  node:22-bookworm-slim node --input-type=module -e '
    import worker from "/fixture.mjs";
    const response = await worker.fetch(new Request("http://127.0.0.1/api/health"),
      { STEPNAV_ENV: "development" }, {});
    const health = await response.json();
    if (!response.ok || health.dataset !== "synthetic" || health.programs !== 9) process.exit(1);
    console.log(health.dataset, health.programs);
  '
```

[운영용 Compose 구성](../deploy/compose.yaml) · [격리 스케줄러 교체 검증](../scripts/verify-scheduler-container.mjs)

### 권한 있는 운영 작업본의 명령

아래 명령은 운영 카탈로그, 출처별 승인 기록 또는 별도 검증 스크립트가 있는 운영 작업본에서 사용합니다. 공개 작업본에서는 위의 합성 검증 명령을 사용합니다. `release`, `release:verify`, `test:release`, `test:demo`, `package:local`은 이 저장소의 `package.json`에 없고 운영 작업본에만 있습니다.

| 명령 | 필요한 범위 |
| --- | --- |
| `npm run build:public`, `npm run release` | 외부 제공이 승인된 정책과 출처 정책을 사용한 서비스 빌드 및 릴리스 패키징 |
| `npm run release:verify` | 운영 회귀, 데이터 감사 및 버전별 릴리스 산출물 검증 |
| `npm run test:release`, `npm run test:demo` | 운영 빌드와 운영 카탈로그를 사용하는 릴리스 및 시연 여정 검증 |
| `npm run package:local` | 운영 파일이 포함될 수 있는 구형 내부 패키징. 호환 목적으로만 보존 |
| `npm run test:operational`, `npm run test:backend:operational`, `npm run test:audit`, `npm run test:perf` | 운영 데이터와 별도 테스트 입력으로 수행하는 회귀, 접근성 및 성능 검증 |

## 검증 범위와 한계

이 작업본은 포트폴리오용 로컬 시연입니다. 합성 정책은 실제 신청이 불가합니다. 실데이터 공개판의 구성은 권한 기록이 있는 운영 작업본에서만 확인할 수 있습니다. 실제 제도는 해당 기관이 신청과 최종 선발을 처리합니다. 최신 공고 전수 확인, API 계정별 운영 한도, 상시 운영 환경, 모바일 실기기·스크린리더 검증은 남아 있습니다. 실제 학생 대상 사용성 평가는 하지 않았으며 [계획](USABILITY_TEST_PLAN.md)만 있습니다. 예약 백업은 데이터와 같은 볼륨에 저장되고 호스트 밖 복사 절차는 아직 없습니다([배포 문서](DEPLOYMENT.md#검토에서-확인한-남은-과제)).

`portfolio/hardening` 브랜치에서 추가한 공개 테스트·측정 스크립트·운영 문서 보강은 AI 코딩 도구(Claude)로 작성했고, 저장소 소유자가 지시하고 검토했습니다.
