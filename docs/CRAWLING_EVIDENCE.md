# 크롤링·데이터 처리 기술 근거

StepNav 수집기가 무엇을 할 수 있는지를 **코드 위치, 그 동작을 실행하는 공개 테스트, 증거의 종류**로 정리한 문서입니다. 줄 번호는 `portfolio/hardening` 브랜치(2026-12-14) 기준입니다.

증거는 세 종류로 나눕니다. 이 문서의 모든 수치에 어느 쪽인지 표시했습니다.

| 표시 | 뜻 | 이 저장소로 다시 확인할 수 있나 |
| --- | --- | --- |
| **[운영 기록]** | 저장소 소유자의 비공개 운영 작업본에 남은 실제 수집 기록입니다. 여기에는 **집계 메타데이터만** 옮겼습니다: 건수, 시각, HTTP 상태, 콘텐츠 형식, 오류 코드, 출처 ID·호스트. 수집한 본문, 검토자 이름, 인증키는 옮기지 않았습니다. | 아니요. 근거 파일이 공개 저장소에 없습니다. |
| **[합성]** | 이 저장소의 가상 공지 HTML(`tests/fixtures/pipeline/pages/`, 제목에 `[fixture]` 표시)로 실제 수집 코드를 실행한 결과입니다. 기관 자료가 아닙니다. | 예. 아래 [재현 절차](#재현-절차)를 따릅니다. |
| **[코드 확인]** | 코드를 읽어 확인했고 실행하지는 않은 내용입니다. | 코드 위치로 확인합니다. |

합성 결과를 실제 기관 자료의 수집 결과로 읽으면 안 됩니다. 가상 공지의 주소는 실제 대학 도메인에 `/fixture/` 경로나 가상 게시물 번호(`9000xx`)를 붙인 가짜 주소입니다. 테스트 하니스가 로컬 파일로만 응답하고, 전역 `fetch`는 모든 요청을 거부합니다(`tests/public-pipeline.mjs:26-28`, `tests/public-crawler.mjs:13-15`). 수집 범위·권한 검사를 실제 경로 형식으로 시험하려고 이런 주소를 씁니다.

## 1. 수집 경로별 실제 실행 기록 [운영 기록]

수집 방식에 따라 결과를 나눴습니다. 공식 API·CSV·PDF 연동은 HTML 크롤링이 아닙니다.

| 수집 방식 | 출처(공개 이용허락) | 실제 실행 | 결과 요약 |
| --- | --- | --- | --- |
| **CSV 파일데이터** | 공공데이터포털 15028252, 15145372 (한국장학재단, "이용허락범위 제한 없음") | 2026-12-03~04. 예약 스케줄러가 2026-12-04 20:44~23:47 KST에 약 60분 간격으로 4회 성공했습니다(`scheduler.log` 39줄: `success` 4, 출처가 아직 차례가 아니라 건너뛴 `idle` 35) | 매번 HTTP 200. 행 수 1,944 / 75. 첫 예약 실행에서 후보 69건, 이후 3회는 같은 내용이라 신규 0건 |
| **PDF** | 공공데이터포털 15159730 (전주시 청년정책 안내서 PDF) | 2026-12-05, 수동 실행 2회 | HTTP 200, `application/pdf`. 13건 정규화, 두 번째 실행은 신규 0건 |
| **공식 Open API** | 온통청년 청년정책 API (공공데이터포털 15143273, 인증키 필요) | 2026-12-07 12:01 KST. 요청 41회로 40쪽을 받았습니다(수령 기록). 스테이징 작업본에서 정규화 | 4,000행, 정책 ID 중복 0. 지역 조건으로 908건 후보, 3,092건 제외. 이 API는 robots.txt가 404이며, 수집기는 등록된 이 API 경로에 한해서만 404를 허용합니다(`pipeline/collector.mjs:188`) |
| **HTML 크롤링 (권리 기록이 있는 출처)** | 정책브리핑 `www.korea.kr` 게시물 1건. 상세 페이지에 "텍스트에 한하여 공공누리 제1유형" 표시 | 2026-12-07 18:46 KST, 스테이징 레지스트리로 2회 실행(처음·반복) | 실행마다 요청 4회: `robots.txt`, 검색 목록 2쪽, 상세 1건. 모두 HTTP 200. 요청 간격 최소 2,000ms. 목록 2쪽 13행 중 등록된 게시물 1건 선택. 1회차는 후보 1건(사람 검토 대기), 2회차는 `unchanged`. 본문 원문은 보관하지 않고 추출한 사실만 남겼습니다(`evidenceKind: html-facts`). 스테이징에서 발행한 뒤 롤백까지 확인(제도 수 1 → 2 → 1). 운영 공개 발행은 승인하지 않았습니다(`releaseApproved: false`) |
| **HTML 크롤링 (전북대학교 본부·하위 사이트)** | 137개 호스트, 출처 155개(`site` 127, `detail` 20, `listing` 8). 모두 `needs-review` | **수집 요청 0회.** 첫 실행(2026-12-03)에서 22개 출처(본부 9, 하위 사이트 13)가 권한 검사의 `policy` 오류로 요청 전에 거부되었습니다 | 대학 홈페이지 운영지침상 복제·제3자 제공에 사전 승낙이 필요하고, 승낙 증빙이 없습니다([DATA_RIGHTS](DATA_RIGHTS.md)). 따라서 실제 대학 공지의 HTML 수집 결과는 없습니다 |
| **HTML 크롤링 (전북청년허브, 전북특별자치도)** | `www.jb2030.or.kr` 목록 1개, `www.jeonbuk.go.kr` 상세 1개. 모두 `needs-review` | **수집 요청 0회** | 사이트 이용약관의 사전 승낙 조항, 공공누리 제4유형(변경금지 포함) 때문에 보류했습니다 |
| (참고) 출처 조사 | 전북대 사이트 목록 페이지와 각 호스트의 `robots.txt` | 2026-12-04, `pipeline/survey.mjs` | 목록 페이지 17개(HTTP 200), 137개 호스트의 `robots.txt` 확인(404 126, 200 10, 연결 불가 1), 첫 화면 8개 열람. 공개 이용허락 표시 0건. 게시물 본문은 읽지 않았습니다 |

정리하면 다음과 같습니다.

- 실제 HTML 크롤링 기록은 정책브리핑 게시물 1건(공공누리 제1유형 텍스트)에 대한 2회 실행, 요청 8회가 전부입니다. 규모는 작습니다. 스테이징 실행이었고 운영 발행은 하지 않았습니다.
- 전북대 공지 HTML은 권한 검사에서 막혀 한 번도 수집하지 않았습니다. 수집 단계에서 실패한 것이 아니라, **요청을 보내기 전에** 막혔습니다.
- 이번 단계(2026-12-14)에서는 어떤 실제 기관 사이트에도 요청을 보내지 않았습니다. 위 기록은 과거 실행의 기록을 읽기 전용으로 집계한 것입니다.

## 2. 10개 역량의 구현 위치와 증거

| # | 역량 | 구현 (파일:줄) | 공개 테스트 (파일:줄) | 증거 |
| --- | --- | --- | --- | --- |
| 1 | **HTTP 요청·응답 처리** | `Collector.request` `pipeline/collector.mjs:114-161`: GET/POST, 고정 User-Agent, `redirect:'manual'`, `AbortSignal.timeout`. 3xx는 거부(`:133-136`), 401/403/429/503은 본문을 읽지 않고 상태만 반환(`:138-142`), 4MB 상한을 `content-length`와 스트리밍 합계 두 번 확인(`:143-159`). `collect`는 200·404·410만 정상 응답으로 받고 콘텐츠 형식을 검사(`:198-205`) | `tests/public-pipeline.mjs:244` (리다이렉트·4MB 초과 2종·형식 불일치 거부) | [합성] + [운영 기록] 모든 관찰이 HTTP 200, 형식 기록 |
| 2 | **HTML 파싱** | jsdom 문서 열기, 스크립트·`nav`·`header`·`footer` 제거, 본문 영역 선택 `pipeline/html.mjs:115-127`. 표(`tr`), 정의 목록(`dt/dd`), "항목: 값" 문단을 라벨 쌍으로 읽기 `:90-113`. 목록 페이지의 게시물 링크 추출 `:133-139`. 한 공지 안의 여러 제도(표의 행, 제목별 구획) 분리 `segmentHtml` `:162-214`. 정책브리핑 전용 파서 `pipeline/korea-briefing.mjs:44-60, 93-144` | `tests/public-crawler.mjs:17` (표·정의 목록·문단 3형식, 목록 링크, `nav`·`footer` 제외) | [합성]. 정책브리핑 파서는 [운영 기록]만 있고 공개 테스트는 없음 |
| 3 | **필요한 데이터 추출** | 라벨 별칭 표(제도명·대상·자격·기간·혜택·서류·절차·담당·신청 링크) `pipeline/html.mjs:3-9`. 신청 단계 순서, 선행 조건, 명시된 금액, 값마다 읽은 라벨 `:46-88`. 신청 링크는 공식 기관 호스트만 허용 `:12-20`. 정책브리핑은 공공누리 제1유형 표시를 확인한 게시물에서만, 길이를 제한한 사실 문장만 추출(연락처 문단 제외) `pipeline/korea-briefing.mjs:95-109` | `tests/public-crawler.mjs:17` (필드 11개 전체 값, 단계 3개, 선행 조건, 금액, 근거 라벨) | [합성] / [운영 기록] 정책브리핑 1건 |
| 4 | **데이터 정규화** | 한국어 날짜(요일·시각 포함)를 KST ISO 시각으로 바꾸고, 시작이 마감보다 늦으면 `Unknown` `pipeline/html.mjs:21-32`. 같은 라벨에 서로 다른 값이 있거나 "미정·추후" 같은 값이면 `Unknown` `:33-42`. 정규화 필드 검증(11개 필드, 제목 필수, 공식 링크, 기간) `pipeline/ingest.mjs:23-42`. CSV(Windows-949)·PDF·API도 같은 11개 필드로 맞춤 `pipeline/portal.mjs:110-202`, `pipeline/youth.mjs:51-94, 203-240` | `tests/public-crawler.mjs:17` (`2026. 12. 10.(목) 09:00` → `2026-12-10T09:00:00+09:00`, 미기재 값은 `Unknown`), `tests/public-pipeline.mjs:43` (마감 미기재 경고) | [합성] + [운영 기록] CSV 1,944행 → 정규화 2건/63건 등 |
| 5 | **중복 데이터 제거** | 게시물 ID 추출(경로의 게시판 번호, `nttId` 등 파라미터) `pipeline/detect.mjs:15-30`. 메뉴·페이지 파라미터가 달라도 같은 게시물은 같은 키 `:33-37`. 목록에서 찾은 링크를 게시물 키로 한 번만 등록(최대 1,000개) `pipeline/ingest.mjs:147-159`. 정규화 내용 서명이 같으면 후보를 만들지 않음 `:109-118`. 같은 바이트의 원문은 SHA-256 파일 이름으로 한 번만 보관 `pipeline/state.mjs:100-105`. 같은 실행 안에서 ID가 같은데 내용이 다른 레코드는 오류 `pipeline/ingest.mjs:228-236` | `tests/public-pipeline.mjs:281` (6회 재수집에 신규 0건, 원문 파일 수 동일, 파라미터만 다른 주소는 한 게시물) | [합성] + [운영 기록] CSV 반복 실행 3회 신규 0건, 정책브리핑 2회차 `unchanged` |
| 6 | **변경사항 감지** | 게시물별 내용 해시와 수정 이력(최대 50개) `pipeline/detect.mjs:45-62`. 필드 단위 before/after `:94-99`, `pipeline/ingest.mjs:120`. 이전 미결 후보는 `superseded` `:131-133`. 404 반복 + 최소 기간(운영값 3회·24시간) 또는 410일 때만 삭제 후보 `pipeline/detect.mjs:68-76`. 발행 뒤 핵심 필드 변경은 사람 검토 `pipeline/policy.mjs:71` | `tests/public-pipeline.mjs:335` (마감일 변경 → `deadline`·`period`만 변경, 이전 원문 보존), `:376` (404·410 삭제 정책) | [합성] |
| 7 | **수집 실패·타임아웃 처리** | 실패를 `timeout`·`network`·`redirect`·`size`·`http`·`content-type`·`robots`·`policy`·`access`·`rate`로 분류 `pipeline/collector.mjs:81-86, 130-132`. 출처 하나의 실패가 실행 전체를 멈추지 않음 `pipeline/ingest.mjs:273-280`. 재시도 간격 15분부터 두 배, 최대 360분 `pipeline/scheduler.mjs:79-81`. 접근 제한(401/403/429/503)이 오면 그 실행에서 해당 호스트 요청을 멈추고 `pipeline/collector.mjs:184, 197`, 1,440분 냉각, 3회면 일시정지, 재개에는 이름과 메모가 필요 `pipeline/scheduler.mjs:71-77, 86-97`. 429의 `Retry-After` 준수 `pipeline/collector.mjs:88-93` | `tests/public-pipeline.mjs:171` (연결 끊김·시간 초과·500/502/504·빈 본문 → 간격 15·30·60·120·240·360·360분), `:213` (403 → 냉각·정지·강제 실행으로도 우회 불가), `tests/regional-policy.test.mjs:87` (API 429) | [합성] + [운영 기록] 전북대 22개 출처 `policy` 거부 |
| 8 | **호출 주기·요청량 관리** | 같은 호스트 요청 사이 최소 간격(레지스트리 `minDelaySeconds` 2초, robots.txt `Crawl-delay`가 더 길면 그 값) `pipeline/collector.mjs:119-121, 50-52, 78`. `Crawl-delay` 60초 초과는 수집 안 함 `:195`. 실행당 호스트별 요청 상한(운영값 30, 온통청년 API는 161) `:116-117`. 출처별 수집 주기 `pipeline/scheduler.mjs:49-55, 63-65`. 목록에서 찾은 상세 페이지는 실행당 5개 `pipeline/ingest.mjs:175-180` | `tests/public-crawler.mjs:55` (간격 약 2초, `Crawl-delay: 5` → 약 5초, 61초 → 거부), `tests/public-pipeline.mjs:244` (요청 상한 `rate`) | [합성] + [운영 기록] 정책브리핑 요청 간격 2,000ms |
| 9 | **자동 수집 스케줄러** | 차례가 된 출처 계산(권한 없는 출처, 자격증명 없는 API, 일시정지 출처 제외) `pipeline/scheduler.mjs:31-58`. 틱 한 번 = 수집 → 감지 → 분류 → 검증 → 검토 정책 → (조건부) 발행 `:133-202`. 반복 루프 `:208-221`. 상태 잠금으로 동시 실행 방지와 죽은 프로세스의 잠금 회수 `pipeline/state.mjs:27-79`. 틱마다 `scheduler.log` 한 줄 `pipeline/ops.mjs:55-61` | `tests/public-crawler.mjs:84` (기본 60분, 프로젝트 공지 30분 주기), `:108` (루프·예외 기록·중지), `tests/public-pipeline.mjs:311` (겹친 실행은 건너뜀, 잠금 회수) | [합성] + [운영 기록] 2026-12-04 약 3시간 동안 틱 39회 기록 |
| 10 | **출처·수집 이력 관리** | 공식 수집 범위(https, 허용 호스트, 포트·계정 없음) `pipeline/collector.mjs:13-22`. 출처별 이용 정책이 경로를 덮을 때만 요청 `:24-28, 180-183`. 권한 없는 `allowed` 거부와 상태 변경 이력(이름·메모 필수) `pipeline/registry.mjs:135-136, 196-209`. 관찰 기록마다 주소·수집 시각·robots.txt 해시·정책 URL·원문 해시 `pipeline/ingest.mjs:197-203`, `pipeline/collector.mjs:206-207`. 실행 기록에 요청하지 않은 출처를 이유와 함께 남김 `pipeline/scheduler.mjs:139-140, 158` | `tests/public-pipeline.mjs:43` (모든 후보가 주소·시각·원문·robots·권한 기록을 가리킴, 권한 미확인·중단 출처에는 요청 0회), `:72` (원문 변조 시 승인·발행 거부), `:125` (승인자 이름은 운영 파일에만), `:153` (레지스트리 규칙) | [합성] + [운영 기록] 모든 관찰에 robots 해시·정책 URL·원문 해시 |

결함 주입 확인 [합성, 2026-12-14]: `tests/public-crawler.mjs`가 실제 결함을 잡는지 보려고 코드를 일부러 바꿔 실행했습니다. 확인 뒤에는 매번 `git checkout`으로 되돌렸습니다.

| 주입한 결함 | 결과 |
| --- | --- |
| 호스트별 대기 삭제 (`collector.mjs:120`) | `rate` 테스트 실패 |
| 출처별 주기 대신 기본 주기 사용 (`scheduler.mjs:63`) | 30분 주기 테스트 실패 |
| 마지막 시도 시각을 다음 차례로 사용 (`scheduler.mjs:52`) | 30분 주기 테스트 실패 |
| 날짜 정규화 끄기 (`html.mjs:25`) | `parse` 테스트 실패 |
| `nav`·`footer` 제거 끄기 (`html.mjs:122`) | 처음에는 통과했습니다. `nav` 안에 상충하는 값을 넣도록 테스트를 고친 뒤 실패 |
| 라벨의 공백·쌀점 정리 끄기 (`html.mjs:10`) | **통과(잡지 못함).** 가상 공지의 라벨에 공백이나 쌀점이 없습니다 |

## 3. 처리 시퀀스

수집부터 롤백까지의 흐름입니다. 굵은 경계는 사람의 결정입니다.

```mermaid
sequenceDiagram
  autonumber
  participant S as 스케줄러<br/>scheduler.mjs
  participant R as 출처 레지스트리<br/>registry.mjs
  participant C as Collector<br/>collector.mjs
  participant W as 출처 사이트
  participant I as ingest·detect<br/>ingest.mjs · detect.mjs
  participant A as 원문 보관소<br/>originals/(SHA-256)
  participant V as 검증·정책<br/>validate.mjs · policy.mjs
  participant H as 검토자<br/>review.mjs
  participant P as 발행<br/>publisher.mjs · store.mjs

  S->>R: plan(): 권한이 확인된 allowed 출처 중 차례가 된 것
  R-->>S: due / waiting(interval·backoff·cooldown·paused) / inactive
  S->>I: ingest(due)
  I->>C: collect(url)
  C->>C: 범위(canonicalUrl)·정책 경로·호스트 정지 여부 확인
  alt 권한 없음 또는 범위 밖
    C-->>I: policy 오류 (요청 0회)
  else 권한 있음
    C->>W: GET /robots.txt (호스트당 1회, 결과 캐시)
    W-->>C: 200 text/plain
    C->>C: 규칙·Crawl-delay 확인, 최소 간격 대기, 요청 상한 확인
    C->>W: GET 페이지 (타임아웃, 리다이렉트 거부, 4MB 상한)
    W-->>C: 200 / 404·410 / 401·403·429·503 / 5xx
  end
  C-->>I: 응답 또는 분류된 오류
  I->>A: 원문 저장(해시 이름, 같은 바이트는 한 번)
  I->>I: 파싱·정규화 → 게시물 키 → 서명 비교
  Note over I: 같으면 unchanged, 다르면 필드별 before/after,<br/>404 반복+기간 또는 410이면 삭제 후보
  I-->>S: 실행 기록(출처별 결과, 실패 분류)
  S->>S: settle(): 다음 차례 · 백오프 · 냉각 · 일시정지
  S->>V: 결정 없는 후보 전부 검증, 검토 정책 판정
  V-->>S: review(사람) / auto(내용이 같은 재확인만) / invalid
  H->>V: 승인·반려·보류·수정 (이름·메모 필수, 원문 해시 재확인)
  H->>P: 발행 미리보기 → 발행
  P->>A: 승인분의 원문 해시 다시 확인
  P->>P: reviewed.json·변경 이력 쓰기 → 감사 → 카탈로그 교체(마지막)
  alt 감사·쓰기 실패
    P->>P: 세 파일을 이전 바이트로 복원, 실패 기록
  else 성공
    P->>P: 버전 파일 쓰고 다시 읽어 검증 → current 포인터 교체
  end
  H->>P: 롤백(대상 버전, 이름·메모)
  P->>P: 그 버전의 승인 집합으로 철회·복원 계산 → 새 발행 기록으로 적용
```

수집·정규화·검증·승인·발행 각 단계의 역할은 [기술 설계](ARCHITECTURE.md#continuous-data-pipeline-phase-8)에, 발행·롤백·백업의 운영 절차는 [배포 문서](DEPLOYMENT.md)에 있습니다.

## 4. 변경 감지와 수집 실패 처리 사례 [합성]

아래 [재현 절차](#재현-절차) 3단계의 출력입니다(2026-12-14 실행). 가상 공지 사이트에 실제 수집 틱(`tickOnce`)을 4번 실행했습니다. 레지스트리에 있는 출처 6개 중 2개만 권한이 확인된(`allowed`) 가상 출처이고, 4개는 권한 미확인 또는 수집 중단 상태라서 요청을 보내지 않았습니다(`notCollected: 4`).

| 실행 | 상황 | 요청 | 출처별 결과 | 후보 |
| --- | --- | --- | --- | --- |
| 1 | 처음 수집 | `robots.txt`, 목록, 프로젝트 공지, 목록에서 찾은 상세 4개 | 6개 모두 `new`. 목록이 같은 게시물을 두 주소로 걸었지만 한 번만 수집 | 신규 4, 학생지원과 무관한 공지 2건(입찰·채용)은 분류기가 제외 |
| 2 | 60분 뒤, 내용 같음 | 같은 7회 | 6개 모두 `unchanged` | 신규 0 |
| 3 | 장학금 공지의 마감일만 바뀜 | 같은 7회 | 해당 공지만 `modified` | 신규 1: 바뀐 필드 `period`, `deadline`(`2026-12-24T18:00` → `2026-12-31T18:00`). 이전 후보는 `superseded` |
| 4 | 장학금 공지가 503 | `robots.txt`, 목록, 프로젝트 공지, 상세 1개에서 중단 | 503 다음의 같은 호스트 상세 3개는 요청하지 않음(`access`). 실행 상태 `partial` | 기존 후보 유지, 삭제로 판단하지 않음 |

같은 호스트 요청 사이의 실제 대기 시간은 1,947~1,993ms였습니다(최소 간격 2초).

## 재현 절차

공개 저장소만 사용합니다. 운영 데이터, API 키, 외부 네트워크가 필요 없습니다. 환경: Node.js 22 이상(기록은 26.13.1, Apple M2, macOS).

**1. 설치**

```bash
git clone --branch develop --single-branch https://github.com/zohijin-k/StepNav.git StepNav && cd StepNav
npm ci --ignore-scripts --no-audit --no-fund
```

**2. 크롤러와 파이프라인 테스트**

```bash
node --test tests/public-crawler.mjs tests/public-pipeline.mjs tests/public-operations.mjs
```

기대 출력(끝부분):

```
ℹ tests 27
ℹ pass 27
ℹ fail 0
```

역량별로 하나씩 보려면 `--test-name-pattern`을 씁니다. 예: `node --test --test-name-pattern="^2 failure" tests/public-pipeline.mjs`(실패 처리 3개), `node --test --test-name-pattern="^(parse|rate|schedule)" tests/public-crawler.mjs`(파싱·간격·주기 4개).

**3. 가상 사이트에 수집 틱 4번 실행**

[운영자 콘솔 시연](ARCHITECTURE.md#가상-데이터로-운영자-콘솔-실행)과 같은 방식입니다. 임시 폴더에서 실행하고 끝나면 지웁니다. 저장소 파일은 바꾸지 않습니다.

```bash
node --input-type=module <<'JS'
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectorFor, tickOnce} from './pipeline/ops.mjs';
import {readRegistry} from './pipeline/registry.mjs';
import {readJson, writeJson} from './pipeline/state.mjs';
import {catalogVersion} from './scripts/catalog-version.mjs';
import {fixtureRegistry, standardSite, SCHOLARSHIP} from './tests/fixtures/pipeline/harness.mjs';

globalThis.fetch = async url => { throw Error('network blocked in the fixture demo: ' + url); };
const repo = process.cwd();
const root = mkdtempSync(join(tmpdir(), 'stepnav-crawl-demo-'));
const fixture = readJson(join(repo, 'tests/fixtures/synthetic-catalog.json'));
const {synthetic, ...program} = fixture.programs[0];
const seed = {...fixture, dataset:'staging', coverage:'가상 제도 시연', schools:[{...fixture.schools[0], id:'jbnu'}],
  programs:[{...program, id:'demo-base', schoolId:'jbnu'}], relations:[]};
seed.dataVersion = catalogVersion(seed);
let clock = Date.parse('2026-12-04T09:00:00+09:00');
const now = () => new Date(clock).toISOString();
const site = standardSite();
try {
  process.chdir(root);
  writeJson('data/catalog.json', seed);
  writeJson('data/pipeline/staging-seed.json', seed);
  writeJson('data/pipeline/reviewed.json', {schemaVersion:1, changes:[]});
  writeJson('data/pipeline/link-hosts.json', {hosts:['synthetic.invalid', 'www.jbnu.ac.kr']});
  writeJson('data/pipeline/sources.json', {...fixtureRegistry(), environment:'staging'});
  const tick = async label => {
    const registry = readRegistry(undefined, {environment:'staging'});
    const collector = collectorFor(registry, {fetcher:site.fetcher, wait:site.wait, now:() => new Date(clock)});
    const sent = site.requests.length;
    const run = await tickOnce({root:join(root, 'archive'), registryEnvironment:'staging', collector, now, publish:false, publicRoot:null, force:true});
    const state = readJson(join(root, 'archive/state.json'));
    console.log(JSON.stringify({label, status:run.status, requests:site.requests.slice(sent).map(url => new URL(url).pathname),
      sources:run.collected.map(item => (item.change ?? item.code) + (item.status ? ':' + item.status : '')),
      notCollected:run.notCollected.count, newCandidates:run.newCandidates, unchanged:run.unchanged, excluded:run.excluded,
      failures:run.failures.map(item => item.code + ':' + item.message), proposals:state.proposals.length}));
  };
  await tick('1st');
  clock += 60 * 60_000; await tick('2nd-same');
  site.set(SCHOLARSHIP, {page:'notice-900001-v2-deadline.html'});
  clock += 60 * 60_000; await tick('3rd-deadline-changed');
  site.set(SCHOLARSHIP, {status:503});
  clock += 60 * 60_000; await tick('4th-503');
  const state = readJson(join(root, 'archive/state.json'));
  const changed = state.proposals.findLast(item => item.fields?.title === '새빛 생활비 장학금');
  console.log(JSON.stringify({changedFields:changed.changes, waitsMs:site.waits.map(Math.round).slice(0, 3),
    schedule:Object.fromEntries(Object.entries(state.schedule.sources).map(([id, e]) => [id, {failures:e.consecutiveFailures ?? 0, accessDenials:e.accessDenials ?? 0, next:e.nextAttemptAt}]))}));
} finally {
  process.chdir(repo);
  rmSync(root, {recursive:true, force:true});
}
JS
```

기록한 출력(2026-12-14). 줄바꿈만 넣었고, `waitsMs`는 실행 환경에 따라 2,000 이하의 값이 조금씩 달라집니다.

```
{"label":"1st","status":"success","requests":["/robots.txt","/web/fixture/notice/list.do","/web/fixture/project/notice.do",
  "/web/Board/900001/detailView.do","/web/Board/900002/detailView.do","/web/Board/900003/detailView.do","/web/Board/900004/detailView.do"],
  "sources":["new","new","new","new","new","new"],"notCollected":4,"newCandidates":4,"unchanged":0,"excluded":2,"failures":[],"proposals":4}
{"label":"2nd-same","status":"success","requests":[…같은 7개…],
  "sources":["unchanged","unchanged","unchanged","unchanged","unchanged","unchanged"],"notCollected":4,"newCandidates":0,"unchanged":4,"excluded":2,"failures":[],"proposals":4}
{"label":"3rd-deadline-changed","status":"success","requests":[…같은 7개…],
  "sources":["unchanged","unchanged","modified","unchanged","unchanged","unchanged"],"notCollected":4,"newCandidates":1,"unchanged":3,"excluded":2,"failures":[],"proposals":5}
{"label":"4th-503","status":"partial","requests":["/robots.txt","/web/fixture/notice/list.do","/web/fixture/project/notice.do","/web/Board/900001/detailView.do"],
  "sources":["unchanged","unchanged","http:503","access","access","access"],"notCollected":4,"newCandidates":0,"unchanged":1,"excluded":0,
  "failures":["http:HTTP 503","access:Host stopped for this run after access restriction","access:Host stopped for this run after access restriction","access:Host stopped for this run after access restriction"],"proposals":5}
{"changedFields":{"period":{"before":"2026. 12. 10.(목) 09:00 ~ 2026. 12. 24.(목) 18:00","after":"2026. 12. 10.(목) 09:00 ~ 2026. 12. 31.(목) 18:00"},
  "deadline":{"before":"2026-12-24T18:00:00+09:00","after":"2026-12-31T18:00:00+09:00"}},"waitsMs":[1993,1947,1980],
  "schedule":{"fixture-hq-notice-board":{"failures":0,"accessDenials":0,"next":"2026-12-04T04:00:00.000Z"},"fixture-project-notice":{"failures":0,"accessDenials":0,"next":"2026-12-04T03:30:00.000Z"}}}
```

**4. 백업·복구와 롤백** — 2단계 명령에 포함된 `tests/public-operations.mjs:37`(백업 → 손상 → 변조 백업 거부 → 복구 후 바이트 일치 → 수집·발행·롤백 재개)과 `tests/public-pipeline.mjs:612`(v2 → v1 → v0 → v2 롤백)입니다. 결과는 [포트폴리오 문서](STEPNav_PORTFOLIO.md#8-백업롤백-검증)에 있습니다.

## 병합 전 재확인 (2026-12-15) [실측, 합성]

실제 기관 사이트에는 요청하지 않았고 위 1절의 운영 기록은 다시 집계하지 않았습니다. 공개 저장소의 테스트만 다시 실행했습니다.

| 영역 | 테스트 | 결과 |
| --- | --- | --- |
| 크롤링(HTML 파싱·호스트 간격·출처 주기·스케줄러) | `tests/public-crawler.mjs` | 통과 |
| 정규화·수집 이력·사람 검토·발행·롤백 | `tests/public-pipeline.mjs`, `tests/public-operations.mjs` | 통과 |
| 공개 데모 빌드(운영 파일 미끼, 결함 주입 6가지) | `tests/public-vercel-demo.mjs`, `tests/public-vercel-demo.e2e.mjs` | 통과 |
| 전체 | `npm test` 71개(재실행 후 전부 통과), `npm run test:e2e` 9개, `npm run test:backend` 3개 | 통과 |
| 운영 작업본 전용 | `npm run test:operational` 21개 | 9 통과 / 12 실패. 실패 이름이 4단계와 같고, 원인은 공개 저장소에 없는 운영 파일(`data/pipeline/reviewed.json`, `sources.json`, `deploy/systemd/*`)입니다 |

## 5. 한계와 이번에 찾은 점

- **실제 HTML 수집 규모가 작습니다.** 권리 기록이 있는 실제 HTML 수집은 정책브리핑 게시물 1건뿐입니다(스테이징, 요청 8회). 대학 공지 HTML은 권한 확인 전이라 실제로 수집하지 않았고, 대학 게시판 구조에 대한 파서의 정확도는 가상 공지로만 확인했습니다. 실제 게시판의 다양한 마크업에서 얼마나 맞게 읽는지는 [미검증]입니다.
- **정책브리핑 어댑터는 공개 테스트가 없습니다.** 어댑터 코드(`pipeline/korea-briefing.mjs`)는 공개되어 있지만, 동작 확인은 운영 작업본의 테스트와 실행 기록에만 있습니다. 공개하려면 직접 작성한 가상 HTML이 필요합니다. 실제 게시물 HTML을 fixture로 옮기면 공공누리 범위(텍스트, 출처 표시) 밖의 요소(사진·레이아웃)가 섞이므로 옮기지 않았습니다.
- **CSV·PDF 어댑터도 공개 테스트가 없습니다.** `pipeline/portal.mjs`, `pipeline/youth.mjs`의 전주 PDF 경로는 [운영 기록]과 운영 회귀 테스트로만 확인했습니다. 온통청년 API는 `tests/regional-policy.test.mjs`(모의 응답)가 `npm test`에 포함됩니다.
- **목록에서 찾은 HTML 상세 페이지의 접근 제한은 다음 실행의 냉각으로 이어지지 않습니다** [합성, 실측]. 같은 실행에서는 그 호스트 요청을 바로 멈춥니다. 하지만 `html-listing`이 등록한 상세 페이지는 부모 출처 ID를 기록하지 않습니다(`pipeline/ingest.mjs:156-157`은 어댑터가 지정된 링크에만 `parentSourceId`를 붙임). 그래서 `settle()`(`pipeline/scheduler.mjs:149-154`)이 부모 출처에 1,440분 냉각을 걸지 않습니다. 위 4번째 실행 뒤 61분이 지나 일반 틱을 돌리자 같은 호스트에 `robots.txt`, 목록, 상세 순으로 다시 요청했습니다. 스케줄러 머리말(`scheduler.mjs:5-7`)의 "접근 제한은 우회하지 않고 냉각"이라는 원칙과 어긋납니다. 이번 단계는 크롤러 동작을 바꾸지 않는 범위라 고치지 않았고, 고칠지는 사용자 결정으로 남깁니다. 실제 수집에서 이 경로가 실행된 적은 없습니다(전북대 출처는 모두 요청 전에 거부됨).
- **`robots.txt`가 없으면 수집하지 않습니다.** RFC 9309는 404를 "제한 없음"으로 보지만, 이 수집기는 등록된 공식 API 한 경로를 빼고는 200 `text/plain`이 아니면 거부합니다(`pipeline/collector.mjs:188-191`). 2026-12-04 조사에서 전북대 하위 호스트 126곳의 `robots.txt`가 404였으므로, 권한을 받더라도 이 규칙 때문에 수집되지 않습니다. 의도한 보수적 설계이며, 바꾸려면 출처별 판단이 필요합니다 [운영 기록 + 코드 확인].
- HTML 어댑터는 실행 안에서 재시도하지 않고, 스케줄러의 백오프로 다음 실행에 다시 시도합니다(`pipeline/adapters.mjs:75`). 실행 안 재시도(1회)는 정책브리핑 어댑터만 씁니다(`pipeline/korea-briefing.mjs:71, 90`).
