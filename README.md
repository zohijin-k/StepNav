<h1 align="center"><img src="favicon.svg" width="36" height="36" alt=""> StepNav</h1>

<p align="center"><strong>내 상황과 목표에 맞는 청년정책을 찾고, 신청 준비부터 결과 확인까지 이어가는 길찾기 서비스</strong></p>

<p align="center">
  <a href="https://stepnav-public-sources.vercel.app/"><strong>전국 대학생 지원제도</strong></a> ·
  <a href="#로컬-실행">로컬 실행</a> ·
  <a href="#검증-결과">검증 결과</a>
</p>

<p align="center">
  <a href="docs/screenshots/public-desktop.webp"><img src="docs/screenshots/public-desktop.webp" width="100%" alt="지원제도 13건의 마감일과 조건을 지도 옆에서 비교하는 화면"></a><br>
  <sub>전국 대학생 지원제도 공개판 · 자료 확인일 2026년 12월 15일</sub>
</p>

“통학비를 줄이고 싶은데 어떤 지원을 받을 수 있을까?” 학생은 정책 이름을 몰라도 원하는 목표부터 고를 수 있습니다. StepNav는 같은 목표에 맞는 제도를 비교하고, 신청처에 다녀온 뒤에도 다음에 할 일을 보여줍니다.

