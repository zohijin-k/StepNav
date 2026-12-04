# StepNav — Vercel 공모전 심사용 데모

서비스: [https://step-nav.vercel.app](https://step-nav.vercel.app) · 프로젝트 `step-nav`
기반 버전: `1.0.0-rc.2` · 데모 카탈로그 `2026-12-04.6d54514e6dff`

## 설계 및 권한

| 구성 | 실제 출시 후보 | Vercel 심사용 데모 |
|---|---|---|
| 화면·계산 | rc.2 Web, 규칙·복합 경로 엔진 | 원본 JS 핵심 모듈 및 CSS 바이트 동일; 생성된 화면에 시연용 명시 및 데이터 로더·링크만 구분 |
| 데이터 | 승인 기록을 가진 운영 자료 25개, 외부 공개 권한 미확정 | 자체 작성한 가상의 대학·제도 12개, `dataset: synthetic`, `demo: true` |
| API | Web 표준 Worker, 읽기 및 계산 API | 정적 JSON GET rewrites (조회용); 계산은 브라우저에서 수행 |
| FastAPI/SQLite | 개발·응답 교차 검증용 | 배포하지 않음 |
| 신청처 | 기관 공식 링크 | 같은 호스트의 명확한 시연 안내 페이지; 실제 신청 없음 |
| 저장 | 사용자 브라우저 | 별도 저장 키 `stepnav-demo-v1`, 서버 제출 없음 |

테스트용 fixture는 배포하지 않으며, 원본 운영 빌드는 계속 synthetic 카탈로그를 거부합니다. 별도 생성 스크립트만 심사용 데이터 표시를 허용합니다. 원래 로컬 카탈로그·원문·연구·리뷰 자료, 실제 영상 및 캡처는 배포하지 않았습니다. 시연 자료에 실제 학교 공식 안내를 사용하지 않았습니다. GitHub Issues를 문의 경로로 안내하며, 호스팅 사업자의 접속정보 처리는 [Vercel 개인정보 안내](https://vercel.com/legal/privacy-policy)를 참고하도록 표시했습니다.

## 구성 및 재현

- `scripts/build-vercel-demo.mjs`: 공개 allowlist에서만 파일을 복사, `demo/catalog.mjs`에서만 데이터를 생성; 출력 `dist/vercel`.
- `vercel.json`: framework none, `npm run build:vercel`, outputDirectory `dist/vercel`, 6개 API rewrites, CSP/보안 헤더 및 noindex.
- `scripts/preview-vercel-demo.mjs`: 로컬 전용 정적 미리보기.
- `tests/vercel-demo.e2e.mjs`: 같은 자동 여정을 로컬 및 실제 HTTPS에 실행.

```sh
npm ci
npm run build:vercel
npm run preview:vercel
# http://127.0.0.1:18700

# 별도로 Playwright 설치 후(또는 STEPNAV_PLAYWRIGHT_MODULE 지정)
npm run test:vercel
STEPNAV_DEMO_URL=https://step-nav.vercel.app npm run test:vercel
```

Vercel Hobby 팀에서 [CLI](https://vercel.com/docs/cli/deploying-from-cli) production prebuilt로 배포합니다. `.vercel`, `.env.local` 등 계정 연결 파일은 버전 관리하지 않습니다. 검증한 정적 파일 28개와 라우팅 설정만 배포하며 빌드 진단 파일은 전송하지 않습니다. GitHub 연동 빌드도 같은 가상 데이터 생성 스크립트를 사용합니다.

| API | 의미 |
|---|---|
| `/api/health` | 버전, 데이터 형태, 심사 환경, 서비스 상태 |
| `/api/catalog` | 가상 카탈로그 |
| `/api/changelog` | 시연 자료 생성 이력 |
| `/api/schools` | 가상 학교 |
| `/api/programs` | 가상 제도 목록 (정적; 서버 검색·필터 없음) |
| `/api/programs/:id` | 존재하는 가상 제도 상세 |

원래 Worker의 POST 판정·계산 API는 심사 데모에 포함하지 않습니다. UI는 기존 로컬 엔진에서 판정·경로 계산·기록을 수행합니다.

## 요금 및 검증

2026-12-04 기준 CLI로 팀 플랜 `hobby` 확인. [Vercel Hobby](https://vercel.com/docs/plans/hobby) 무료 할당 내 월 $0 목표, 유료 플랜 전환 없음. 정적 파일만 서빙하여 함수 호출, DB, 생성형 AI API, 별도 도메인 비용 없음.

| 확인 | 결과 |
|---|---|
| Vercel CLI production prebuilt | READY, `https://step-nav.vercel.app` alias 연결 |
| 비인증 HTTPS 접속 | `/api/health` 200, 가상 데이터·버전 확인 |
| 빌드 | 정적 28개 파일 및 라우팅 설정, 핵심 JS 및 CSS 원본 해시 일치 |
| 배포 전 보안 | Gitleaks 0건; CLI 진단의 로컬 경로 파일은 전송 대상 제외 |
| 독립 공개 fixture 테스트 | 7/7 통과 |
| 로컬 Chromium | 데스크톱 1440×900 및 모바일 390×844 각 1개 전체 여정 통과 |
| 실제 HTTPS Chromium | 데스크톱 1440×900 및 모바일 390×844 각 1개 전체 여정 통과 |
| API | 6개 확인, JSON과 보안 헤더 정상, 운영 원문·backend 파일 404 |
| 사용자 여정 | 상황 설정, 장학 검색, 4가지 전략·서로 다른 선택 경로, 상세, 시연 안내 링크, 단계 이동, 새로고침 복원, 진행률·안내 이어가기, 복지 탐색, 변경 이력·기록 삭제 |
| 개인정보 | 앱 여정에서 동일 출처 GET만, 검색어·프로필 전송 없음 |

브라우저 검증은 데스크톱 Chromium 및 모바일 뷰포트/터치 에뮬레이션입니다. 실제 휴대폰 실기기 결과로 표현하지 않습니다. 첫 HTTPS 테스트에서 팝업 초기 `about:blank` 상태에 대한 검사의 대기 조건을 수정했으며, 해당 URL 로딩 완료를 기다려 전체 여정을 다시 통과했습니다. 서비스 코드 결함 수정은 없었습니다.

운영 데이터/미디어 제공 권한 및 실기기 검증은 별도 남은 항목입니다. 심사 데모의 URL은 공개 상태이며 검색 엔진에 noindex를 제공하지만 접근통제는 아닙니다. 실제 운영 서비스로 간주하지 마세요.
