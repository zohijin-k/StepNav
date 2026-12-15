# 공개 데모 출처 검토 · 1단계

2026-12-15 기준으로 **후보 10개 중 6개가 이용 조건을 충족**합니다. 이 중 **S01–S04**는 기존 전용 어댑터가 있어 먼저 검토하기 좋습니다. S05는 부산시 API 지원이 필요하고, S06은 과거 모집 안내로 참고 가치가 제한적입니다.

**승인 대기 중입니다.** 표의 번호는 데이터셋 또는 게시물을 가리킵니다. ‘넣을 수 있음’은 해당 범위의 사실 항목을 수집 후보로 제안한다는 뜻입니다. 아직 수집하거나 발행한 제도는 없습니다. 출처 선택과 제도별 공개 발행은 각각 사용자가 승인합니다.

## 출처별 판단

확인일은 이용 조건 원문을 읽은 날입니다. 신청 가능 여부나 개별 제도의 최신성을 확인한 날짜로 사용할 수 없습니다. 표의 수집 방식은 승인 후 사용할 형식입니다.

| 번호 | 기관 | 출처 URL | 이용 조건 근거 URL | 유형 | 확인일 | 분류와 이유 | 수집 방식 | 기존 어댑터 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S01 | 한국장학재단 | [학자금지원정보(대학생)][college] | [15028252 이용허락범위][college] · [포털 정책][portal] | 공공데이터 제한 없음 | 2026-12-15 | **넣을 수 있음** · 등록 데이터의 장학금·대출 대상과 기간 등 사실 항목만 사용. 연결된 대학·재단 공지는 제외 | CSV | 있음 · `kosaf-portal-csv` |
| S02 | 한국장학재단 | [해외유학 학자금 지원정보][abroad] | [15145372 이용허락범위][abroad] · [포털 정책][portal] | 공공데이터 제한 없음 | 2026-12-15 | **넣을 수 있음** · 지원기관과 대상 등 파일에 있는 항목만 사용. 신청 기간은 추정하지 않음 | CSV | 있음 · `kosaf-abroad-csv` |
| S03 | 전북특별자치도 전주시 | [2026년 전주 청년정책 한눈에 보기](https://www.jeonju.go.kr/youth/index.9is?contentUid=9be517a79ae88ebe019db7b0d6620705) | [15159730 이용허락범위](https://www.data.go.kr/data/15159730/fileData.do) · [포털 정책][portal] | 공공데이터 제한 없음 | 2026-12-15 | **넣을 수 있음** · 포털 등록 안내서의 정책 사실만 사용. 파일 버전과 검토한 판독본의 해시가 일치해야 함 | PDF | 있음 · `jeonju-youth-pdf` |
| S04 | 행정안전부 · 정책브리핑 | [사회연대경제 청년 일경험 사업][work] | [본문 하단 이용 표시][work] · [저작권정책][copyright] | 공공누리 제1유형 · 텍스트 | 2026-12-15 | **넣을 수 있음** · 이 글의 본문만 출처를 밝혀 사용. 사진과 별도 지역 모집 공고는 제외 | HTML | 있음 · `korea-policy-news`와 `korea-policy-news-detail` |
| S05 | 부산광역시 | [청년지원프로그램 정보][busan] | [15163604 이용허락범위][busan] · [포털 정책][portal] | 공공데이터 제한 없음 | 2026-12-15 | **넣을 수 있음** · 지원 대상과 신청 기간 등 등록 데이터에 한정. 활용 신청과 응답 검증은 미실시 | API | 없음 · 부산시 REST 형식은 미지원 |
| S06 | 정책브리핑 · 정책기자단 | [2026년 3월 국가장학금 2차 신청 안내][scholarship] | [본문 하단 이용 표시][scholarship] · [저작권정책][copyright] | 공공누리 제1유형 · 텍스트 | 2026-12-15 | **넣을 수 있음** · 출처를 표시한 본문만 허용. 당시 회차 설명에 한정하고 현재 모집 근거로 사용하지 않음 | HTML | 없음 · `reporterView.do`는 정책뉴스 어댑터 범위 밖 |
| S07 | 한국고용정보원 · 온통청년 | [청년정책 API](https://www.youthcenter.go.kr/cmnFooter/openapiIntro/oaiGuide) | [15143273 이용허락범위](https://www.data.go.kr/data/15143273/openapi.do) · [이용약관 제15·17조](https://www.youthcenter.go.kr/cmnFooter/termsInfo) | 포털 제한 없음 · 연계 서비스 약관 적용 범위 불명확 | 2026-12-15 | **넣지 않음** · 자체 약관에 사전 승낙 없는 제3자 제공 제한이 있음. API 결과의 공개 재게시 예외를 확인하지 못함 | API | 있음 · `ontong-youth-api` |
| S08 | 문화체육관광부 국민소통실 · 정책브리핑 | [내년 국가장학금 신청 카드뉴스][card] | [본문 하단 이용 표시][card] · [저작권정책][copyright] | 공공누리 제4유형 · 텍스트 | 2026-12-15 | **넣지 않음** · 상업적 이용과 변경 금지. 카드 이미지도 허용 범위 밖 | HTML | 없음 · 카드뉴스 미지원 |
| S09 | 전북청년허브센터 | [청년정책 목록](https://www.jb2030.or.kr/policy/p1.html) | [이용약관 제14조 제2항](https://www.jb2030.or.kr/community/c5.html) | 사전 승낙 필요 | 2026-12-15 | **넣지 않음** · 복제·변경·타인 제공에 필요한 승낙 증빙 없음 | HTML | 전용 없음 · 범용 HTML만 있음 |
| S10 | 전북대학교 | [교내공지](https://www.jbnu.ac.kr/web/news/notice/sub01.do) | [홈페이지 운영지침](https://www.jbnu.ac.kr/web/info/09.do) | 사전 승낙 필요 | 2026-12-15 | **넣지 않음** · 복제·제3자 제공 승낙 증빙 없음. 본부와 하위 사이트 전체 제외 | HTML | 전용 없음 · 범용 HTML만 있음 |

## 승인 범위와 확인할 사항

- **공공데이터**는 [공공데이터포털 이용정책과 약관 제15조][portal]에 따라 각 상세 페이지에서 ‘이용허락범위 제한 없음’을 확인한 데이터셋으로 한정합니다. 포털 화면, 자료실, 제3자 저작물과 외부 링크의 콘텐츠까지 재사용할 권한은 포함하지 않습니다.
- **정책브리핑**은 게시물마다 제1유형 표시와 텍스트 한정을 다시 확인합니다. 원래 취지를 유지하고 작성자·기관, 제목, 게시일, 원문과 [저작권정책][copyright] 링크를 함께 표시합니다. 사진·삽화·화면 캡처·동영상·첨부물은 제외합니다.
- **온통청년**은 [기존 권리 검토](DATA_RIGHTS.md)의 포털 표시 외에 이번에 연계 사이트 약관도 확인했습니다. [API 제공목록](https://www.youthcenter.go.kr/cmnFooter/openapiIntro/oaiDoc)과 공개 이용 안내만으로 두 조건의 적용 관계를 확정하기 어렵습니다. 공개 재게시를 허용하는 API 전용 조건이나 제공기관 확인이 있어야 재검토합니다. 기존 로컬 사용 승인은 공개 데모에 적용하지 않습니다.
- **수집과 발행**은 분리합니다. 승인된 출처도 권한 검사와 robots.txt 검사를 각각 통과해야 합니다. 같은 호스트 2초 간격, 실행당 상한, 타임아웃과 실패 분류를 유지합니다. 검토 후 사용자가 발행을 승인한 사실 항목만 공개 대상으로 삼습니다. 원본, 비밀값, 개인 연락처와 승인자 정보는 공개 대상에서 제외합니다.

어댑터는 기준 커밋 `99ad7af`의 [등록부](../pipeline/adapters.mjs), [공공데이터 CSV](../pipeline/portal.mjs), [청년정책 PDF·API](../pipeline/youth.mjs), [정책브리핑](../pipeline/korea-briefing.mjs)을 읽어 대조했습니다. 출처 등록 여부와 실제 파싱 성공은 검증하지 않았습니다. 이번 단계에서는 공개 안내와 권리 원문만 열람했고 데이터 파일 다운로드, API 호출, 수집기 실행, 빌드 및 테스트는 진행하지 않았습니다.

[college]: https://www.data.go.kr/data/15028252/fileData.do
[abroad]: https://www.data.go.kr/data/15145372/fileData.do
[portal]: https://www.data.go.kr/ugs/selectPortalPolicyView.do
[work]: https://www.korea.kr/news/policyNewsView.do?newsId=148966967
[copyright]: https://www.korea.kr/guide/copyRight.do
[busan]: https://www.data.go.kr/data/15163604/openapi.do
[scholarship]: https://www.korea.kr/news/reporterView.do?newsId=148960409
[card]: https://www.korea.kr/multi/visualNewsView.do?newsId=148976437
