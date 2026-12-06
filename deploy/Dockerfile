# StepNav 운영 이미지 (Phase 10). 빌드 위치는 프로젝트 루트입니다:
#   docker build -f deploy/Dockerfile -t stepnav:1.5.0-rc.1 .
#
# 이 이미지에는 운영 데이터(data/)가 들어 있습니다. 공개 레지스트리에 올리지 마세요. 운영 호스트에서 직접
# 빌드하거나 비공개 레지스트리만 사용합니다. 공모전 데모(tmp/, release/, submission/)는 이미지에 들어가지 않습니다
# (.dockerignore).
#
# 코드는 /app (읽기 전용으로 써도 됩니다), 운영 데이터는 /srv/stepnav (영속 볼륨) 입니다. npm 패키지는 수집 파이프라인이
# HTML 을 읽을 때 쓰는 jsdom 하나이고, package-lock.json 에 고정된 버전을 그대로 설치합니다(빌드할 때 npm 레지스트리 접속 필요).
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# jsdom 은 package.json 에 devDependencies 로 적혀 있지만 수집 파이프라인이 실행 중에 씁니다. 설치 스크립트는 실행하지 않습니다.
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY index.html app.js style.css favicon.svg ./
COPY lib ./lib
COPY data ./data
COPY scripts ./scripts
COPY pipeline ./pipeline
COPY admin ./admin
# 서비스 번들(dist/server/index.js)을 이 릴리스의 게시 데이터로 만듭니다. 게시 데이터가 검증에 실패하면 빌드가 멈춥니다.
RUN node scripts/build.mjs
# 공개 주소로 여는 학생용 서비스는 공개용 번들(dist-public)만 씁니다: 외부 제공 권한이 확인된 자료만 담습니다(Phase 11).
# 공개 대상이 한 건도 없으면 여기서 빌드가 멈춥니다.
RUN STEPNAV_BUILD_EDITION=public node scripts/build.mjs
# 게시 파일은 파이프라인이 소유자 전용(0600)으로 씁니다. 이미지 안에서는 실행 계정(node)이 읽을 수 있어야 합니다.
RUN chmod -R a+rX /app

FROM node:22-bookworm-slim
# python3: 공공데이터포털 CSV(Windows-949) 디코딩에 씁니다. 로컬 운영 환경에서 검증한 것과 같은 디코더입니다.
# python3-minimal 에는 cp949 코덱이 없어 수집이 "parse" 로 실패합니다(컨테이너 검증에서 확인). 표준 라이브러리 전체를 설치하고,
# 코덱이 실제로 있는지 빌드 중에 확인합니다.
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/* \
 && python3 -c "assert b'\xc7\xd1\xb1\xdb'.decode('cp949') == '\ud55c\uae00'"
ENV NODE_ENV=production STEPNAV_ENV=production TZ=Asia/Seoul
COPY --from=build --chown=root:root /app /app
RUN mkdir -p /srv/stepnav && chown node:node /srv/stepnav
USER node
WORKDIR /srv/stepnav
VOLUME /srv/stepnav
EXPOSE 8080 8090
# 기본 명령은 운영자 쪽(예약 수집 + 콘솔)입니다. 학생용 서비스는 compose.yaml 의 web 서비스처럼 --role service 로 실행합니다.
CMD ["sh", "-c", "node /app/scripts/workspace.mjs && exec node /app/scripts/ops.mjs --role ops --host 0.0.0.0 --accounts"]
