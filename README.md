# StepNav

**AI 바이브 코딩 챌린지 공모전 출품작 · 1.0.0-rc.2 기반**

- **서비스 접속 URL:** [https://step-nav.vercel.app](https://step-nav.vercel.app) — Vercel Hobby 심사용 가상 데이터 데모
- **시연 영상:** [Google Drive에서 영상 보기](https://drive.google.com/file/d/1BJdJ4vE1LiPB8rQ-qOC1pRIIohs2LlYA/view?usp=drive_link) · [영상 구성](submission/final/README.md)
- [실행 화면 — 데스크톱·모바일](#실행-화면)
- [AI 활용 및 개발 과정](submission/AI_DEVELOPMENT_LOG.md)
- [기술 설계](docs/ARCHITECTURE.md)
- [테스트 및 검증 결과](submission/VERIFICATION.md) · [QA 보고서](docs/QA_REPORT.md)

> StepNav는 대학의 공식 서비스가 아닌 비공식 공모전 출품작입니다. 실제 신청·자격·선발·지급을 보장하거나 대행하지 않습니다. 공개 소스는 검증된 rc.2 엔진·UI를 보존하되, 이용 권한 확인이 남은 운영 카탈로그·미디어·조사 기록을 제외합니다. 영상과 화면 원본은 로컬에 보존되어 있으며 링크는 공개 상태를 안내합니다. **접속 가능한 심사용 데모는 자체 작성한 가상대학·가상 제도 12개로 구동하며, 실제 운영 데이터와 분리합니다.**

## 서비스 소개

StepNav는 학생지원 제도를 길찾기 방식으로 탐색하고 공식 신청처까지 단계별로 안내하는 서비스입니다. 학생의 학적·학년·전공 구분·관심 분야를 입력받아 지원 조건 및 마감일을 비교하고 가상 복지 지도에서 경로를 보여줍니다. 이름이나 학번을 요구하지 않으며 상황·검색어·진행 기록은 브라우저에 보관합니다.

## 개발 배경

학교의 장학·상담·학습·진로·캠퍼스 제도는 여러 기관의 페이지에 분산되어 있습니다. 학생이 이용할 제도와 신청 순서를 알아내기 어렵다는 문제를 지도 기반 탐색·비교·신청 안내의 하나의 흐름으로 해결하고자 했습니다.

## 핵심 기능

- **내 상황 기반 추천:** 공개 조건, 목적 키워드, 일정에 따른 추천과 판단 근거.
- **복합 경로 비교:** 균형·마감·간편·확실성 기준으로 후보를 비교하고 순서를 구성.
- **가상 지도:** 출발지, 현재 단계, 경유지, 목적지를 시각화. 실제 지리 지도는 아님.
- **단계별 안내 및 재탐색:** 공식 링크, 다음 행동, 준비물과 기록 복원. 조건·기한 변경 시 대안 제시.
- **기록 관리:** 기기 내 진행 상태 보관, 내보내기·가져오기·초기화.
- **데이터 신뢰성:** 출처·확인일·추가 확인 항목을 표시하며 승인된 변경만 게시하는 설계.

## 실행 화면

### 데스크톱 · 복합 경로 비교

![StepNav 데스크톱 실제 실행 화면 — 장학금 복합 경로 비교와 가상 복지 지도](docs/screenshots/desktop-composite.png)

### 모바일

| 내 상황 설정 | 목적지 검색 및 추천 |
| :---: | :---: |
| <img src="docs/screenshots/mobile-profile.png" alt="내 상황 설정" width="330"> | <img src="docs/screenshots/mobile-results.png" alt="목적지 검색 및 추천" width="330"> |
| **단계별 안내** | **나의 경로 및 진행 기록** |
| <img src="docs/screenshots/mobile-guidance.png" alt="단계별 안내" width="330"> | <img src="docs/screenshots/mobile-progress.png" alt="나의 경로 및 진행 기록" width="330"> |

> [Vercel 심사용 데모](https://step-nav.vercel.app)를 실제 조작하여 2026-12-04에 캡처한 화면입니다. 데스크톱 1440×900, 모바일 390×844 뷰포트(터치 에뮬레이션). 자체 작성 가상 제도 및 예시 상황만 사용했으며 실제 학생 개인정보나 운영 데이터는 포함하지 않습니다.

## 시스템 아키텍처

```mermaid
flowchart LR
  A["Web: HTML/CSS/JS"] --> B["탐색·추천·복합 경로 엔진"]
  B --> C["브라우저 기록(localStorage)"]
  A --> D["Worker: 정적 파일 + 조회 API"]
  D --> E["승인된 카탈로그 (로컬 제공)"]
  F["FastAPI + SQLite: 개발·교차검증"] --> E
  G["데이터 파이프라인: 수집·검토·승인"] --> E
  A -. "사용자가 선택 시" .-> H["기관 공식 신청처"]
```

### 기술 스택

| 구성 | 기술 |
|---|---|
| Web | HTML, CSS, JavaScript ES Modules, SVG |
| 검색/경로/안내 | JavaScript 규칙 엔진·상태 머신 |
| API · 빌드 | Web 표준 Worker, Node.js |
| 기준 API | Python, FastAPI, SQLite |
| 데이터 처리 | JSON 카탈로그, 버전·출처 검증, 사람 승인 |
| 검증 | Node test, jsdom, Python unittest, Playwright |

[아키텍처 상세](docs/ARCHITECTURE.md) · [보안 검토](docs/SECURITY_REVIEW.md) · [데이터 운영](docs/DATA_OPERATIONS.md)

## 실행 방법

### 공개 소스만으로 즉시 가능한 테스트

Node.js 22 이상(검증 환경은 Node 26), Git이 필요합니다.

```sh
git clone https://github.com/zohijin-k/StepNav.git
cd StepNav
npm ci
npm run test:public
```

공개 fixture는 실제 대학·제도가 아닌 테스트용 가상 데이터이며 그 자체를 서비스 운영 자료로 발행하지 않습니다. 원래 rc.2의 synthetic 시나리오 7개를 따로 실행합니다. 원본 전체 테스트도 그대로 보존합니다.

### 공모전 심사용 Vercel 데모 (공개 데이터만)

```sh
npm ci
npm run build:vercel
npm run preview:vercel
# http://127.0.0.1:18700
```

재학 중 → 2학년 → 컴퓨팅 계열(가상) → 장학·생활비 관심 분야를 선택하고 **장학금**을 검색해 복합 경로와 단계별 안내를 경험할 수 있습니다. 모든 제도와 예시 일정은 자체 작성한 가상 데이터이며 실제 신청처는 없습니다. 가상 신청 안내를 누르면 같은 사이트의 시연 안내 페이지가 열립니다.

Vercel은 `dist/vercel` 정적 산출물과 읽기 전용 JSON API rewrites를 서비스합니다. 운영 Worker/FastAPI 런타임, 계정·DB·AI API는 배포하지 않습니다. 원본 엔진·CSS·운영 빌드와 test fixture는 변경하지 않았습니다. [Vercel 배포 구성 및 검증](docs/VERCEL_DEMO.md).

### 승인된 운영 데이터를 보유한 경우 (로컬 전용)

공개본에는 `data/catalog.json`, `data/catalog-changelog.json`, `data/research-evidence.json`, `data/relations.json`, `data/schools.json`, `data/pipeline/{reviewed,sources}.json`을 포함하지 않았습니다. 적법하게 보유하고 해당 사용이 승인된 rc.2 자료를 **로컬에만** 배치해야 완전한 운영 번들 빌드 및 전체 테스트가 가능합니다. `.gitignore`로 보호합니다. 임의 카탈로그를 만들어 운영본으로 사용하는 것은 지원하지 않습니다.

```sh
# 승인된 파일을 해당 경로에 배치한 뒤
npm run build
STEPNAV_ENV=staging npm run preview
# http://127.0.0.1:8080 (로컬 미리보기)
```

FastAPI 개발 환경 및 전체 테스트(승인된 입력이 있는 경우):

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.lock
.venv/bin/python -c 'from backend.main import initialize; initialize()'
npm test
npm run test:backend
npm run dev
```

원문 보관소가 없으면 특정 운영 CSV 재현 테스트가 명시적으로 건너뛰어집니다. 실데이터 없이도 별도 Vercel 심사용 데모는 빌드할 수 있지만, 실제 운영 번들의 빌드는 불가능합니다.

## 데이터·개인정보 및 검증

- 운영 후보의 데이터 출처는 각 제도 공식 안내 및 한국장학재단 공개 데이터입니다. 원문 수집·재게시 권한이 확인되지 않은 대학 자료는 올리지 않습니다. 배포 데모는 이 데이터와 무관한 자체 작성 가상 예시만 사용합니다.
- 코드와 가상 fixture·심사용 데이터 생성 코드, 잠금 파일, 비밀 값 없는 실행 설정만 공유합니다. 운영 자료와 실제 서비스 캡처·영상은 권한 확인 전 공개하지 않습니다.
- 기존 rc.2의 게이트 22개 통과, JS 178개·Python 21개 검증 기록이 있습니다. 이번 공개본 감사와 재실행 결과는 [업로드 검토 보고서](submission/PUBLICATION_REVIEW.md)에 분리해 기재합니다.
- 심사용 HTTPS 데모와 실제 운영 출시는 별개입니다. 실제 휴대폰에서의 검증, 운영 데이터 공개 권한 및 정식 운영 승인 항목은 남아 있습니다.

[변경 이력](CHANGELOG.md) · [검증](submission/VERIFICATION.md) · [공개 감사](submission/PUBLICATION_REVIEW.md)
