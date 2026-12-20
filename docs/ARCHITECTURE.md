# StepNav 기술 설계

## 실행 아키텍처

```mermaid
flowchart LR
  Evidence["공식 출처를 기록한 제도 원본"] --> Prepare["카탈로그 생성 · 스키마 검증 · 버전 계산"]
  Prepare --> Catalog["data/catalog.json"]
  Catalog --> FastAPI["로컬 FastAPI · SQLite"]
  Catalog --> Worker["배포 Worker"]
  Catalog -. "API 실패 시 번들 데이터" .-> App
  FastAPI -- "GET /api/catalog" --> App["브라우저 · app.js"]
  Worker -- "GET /api/catalog" --> App
  App --> Engine["탐색 · 자격 · 재탐색 · 경로 구성"]
  Engine --> Router["복합 경로 최적화 · welfare-router.js"]
  Router --> App
  Engine --> FSM["안내 상태 머신 · navigation.js"]
  App <--> Store["기기 내 localStorage"]
  FSM --> App
  App --> Views["비교 목록 · 안내 패널 · 가상 지도"]
  Views --> Official["학교·지자체·공공기관 공식 페이지"]
```

브라우저가 카탈로그를 읽은 뒤 `lib/engine.js`가 목적지 탐색, 지원 조건 판정, 경로 구성 및 대안을 계산합니다. `app.js`는 입력·화면 전환·저장을 담당합니다. 지도와 안내 패널은 같은 단계 기록을 읽습니다. Worker는 브라우저와 동일한 JavaScript 자격 판정 함수를 실행합니다. FastAPI의 Python 구현은 같은 입력과 기준 시각을 넣어 응답 전체를 교차 검증합니다. 브라우저는 검색이나 안내 중에 학생 프로필을 API로 전송하지 않습니다.

| API | 역할 |
| --- | --- |
| `GET /api/health`, `GET /api/catalog` | 실행 환경과 공개 카탈로그의 데이터 버전을 확인합니다. |
| `GET /api/schools`, `GET /api/programs`, `GET /api/programs/{id}` | 학교와 공개 제도 조회, 목록의 학교·분야·문자열 필터를 제공합니다. |
| `POST /api/evaluate` | 선택적으로 `programId`와 허용된 학생 상황 항목을 받아 메모리에서 판정하고 `eligibility`, `availability`, `conditions`를 돌려줍니다. |
| `GET /api/relations` | 제도 간 관계(선행·상태 변화·중복 수혜 제한·최소 소요일)와 각 관계의 공식 출처·확실성을 돌려줍니다. |
| `POST /api/routes/plan`, `POST /api/routes/replan` | 외부 소비자용 복합 경로 계산·재탐색입니다. 메모리에서만 계산하고 저장하지 않습니다. 브라우저 화면은 이 API를 호출하지 않고 같은 엔진을 기기 안에서 실행합니다. |

## 데이터 모델

```mermaid
erDiagram
  CATALOG ||--|{ SCHOOL : includes
  CATALOG ||--|{ CATEGORY : defines
  SCHOOL ||--o{ PROGRAM : provides
  CATEGORY ||--o{ PROGRAM : groups
  PROGRAM ||--o{ RULE : checks
  PROGRAM ||--|{ STEP : orders
  PROGRAM ||--o| ROUTE_RECORD : identified_by
  CATALOG ||--o{ RELATION : declares
  RELATION }o--|{ PROGRAM : connects
```