| 구분 | 전국 대학생 지원제도 공개판 | 로컬 포트폴리오 |
| --- | --- | --- |
| 데이터 | 공개 자료에서 검토한 지원제도 13건 | 온통청년에서 수집해 로컬 사용을 승인받은 실제 정책 4건 |
| 주요 기능 | 지도에서 정책 탐색과 복합 경로 비교 | 내 상황과 목표에 따른 경로 선택, 신청·결과 확인 기록 |
| 링크 | 제도별 안내 및 신청 링크 | 검토한 공식 신청처를 새 탭으로 열기 |
| 실행 범위 | [웹에서 바로 체험](https://stepnav-public-sources.vercel.app/) | 수집본·검토 기록·승인 파일이 있는 로컬 환경에서만 실행 |

## 내 상황에서 결과 확인까지

**현 위치**에는 거주지, 재학·취업 상태와 지금까지 마친 단계가 담깁니다. **목적지**는 사용자가 이루려는 목표입니다. 로컬 포트폴리오에서는 같은 목적지에 검토된 정책이 여러 개 있을 때만 대안을 비교합니다.

| 목적지 | 경로 | 먼저 확인할 내용 |
| --- | ---: | --- |
| 통학비 절감 | 1개 | 거주지와 통학·통근 조건, 이용 내역 증빙 |
| 취업 준비 지원 | 1개 | 참여 유형별 요건과 신청 전 준비 절차 |
| 익산 전입 정착비 지원 | 2개 | 재학 상태와 전입 경과 기간에 따른 확인 순서, 중복 수급 제한 |

예를 들어 익산으로 전입한 재학생이 정착비 지원을 찾으면, 전입 6개월 전후에 따라 **지금 확인할 경로**와 **기다려야 할 경로**가 달라집니다. 학적이나 전입 시점을 모르면 **추가 확인**을 안내합니다. 두 지원금의 중복 수급 제한은 경로를 고르기 전에 표시합니다.

경로를 선택하면 자격·준비서류·신청 기간을 확인하고 공식 신청처로 이동할 수 있습니다. **신청 여부와 결과 확인은 사용자가 직접 기록**합니다. 기관의 접수나 선발 결과와 연동되지 않습니다.

> 로컬 자료 확인일은 2026년 12월 7일입니다. 실시간으로 갱신하지 않으며, 현재 접수 여부와 자료에 없는 서류는 ‘공식 안내에서 확인’으로 표시합니다.

### 전국 대학생 지원제도 공개판 화면

<details>
<summary>다크 모드에서 길찾기 화면 보기</summary>

![창문에 불이 켜진 지도와 이용 순서를 보여 주는 회색 카드](docs/screenshots/public-night.webp)

</details>

| 전체 목록 | 장학금 경로 비교 | 단계별 안내 |
| :---: | :---: | :---: |
| [![모바일에서 펼친 지원제도 목록](docs/screenshots/public-mobile-list.webp)](docs/screenshots/public-mobile-list.webp) | [![장학금 검색 결과와 지도](docs/screenshots/public-mobile-comparison.webp)](docs/screenshots/public-mobile-comparison.webp) | [![대상과 자격을 확인하는 첫 단계](docs/screenshots/public-mobile-guidance.webp)](docs/screenshots/public-mobile-guidance.webp) |

## 수집한 정책이 화면에 나오기까지

온통청년 Open API에서 **40쪽, 4,000개 고유 정책 ID**를 수집했습니다. 지역 범위로 추린 908건을 정규화하고, 검토판에 포함된 API 후보 21건 중 로컬 사용을 승인받은 4건만 화면에 담았습니다.

```mermaid
flowchart TD
  A["온통청년 API 보관본"] --> B["원본 해시 확인 · 정규화"]
  B --> C["공식 안내와 지원 대상 · 신청 경로 대조"]
  C --> D{"이용 조건과 로컬 승인 범위 확인"}
  D -->|일치| E["로컬 포트폴리오"]
  D -->|누락 또는 불일치| F["빌드 중단"]
  E --> G["목표별 경로 비교 · 단계별 안내"]
  G <--> H["브라우저 진행 기록"]
  I["공개용으로 검토한 지원제도 13건"] --> J["전국 대학생 지원제도 공개판"]
```

정책브리핑은 HTML 목록과 상세 페이지에서 게시물 1건을 별도로 수집했습니다. 공개 발행 승인이 없고 직접 신청 주소도 확인되지 않아 로컬 경로에서 제외했습니다. 대학 공지 HTML은 수집 권한이 확인되지 않아 가상 입력으로 파서를 검증했습니다.

[수집 근거와 재현 절차](docs/CRAWLING_EVIDENCE.md) · [데이터 이용 범위](docs/DATA_RIGHTS.md) · [로컬 승인 검사 코드](pipeline/portfolio.mjs)

<details>
<summary><strong>운영자 콘솔 화면 보기 · 가상 데이터</strong></summary>

| 출처 관리 | 수집 이력 |
| :---: | :---: |
| ![출처별 수집 방식과 권한](docs/screenshots/console-sources.webp) | ![수집 실행 결과와 오류](docs/screenshots/console-collection.webp) |
| **정규화 결과 검토** | **발행과 롤백** |
| ![정규화 전후의 필드 비교](docs/screenshots/console-normalization.webp) | ![버전별 발행과 롤백 이력](docs/screenshots/console-releases.webp) |

</details>

## 주요 설계 결정

| 문제 | 구현 |
| --- | --- |
| 신청처를 열기만 해도 신청했다고 오해할 수 있음 | [진행 상태 관리](lib/navigation.js)에서 링크 열기와 단계 확인을 별도 동작으로 처리합니다. 입력한 상황과 체크 기록은 브라우저에 저장합니다. |
| 진행 중에 정책 검토일이 바뀌면 다음 단계로 넘어가지 못함 | [안내 화면](web/portfolio/app.js)에서 기존 체크를 유지하고 최신 검토 내용을 보여줍니다. 사용자가 **변경 내용 확인 후 이어가기**를 누르면 멈춘 단계부터 재개합니다. |
| 검토한 자료와 빌드에 쓰는 자료가 달라질 수 있음 | [포트폴리오 빌드](scripts/build-portfolio.mjs)는 보관본으로 검토 결과를 재현하고 승인 당시의 해시와 대조합니다. 검증이 실패하면 이전 산출물도 제거합니다. |

**기술 스택** · HTML, CSS, JavaScript, SVG로 화면과 경로 안내를 구현했습니다. 수집·정규화에는 Node.js와 jsdom을, 카탈로그 조회와 경로 계산 교차 검증에는 FastAPI와 SQLite를 사용했습니다. 브라우저 여정은 Playwright로 검사합니다.

## 검증 결과

2026년 12월 15일 로컬 검증 기준입니다.

| 검증 대상 | 결과 | 확인한 범위 |
| --- | ---: | --- |
| [실제 승인 자료](tests/portfolio.mjs) | **6/6** | 수집본 대조, 미승인 자료 제외, 승인 누락·변조 차단 |
| [실제 정책 내비게이션](tests/portfolio.e2e.mjs) | **19/19** | 데스크톱·모바일에서 4건의 검색, 경로 선택, 공식 URL 대조, 복귀, 기록 복원과 검토일 변경 |
| 공개 소스 회귀 | **71/71** | `npm test`로 가상 입력 기반 엔진·수집기·발행·공개 빌드 검사 |
| 가상 데모와 백엔드 | **9/9 · 3/3** | 브라우저 사용 흐름과 저장소 오류 복구, 백엔드 API |
| 공개판 빌드 보존 | **28/28** | 변경 전후 파일 목록과 SHA-256 일치 |

공식 신청처 요청은 브라우저에서 전송 전에 가로채 주소만 대조했습니다. 검토일 변경은 테스트 화면에서만 재현했습니다. 기관 사이트의 현재 응답과 실제 신청·선발 여부는 검증 범위에 포함하지 않았습니다.

운영 회귀 테스트는 별도 환경이 필요합니다. [공개 소스만으로 실행한 기록](docs/PROJECT_DETAILS.md#테스트-및-성능)에서는 운영 자료와 서비스 설정 파일이 없어 21건 중 12건이 실패했습니다. 해당 파일을 갖춘 격리 환경에서는 21건 모두 통과했습니다.

## 로컬 실행

Node.js 22 이상을 사용합니다. 공개 데모는 운영 자료와 API 키 없이 실행할 수 있습니다.

```bash
npm ci
npm test
npm run build:vercel
npm run preview:vercel
```

기본 주소는 `http://127.0.0.1:18700`입니다. 브라우저 테스트는 Playwright Chromium을 설치한 뒤 `npm run test:e2e`로 실행합니다.

<details>
<summary><strong>승인된 수집본이 있는 환경에서 실제 정책 4건 실행하기</strong></summary>

[로컬 입력과 승인 조건](docs/LOCAL_PORTFOLIO.md)을 먼저 확인하세요. 비공개 수집본과 승인 기록은 저장소에 포함하지 않습니다. 필요한 자료가 없으면 빌드가 중단됩니다.

```bash
npm run test:portfolio
npm run test:portfolio:e2e
npm run build:portfolio
npm run preview:portfolio
```

기본 주소는 `http://127.0.0.1:18710`입니다. 이 빌드는 로컬 확인 용도로만 사용합니다.

</details>

## 더 읽기

- [서비스 기획과 사용자 여정](docs/STEPNav_PORTFOLIO.md) · [전체 화면과 개발 기록](docs/PROJECT_DETAILS.md)
- [시스템 아키텍처](docs/ARCHITECTURE.md) · [공개 데모 개발 기록](https://github.com/zohijin-k/StepNav/pull/2) · [배포와 복구](docs/DEPLOYMENT.md) · [사용성 평가 계획](docs/USABILITY_TEST_PLAN.md)

StepNav는 AI 코딩 도구를 활용해 기획·개발한 개인 프로젝트입니다. 대학이나 정부 기관의 공식 서비스가 아닙니다.
