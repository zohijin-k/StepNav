# 변경 기록

서비스(코드) 버전의 기록입니다. 제도 **데이터**의 버전과 변경 이력은 별도로 `data/catalog-changelog.json`과 화면의 이용 안내에서 관리합니다.

- 버전의 단일 출처는 `package.json`의 `version`입니다. 빌드가 이 값을 Worker·FastAPI의 `/api/health`와 `dist/build-manifest.json`에 넣습니다.
- 형식은 [Semantic Versioning](https://semver.org/lang/ko/)을 따릅니다. `-rc.N`은 출시 후보이며, Release Gate의 사람 확인 항목이 끝나면 같은 내용으로 정식 버전을 붙입니다.
- 날짜는 한국 시간 기준입니다.

## 1.0.0-rc.2 — 2026-12-04

두 번째 출시 후보입니다. rc.1에서 남겨 둔 결함(Release Gate R-16)을 고치고 최종 검수와 공모전 제출 준비를 마쳤습니다. 새 기능은 없습니다. 제도 데이터(`2026-12-03.a9c644fc8010`)와 저장 기록 형식(`RECORD_VERSION` 3)은 rc.1과 같습니다. **외부 배포와 저장소 업로드는 하지 않았습니다.** rc.1 아카이브와 체크섬은 `release/stepnav-1.0.0-rc.1/`에 그대로 보존돼 있습니다.

### 수정

- **약칭으로 찾은 제도가 마감·조건 불일치일 때 "대안 경로 찾기"가 0건이던 문제.** "J-Point"처럼 그 제도에만 있는 단어로 검색해 들어가면, 저장되는 목적이 그 단어뿐이라 다른 제도와 겹칠 수 없었습니다. 이제 다른 제도에는 없는 단어만 남으면 그 단어를 "어느 제도인지"로 보고, 목적은 공식 제도명으로 들어왔을 때와 같게 잡습니다(약칭 → 공식 명칭 → 같은 복지 분야의 목적). 운영 카탈로그 전체에서 같은 원인으로 대안이 0건이던 검색어 45개가 공식 제도명으로 들어갔을 때와 같은 대안을 보여 줍니다. rc.1에서 저장된 기록은 고쳐 쓰지 않고, 대안을 찾는 시점에 같은 규칙을 적용합니다.
- **목적지 검색창에서 붙임표 없이 쓴 약칭("jpoint", "J Point")이 0건이던 문제.** 검색어를 비교할 때 공백과 붙임표를 구분하지 않습니다. 복합 경로 엔진의 JavaScript·Python 구현에 같은 규칙을 적용하고 두 구현의 응답을 대조합니다.
- 대안을 찾는 화면의 목적 표시에 같은 단어가 표기만 달리 두 번 나오던 것("j-point · J-Point")을 한 번으로 정리.

### 추가

- `npm run test:demo`: 시연 대본 그대로의 최종 검수 여정. 첫 방문부터 기록 지우기까지를 마감 전(12-05)·마감 후(12-08) 두 시점, 320×568과 1440×900에서 운영 번들로 실행하고 장면별 화면을 저장
- 릴리스 게이트에 "이전 출시 후보 보존" 검사 추가: `scripts/release-history.json`에 기록한 rc.1의 SHA-256과 이 기기의 파일을 대조. 기록된 버전은 같은 자리에 다시 패키징할 수 없음
- 회귀 테스트: `tests/purpose-links.test.mjs` 9개(약칭·공식 명칭·복지 목적의 연결을 운영 카탈로그 전체에서 검사), 화면 2개, 릴리스 도구 2개, Python 1개. 운영 번들 여정에 "마감된 제도를 약칭으로 찾아 대안 보기" 단계 추가
- 문서: [Phase 7 기술 문서](docs/PHASE7.md), 최종 시연 대본과 영상 화면 순서, 지원서 초안 갱신

### 변경

- 첫 화면 제목 문구 "복지 길찾기" → "길찾기"(소유자 요청). 화면 구조·색·그 밖의 문구는 그대로입니다
- `npm run package:local`(`scripts/package-local.mjs`)을 **deprecated** 처리. 삭제하지 않았고 계속 동작하지만 실행 시 경고를 출력합니다. 릴리스에는 `npm run release` / `npm run release:verify`를 사용합니다
- 출시 후보별 검증 증빙을 분리: rc.1은 `submission/evidence/phase6/`(그대로 둠), rc.2는 `submission/evidence/phase7/`

### 알려진 한계

rc.1과 같습니다. [Release Gate](docs/RELEASE_GATE.md) 참고. 실제 기기·모바일 Safari·스크린리더·실제 학생 검증 없음, 운영 주체·호스팅 미정, 전북대 공식 페이지는 사람이 다시 확인해야 함.

## 1.0.0-rc.1 — 2026-12-04

첫 출시 후보(Release Candidate)입니다. 학생에게 보이는 기능은 Phase 5와 같고, 운영·보안·데이터 신뢰성·검증·패키징을 더했습니다. **외부 배포와 저장소 업로드는 하지 않았습니다.**

이전 `package.json`의 `1.0.0`은 프로젝트 생성 시의 초기값이며 그 번호로 배포하거나 패키징한 적이 없습니다.

### 추가

- 운영 환경 구분: `STEPNAV_ENV`(development · staging · production)를 실행 시점에 지정. 같은 빌드 산출물을 검증 환경에서 확인한 뒤 그대로 운영에 올릴 수 있음
- `npm run preview`: 운영 번들(`dist/server/index.js`)을 로컬에서 그대로 실행
- 보안 응답 헤더: Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, Cross-Origin-Opener-Policy, (HTTPS에서) Strict-Transport-Security. 운영이 아닌 환경은 검색 엔진 수집 차단
- 정적 파일 `ETag`와 `304` 재검증(재방문 전송량 감소), `modulepreload`
- 자료 최신성 표시: 확인 후 30일이 지난 제도는 경로 화면과 신청 정보에, 카탈로그 전체가 오래되면 화면 상단에 표시
- `npm run data:audit`: 운영 데이터 감사(계약·버전·이력·링크 호스트·수집 정책·최신성)와 사람이 수행할 출처 재확인 점검표 생성
- `welfare revoke`: 승인 철회로 이전 검토본으로 되돌리는 롤백. 되돌림도 변경 이력에 기록
- `npm run release`, `npm run release:verify`: 운영용(web · worker · api)·개발 소스·검수 증빙 아카이브를 분리해 만들고 SHA-256과 빌드 검증 기록 생성
- `npm run test:release`, `npm run test:perf`: 운영 번들 여정 E2E(Chromium · Firefox · WebKit)와 성능 측정
- 문서: 배포, 데이터 운영, 보안 검토, 성능, QA, Release Gate, 개인정보 처리 안내·이용 안내 초안

### 변경

- "내 기록 지우기"가 빈 기록을 다시 쓰지 않고 저장 항목 자체를 삭제하며, 검색어·필터·열린 경로도 함께 초기화
- FastAPI: 운영 환경에서 API 문서 비활성화, 예기치 않은 오류 응답에서 내부 정보 제거, 상태 응답에 버전·환경·데이터 갱신일 포함
- 빌드가 매번 `dist/web`·`dist/server`를 비우고 다시 만들며, 타임스탬프 없는 빌드 명세를 남겨 같은 입력에서 같은 바이트가 나오도록 함
- 화면 파일 목록을 한 곳(`scripts/public-files.mjs`)에서 관리해 개발 서버·빌드·패키징이 같은 목록을 사용
- API 실패 안내 문구의 "학교 서버"를 "서버"로 수정(운영 주체가 학교가 아닐 수 있음)

### 수정

- API가 같은 데이터 버전으로 복구되어도 "기본 데이터" 안내가 사라지지 않던 문제
- `AbortSignal.timeout`이 없는 브라우저에서 데이터 불러오기가 실패하던 문제
- 네트워크가 돌아와도 데이터 불러오기 실패 화면에서 자동으로 다시 시도하지 않던 문제
- WebKit에서 화면 모드 선택 상자의 누르는 영역이 23px로 그려지던 문제(46px로 수정)
- 브라우저가 저장을 거부할 때의 안내와 계속 동작을 테스트로 고정(동작 변경 없음)

### 알려진 한계

[Release Gate](docs/RELEASE_GATE.md)의 잔여 문제 목록을 따릅니다. 요약: 실제 기기·모바일 Safari·스크린리더·실제 학생 검증 없음, 운영 호스팅과 운영 책임자 미정, 전북대 공식 페이지는 사람이 다시 확인해야 함.

## 출시 전 개발 단계 (버전 없음)

| 단계 | 내용 |
| --- | --- |
| Phase 1–2 | 상황 기반 탐색, 가상 복지 지도, 안내 상태 머신, FastAPI·Worker API |
| Phase 3 | Welfare Data Pipeline: 수집 → 사람 검토 → 승인본만 게시 |
| Phase 4 | 복합 복지 경로 엔진(JavaScript·Python 동일 구현), 동적 재탐색 |
| Phase 5 | 두 작업 사본 통합, 복합 경로 기록, 변경 이력, UI 감사 |

단계별 상세는 `docs/PHASE5.md`, `docs/PHASE6.md`, `submission/AI_DEVELOPMENT_LOG.md`에 있습니다.