| 개체 | 실제 저장 필드와 의미 |
| --- | --- |
| 카탈로그 | `schemaVersion: 3`, `dataset`, `dataVersion`, `updatedAt`, `schools`, `categories`, `programs`, `relations`. 데이터 버전은 자료 날짜와 카탈로그 내용 SHA-256 앞 12자리로 구성합니다. |
| 학교·분야 | 학교는 고유 ID와 전공·모집 구분 선택지를 제공합니다. 분야는 표시명과 검색어를 제공합니다. 제도는 두 ID를 참조합니다. |
| 제도 | ID, 학교, 분야, 제공 내용, 대상 안내, 등록된 검색어와 공식 URL을 가집니다. `kind`는 기간 모집·서비스·제도 안내를 구분합니다. |
| 공식 근거·기간 | `source`, `sourceSummary`, `checkedAt`에 공식 링크와 확인 내용을 기록합니다. `schedule`은 표시용 일정입니다. 공식 시작일·마감일이 구조화된 경우 `opensAt`·`deadline`을 사용합니다. |
| 규칙 | `field`, `allowed`, `excluded`, 선택적 `uncertain`, 비교 결과별 메시지를 가집니다. 같은 값은 서로 다른 그룹에 들어갈 수 없습니다. `reviewNote`는 공식 추가 확인 항목입니다. |
| 신청 단계 | 제도 안에서 고유한 `steps[].id`, 배열 순서, 제목, 설명, 공식 링크와 체크리스트를 가집니다. 단계의 의미가 바뀌면 새 ID를 할당합니다. |
| 제도 간 관계 | `data/relations.json`에서 생성합니다. `type`, `certainty`(`confirmed`·`unknown`), 공식 `source`, `evidence`, `checkedAt`을 반드시 가집니다. 자세한 의미는 아래 [복합 복지 경로 엔진](#복합-복지-경로-엔진-phase-4)을 참고하세요. |
| 로컬 진행 | 버전 3 기록에 제도별 `phase`, 확인한 단계 ID, 열어 본 공식 단계 ID, 카탈로그 검색어로 정규화한 목적을 저장합니다. 북마크와 최근 안내 ID를 별도로 관리합니다. |

[생성 스크립트](../scripts/prepare-data.mjs)가 기본 조사 원본(`data/research-evidence.json`) 및 개별 확인 기록(`data/manual-programs.json`)을 공개 카탈로그로 묶습니다. 두 파일 모두 운영 작업본에만 있는 `.gitignore` 대상이고, 개별 확인 기록의 형식은 [가상 예시](../data/manual-programs.example.json)와 [배포 문서](DEPLOYMENT.md#운영-작업본에만-두는-파일-수동-조사-제도)에 있습니다. [카탈로그 계약](../lib/catalog.js)이 학교·분야 참조, 조건 값, 출처 URL, 확인일, 날짜와 단계 ID를 검사합니다. 빌드에서 데이터 버전을 다시 계산해 생성본과 비교합니다. SQLite는 제도와 메타데이터를 한 트랜잭션으로 갱신합니다. 공식 출처의 확인 날짜는 원본 증거에 따라 유지합니다.

### 학교와 제도 추가

학교 ID와 실제 전공·모집 구분을 `data/schools.json`에 정의합니다. 제도에 해당 `schoolId`와 기존 분야를 연결하고, 자기 학교의 프로필 도메인으로 규칙을 작성합니다. 조사 원본의 현재 매핑은 전북대용입니다. 학교별 조사 원본을 추가할 때 생성기에서 해당 학교 ID를 연결하면 같은 스키마와 UI를 사용할 수 있습니다. 제도 ID는 학교를 넘어 고유하게, 단계 ID는 해당 제도 안에서 고유하고 안정적으로 관리합니다.

## 알고리즘과 판단 근거

### 자격과 모집 기간

각 규칙은 목록에 있는 명시적 허용 값, 명시적 제외 값, 공식 예외, 입력 누락, 등록값 밖의 정보 중 하나로 평가합니다. 응답은 규칙의 필드, 판정, 근거 코드, 안내 문구를 제공합니다. 하나 이상의 명시적 불일치가 있으면 `ineligible`입니다. 누락·예외·미확인 값·공식 추가 검토가 있거나 확인할 규칙이 하나도 없으면 `unknown`입니다. 확인 가능한 규칙이 모두 일치하면 `eligible`입니다.

모집 기간은 별도의 `availability`에서 시작 전, 확인된 기간 내, 마감, 기간 정보 미확인을 표현합니다. 날짜 단위 마감은 한국 시간 당일 끝까지, 시각 단위 마감은 공식 시각까지 포함합니다. 오프셋이 있는 시각은 실제 순간을 비교하고 한국 날짜로 남은 일수를 표시합니다. 화면과 기존 API 소비자는 `status`와 `label`을 계속 사용할 수 있습니다. 예를 들어 마감된 제도도 응답에서 지원 조건의 일치 여부와 그 근거를 읽을 수 있습니다.

### 탐색과 우선순위

1. 현재 학교와 선택한 분야로 후보를 제한합니다. 내 상황에 저장한 값이 있으면 그 값을 적용합니다. 비어 있는 항목은 상황 문장의 명확한 학적·학년·전공 표현으로 보완할 수 있습니다. 부정·상충·제삼자 표현은 해당 입력에서 건너뜁니다.
2. 목적지를 제도명·등록 검색어·요약과 비교합니다. 상황 문장에서는 추출한 프로필 표현을 떼고 남은 단어와 분야를 사용합니다. 정확한 제도명은 해당 경로 상세로 연결합니다. 넓은 목적은 후보 목록으로 연결합니다.
3. 안내 가능한 후보를 우선 배치한 뒤 점수로 정렬합니다. 입력 조건 일치 50점, 추가 확인 30점, 조건 불일치 0점, 접수 시작 전 -10점, 마감 -20점입니다. 관심 분야 25점, 제도 안내와 직접 일치 35점 또는 관련 검색어·분야 20점, 목적지의 제도명 일치 10점, 조건 불일치가 없는 진행 중인 모집의 마감 7일 이내 8점을 더합니다. 같은 점수에서는 제도 ID 순서가 정렬을 결정합니다.
4. 결과에는 순위에 반영된 항목과 근거 문구가 따라갑니다. 경로는 카탈로그에 기록된 신청 단계와 링크를 배열 순서대로 사용합니다. 지도는 그 순서를 시각화합니다.

### 재탐색

경로를 시작할 때 선택한 목적에서 카탈로그에 있는 검색어를 보존합니다. 지도의 제도 또는 정확한 제도명에서 시작했다면 해당 분야 안에서 후보를 찾습니다. 저장된 목적 키워드가 있으면 대안의 안내와 다시 비교합니다. 넓은 목적에서 시작한 경우 검색어가 연결되는 다른 분야도 포함할 수 있습니다. 후보는 같은 학교에 속하고 기존 경로와 ID가 달라야 하며, 명시적으로 불일치하거나 접수 시작 전·마감된 경우를 제외합니다. 일치한 목적 검색어 하나당 5점을 추가합니다. UI가 재탐색 사유와 대안의 관련 검색어·자격 상태를 보여줍니다.

한국 시간 모집 경계에 도달하면 활성 화면에서 판정을 갱신합니다. 안내 시작·재개·확인 때도 조건을 다시 검사합니다. 현재 경로가 막히면 상세 화면의 대안 경로 동작으로 이어집니다. 후보가 없으면 그 결과를 표시합니다. 사용자가 다른 경로를 선택한 뒤에도 이전 경유지 기록은 제도별로 유지됩니다.

## 안내 상태 머신과 복원

```mermaid
stateDiagram-v2
  [*] --> Ready
  Ready --> Active: 시작 / 조건·기간 확인
  Active --> Active: 다음 경유지 확인
  Active --> Paused: 안내 나가기
  Paused --> Active: 재개 / 조건·기간 확인
  Active --> Rerouting: 대안 비교
  Paused --> Rerouting: 대안 비교
  Rerouting --> Active: 기존 경로 재개 / 조건·기간 확인
  Active --> Completed: 마지막 경유지 확인
  Completed --> Paused: 확인 취소
```

`transitionNavigation`이 전이 가능 여부를 결정합니다. 확인 이벤트는 활성 상태의 첫 미확인 단계에만 적용합니다. 공식 링크 열기에는 조회 상태만 붙습니다. 확인 취소는 그 단계와 이후의 확인 기록을 지웁니다. 일시 중단과 재탐색은 이미 확인한 단계를 유지합니다. 지도 현재 위치와 안내 문구는 같은 첫 미확인 단계에서 계산합니다. 전체 경유지 확인이 끝나면 신청·예약 접수와 승인·선발 결과를 각각 공식 서비스에서 확인할 수 있습니다.

로컬 키는 기존 브라우저 데이터를 찾을 수 있도록 `stepnav-v2`를 사용합니다. 이전 배열 인덱스는 당시 발급한 제도별 단계 ID로 변환합니다. 버전 3은 단계 ID를 기준으로 확인한 첫 단계부터 연속된 부분만 복원합니다. 새로운 필수 단계가 사이에 추가되면 그 단계부터 확인합니다. 가져오기는 제도별로 더 긴 유효 확인 기록을 보존하고 재시도해도 결과가 같습니다. 기록 파일에는 북마크, 확인 경유지와 카탈로그 기반 목적을 포함합니다. 상황 설정과 공식 링크 열기 이력은 기기 안에서만 관리합니다.

## 복합 복지 경로 엔진 (Phase 4)

하나의 목적(예: 장학금, 상담)에 맞는 여러 제도를 묶어 신청 순서를 정하고, 후보 경로 여러 개를 비교한 뒤, 상황이 바뀌면 남은 경로를 다시 짜는 엔진입니다. 구현은 [lib/welfare-router.js](../lib/welfare-router.js)의 순수 함수이며 DOM, 저장소, 네트워크에 접근하지 않습니다. 기존 [자격 판정](../lib/engine.js)의 `evaluate`를 그대로 사용하므로, 개별 제도의 판정 규칙은 바뀌지 않았습니다.

```mermaid
flowchart LR
  Goal["목적 · 내 상황 · 선호 전략 · 진행 기록 · 기준 시각"] --> Pool["후보 풀<br/>목적 일치 · 자격 판정 · 제외 사유"]
  Rel["제도 간 관계<br/>data/relations.json"] --> Pool
  Pool --> Pick["전략별 선택<br/>6개 요인 가중 점수 · 중복 제한"]
  Pick --> Close["선행 절차 보강<br/>확인된 requires · 상태 변화"]
  Close --> Order["순서 결정<br/>위상 정렬 · 순환 감지"]
  Order --> Time["기한 계산<br/>확인된 최소 소요일만 사용"]
  Time --> Routes["경로 후보 · 장단점 · 추천 근거"]
  Routes --> Replan["재탐색<br/>진행 기록 보존 · 대체 제도"]
```

### 제도 간 관계 데이터

관계는 개별 제도와 별도로 `data/relations.json`에 기록하고, 생성 스크립트가 카탈로그의 `relations`에 넣습니다. 모든 관계는 공식 출처 URL, 근거 문장, 확인일, 그리고 `certainty`를 가집니다. `confirmed`는 그 출처에서 직접 확인한 관계이고, `unknown`은 가능성은 있지만 공식 자료로 확인하지 못한 관계입니다. 엔진은 `unknown` 관계로 경로를 막거나 순서를 강제하지 않고, 경고와 "추가 확인" 표시로만 보여 줍니다.

| 유형 | 의미 | 엔진의 처리 |
| --- | --- | --- |
| `requires` | `from` 제도를 먼저 진행해야 `to` 제도를 진행할 수 있음 | `confirmed`이면 선행 제도를 경로에 추가하고 순서를 강제합니다. `unknown`이면 `possible_prerequisite` 경고만 붙입니다. |
| `status_effect` | 공식 승인 후 학적 등 프로필 값이 바뀜 (`when: official_approval`) | 휴학 → 복학처럼 다른 제도의 조건을 바꾸는 단계를 찾아 경로에 연결합니다. 바뀐 값이 다른 제도의 제외 조건이면 그 제도를 먼저 배치합니다. |
| `exclusive` | 함께 받을 수 없음 | 한 경로에 함께 넣지 않고, 다른 쪽을 고른 `-alt` 대체 경로를 만듭니다. |
| `benefit_limit` | 함께 신청할 수는 있지만 합계 등 수혜 한도가 있음 | 경로에 경고와 출처를 표시합니다. 한도 금액을 계산하지는 않습니다. |
| `lead_time` | 신청부터 이용까지 확인된 최소 일수 | 기한 계산에 사용합니다. 마감 전에 도달할 수 없는 제도는 `deadline_unreachable`로 제외합니다. |


[카탈로그 계약](../lib/catalog.js)의 `assertRelations`는 다음을 검사합니다.

- 관계 ID가 고유한지
- 유형과 확실성 값이 허용된 값인지
- 출처가 https인지, 확인일이 카탈로그 갱신일보다 늦지 않은지
- 관계로 연결된 제도가 모두 같은 학교에 속하는지
- 상태 변화 값이 그 학교의 프로필 값 안에 있는지
- 최소 소요일이 0~60일의 정수인지
- 운영 데이터에 확인된 `requires` 순환이 없는지

### 운영 데이터와 검증용 가상 데이터의 분리

카탈로그의 `dataset`은 `operational` 또는 `synthetic`입니다. 운영 카탈로그에 `synthetic-`으로 시작하는 학교·제도·관계 ID나 `synthetic: true` 항목이 있으면 계약 검사가 실패합니다. 빌드는 `dataset`이 `operational`일 때만 진행하고, 브라우저도 API에서 받은 카탈로그가 운영 데이터가 아니면 사용하지 않습니다.

순환 의존성, 중복 수혜 배타, 마감 도달 불가, 학적 변화의 모순처럼 실제 공식 자료에 없는 상황은 [tests/fixtures/synthetic-catalog.json](../tests/fixtures/synthetic-catalog.json)의 가상 데이터로만 검증합니다. 이 파일의 학교는 `synthetic-univ`, URL은 `https://synthetic.invalid/`이며, 테스트와 루프백 전용 검증 빌드에서만 사용합니다. 운영용 빌드는 합성 카탈로그를 거부합니다.

### 후보 풀과 6개 평가 요인

1. 현재 학교의 제도 중 목적지 검색어, 직접 지정한 대상 제도, 분야와 맞는 제도를 고릅니다.
2. 각 제도를 `evaluate`로 판정합니다.
   - 명시적으로 지원 대상이 아니거나, 마감됐거나, 아직 접수 전인 제도는 제외 목록(`excluded`)에 사유와 함께 남깁니다.
   - 지금은 대상이 아니지만 공식 승인 후 학적이 바뀌면 대상이 되는 제도는 `conditional`로 남깁니다. 이때 학적을 바꾸는 제도의 조건이 사용자의 현재 값을 명시적으로 허용해야 합니다.
3. 관련도가 높은 순서로 최대 8개까지 비교합니다. 나머지는 `pool_limit` 사유로 제외 목록에 남깁니다.

각 후보는 0~100 정수 요인 6개를 가집니다.

| 요인 | 계산 |
| --- | --- |
| 자격 (`eligibility`) | 입력 조건 일치 100, 추가 확인은 70에서 미확인 조건당 10을 빼되 최소 30, 그 밖 20 |
| 시급성 (`urgency`) | 접수 중인 제도의 남은 일수: 3일 이내 100, 7일 80, 14일 60, 30일 40, 그 이상 25. 상시 또는 기간 미확인은 10 |
| 예상 혜택 (`benefit`) | 제도 종류로만 구분합니다. 기간 모집 80, 서비스 60, 안내 30. **금액은 추정하지 않습니다.** |
| 간편성 (`simplicity`) | 100에서 단계 수×12, 체크리스트 항목×3, 서류×6, 미확인 조건×6을 뺀 값 |
| 선호 (`preference`) | 목적이 제도명·검색어·요약과 직접 일치하면 70, 분야 검색어로 관련되면 45, 대상 지정이나 분야로만 들어오면 40. 관심 분야면 30을 더합니다(최대 100). |
| 확실성 (`certainty`) | 확인된 조건의 비율. 모집 기간을 확인할 수 없으면 15를 뺍니다. |

### 전략과 경로 후보

| 전략 | 최대 제도 수 | 가중치 (자격·시급·혜택·간편·선호·확실) |
| --- | --- | --- |
| 균형 추천 `balanced` | 4 | 3·2·2·1·3·2 |
| 마감 우선 `urgent` | 4 | 2·6·1·1·2·1 |
| 간편 경로 `simple` | 2 | 2·1·1·6·2·2 |
| 확실성 우선 `certain` | 3 | 4·1·1·1·2·6 |

점수는 가중 평균의 정수 몫입니다. 각 전략은 점수 순서대로 제도를 고르되 `exclusive` 관계에 있는 제도는 하나만 넣습니다. 배타 관계로 빠진 제도가 있으면 그 제도를 고른 `-alt` 경로를 추가로 만듭니다. 같은 제도 순서가 나온 전략은 하나의 경로로 합치고 `strategies`에 모두 기록합니다. 사용자가 고른 전략의 경로를 맨 앞에 두고 `recommended`로 표시합니다.

경로마다 `reasons`(추천 근거), `pros`(장점), `cons`(단점), `warnings`(수혜 한도, 추가 확인, 처리 기간 미확인)를 제공합니다. 장단점은 다른 후보와 비교해 만듭니다. 예를 들어 가장 이른 마감, 가장 적은 단계, 공식 수혜 제한, 추가 확인이 필요한 조건 수를 비교합니다.

### 순서, 기한, 완료 불가능 감지

- **선행 절차 보강**: 고른 제도에 `confirmed` `requires` 관계로 연결된 선행 제도와, `conditional` 제도를 가능하게 하는 상태 변화 제도를 `prerequisite` 역할로 추가합니다.
- **상태 충돌 순서**: 어떤 단계가 승인 후 학적을 바꾸고, 다른 제도가 바뀐 값을 제외한다면, 그 제도를 상태 변화보다 먼저 배치합니다. 예를 들어 의료공제는 휴학생을 제외하므로 휴학 신청보다 먼저 둡니다.
- **위상 정렬**: Kahn 알고리즘으로 순서를 정합니다. 동률은 진행 상태(완료 → 진행 중 → 시작 전), 후속 제도에서 물려받은 가장 이른 마감, 제도 ID 순으로 결정합니다.
- **순환 감지**: 카탈로그 전체의 확인된 `requires` 순환은 Tarjan SCC로 `cycles`에 보고합니다. 순환에 닿는 목적 제도는 `cycle` 사유로 제외합니다. 선행 관계와 상태 충돌이 서로 반대 순서를 요구하는 경로 내부 모순은 DFS로 감지해 `infeasible`에 보고합니다.
- **기한**: 확인된 `lead_time`과 기준 시각으로 각 제도의 최소 도달 시점을 계산하고, 마감을 넘으면 `deadline_unreachable`로 제외합니다. 선행 절차의 공식 처리 기간을 모르는 경우에는 완료 가능하다고 가정하지 않고 `timing_unknown` 경고를 붙입니다.

### 공식 처리 상태와 경로 완료의 분리

경로의 모든 제도는 `official: {application: 'unverified', decision: 'unverified'}`를 가집니다. 엔진은 공식 신청이 접수됐는지, 승인·선발됐는지를 알지 못하며 이 값을 바꾸는 입력도 받지 않습니다. 제도 상태 `route_completed`는 사용자가 StepNav 안에서 단계를 모두 확인했다는 뜻일 뿐입니다. 응답과 화면에는 이 구분을 설명하는 `OFFICIAL_NOTICE`가 항상 붙습니다. 상태 변화 관계(`when: official_approval`)도 계획을 세우는 근거로만 쓰고, 사용자의 프로필을 자동으로 바꾸지 않습니다.

### 동적 재탐색

`replanWelfareRoute`는 이전 경로의 스냅숏(`journeySnapshot`), 현재 프로필, 진행 기록과 기준 시각을 받아 남은 경로를 다시 구성합니다.

| 변경 코드 | 감지 조건 |
| --- | --- |
| `catalog_updated` | 스냅숏의 데이터 버전과 현재 카탈로그가 다름 |
| `program_removed` | 경로의 제도가 카탈로그에서 사라짐 |
| `steps_changed` | 기록된 확인 단계 중 현재 카탈로그에서 유효하지 않은 단계가 있음 |
| `deadline_passed`, `not_open` | 모집이 마감됐거나 아직 시작 전 |
| `profile_changed` | 사용자의 학적·학년·전공이 바뀌어 이전에는 가능하던 제도가 불일치 |
| `condition_changed` | 사용자 상황은 그대로인데 제도 조건이 바뀌어 불일치 |

이미 완료한 제도와 계속 가능한 제도는 유지합니다. 막힌 제도는 같은 분야나 원래 목적과 맞는 다른 제도로 대체 후보를 찾고, `replacements`에 "A 대신 B" 형태로 보고합니다. 진행 기록은 읽기만 하고 수정하지 않습니다. 보존된 기록은 `preserved`에 담고, 사용자가 대체 경로를 수락할 때만 화면의 현재 여정을 바꿉니다.

### 재현성과 세 구현의 일치

- 시각은 반드시 입력(`now`)으로 받고 난수를 쓰지 않습니다. 모든 정렬에는 ID 기준의 마지막 비교를 둡니다.
- `planId`와 경로 ID는 라우터 버전, 데이터 버전, 판정에 쓰는 프로필 값, 목적, 선호, 진행, 기준 시각을 FNV-1a로 해시해 만듭니다. 같은 입력이면 같은 ID와 같은 응답이 나옵니다.
- FastAPI는 [backend/router.py](../backend/router.py)의 Python 구현을 사용합니다. Worker는 빌드 때 JavaScript 라우터를 묶어 실행합니다. 테스트는 40개가 넘는 시나리오에서 Python과 JavaScript의 응답 전체가 같은지, Worker 응답이 공통 엔진과 같은지 비교합니다.
- API 입력은 허용된 필드만 받고(`extra='forbid'`), 시간대가 없는 시각을 거부합니다. Worker는 요청 본문을 16 KiB로 제한합니다. 검증 오류는 제출한 값을 되돌려 보내지 않습니다.

### 화면 연결과 개인정보

브라우저는 경로 계산 때 프로필을 API로 보내지 않고, 같은 엔진을 기기 안에서 실행합니다. 브라우저 E2E는 경로 탐색과 안내 중에 `/api`로 GET이 아닌 요청이 없는지 검사합니다. 저장하는 여정 스냅숏에는 카탈로그 ID, 전략, 목적과 판정에 필요한 학적·학년·전공만 들어갑니다.

`#/plan` 화면은 경로 후보를 탭으로 비교합니다. 각 후보에 대해 다음을 보여 줍니다.

- 현재 위치, 다음 행동, 최종 목표
- 제도별 확실성 배지
- 장단점과 제외된 제도의 사유

지도는 기존 경로선과 체크포인트 스타일을 그대로 쓰고, 다음 요소를 추가합니다.

- 제도 사이를 잇는 구간
- 대안 경로의 점선
- "다음"·"목표" 라벨과 현재 위치 표시

안내는 기존 단일 제도 안내 상태 머신을 그대로 사용합니다. 한 제도의 단계를 모두 확인하면 "다음 제도로 이어가기"로 다음 제도의 안내를 시작합니다.

### 알려진 한계

- **소요 시간**: 공식 자료로 확인한 최소 소요일만 반영합니다. 나머지 처리 기간은 미확인으로 표시합니다.
- **예상 혜택**: 제도 종류로만 비교합니다. 장학금 금액이나 소득 구간은 계산하지 않습니다.
- ~~**여정 수**: 동시에 하나의 복합 여정만 진행합니다.~~ Phase 5에서 최대 8개 저장과 활성 경로 전환으로 해결했습니다.
- ~~**기록 파일**: 내보내기 파일에 복합 여정 스냅숏은 포함하지 않습니다.~~ Phase 5에서 내 상황을 뺀 스냅숏을 포함하도록 해결했습니다.
- **관계 데이터**: 7건뿐이며 수동으로 관리합니다. 학교 내부 장학금 사이의 중복 수혜 규칙은 공식 자료에서 확인하지 못해 등록하지 않았습니다.

## Welfare Data Pipeline과 변경 이력 (Phase 3·5)

수집기의 역량별 코드 위치·공개 테스트·실제 실행 기록과 처리 시퀀스는 [크롤링 근거](CRAWLING_EVIDENCE.md), 출처별 이용 조건과 공개 범위는 [데이터 권리](DATA_RIGHTS.md)에 있습니다.

```mermaid
flowchart LR
  S[공식 공지·공개 CSV] -->|collect: robots·이용정책 확인, SHA-256 보관| P[(.run/welfare)]
  P -->|list·show| R{사람 검토}
  R -->|approve| V[data/pipeline/reviewed.json]
  V -->|publish / prepare-data| C[data/catalog.json]
  C -->|diffCatalogs| H[data/catalog-changelog.json]
  C --> E[engine · router]
  H --> UI[이용 안내 · 신청 정보]
  E --> UI
```

- 수집기는 등록된 출처만 GET으로 읽고, 원문을 SHA-256으로 보관합니다. 승인된 변경만 `reviewed.json`을 거쳐 카탈로그에 들어갑니다. `verify`는 보관된 원본과 검토 기록으로 게시 카탈로그를 다시 만들어 비교합니다.
- 공식 안내가 끝난 제도는 `retired: true`가 됩니다. 엔진은 탐색과 추천에서 빼고, 라우터는 `retired` 코드로 제외합니다. 이미 시작한 기록은 그대로 열 수 있습니다.
- 단계가 바뀐 제도는 `routeVersion`이 바뀝니다. 내비게이션은 바뀌지 않은 앞부분의 확인 기록만 유지하고, 나머지는 `confirmedHistory`에 남깁니다.
- 변경 이력은 새 카탈로그 버전마다 이전 버전과 비교해 계산합니다. 빌드는 이력의 마지막 버전이 카탈로그와 다르면 실패합니다. [변경 이력 생성](../scripts/catalog-changelog.mjs)과 [검증 계약](../lib/changelog.js)에서 형식을 확인할 수 있습니다.

## Continuous Data Pipeline (Phase 8)

위 파이프라인에 주기 실행과 자동 판단 단계를 더했습니다. 사람의 승인을 거쳐야 카탈로그에 들어간다는 원칙은 그대로이고, 자동으로 반영되는 것은 "내용이 같음을 다시 확인한 날짜"뿐입니다.

```mermaid
flowchart LR
  R[registry\n허용된 출처만] --> T[scheduler tick]
  T --> I[ingest\n어댑터 · 게시물 식별]
  I --> K[classifier\n학생지원 여부 · 분야]
  K --> N[normalizer\nUnknown 유지]
  N --> V[validate]
  V --> P{policy}
  P -->|review| H[사람 승인]
  P -->|reconfirm| A[system 승인\n확인일만]
  H --> B[publisher\n감사 · 버전 · 복원]
  A --> B
  B --> C[data/catalog.json]
```

| 모듈 | 책임 | 의존 |
| --- | --- | --- |
| `registry.mjs` | 출처·상태·주기·이용 조건. 권한 없는 `allowed` 거부 | — |
| `scheduler.mjs` | 차례 계산, 재시도 간격, 접근 제한 대기·일시 중지, 틱 | registry, ingest, validate, policy, publisher |
| `collector.mjs` | 정책·robots 확인, 요청 간격·상한·타임아웃 | — |
| `adapters.mjs` | 출처 형식별 수집·파싱(`registerAdapter`) | html, portal |
| `detect.mjs` | 게시물 ID, 판 보존, 삭제 정책, 마감 | — |
| `classifier.mjs` | 어휘 규칙 분류(모델·네트워크 없음) | — |
| `validate.mjs` | 후보 검증(구조·출처·근거·권한·링크·계약) | publish |
| `policy.mjs` | 검토 필요 여부, 시스템 승인 기록 | detect |
| `publisher.mjs` | 발행 트랜잭션, 버전 기록, 롤백 | publish, data-audit |
| `status.mjs` | 읽기 전용 상태 보고 | registry, scheduler, publisher |

- 틱은 상태 잠금 안에서 실행됩니다. 발행은 세 파일을 쓰고 감사한 뒤에만 확정하며, 실패하면 이전 바이트로 되돌립니다.
- 서비스 쪽 변경은 세 곳입니다: 변경 이력 항목의 선택 필드 `publishedAt`(`lib/changelog.js`), 열린 화면의 발행 감지와 알림(`app.js`), `/api/health`의 `dataPublishedAt`. 카탈로그 스키마(3)와 저장 기록 형식(3)은 그대로입니다.
- 운영 번들에는 파이프라인 코드와 레지스트리가 들어가지 않습니다(패키징 검사 유지).


## Live Data Integration (Phase 9)

Phase 8의 파이프라인을 실제로 켜 두는 운영 환경과, 발행본을 다시 빌드하지 않고 제공하는 경로를 더했습니다. 학생 화면과 엔진(`index.html`, `app.js`, `style.css`, `lib/`)은 바꾸지 않았습니다.

```mermaid
flowchart LR
  T[scheduler tick\nops.mjs tickOnce] --> B[publisher]
  A[운영자 콘솔\nadmin.mjs] --> B
  B --> D[data/catalog.json]
  D --> S[store.mjs\n버전 파일 + current 포인터]
  S -->|STEPNAV_CATALOG.get| W[Worker 로더\n검증 · 마지막 정상본 유지]
  W --> U[/api/catalog → 열린 화면이 갱신/]
```

| 모듈 | 책임 | 의존 |
| --- | --- | --- |
| `survey.mjs` | 공식 디렉터리·robots.txt·첫 화면 조사(공지 본문은 읽지 않음) | collector |
| `registry.mjs`(확장) | 주제·수집 방식·수집 범위, `site` 유형(허용 불가), 대학 공통 정책(보류만 가능) | portal |
| `portal.mjs`(확장) | 등록된 파일데이터의 이용허락·제공기관·형식 확인, 행 선택 규칙, 해외유학 데이터 매핑 | collector, html |
| `store.mjs` | 발행 버전 보관, 검증 후 원자적 전환, 전환 이력, 읽기 바인딩 | catalog, changelog |
| Worker 로더(`scripts/build.mjs`) | 저장소의 현재 버전을 검증해 제공, TTL, 실패 시 마지막 정상본·내장본 | catalog, changelog(묶음에 포함) |
| `ops.mjs` | 잠금 안의 틱 한 번과 저장소 동기화, 틱 기록 | scheduler, store |
| `admin.mjs` | 콘솔이 보여 주고 실행하는 모든 것(출처 상태, 검토 목록, 이력, 오류·오래된 데이터, 결정·발행·롤백) | status, review, publisher, store |
| `ops-server.mjs` | 서비스·예약 수집기·콘솔을 한 프로세스로 실행. 두 서버 모두 `127.0.0.1` | ops, admin, store |

- **경계**: 파이프라인과 서비스는 저장소의 파일로만 이어집니다. 서비스는 저장소를 읽기만 하고, 세 종류의 키 외에는 읽을 수 없습니다. 콘솔은 서비스와 다른 서버·포트이며 서비스 묶음과 공개 파일 목록에 들어가지 않습니다.
- **불변식**: 저장소의 버전 이름은 내용의 해시이고, 포인터는 검증이 끝난 뒤 마지막에 바뀝니다. Worker는 저장소를 믿지 않고 읽은 내용을 다시 검증합니다. 어느 단계가 실패해도 학생에게 나가는 것은 마지막으로 검증된 버전입니다.
- **바뀌지 않은 원칙**: 새 제도와 자격·기한·절차 변경은 사람의 승인을 거쳐야 하고, 여러 후보를 한 번에 승인하는 경로는 없습니다.


## 복합 경로 기록 (Phase 5)

`state.journeys`(최대 8개)와 `state.activeJourney`로 여러 복합 경로를 보관합니다. 활성 경로만 지도와 계획 화면에 그립니다. 다른 경로는 "나의 경로"에서 전환하거나 삭제합니다. 관련 함수는 모두 `lib/navigation.js`의 순수 함수입니다.

| 함수 | 역할 |
| --- | --- |
| `restoreJourneys` | 저장된 목록과 Phase 4의 단일 `journey`를 읽어 검증·이전 |
| `saveJourney` | 같은 경로면 갱신, 아니면 추가하고 활성 경로로 지정 |
| `activateJourney`, `removeJourney` | 전환·삭제. 제도별 단계 기록은 건드리지 않음 |
| `localJourneyFields` | 저장용 필드. 이전 버전을 위해 활성 경로를 `journey`에도 기록 |
| `portableJourneys`, `mergeJourneys` | 기록 파일용(내 상황 제외)과 가져오기(중복 제거, 가져오는 기기의 상황 사용) |

카탈로그 버전만 바뀌고 남은 경로가 같으면, 재탐색 안내 없이 스냅숏의 `dataVersion`만 갱신합니다. [재탐색과 진행 기록 처리](../lib/welfare-router.js)에서 조건별 동작을 확인할 수 있습니다.

## 기술적 결정과 검수 범위

| 결정 | 근거 |
| --- | --- |
| 독립 함수와 순수 상태 전이 | 같은 데이터·입력·시각으로 우선순위, 미확인 자격과 단계의 경계 조건을 재현할 수 있습니다. |
| 기존 브라우저·FastAPI·Worker 유지 | 지도와 패널의 진입점, 로컬 서버와 배포 번들을 계속 사용합니다. Python과 JavaScript의 판정은 응답 교차 검증으로 맞춥니다. |
| 공개 카탈로그와 학생 기록의 수명 분리 | 공식 정보는 버전이 있는 카탈로그에 둡니다. 학교·학적·학년·모집 구분·관심 분야는 로컬에 보관합니다. 이름·학번 입력 필드를 두지 않고, 선택적 조건 API의 검증 오류는 제출한 값을 되돌려 보내지 않습니다. |
| 관계의 확실성 분리 | 공식 자료로 확인한 관계만 순서와 제외에 사용하고, 확인하지 못한 관계는 경고로만 표시해 지원 자격이나 혜택을 임의로 확정하지 않습니다. |
| 확인된 단계만 연결 | 검색어·우선순위·표시 상태를 계산하는 범위에서 자동화합니다. 경로와 판단 근거는 사람이 확인한 공식 자료를 사용합니다. |

탐색은 카탈로그 검색어와 제한된 한국어 패턴에 의존합니다. 공식 모집의 시작 정보, 자격 예외와 신청 결과는 학교 자료의 최신 상태에 좌우됩니다. 카탈로그 갱신은 Welfare Data Pipeline의 사람 검토를 거치며, 기본 화면은 실행 시점의 데이터를 사용합니다. 열린 화면은 포커스가 돌아올 때 새 게시본을 확인합니다. 로컬 기록은 현재 브라우저 저장소에 의존합니다. 자유 문장과 목적지는 브라우저 뒤로 가기 기록에 남을 수 있습니다. 여러 탭에서 기록을 동시에 수정하면 마지막 저장이 적용됩니다. 학생 실사용, 물리 휴대전화와 Safari, 실제 공식 로그인 이후 접수, 처리 속도·사용성 개선 효과는 이번 검증 범위 밖입니다.



## Phase 12 지역 청년정책

`pipeline/youth.mjs`의 전주시 PDF와 온통청년 API 어댑터는 기존 Collector·출처 레지스트리·원본 해시·검토·발행 경로를 사용한다. PDF 내용을 판독한 구조화 자료는 원본 바이트 해시에 연결한다. 해시가 바뀌면 신규 원본의 확인을 요구한다. 온통청년은 정책 식별자별로 정규화하고 전체 페이지 확인 뒤 후보를 만든다. 키와 담당자 전용 필드를 제외한 응답 항목만 보관한다. [어댑터](../pipeline/adapters.mjs) · [외부 제공 조건](../pipeline/editions.mjs)

카탈로그의 `program.policy`는 선택적이다. 기존 버전의 학교·프로그램·단계 식별자를 그대로 읽으며, 새 정책에서만 적용 범위와 출처 세부값을 추가한다. 시행기관·운영기관, 적용 및 거주지역, 생활권, 연령, 근로, 학적·학년·전공, 소득 및 주거, 중복 수혜, 신청 방법에는 확인된 값 또는 `Unknown`을 사용한다. 연간 안내(`annual-guide`), 회차 공고(`notice`), API 자료(`api-record`)를 기록하고 정밀한 접수 기간과 운영 일정을 구분한다.

`lib/engine.js`가 교내외 검색과 정책 자격을 처리하고 `lib/welfare-router.js`가 하나의 계획을 구성한다. FastAPI에서도 동일한 조건과 정렬 기준을 적용한다. 브라우저의 기존 저장 키와 단계 ID를 사용하고, 복합 경로의 스냅샷에 확인 당시의 거주 시·군·나이·취업 상태를 저장한다. 사용자가 공식 홈페이지에서 실제로 접수했는지는 StepNav 단계 완료에서 추론하지 않는다.

컨테이너는 같은 ID와 URL의 출처 상태를 볼륨에 유지하고 최신 릴리스의 권한 검토 기록을 적용한다. 공개 자료는 정확한 출처 경로의 외부 제공 권한으로 선별한다. 공개 정적 파일, Worker, Python API 패키지는 동일한 공개 카탈로그와 이력으로 검증한다.

## 가상 데이터로 운영자 콘솔 실행

Node.js 의존성을 설치한 저장소 루트에서 실행합니다. Mission 05 시연과 같은 가상 HTML 응답을 한 차례 재생하고, 읽기 전용 계정으로 콘솔을 엽니다. 화면에 보이는 공지, 수집 권한과 계정은 이 시연을 위한 자료입니다. 공지의 주소는 모의 응답의 키로 사용합니다. 서버는 루프백에서만 열며 예약 수집과 학생 서비스는 끈 상태입니다.

```bash
node --input-type=module <<'JS'
import {randomBytes} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {addOperator} from './pipeline/auth.mjs';
import {collectorFor, tickOnce} from './pipeline/ops.mjs';
import {startOperations} from './pipeline/ops-server.mjs';
import {readRegistry} from './pipeline/registry.mjs';
import {readJson, writeJson} from './pipeline/state.mjs';
import {catalogVersion} from './scripts/catalog-version.mjs';
import {fixtureRegistry, standardSite} from './tests/fixtures/pipeline/harness.mjs';

const root = mkdtempSync(join(tmpdir(), 'stepnav-console-'));
const archive = join(root, 'archive');
const opsDir = join(root, 'ops');
const password = randomBytes(18).toString('hex');
const fixture = readJson('tests/fixtures/synthetic-catalog.json');
const {synthetic, ...program} = fixture.programs[0];
const seed = {...fixture, dataset:'staging', coverage:'가상 제도 시연',
  schools:[{...fixture.schools[0], id:'jbnu'}],
  programs:[{...program, id:'demo-base', schoolId:'jbnu'}], relations:[]};
seed.dataVersion = catalogVersion(seed);
const registryEnvironment = 'staging';
const now = () => '2026-12-04T00:00:00.000Z';

try {
  process.chdir(root);
  writeJson('data/catalog.json', seed);
  writeJson('data/pipeline/staging-seed.json', seed);
  writeJson('data/pipeline/reviewed.json', {schemaVersion:1, changes:[]});
  writeJson('data/pipeline/link-hosts.json', {hosts:['synthetic.invalid','www.jbnu.ac.kr']});
  writeJson('data/pipeline/sources.json', {...fixtureRegistry(), environment:registryEnvironment});
  const registry = readRegistry(undefined, {environment:registryEnvironment});
  const site = standardSite();
  const collector = collectorFor(registry, {
    fetcher:site.fetcher, wait:site.wait, minDelaySeconds:0, now:() => new Date(now()),
  });
  collector.provenance = 'fixture';
  const run = await tickOnce({root:archive, registryEnvironment, collector, now, publish:false, publicRoot:null});
  if (run.status !== 'success' || !run.newCandidates) throw Error('가상 공지 재생 실패');
  await addOperator(opsDir, {name:'demo-viewer', displayName:'가상 자료 조회', role:'viewer', password});
  const consoleServer = await startOperations({archive, opsDir, storeRoot:join(root,'store'),
    environment:'staging', registryEnvironment, service:false, scheduler:false,
    accounts:true, publicRoot:null, adminPort:0, now});
  try {
    console.log(consoleServer.adminUrl);
    console.log('가상 자료 조회 계정', 'demo-viewer', password);
    await new Promise(resolve => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
  } finally {
    await consoleServer.stop();
  }
} finally {
  process.chdir(tmpdir());
  rmSync(root, {recursive:true, force:true});
}
JS
```

출력된 주소에서 임시 계정으로 로그인하고 **수집 이력**과 **정책 검토**를 엽니다. 후보를 선택하면 정규화 필드를 볼 수 있습니다. 터미널에서 Ctrl+C로 종료합니다. 외부에 화면을 공유할 때는 터미널의 임시 비밀번호를 제외합니다.
