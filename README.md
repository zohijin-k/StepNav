# StepNav

**거주지와 필요한 지원을 입력하면 관련 정책을 찾고, 담당 기관에 물어볼 내용부터 신청 결과까지 한 경로에서 관리하는 웹서비스**

**[전국 복지 검색](https://stepnav-public-sources.vercel.app/)** · [전북 청년정책](https://stepnav-public-sources.vercel.app/jeonbuk.html) · [대학생 지원제도](https://stepnav-public-sources.vercel.app/students.html) · [데이터 처리 과정](#데이터-처리-과정) · [로컬 실행](#로컬-실행)

도청에서 전북 청년정책 가이드북을 내비게이션처럼 만들 수 있겠냐는 질문을 받고 전북 청년을 첫 대상으로 정했습니다. AI 코딩 도구를 활용해 기획하고 개발한 개인 프로젝트입니다. 정부나 지자체의 공식 서비스가 아닙니다.

## 전국 복지 검색

2026년 12월 21일 수집한 정부24와 복지로 중앙·지자체 원자료 16,162건에서 **14,834건**을 공개했습니다. 공개본에는 정부24 10,064건과 복지로 중앙 457건, 지자체 4,821건의 출처가 남아 있습니다. 같은 사업으로 묶은 508건은 한 번만 셉니다. 이미 마감된 것으로 확인된 공고와 날짜를 해석하기 어려운 일부 자료는 제외했습니다.

**전북 청년**에서 전주시를 고르고 목적지에 `면접 정장`을 입력해 보세요. 지원 기관의 상세 페이지를 열거나 **안내 시작**을 눌러 문의할 내용을 확인할 수 있습니다. 전국과 전북은 경로를 공유하며 대학생 화면의 기존 기록은 별도로 유지됩니다.

시·도 선택은 소관 기관 기준입니다. 중앙부처 등 지역 미분류 정책은 전국에서 검색하세요. 수집 당시의 자료를 검토해 발행하며 실시간 모집 여부나 자격을 보장하지 않습니다. 접수 전에는 해당 기관의 최신 공고를 확인하세요.

## 기획 의도

전주에서 면접을 앞둔 청년이 정장을 빌리고 싶다면 어떤 사업명을 검색해야 할까요? 전주시 사업을 찾더라도 전북 전역에서 이용할 수 있는 사업은 놓치기 쉽습니다. 책자에서 원하는 사업을 찾아도 올해 모집이 끝났는지, 어떤 서류가 필요한지 다시 확인해야 합니다.

StepNav에서는 **내 상황이 출발지이고 필요한 지원이 목적지**입니다. 전북 가이드북 로컬판에서 `전주에서 면접`을 입력하면 전주시와 전북 공통 사업을 함께 찾습니다. 정책을 고르면 책자에서 확인할 수 있는 조건과 담당 기관에 물어볼 내용을 구분해 보여 줍니다. 다음에 돌아왔을 때는 어디까지 확인했는지 이어서 볼 수 있습니다.

## 실행 화면

[![전북 청년정책 내비게이션 첫 화면. 5개 분야에 속한 418개 사업을 지도와 목록으로 탐색합니다.](docs/screenshots/jeonbuk-home.webp)](docs/screenshots/jeonbuk-home.webp)

*전북판 로컬 화면 · 2026년 가이드북 수록 사업 418건. 지도는 지원 분야와 신청 순서를 나타냅니다. 각 숫자는 책자에 실린 사업 수이며 현재 모집 여부는 기관 공고에서 확인해야 합니다.*

| 길찾기 | 안내 | 나의 경로 |
| :---: | :---: | :---: |
| [![전주시와 전북 공통 사업에서 면접 지원을 검색한 화면](docs/screenshots/jeonbuk-search.webp)](docs/screenshots/jeonbuk-search.webp) | [![면접 정장 대여의 지원 대상과 문의 순서를 확인하는 화면](docs/screenshots/jeonbuk-guide.webp)](docs/screenshots/jeonbuk-guide.webp) | [![기관에 문의한 정책을 답변 대기로 저장한 화면](docs/screenshots/jeonbuk-saved.webp)](docs/screenshots/jeonbuk-saved.webp) |
| 지역과 목적에 맞는 사업 찾기 | 지원 조건과 문의 사항 확인 | 답변 대기부터 결과 확인까지 기록 |

*모바일 화면은 가상 정책으로 시연했습니다. 세 탭에서 분야명은 같은 자리에 두고, 경로와 저장 건수만 바뀌도록 했습니다.*

### 어디에서 체험할 수 있나요?

| 범위 | 데이터 | 이용 방법 |
| --- | --- | --- |
| [전국 복지](https://stepnav-public-sources.vercel.app/) | 정부24·복지로 14,834건 | 지역·분야·키워드 검색, 원문 확인, 문의·신청 진행 기록 |
| [전북 청년](https://stepnav-public-sources.vercel.app/jeonbuk.html) | 전국 공개본 중 전북 청년·대학생 관련 57건 | 전북 14개 시·군과 도 공통 정책 탐색 |
| [전국 대학생](https://stepnav-public-sources.vercel.app/students.html) | 공개 검토를 마친 지원제도 13건 | 브라우저에서 관심 공고 등록, 준비 서류 확인, 신청 기록 관리, 일정 내보내기 |
| 전북 가이드북 로컬판 | 2026년 가이드북 418건 | 별도 자료가 있는 로컬 환경에서 시·군별 탐색, 원문 쪽수 확인, 문의와 신청 관리 |
| [기관 자료 검색](docs/DIRECTORY_OPERATIONS.md) | 정부24, 복지로 중앙·지역, 온통청년 통합 색인 | 로컬에서 공고 검색, 출처 비교, 변경 사항 확인 |

전북판의 원문 PDF와 추출 자료, 기관 검색 색인은 저장소와 공개 배포에서 제외합니다. 전국과 전북은 [선별·검증 스크립트](scripts/finder-release.mjs)에 고정한 공개본만 사용합니다. 대학생 화면에는 [공개 대상 목록](demo/release.json)과 [승인 기록](demo/approvals.json)이 일치한 자료만 포함합니다.

## 전북 가이드북 로컬판의 핵심 기능

- **지역과 상황으로 찾기** · 전북 14개 시·군 중 한 곳을 선택하면 전북 공통 129건을 함께 검색합니다. 현재 거주지를 바꾸지 않고 다른 지역의 정책도 살펴볼 수 있습니다.
- **생활 용어로 검색하기** · ‘면접옷’과 ‘면접 정장’처럼 표현이 다른 검색어를 연결합니다. 제목과 본문에 다른 가중치를 주고, 구직 중인 사용자에게는 구직자 대상 사업을 먼저 보여 줍니다.
- **근거를 따라 확인하기** · 사업명과 지역이 비슷한 기관 자료를 책자 원문과 함께 보여 줍니다. 다른 회차의 모집 기간이나 신청 주소가 섞이지 않도록 두 자료를 구분합니다.
- **문의한 곳부터 이어가기** · 답변 대기, 서류 준비, 신청, 결과 확인을 직접 기록합니다. 기록은 해당 브라우저에 저장되며 실제 접수와 선발은 담당 기관에서 진행합니다.

## 데이터 처리 과정

```mermaid
flowchart LR
  A["전북 청년정책 가이드북 PDF"] --> B["사업 단위 추출 · 쪽수 보존"]
  C["정부24 · 복지로 · 온통청년"] --> D["JSON · XML 정규화"]
  D --> E["중복 검사 · 기관 색인"]
  B --> F["지역과 사업명 대조"]
  E --> I["출처 선별 · 날짜 검증 · 공개 필드 추출"]
  I --> J["전국 복지 · 전북 청년 검색"]
  J --> H
  E --> F
  F --> G["전북판 검색 · 근거 확인"]
  G --> H["문의 · 신청 기록"]
```

### 같은 이름의 사업을 어디까지 묶을까?

| 문제 | 구현과 검증 |
| --- | --- |
| 같은 사업명이 여러 시·군에 등장 | [전북판 변환기](scripts/jeonbuk-guide.mjs)에서 책자 쪽수와 항목 번호로 사업을 구분합니다. 지역과 사업명이 일치하는 기관 공고도 관련 자료로만 연결합니다. |
| 기관마다 다른 형식과 중복 공고 | [수집·정규화](scripts/directory.py) 단계에서 제목과 기관을 대조하고 알려진 조건이 충돌하면 따로 보관합니다. 묶은 뒤에도 원문 ID를 남깁니다. |
| 갱신 중 공고나 주요 필드가 대량으로 사라짐 | [색인 교체 검사](scripts/directory_store.py)에서 누락을 감지하면 새 색인 반영을 보류하고 기존 자료를 유지합니다. |
| 공고가 바뀐 뒤 기존 확인 기록을 재사용할 위험 | [신청 기록 관리](scripts/directory-browser.mjs)에서 일정, 조건, 서류, 신청 방법을 구분합니다. 서류만 바뀐 경우 다른 항목의 기록은 유지합니다. |

**2026년 12월 21일 로컬 검증**에서 기관 원문 20,162건을 공고 19,633건으로 통합했습니다. 전북 가이드북 418건 중 81건에 관련 기관 자료 98건이 연결됐습니다. 연결 건수는 사업의 동일성이나 현재 접수를 보장하지 않습니다.

[수집 및 HTML 크롤링 기록](docs/CRAWLING_EVIDENCE.md) · [데이터 이용 범위](docs/DATA_RIGHTS.md) · [기관 색인 운영과 복구](docs/DIRECTORY_OPERATIONS.md)

## 시스템 아키텍처

| 영역 | 기술과 역할 |
| --- | --- |
| 수집과 가공 | Python으로 가이드북 항목과 기관 자료를 구조화합니다. Node.js와 jsdom으로 HTML 게시물을 수집·분석합니다. |
| 검색과 안내 | [JavaScript 검색](scripts/jeonbuk-ui.mjs)으로 지역과 검색어를 해석합니다. [SVG 지도](lib/welfare-map.js)에서 경로를 그리며 상세 경로는 다익스트라 알고리즘으로 계산합니다. |
| 저장과 복구 | [브라우저 저장소와 Web Locks](app.js)를 활용해 탭 사이의 기록 충돌을 줄입니다. |
| 서버와 배포 | 전북 가이드북은 로컬 Node.js 서버에서 동작합니다. 공개 데모는 [Vercel 정적 빌드](scripts/build-vercel-demo.mjs)로 제공합니다. FastAPI와 SQLite는 별도의 카탈로그 조회와 경로 검증에 사용합니다. |
| 검증 | Node.js 테스트, Python unittest, Playwright로 데이터 처리와 브라우저 이용 흐름을 검사합니다. GitHub Actions에서 [공개판 검사](.github/workflows/public.yml)를 실행합니다. |

## 검증 결과

2026년 12월 21일 로컬에서 확인한 결과입니다.

| 검사 | 통과 | 확인한 내용 |
| --- | ---: | --- |
| `npm test` | 161/161 | 수집, 중복 처리, 검색 순위, 자료 공개 조건 |
| `npm run test:backend` | 29/29 | API 응답, 수집 실패, 색인 교체와 복구 |
| `STEPNAV_WEBKIT=1 npm run test:e2e` | 49/49 | 추천 목록이 열린 상태의 검색 버튼, 신청 이력 복원, 변경 알림, 공개 데모 |
| `npm run test:jeonbuk` | 5/5 | 가이드북 전체 항목 검사, 시·군별 검색, 지도 좌표, 문의 기록 복원 |

가이드북 원문 연계는 로컬 시연 단계입니다. 공개 운영 전에는 원문 이용 범위와 사업별 최신 모집 공고를 확인해야 합니다. 전국 기관 검색의 [별도 운영 검사와 남은 과제](docs/DIRECTORY_OPERATIONS.md#2026-12-21-점검-기록)는 위 결과와 구분해 기록했습니다.

## 로컬 실행

[Node.js 26](.nvmrc) 기준입니다. 공개 데모는 API 키나 비공개 자료 없이 실행할 수 있습니다.

```bash
npm ci
npm run build:vercel
npm run preview:vercel
```

[로컬 공개 데모](http://127.0.0.1:18700/)에서 목적지를 선택하고 제도를 저장한 뒤 **나의 경로**를 열어 보세요.

<details>
<summary>전북판과 기관 검색 실행하기</summary>

전북판은 `output/pdf/jeonbuk-youth-2026/`에 `policies.json`, `rounds.json`, `source/jeonbuk-youth-2026.pdf`가 있어야 합니다. `.run/directory.json`이 있으면 관련 기관 자료도 연결합니다.

```bash
npm run preview:jeonbuk
```

[전북판 로컬 주소](http://127.0.0.1:18726/)에서 실행합니다. 자료를 교체한 뒤에는 서버를 재시작하세요.

기존 기관 색인만 별도로 검색하려면 다음 명령을 사용합니다.

```bash
npm run directory:status
npm run build:vercel
STEPNAV_WEB_PORT=18720 npm run preview:directory
```

</details>

### 테스트

```bash
npm run review:check -- --strict
npm test
npx --no-install playwright install chromium webkit
STEPNAV_WEBKIT=1 npm run test:e2e
```

`npm run test:jeonbuk`은 전북판 원문과 추출 자료가 있는 환경에서 추가로 실행합니다.

<details>
<summary>백엔드 검증 환경 준비하기</summary>

macOS 또는 Linux에서 Python 3.14를 사용합니다.

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.lock
npm run test:backend
```

</details>

## 상세 문서

- [시스템 설계](docs/ARCHITECTURE.md) · [배포와 복구](docs/DEPLOYMENT.md) · [사용성 평가 계획](docs/USABILITY_TEST_PLAN.md)
- [대학생 지원제도와 신청 일정](docs/STUDENT_PLANNER.md) · [청년정책 경로 비교](docs/LOCAL_PORTFOLIO.md)
- [프로젝트 개발 기록](docs/PROJECT_DETAILS.md) · [기술 검증과 이전 화면](docs/STEPNav_PORTFOLIO.md)
