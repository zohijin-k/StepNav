# StepNav

**흩어진 대학·청년 지원제도를 찾아 신청 순서까지 안내하는 지도형 서비스**

[가상 데이터 공개 데모](https://step-nav.vercel.app/) · 이 README는 개발 브랜치의 고도화 내용을 소개합니다. 대회 출품용 운영판은 별도로 유지합니다.

학생이 장학금·상담·학습·진로 지원의 조건과 신청 경로를 한 화면에서 파악하도록 기획·개발한 개인 프로젝트입니다. AI 코딩 도구를 활용했습니다.

## 실행 화면

![학생 서비스 개요 — 데스크톱 지도와 모바일 화면](docs/screenshots/student-service-overview.webp)

<p align="center">
  <img src="docs/screenshots/demo-mobile-search.webp" width="29%" alt="모바일 제도 탐색">
  <img src="docs/screenshots/demo-mobile-comparison.webp" width="29%" alt="모바일 경로 비교">
  <img src="docs/screenshots/demo-mobile-guidance.webp" width="29%" alt="모바일 신청 안내">
</p>

*가상 데이터 시연. 실제 기관 신청과 무관합니다.*

## 핵심 기능

- 학생의 상황·조건에 맞는 제도 검색 및 자격 판정, 복합 경로 추천
- 신청 준비물·순서·진행 상태 안내 및 정책 변경 시 재탐색
- HTML 목록·상세 크롤러 및 Open API·CSV·PDF 수집 어댑터
- 원본 해시·정규화·중복 감지·검토·승인·발행 및 버전 롤백

## 시스템 아키텍처

```mermaid
flowchart LR
  A["출처 등록 · 스케줄러"] --> B["HTML / API / CSV / PDF"]
  B --> C["정규화 · 변경 중복 감지"]
  C --> D["검토 · 승인"]
  D --> E["버전 카탈로그 · 롤백"]
  E --> F["FastAPI / Worker"]
  F --> G["학생 UI · 경로 엔진"]
```

**기술:** HTML · CSS · JavaScript · SVG · Node.js · jsdom · Python · FastAPI · SQLite · Playwright · Docker

## 수집 파이프라인 및 검증

| 출처 관리 | 수집 이력 |
| :---: | :---: |
| ![가상 출처 관리 콘솔](docs/screenshots/console-sources.webp) | ![가상 수집 실행 이력](docs/screenshots/console-collection.webp) |

| 검토·정규화 | 발행·롤백 |
| :---: | :---: |
| ![정규화 검토 화면](docs/screenshots/console-normalization.webp) | ![발행 관리 화면](docs/screenshots/console-releases.webp) |

| 기술적 성과 | 결과 | 범위 |
|---|---|---|
| 온통청년 API 실제 수집 | 40쪽 · 4,000행 · 정책 ID 중복 0 | 비공개 운영 작업본 집계 기록 |
| 실제 HTML 수집 | 정책브리핑 게시물 1건 | 스테이징 기록, 요청 8회 |
| 공개 회귀 검증 | npm test 71/71 · E2E 9/9 · 백엔드 3/3 | PR #2, 합성 입력과 공개 데모 |
| 공개판 빌드 | 가상 제도 12건 · 28파일 | 실기관 데이터 제외 검사 |

수집 근거: [크롤링 검증](docs/CRAWLING_EVIDENCE.md) · [PR #2](https://github.com/zohijin-k/StepNav/pull/2).

> 실제 대학 공지는 권한 미확인으로 수집 요청하지 않았으며 대학 공지 파서는 합성 입력 기준으로 검증했습니다. API 수집량과 실제 HTML 수집량은 다릅니다. 운영 회귀 12건은 공개 저장소에 없는 운영 파일로 인해 실패했으며 공개 테스트와 구분합니다.

## 공개 데모 실행

```bash
npm ci
npm run build:vercel
npm run preview:vercel
npm test
```

운영 자료 또는 API 키가 필요 없는 가상판입니다. 세부 실행 명령은 [개발 상세](docs/PROJECT_DETAILS.md#로컬-실행)를 참고하세요.

## 상세 문서

- [프로젝트 상세 및 모든 화면](docs/PROJECT_DETAILS.md)
- [아키텍처](docs/ARCHITECTURE.md) · [크롤링 증거](docs/CRAWLING_EVIDENCE.md)
- [데이터 권리와 공개 범위](docs/DATA_RIGHTS.md) · [배포·복구](docs/DEPLOYMENT.md) · [사용성 평가 계획](docs/USABILITY_TEST_PLAN.md)
