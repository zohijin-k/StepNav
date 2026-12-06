# 실행과 배포 구성

## 공개 소스 검증

`npm test`가 만드는 `dist-fixture/`의 Worker는 개발 모드와 루프백 요청에서만 실행되며 카탈로그 저장소 연결을 거부합니다. 미리보기는 `npm run preview:fixture`로 시작합니다. 테스트에 쓰는 가상 제도의 링크는 예약된 `synthetic.invalid` 도메인을 사용합니다. FastAPI 테스트는 임시 SQLite를 사용합니다. 개발·운영 파일의 경로와 포트 예시는 [환경변수 예시](../.env.example)에 있습니다.

Docker Compose 구성은 예시 값으로 구문을 검사할 수 있습니다.

```bash
docker compose --env-file deploy/stepnav.env.example -f deploy/compose.yaml config --quiet
```

## 권한이 확인된 운영 환경

`npm run dev`, `npm run build`, `npm run build:public`, `npm run test:operational`, `npm run test:backend:operational`은 운영용 입력 경로를 사용합니다. 기존 운영 카탈로그에 의존하는 브라우저·릴리스 검증도 동일한 조건에서 실행합니다. 브랜치에서 검증하는 합성 빌드와 테스트 명령은 README에 있습니다.

- 운영 자료는 접근이 통제된 작업 사본에 준비합니다. 수집·발행 구성에는 게시 카탈로그와 변경 이력, 학교·관계·조사 원본, 출처와 검토 기록 및 정책별 구조화 입력이 필요합니다.
- 수동 카탈로그 생성은 `data/pipeline/catalog-overrides.json`에서 기존 수동 추가 제도와 제도별 보정을 읽습니다. `prepend`와 `append`는 완전한 프로그램 객체 배열이고, `patches`는 프로그램 ID별 보정 객체입니다. 공개 저장소 밖에서 관리합니다.
- `deploy/Dockerfile`은 실행 환경에서 내부 번들과 공개 번들을 모두 생성합니다. 이 이미지에는 운영 입력이 포함되므로 접근이 통제된 곳에 보관합니다. Compose에서 `web`은 공개용 에디션과 읽기 전용 볼륨을 사용하고, `ops`는 별도 포트에서 검토와 데이터 갱신을 처리합니다.
- 외부 제공 권한은 출처의 정확한 origin과 해당 경로의 기록으로 확인합니다. 공개 이력은 선별 결과로 생성합니다. 공개 Worker의 저장소 바인딩은 공개용 포인터만 읽습니다.
- Vercel 공모전 프로젝트에는 `develop` 푸시로 새 배포가 생기지 않도록 브랜치 설정을 확인합니다. 이 브랜치의 `vercel.json`에는 `git.deploymentEnabled.develop: false`가 설정돼 있습니다. [Vercel Git 설정](https://vercel.com/docs/project-configuration/git-configuration)
