## Context

process-gpt-vue3 의 보안 검사(`.github/workflows/security-scan.yml` → `scripts/security/scan.sh`)가 main 에서 계속 실패한다.
마지막으로 본 실행은 2026-12-14 정기 실행 [49273476434](https://github.com/uengine-oss/process-gpt-vue3/actions/runs/49273476434)
(main `0bbd4340`)이고, 다섯 잡 가운데 둘이 빨갛다. 실패 줄은 `evidence/ci-before/` 에 두었다.

| 잡 | 고치기 전 | 원인 |
|---|---|---|
| IaC · Dockerfile / Kubernetes | HIGH 2 | DS-0002(USER 없음) — `supabase/age/Dockerfile`, `supabase/ontological/Dockerfile` |
| SCA · npm dependencies | high 8 (moderate 26 · low 3) | vue 3.2.31 → @vue/server-renderer XSS(<3.5.42), vue-i18n 9.14.5 → @intlify/* 4건(escapeParameter · 프로토타입 오염, <11.4.14), exceljs 4.4.0 → unzipper 0.10.14 Zip Slip(≤0.12.4) |

`docker-compose/supabase-postgres-age/Dockerfile` 도 같은 DS-0002 였으나 `.trivyignore.yaml` 예외(만료 2027-03-31)로 가려져 있었다.

잠금파일은 저장소에 없다(`.gitignore`). CI · `scan.sh` 는 매번 `package.json` 만으로 잠금파일을 새로 풀어 audit 하므로,
고침은 `package.json`(판 · `overrides`)으로만 한다.

## Goals / Non-Goals

**Goals**
- 두 잡을 원인부터 고쳐 High 0 으로 만든다. 예외 · 거르기로 숨기지 않는다(기존 예외 하나도 없앤다).
- 판을 올려 깨지는 곳(템플릿 컴파일 · 타입 · i18n · 엑셀)을 고치고, 주요 화면이 올리기 전과 같이 동작함을 실제 앱으로 보인다.
- 비루트 이미지가 supabase CLI · compose · 옛 볼륨에서 실제로 뜨는지 확인하는 회귀 시험을 남긴다.

**Non-Goals**
- moderate 26 · low 3(eslint · stylelint · vue-tsc · unplugin · vue3-perfect-scrollbar · archiver 등 개발 도구 · 부수 경로). 게이트(high)가 아니고 대부분 메이저 올림이 필요하다.
- vue-i18n legacy 모드 → composition 전환(v12 에서 legacy 가 없어질 때 할 일), Vuetify 최신(3.13) · 4 로 올림, 잠금파일 도입.
- 운영 배포 · process-gpt-k8s 변경. 이미지는 로컬 · 셀프호스트용이고 운영 DB 는 관리형이다.

## Decisions

### 1. Postgres 이미지 셋 — 처음부터 `USER postgres`, root 단계는 미리 해 두거나 떼어 낸다

supabase/postgres 의 `docker-entrypoint.sh` 는 root 로 시작하면 `docker_create_db_directories`(PGDATA · /var/run/postgresql
만들기 · chown)만 하고 곧바로 `exec gosu postgres` 로 자기를 다시 띄운다 — initdb · 초기화 스크립트 · 서버는 원래 postgres 로 돈다.
root 가 필요한 일은 이 디렉터리 준비와, supabase CLI 가 진입점을 `sh -c` 로 덮어 쓰는 설정 파일 넷 가운데 root 소유인 둘
(`/etc/postgresql.schema.sql` — 없는 파일, `/docker-entrypoint-initdb.d/migrate.sh` — root 소유)뿐이다
(`pgsodium_root.key` · `postgresql.conf` 는 이미 postgres 소유 디렉터리).

- **CLI 용 두 이미지(supabase/age · supabase/ontological)**: 마지막 단계에서 `/var/lib/postgresql/data` 를 postgres 소유 700 으로
  만들고(새 이름 있는 볼륨은 이 소유자를 물려받는다), 두 파일을 postgres 소유로 둔 뒤 `USER postgres`. 이미 쓰던 볼륨은 예전에도
  gosu 뒤 postgres 가 만들었으므로 소유자가 같다. 빌드 단계는 `USER root` 로 시작한다 — ontological 은 install.sh 가
  지금 CLI 태그(AGE 를 얹어 이제 비루트인 이미지)를 베이스로 빌드하기 때문이다.
- **compose 이미지(docker-compose/supabase-postgres-age)**: 같은 `USER postgres` 에, 데이터가 bind mount(`./volumes/db/data`)라
  리눅스에서 처음엔 root 소유 빈 디렉터리다 — 예외가 있던 까닭(대조 시험에서 그대로 재현:
  `initdb: error: could not change permissions of directory`). 예전 진입점의 root 단계(chown)만 일회성 서비스 `db-init`(root,
  `restart: 'no'`)으로 떼어 내고, `db` 는 `depends_on: db-init: service_completed_successfully` 로 그 뒤에 비루트로 뜬다.
  쿠버네티스의 initContainer 와 같은 꼴이다. `build:` 는 YAML 앵커로 두 서비스가 함께 쓴다(어느 쪽이 먼저 떠도 이미지가 있다).

```mermaid
sequenceDiagram
    participant C as compose up
    participant I as db-init (root, 일회성)
    participant D as db (USER postgres)
    participant E as docker-entrypoint.sh
    C->>I: ./volumes/db/data 마운트
    I->>I: chown postgres · chmod 700 · 남은 파일 chown
    I-->>C: 종료 0 (service_completed_successfully)
    C->>D: 시작 (PID 1 = postgres)
    D->>E: postgres -c config_file=…
    E->>E: id -u ≠ 0 → gosu 단계 건너뜀
    E->>E: 빈 PGDATA 면 initdb · init-scripts · migrate.sh
    E-->>D: postgres 서버 (uid 105)
```

```mermaid
sequenceDiagram
    participant CLI as supabase start
    participant S as sh -c (USER postgres)
    participant E as docker-entrypoint.sh
    CLI->>S: 진입점 덮어쓰기 + 이름 있는 볼륨
    S->>S: cat > /etc/postgresql.schema.sql (미리 postgres 소유)
    S->>S: cat > migrate.sh (미리 postgres 소유)
    S->>S: pgsodium 키 · postgresql.conf (원래 postgres 소유)
    S->>E: docker-entrypoint.sh postgres -D /etc/postgresql
    E-->>CLI: 서버 (새 볼륨은 이미지 디렉터리 소유자 postgres 를 물려받음)
```

배포 모습(compose — 서비스가 하나 늘어난다):

```mermaid
flowchart LR
    subgraph compose["docker-compose.yaml"]
        INIT["db-init<br/>user: root · restart: 'no'<br/>chown · chmod 700 만"]
        DB["db (supabase-db)<br/>USER postgres<br/>healthcheck pg_isready"]
        OTHERS["auth · rest · realtime · storage · kong · …<br/>(depends_on db: service_healthy — 그대로)"]
    end
    VOL[("./volumes/db/data<br/>bind mount")]
    CFG[("db-config<br/>named volume")]
    INIT -- "service_completed_successfully" --> DB
    DB -- "healthy" --> OTHERS
    INIT --- VOL
    DB --- VOL
    DB --- CFG
```

새 모듈 · 클래스는 없다(classDiagram 생략) — 바뀌는 것은 이미지 설정 · compose 서비스 · 의존성 판 · 기존 컴포넌트의 지역 사본뿐이다.

CLI 용 두 Dockerfile 의 비루트 단계는 글자 그대로 같은 RUN 이다(`supabase/age/Dockerfile` · `supabase/ontological/Dockerfile`).
두 빌드는 install.sh 가 각자 자기 디렉터리를 빌드 문맥으로 쓰므로 공용 스크립트를 COPY 할 수 없고, 베이스도 다르다
(ontological 은 지금 CLI 태그 — 대개 AGE 이미지 — 를 베이스로 삼는다). 그래서 두 곳에 두고 서로 「함께 고친다」고 적었다.

고르지 않은 안
- 예외를 그대로 두고 두 Dockerfile 만 예외에 더하기 — 숨기기다(Goals).
- compose 에 `user: root` 를 두기 — Trivy 는 compose 를 보지 않아 통과하지만, DB 컨테이너가 다시 root 로 시작한다.
- 데이터를 이름 있는 볼륨으로 옮기기 — 이미 쓰는 설치의 데이터 위치가 바뀐다.
- supabase CLI 에 사용자 지정 — CLI 는 DB 컨테이너의 User 를 설정으로 받지 않는다(진입점 문자열을 CLI 2.75.0 바이너리에서 확인).

### 2. vue 3.5.48 · vuetify 3.6.15

- vue 는 고친 판(≥3.5.42)의 최신 3.5 로 고정(`3.5.48`, `resolutions` 도 같은 값, `overrides.vue = $vue` 로 트리 안 Vue 를 하나로).
- **Vuetify 도 올려야 한다.** 3.4.10 의 `useActivator` 는 activator 슬롯 props 에 `ref: activatorRef`(일반 ref)를 넣는데,
  Vue 3.4 부터 v-for 안의 `v-bind="props"` 는 `ref_for: true` 로 컴파일되어 그 ref 가 배열이 된다. 이 저장소에는 그런 자리가
  33개 파일 65곳 있다(템플릿을 3.5 컴파일러로 컴파일해 센 값 — 왼쪽 메뉴 `VerticalSidebar`, 대화 목록 `ChatListing`, 인스턴스 표 등).
  templateRef 로 바꾼 가장 낮은 판이 3.6.4 이고, 같은 3.6 의 마지막 패치 3.6.15 를 고른다(3.4 → 3.6 이 가장 작은 걸음).
- 기존 가지 `feat/vue-3.5`(11-04, 미완성)를 다시 썼다: prop 을 v-model 로 쓰던 9곳을 지역 사본 + prop 감시로 옮긴 커밋
  3d18140c 와 타입 고침. FormDefinition 은 main 과 갈라져 손으로 합쳤고, 합치며 `watch` 객체에 `modelValue` 가 두 번
  선언돼 앞의 것(사본 맞추기)이 뒤의 것(미리보기 다시 그리기)에 덮이던 것을 하나씩으로 나눴다(사본을 감시해 미리보기를 다시 그림).
  하이드레이션 플래그 커밋(c60cd605)은 가져오지 않았다 — `@vitejs/plugin-vue` 5.2.4 가 스스로 넣는다.
- vue-tsc 가 3.5 · 3.6 타입으로 새로 찾은 4곳은 타입만 고쳤다: 데이터 표 헤더 `minWidth`(3.6 타입은 문자열, 그리는 쪽은
  `convertToUnit` 이라 `"110px"` 과 110 이 같다), `v-autocomplete` 슬롯의 `item.raw.id` → `item.value`(`item-value="id"` 라 같은 값),
  예제 화면 v-select 의 배열 값.

- **Vuetify 3.6 이 바꾼 글자 클래스를 3.4 때 그대로 둔다.** 3.6 은 `.text-h*` · `.text-body-*` 등의 `font-family` 에서
  `!important` 를 뺐고, body-1 · body-2 · button · caption · overline 의 기본 줄 높이를 rem 에서 배수로 바꿨다(body-1 24px → 21px,
  body-2 20px → 17.1px). 그 결과 디자인 시스템 덮개 `overrides.css` 의 `.v-application .text-h2 { font-family: var(--cds-font-voice) }` 가
  처음으로 이겨 로그인 제목 등 `text-h2` 가 고딕(Anthropic Sans 체인)에서 명조(Anthropic Serif → Georgia)로 바뀌었다 —
  `feat/vue-3.5` 가지가 「원인 못 찾음」으로 남긴 글꼴 변화의 원인이다. `src/scss/_variables.scss` 의 `$typography` 에
  3.4 가 내던 그대로 `'font-family': inherit !important` 와 3.4 기본 줄 높이를 적어, 빌드한 CSS 의 글자 클래스 규칙이 main 빌드와
  같아졌다(규칙 비교 · 로그인 화면 픽셀 차 0%). 덮개의 명조 제목을 실제로 켤지는 디자인 결정이라 이 change 밖이다.

고르지 않은 안: vuetify 3.4.10 유지(위 결함 — 대조 빌드에서 확인, 「시험」), vuetify 3.13(최신 3.x — 걸음이 커서 화면 차이 위험만 큼),
vue 를 3.4 에 두기(3.4 도 취약 범위 3.2.13 – 3.5.41), 글자 클래스를 고치지 않고 두기(제목 글꼴 · 줄 높이가 화면 전체에서 바뀜).

### 3. vue-i18n 11.5.2 (legacy 모드 그대로)

- 고친 판(≥11.4.14) 최신으로. `createI18n` 설정은 그대로(legacy 기본값 — v11 에서도 기본, v12 에서 없어짐).
  `$tc` · `tc` 는 쓰는 곳이 없고 `v-t` 는 앱이 같은 이름의 지시자를 따로 둔다.
- **깨진 곳 하나**: vue-i18n 10 부터 메시지를 AST 로 미리 해석(JIT)하는데, 해석이 깨진 문구를 9 처럼 원문으로 돌려주지 않고
  `SyntaxError` 를 던진다. 10,302 문구를 두 판의 컴파일러로 모두 해석해 보니 깨진 것은 en.json `tenantInfoField.step4-text` 의
  `{Company Name}`(공백 든 중괄호) 하나 — 리터럴 보간 `{'{'}Company Name{'}'}` 으로 고쳐 두 판의 번역 결과가 같다.
  모든 문구 해석을 단위 시험(`locales.test.js`)으로 둔다.
- v10 부터 legacy 모드에서도 `useI18n()` 이 된다(`allowComposition` 없어짐). `ApprovalStatePanel` · `AuditLogViewer` 는 setup 에서
  `useI18n()` 을 부르는데, 9 에서는 legacy 모드라 그리는 순간 예외가 날 자리다. 다만 이 패널을 켜는 `showApprovalPanel` 을 `true` 로 바꾸는
  곳이 없어 지금은 어느 판에서도 그려지지 않는다(두 빌드의 화면 시험 오류 기록에도 없음). 11 에서는 그려도 예외가 나지 않는다.
- 언어 바꾸기(`$i18n.global.locale` · 헤더 `LanguageDD` 의 `$i18n.locale = …`)는 legacy 모드 그대로 문자열 대입이라 바뀌지 않는다 — 화면 시험이 영어 ↔ 한국어를 오간다.

### 4. exceljs 4.4.0 그대로 + `overrides.exceljs = { unzipper ^0.12.5, uuid ^11.1.1 }`

- 브라우저는 exceljs 의 `browser` 필드대로 미리 묶은 `dist/exceljs.min.js` 를 쓴다. 이 묶음에는 unzipper · archiver · 스트림
  모듈이 아예 없고(문자열로 확인 — JSZip 만), uuid 는 v4 만 쓴다. 취약한 unzipper 코드(압축을 디스크에 풀 때의 Zip Slip)는
  브라우저에서 닿지 않는다. 그래도 게이트는 트리를 보므로 트리의 판을 고친다.
- Node(단위 시험 · 스크립트)는 `lib/` 를 그대로 쓰고 바꾼 판을 직접 부른다. 쓰기(조건부 서식 확장 — uuid v4) · `xlsx.load` ·
  앱의 엑셀 → BPMN 가져오기는 그대로 된다(`excelToBpmn.exceljs.test.js`).
- **스트림 읽기(`stream.xlsx.WorkbookReader`)는 깨진다.** exceljs 가 쓴 파일(workbook.xml 이 맨 뒤)은 워크시트를 임시 파일로
  돌렸다 읽는 경합이 있는데, unzipper 가 빨라질수록 더 자주 진다 — 같은 시험을 8~12번씩 돌려 0.10.14 7/12 · 0.11.6 7/8 ·
  0.12.1 2/8 · 0.12.4 1/8 · 0.12.5 0/8 성공. 앱 · 스크립트에 쓰는 곳이 없어(브라우저 묶음에도 없음) 쓰지 않는 것으로 정하고,
  쓰는 곳이 생기면 걸리도록 단위 시험을 둔다.
- archiver(moderate, glob 경유)는 그대로 둔다 — 8.0.0 은 ESM 전용에 API 가 바뀌어 exceljs 의 `require('archiver')('zip')` 가 깨지고,
  7.x 도 같은 moderate 범위다. 브라우저 묶음에는 없다.
- `resolutions` 에도 같은 값(`exceljs/unzipper` · `exceljs/uuid`)을 둔다 — deploy-prod 는 yarn 으로 설치한다.

고르지 않은 안: exceljs 3.4.0 으로 내리기(npm audit 의 제안 — 3년 전 판, 기능 차이), SheetJS(npm 판은 high 취약 · 고친 판은
npm 레지스트리 밖), xlsx-populate(관리 중단), 직접 대체(쓰는 곳 다섯 곳이지만 서식 · 스타일 · 조건부 서식 등 바꿀 범위가 큼).

### 시나리오와 시험

| 스펙 시나리오 | 시험 |
|---|---|
| npm 의존성에 High 가 없다 · Dockerfile · 매니페스트에 High 가 없다 | `scripts/security/scan.sh npm` · `iac`(CI Security Scan 과 같은 스크립트) |
| 판을 올린 빌드가 타입 검사 · 빌드 · 단위 시험을 통과한다 | `vue-tsc --noEmit` · `vite build` · `npm run test:unit`(실패 목록을 main 과 비교) |
| 주요 화면 · 글자 클래스 · 목록 안 툴팁 · 정의 편집 · 폼 · 실행 · 언어 · 엑셀 가져오기 · 내보내기 | `playwright/e2e/security-scan-fixes/upgrade-regression.spec.ts`(시나리오마다 test 하나) |
| 모든 문구가 해석된다 · 회사 만들기 안내 | `src/utils/locales/locales.test.js` |
| 엑셀 → BPMN(Node 경로) · 스트림 경로를 쓰지 않는다 | `src/utils/excelToBpmn.exceljs.test.js` |
| 데이터베이스 컨테이너 세 시나리오 | `scripts/security/postgres-nonroot-smoke.sh`(cli · compose · `--from` · `PGNR_SKIP_INIT=1`) |

`openspec/AGENTS.md` 는 시나리오를 `qa_report/tests` 의 Playwright 시험에 1:1 로 둔다고 하지만, 의존성 · 이미지 요구는 화면이 아니라
스캐너 · 단위 시험 · 셸 시험이 맞는 자리라 위 표로 짝을 적는다. 휴대폰 웹(`mobile/`, 같은 node_modules)은 빌드만 확인했다 —
화면 회귀는 PC 웹 주요 화면으로 한정했고, 휴대폰 화면은 이 change 가 바꾼 컴포넌트(사본으로 옮긴 9곳 · 타입 4곳)를 쓰지 않는다.

### 재사용한 것

- `scripts/security/scan.sh`(CI 와 같은 스크립트)로 전 · 후를 잰다. 새 회귀 시험 `scripts/security/postgres-nonroot-smoke.sh` 는
  이 스크립트 옆에 둔다.
- 화면 시험 방식은 다른 change(dark-editor-toolbar · bpmn-back-edge-layout)와 같다 — 작업 트리 `vite build` → `vite preview`,
  로컬 Supabase, 시험 테넌트 oqtfix, completion(:8199, `DEFAULT_TENANT_ID=oqtfix`, 시험 동안만).

### 여러 사용자 · 여러 대

- 실행 중 상태 · 저장소 구조는 바뀌지 않는다. 바뀌는 것은 번들 안 라이브러리 판뿐이라 운영 · 다중 파드 동작은 같다.
- compose 의 `db-init` 은 `up` 할 때마다 한 번 돌고 끝난다(이미 맞으면 바꾸는 것 없음). `restart: unless-stopped` 인 db 가
  호스트 재시작으로 혼자 다시 떠도 데이터 디렉터리 소유자는 이미 맞다.

### 배포 변화

- 프런트 이미지 · 운영 매니페스트는 그대로(번들 내용만 바뀜). 운영 Supabase 는 관리형이라 Postgres 이미지와 무관하다.
- 셀프호스트 compose 를 쓰는 곳은 `docker compose up` 이 `db-init` 을 새로 만든다. 로컬 supabase CLI 이미지는
  `supabase/age/install.sh` · `supabase/ontological/install.sh` 를 다시 돌리면 비루트 이미지로 바뀐다(데이터 유지).
