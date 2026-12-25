# dependency-security Specification

## Purpose
TBD - created by archiving change security-scan-fixes. Update Purpose after archive.
## Requirements
### Requirement: 보안 검사는 High 이상 0건으로 통과한다
보안 검사의 SCA(npm) · IaC 단계는 Critical/High 0건으로 MUST 통과한다(`scripts/security/scan.sh`, CI `.github/workflows/security-scan.yml`).
결함을 예외 목록(`.trivyignore.yaml`)이나 스크립트 안의 거르기로 숨겨
통과시키는 것은 마지막 수단이며, 그렇게 할 때는 사유 · 만료일을 그 항목과 `docs/security/vuln-scan-report-2026-10.md`
「예외」 표에 함께 MUST 적는다.

#### Scenario: npm 의존성에 High 가 없다
- **GIVEN** `package.json` 만으로 잠금파일을 새로 푼다(CI 와 같은 조건 — 잠금파일은 저장소에 없다)
- **WHEN** `scripts/security/scan.sh npm` 을 돌린다
- **THEN** `npm audit --audit-level=high` 가 종료 코드 0 이고 critical=0 · high=0 이다
- **AND** npm 단계가 결과를 거르는 예외를 둔다면 그 항목마다 사유 · 만료일이 `scan.sh` 의 그 자리와 보고서 「예외」 표에 함께 있다

#### Scenario: Dockerfile · 쿠버네티스 매니페스트에 High 가 없다
- **GIVEN** 저장소 전체
- **WHEN** `scripts/security/scan.sh iac`(Trivy config, `--severity CRITICAL,HIGH`)를 돌린다
- **THEN** 종료 코드 0 이고 모든 Dockerfile 이 0건이다
- **AND** `.trivyignore.yaml` 의 예외 항목마다 사유(`statement`) · 만료일(`expired_at`)이 있고, 같은 항목이 보고서 「예외」 표에 있다

