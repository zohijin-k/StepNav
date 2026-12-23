# StepNav

**전국 복지·청년정책을 찾고, 신청에 필요한 확인 사항을 순서대로 관리하는 웹서비스**

[전국 복지](https://stepnav-public-sources.vercel.app/) · [전국 청년](https://stepnav-public-sources.vercel.app/youth.html) · [전북 청년](https://stepnav-public-sources.vercel.app/jeonbuk.html) · [대학생](https://stepnav-public-sources.vercel.app/students.html) · [기술 포트폴리오](docs/STEPNav_PORTFOLIO.md)

전북도청에서 “청년정책 가이드북을 내비게이션처럼 만들 수 있을까요?”라는 질문을 받았습니다. 전주에서 면접을 앞둔 청년이라면 사업명을 몰라도 정장을 빌릴 곳을 찾고, 무엇을 준비할지 알 수 있어야 한다고 생각했습니다. 그 질문에서 출발해 전국의 공공데이터를 연결했습니다.

[![전국 복지 내비게이션에서 16,983건을 생활·경제, 건강·돌봄 등 여섯 분야로 탐색하는 화면](docs/screenshots/stepnav-national.webp)](https://stepnav-public-sources.vercel.app/)

## 전주에서 면접 정장 찾기

1. [전북 청년](https://stepnav-public-sources.vercel.app/jeonbuk.html)에서 **전주시**를 고르고 목적지에 **면접 정장**을 입력합니다.
2. 온통청년의 **2026년 청년 면접정장 무료대여 지원**에서 **안내 시작**을 누릅니다. 지도에서 대상과 서류를 차례로 확인합니다.
3. **나의 경로**를 열면 다음에 확인할 항목이 보입니다. 신청 기간과 접수 방법은 연결된 기관 공고에서 확인하세요.

| 정책 검색 | 서류 확인 | 나의 경로 |
| --- | --- | --- |
| ![전주시와 도 공통 자료에서 면접 정장을 검색한 결과](docs/screenshots/stepnav-results-phone.webp) | ![지원 대상 확인을 마치고 서류 단계로 이동한 지도](docs/screenshots/stepnav-docs-phone.webp) | ![두 단계 중 한 단계를 마친 경로와 다음에 확인할 항목](docs/screenshots/stepnav-saved-phone.webp) |

지도는 지원 분야와 준비 순서를 표현합니다. 입력한 상황과 진행 기록은 현재 브라우저에 저장합니다. 실제 신청과 선발 확인은 담당 기관에서 진행합니다.

## 수록 범위

2026년 12월 21일 수집·검증 기준입니다. 목록은 검토 후 갱신하며, 종료일이 확인된 정책은 날짜가 지나면 검색에서 빠집니다. 수록 건수만으로 현재 접수 여부를 알 수 없습니다.

| 화면 | 건수 | 검색 범위 |
| --- | ---: | --- |
| [전국 복지](https://stepnav-public-sources.vercel.app/) | 16,983 | 정부24, 복지로 중앙·지자체, 온통청년 |
| [전국 청년](https://stepnav-public-sources.vercel.app/youth.html) | 2,961 | 전국 복지 중 온통청년과 청년·대학생 관련 정책 |
| [전북 청년](https://stepnav-public-sources.vercel.app/jeonbuk.html) | 140 | 전국 청년 중 전북 14개 시·군과 도 공통 정책 |
| [대학생](https://stepnav-public-sources.vercel.app/students.html) | 13 | 별도 검토한 대학생 지원제도와 신청 일정 |

[전국 청년 모바일 화면](docs/screenshots/stepnav-youth-phone.webp) · [시·군·구 선택](docs/screenshots/stepnav-region-phone.webp) · [전북 청년 지도](docs/screenshots/stepnav-regional.webp)

시·도는 소관 기관을 기준으로 분류합니다. 중앙부처 등 지역이 지정되지 않은 자료는 **전국**에서 찾을 수 있습니다. 전국 복지와 두 청년 화면은 저장한 경로를 공유합니다. 대학생 화면은 기록을 별도로 관리합니다.

## 정책별 별점

전국 복지·전국 청년·전북 청년의 상세 카드와 신청 안내에서 **별 1~5개**를 선택할 수 있습니다. 참여 건수는 바로 표시하고 **평균은 평가 5건부터** 공개합니다. 취소로 5건 미만이 되면 평균을 다시 숨깁니다. 같은 브라우저와 주소에서 다시 선택하면 점수가 바뀌고, **취소**하면 집계에서 빠집니다. 별점은 참고용이며 검색·추천 순위나 지원 자격에 영향을 주지 않습니다.

- [별점 API](api/ratings.js)는 정책별 임의 키의 해시와 점수를 비공개 Vercel Blob에 저장합니다. 검색어, 개인 상황, 신청 기록은 별점에 첨부하지 않습니다.
- 한 서버 인스턴스에서 같은 IP의 별점 변경 요청은 30초에 24회까지 허용합니다. 초과하면 재시도 가능 시간을 안내합니다.
- 로그인 없이 평가하므로 참여 건수는 고유한 사람 수와 다를 수 있습니다. 브라우저 데이터를 지우면 이전 평가를 변경할 수 없습니다.
- 운영에서는 Vercel 프로젝트에 비공개 Blob 저장소를 연결합니다. 서버 전용 환경 변수는 `BLOB_READ_WRITE_TOKEN`입니다. 로컬 미리보기에서는 메모리만 사용하며 종료 시 평가가 사라집니다.

## 데이터 처리와 검증

| 처리 단계 | 구현 |
| --- | --- |
| 수집 | [Python 수집기](scripts/directory.py)가 네 출처의 JSON·XML을 읽고 기관, 정책명, 기간, 연령 등 공통 항목으로 변환합니다. |
| 중복·변경 확인 | 같은 기관과 정책명의 정부24·복지로 자료에서 기간이나 지역 등이 충돌하지 않을 때만 묶고 두 원문 ID를 남깁니다. [색인 저장소](scripts/directory_store.py)는 대량 누락 등 검토가 필요한 변경을 보류합니다. |
| 공개본 생성 | [선별 스크립트](scripts/finder-release.mjs)가 마감·오류 자료를 걸러내고 공개 필드만 추출합니다. [Vercel 빌드](scripts/build-vercel-demo.mjs)는 승인한 SHA-256과 다른 파일을 거부합니다. |
| 검색과 안내 | [JavaScript 검색](scripts/finder-ui.mjs)과 [SVG 지도](lib/welfare-map.js)가 브라우저에서 동작합니다. [신청 관리](scripts/directory-browser.mjs)는 기간·대상·서류·방법별 변경을 구분합니다. |

**출처 4곳의 원자료 20,162건**에서 17,491개 원문 식별자를 공개본에 남겼습니다. 두 출처를 함께 표시한 508건을 한 번씩 세면 **16,983건**입니다. [공개 상태 API](https://stepnav-public-sources.vercel.app/api/health)의 `finder`에서 출처별 건수와 버전을 확인할 수 있습니다.

전북 가이드북 418건을 쪽수와 함께 검색하는 기능은 별도 로컬판입니다. 원문 PDF, 추출 자료, API 키와 내부 색인은 공개 빌드에 넣지 않습니다. [가이드북 검증 과정](docs/STEPNav_PORTFOLIO.md#가이드북과-기관-공고-대조) · [HTML 크롤링 기록](docs/CRAWLING_EVIDENCE.md) · [데이터 이용 범위](docs/DATA_RIGHTS.md)

## 화면과 배포 코드 위치

[app.js](app.js)에서 사용자 입력과 화면 전환을 처리하고, [정책 표시](lib/ui/program.js), [아이콘](lib/ui/icons.js), [HTML 이스케이프](lib/ui/markup.js)는 별도 모듈에서 관리합니다. 접수 가능 여부는 [판정 엔진](lib/engine.js)이 계산합니다.

- [검색 결과 필터](lib/discovery.js)는 선택한 정책과 마감 임박 조건을 적용합니다. [신청 경로 화면](lib/ui/route-plan.js)은 추천 이유와 다음 행동을 표시합니다.
- [학생 정보 변환](lib/student-profile.js)과 [입력 폼](lib/ui/student-form.js)을 분리했습니다. [기관 기록 복원](lib/agency-records.js)은 지역·전국 식별자를 구분하고 중복과 미래 제출일을 걸러냅니다.
- 위 동작은 `node --test tests/public-search-profile.mjs`로 확인합니다.

브라우저 모듈을 추가할 때는 [공개 파일 목록](scripts/public-files.mjs)과 [배포 산출물 검사](tests/public-vercel-demo.mjs)를 함께 확인합니다. 공개 시연판은 자료상의 모집 기간과 실제 신청 가능 여부를 구분해 표시합니다.

## 테스트 결과

2026년 12월 23일 모듈 분리 후 일반 검사 172개와 Chromium 브라우저 검사 43개가 통과했습니다. 아래 표는 WebKit과 백엔드를 포함해 별도로 실행한 이전 기록입니다.

| 2026년 12월 21일 로컬 검사 | 통과 | 주요 검증 항목 |
| --- | ---: | --- |
| `npm test` | 168/168 | 수집, 파싱, 중복, 검색 순위, 공개본·별점 집계 검증 |
| `npm run test:backend` | 29/29 | 별도 FastAPI 서비스, 수집 실패, 색인 복구 |
| `STEPNAV_WEBKIT=1 npm run test:e2e` | 49/49 | Chromium·WebKit에서 지역 변경, 공식 링크, 경로 복원, 별점 변경·취소 |
| `npm run test:jeonbuk` | 5/5 | 로컬 가이드북, 분야별 지도 위치, 문의 이력 |

## 로컬 실행

[Node.js 26](.nvmrc) 기준입니다. 공개 데모는 API 키나 비공개 자료 없이 실행할 수 있습니다.

```bash
npm ci
npm run build:vercel
npm run preview:vercel
```

[로컬 미리보기](http://127.0.0.1:18700/)에서 목적지를 선택하고 제도를 저장한 뒤 **나의 경로**를 열어 보세요.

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

AI 코딩 도구를 활용해 기획·설계·개발한 개인 프로젝트입니다. 정부나 지자체의 공식 서비스가 아닙니다.

- [시스템 설계](docs/ARCHITECTURE.md) · [배포와 복구](docs/DEPLOYMENT.md) · [사용성 평가 계획](docs/USABILITY_TEST_PLAN.md)
- [대학생 지원제도와 신청 일정](docs/STUDENT_PLANNER.md) · [청년정책 경로 비교](docs/LOCAL_PORTFOLIO.md)
- [프로젝트 개발 기록](docs/PROJECT_DETAILS.md) · [초기 대학생 서비스의 설계와 검증](docs/STUDENT_CASE_HISTORY.md)