### Requirement: 앱 프레임워크와 번역 라이브러리는 알려진 High 결함이 고쳐진 판을 쓴다
프런트엔드는 vue 3.5.42 이상 · vue-i18n 11.4.14 이상을 MUST 쓴다(@vue/server-renderer XSS · @intlify/* escapeParameter ·
프로토타입 오염 수정). 또 Vue 와 같은 런타임 위에서 깨지지 않는 Vuetify(3.6.4 이상 — v-for 안
`#activator` 의 ref 처리)를 MUST 함께 쓴다. 판을 올려도 주요 화면(로그인 · 할 일 · 정의 체계도 · 정의 편집 · 폼 ·
실행 · 대화 · 설정 · 관리 콘솔)은 올리기 전과 같이 MUST 동작한다.

#### Scenario: 판을 올린 빌드가 타입 검사 · 빌드 · 단위 시험을 통과한다
- **GIVEN** vue 3.5 · vuetify 3.6 · vue-i18n 11 로 설치한 작업 트리
- **WHEN** `vue-tsc --noEmit` · `vite build` · `npm run test:unit` 을 돌린다
- **THEN** 타입 오류 · 빌드 오류가 없고
- **AND** 판을 올린 뒤 새로 실패하는 단위 시험이 없다(올리기 전에도 실패하던 시험은 이 요구 밖)

#### Scenario: 주요 화면이 올리기 전과 같이 열린다
- **GIVEN** 고친 빌드(vite build → vite preview)에 시험 테넌트 관리자로 로그인했다
- **WHEN** 할 일 · 정의 체계도 · 대화 · 계정 설정 · 관리 콘솔 · 프로세스 아키텍처 화면을 차례로 연다
- **THEN** 각 화면이 그려지고, 올리기 전 빌드에 없던 페이지 오류(uncaught)가 생기지 않는다

#### Scenario: 글자 클래스의 글꼴 · 줄 높이가 Vuetify 3.4 때와 같다
- **GIVEN** 고친 빌드
- **WHEN** 빌드한 CSS 의 `.text-h1`~`h6` · `subtitle-*` · `body-*` · `button` · `caption` · `overline` 규칙을 읽고 로그인 화면을 연다
- **THEN** 글자 클래스의 `font-family` 는 `inherit !important` 이고, 줄 높이는 body-1 1.5rem · body-2 1.25rem · button 2.25rem · caption 1.25rem · overline 2rem 이다
- **AND** 로그인 제목(`text-h2`)의 계산된 글꼴은 고딕 체인(`--cds-font-sans` — Anthropic Sans, system-ui …)이고 명조(Serif · Georgia)가 아니다

#### Scenario: 목록 안의 메뉴 · 툴팁이 열리고 화면 갱신이 멈추지 않는다
- **GIVEN** 고친 빌드의 왼쪽 메뉴처럼 v-for 로 그린 항목마다 `#activator` 툴팁 · 메뉴가 달린 화면
- **WHEN** 항목에 마우스를 올려 툴팁을 띄운 뒤 다른 화면으로 옮긴다
- **THEN** 툴팁이 그 항목 글로 뜨고
- **AND** 다음 화면의 내용이 그려진다(패치 예외로 갱신이 멈추지 않는다)

#### Scenario: 정의 편집 · 폼 · 실행이 그대로 된다
- **GIVEN** 시험 테넌트에 넣어 둔 정의(지어낸 회사 가나정밀 「휴가 신청」)와 그 폼
- **WHEN** 정의를 열어 편집 모드에서 작업 이름을 바꿔 저장하고, 실행 단추로 시작 폼을 채워 인스턴스를 시작한다
- **THEN** 저장된 정의 XML 에 바뀐 이름이 있고
- **AND** 시작 폼의 입력란(텍스트 · 날짜 · 여러 줄)이 그려지며 제출하면 다음 할 일이 생긴다

### Requirement: 번역 문구는 vue-i18n 11 문법으로 해석된다
`src/utils/locales/*.json` 의 모든 문구는 vue-i18n 메시지 컴파일러로 오류 없이 MUST 해석된다. 중괄호 · `@` · `|` ·
`%` 를 글자로 보이려면 리터럴 보간(`{'{'}`)으로 MUST 적는다 — vue-i18n 11 은 해석이 깨진 문구를 원문 대신 예외로
던져 그 문구를 쓰는 화면이 그려지지 않는다.

#### Scenario: 모든 문구가 해석된다
- **GIVEN** en.json · ko.json
- **WHEN** 단위 시험 `src/utils/locales/locales.test.js` 가 모든 문구를 `baseCompile(…, { jit: true })` 로 해석한다
- **THEN** 해석 오류는 0건이다

#### Scenario: 회사 만들기 안내의 중괄호가 글자 그대로 보인다
- **GIVEN** 영어 화면의 회사 만들기 안내(`tenantInfoField.step4-text`)
- **WHEN** 문구를 번역한다
- **THEN** 결과 끝은 `e.g. {Company Name}.process-gpt.io` 다(중괄호가 글자로 남는다)

#### Scenario: 화면 언어를 바꾸면 글이 바뀌고 되돌아온다
- **GIVEN** 고친 빌드에 한국어로 로그인한 화면(legacy 모드 `createI18n`)
- **WHEN** `$i18n.global.locale` 을 `en` 으로, 다시 `ko` 로 바꾼다
- **THEN** 왼쪽 메뉴 칸 제목이 영어로 바뀌었다가 처음 한국어 그대로 돌아온다

### Requirement: 엑셀 읽기 · 쓰기는 고친 의존성 위에서 동작한다
exceljs 가 끌어오는 unzipper 는 0.12.5 이상(Zip Slip 수정), uuid 는 11.1.1 이상을 MUST 쓴다(package.json `overrides`,
yarn 은 `resolutions`). 앱의 엑셀 기능(엑셀 → BPMN 가져오기, 프로세스 아키텍처 · KPI 목표 내보내기)은
`xlsx.load` · `xlsx.writeBuffer` 경로로 MUST 동작한다. exceljs 의 스트림 읽기 · 쓰기(`stream.xlsx.WorkbookReader/Writer`)는
쓰지 MUST NOT 한다 — unzipper 0.12 에서 읽기가 경합으로 실패한다.

#### Scenario: 엑셀 → BPMN 가져오기가 Node 경로에서도 된다
- **GIVEN** exceljs 로 만든 가나정밀 구매 요청 엑셀(5행 헤더 · 게이트웨이 · 조건부 서식)
- **WHEN** 단위 시험이 `excelFileToBpmnXml` 로 BPMN XML 을 만든다
- **THEN** XML 에 활동 네 개 · 담당조직 레인 세 개 · 배타 게이트웨이가 있다
- **AND** exceljs 가 쓰는 unzipper 는 0.12.5 이상, uuid 는 11.1.1 이상이다

#### Scenario: 화면에서 엑셀을 가져오고 내보낸다
- **GIVEN** 고친 빌드에 로그인한 화면
- **WHEN** 정의 화면의 가져오기 메뉴 「엑셀에서 가져오기」로 가나정밀 구매 요청 엑셀을 올리고, 프로세스 아키텍처에서 Excel 로 내보낸다
- **THEN** 그림에 엑셀의 활동 · 담당조직이 그려지고
- **AND** 받은 xlsx 를 exceljs 로 열면 첫 줄이 `PID · Domain · Mega Process · Major Process …` 다

#### Scenario: 앱이 스트림 경로를 쓰지 않는다
- **WHEN** 단위 시험이 `src` · `mobile` · `scripts` 에서 `stream.xlsx.WorkbookReader` · `WorkbookWriter` 를 찾는다
- **THEN** 쓰는 곳은 0곳이다

### Requirement: 데이터베이스 컨테이너는 비루트로 돈다
Postgres 이미지의 마지막 `USER` 는 root 가 아닌 사용자(postgres)여야 MUST 한다(`supabase/age` · `supabase/ontological` ·
`docker-compose/supabase-postgres-age`). 이미지는 supabase CLI 진입점(설정 파일 쓰기 뒤
docker-entrypoint.sh) · compose 실행 · 이미 쓰던 볼륨에서 MUST 그대로 떠야 하고, 데이터 디렉터리의 소유자를 맞추는
root 단계가 필요하면 DB 컨테이너가 아닌 일회성 컨테이너(compose `db-init`)에서 MUST 한다.

#### Scenario: CLI 방식으로 새 볼륨에서 뜬다
- **GIVEN** `USER postgres` 로 빌드한 supabase/age(그리고 그 위의 ontological) 이미지와 새 이름 있는 볼륨
- **WHEN** supabase CLI 와 같은 진입점(`/etc/postgresql.schema.sql` · `migrate.sh` · pgsodium 키 · postgresql.conf 쓰기 →
  `docker-entrypoint.sh postgres -D /etc/postgresql`)으로 띄운다(`scripts/security/postgres-nonroot-smoke.sh … cli`)
- **THEN** `pg_isready` 가 되고 PID 1 과 postgres 서버의 uid 는 0 이 아니며
- **AND** supabase_admin 으로 `CREATE EXTENSION age`(ontological 이미지는 `ontological` 도)와 Cypher 질의가 된다

#### Scenario: 이미 쓰던 볼륨이 그대로 열린다
- **GIVEN** 옛 이미지(root 로 시작)로 초기화한 볼륨
- **WHEN** 비루트 이미지로 다시 띄운다(`… --from <옛 이미지>`)
- **THEN** 같은 확인이 모두 통과한다

#### Scenario: compose 의 root 소유 데이터 디렉터리는 db-init 이 맞춘다
- **GIVEN** 리눅스에서 처음 bind mount 하는 것처럼 root 소유인 빈 데이터 디렉터리
- **WHEN** db-init 없이 비루트 db 를 띄운다
- **THEN** initdb 가 `could not change permissions of directory` 로 실패한다
- **WHEN** db-init(root, 소유자만 맞춤)이 끝난 뒤 db 를 띄운다
- **THEN** db 는 비루트로 뜨고 `CREATE EXTENSION age` 가 된다

