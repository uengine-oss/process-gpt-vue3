# 기록 — security-scan-fixes

## 원인

보안 검사(`.github/workflows/security-scan.yml` → `scripts/security/scan.sh`)가 main 에서 계속 실패했다(목록에 남은 main 실행 모두 실패 —
마지막 정기 실행 2026-12-14 [49273476434](https://github.com/uengine-oss/process-gpt-vue3/actions/runs/49273476434), main `0bbd4340`).
실패 줄 · 고치기 전 audit 결과: `evidence/ci-before/`.

- **IaC · DS-0002(HIGH 2)**: `supabase/age/Dockerfile` · `supabase/ontological/Dockerfile` 에 USER 가 없다. 같은 결함인
  `docker-compose/supabase-postgres-age/Dockerfile` 은 `.trivyignore.yaml` 예외로 가려져 있었다(USER 를 바꾸면 initdb 가 실패한다는 사유).
- **SCA · npm audit high 8**: vue 3.2.31(@vue/server-renderer XSS <3.5.42 — vue · @vue/server-renderer 2건),
  vue-i18n 9.14.5(@intlify/core-base · message-compiler · shared · vue-i18n 4건 — escapeParameter 우회 · 프로토타입 오염, <11.4.14),
  exceljs 4.4.0 → unzipper 0.10.14(Zip Slip ≤0.12.4 — exceljs · unzipper 2건).

## 고친 것

커밋 셋(가지 `feat/security-scan-fixes`).

1. `fix(docker)` — 세 Dockerfile 을 `USER postgres` 로.
   - supabase/age · supabase/ontological: 빌드 단계 `USER root`(베이스가 이미 비루트여도), 마지막 단계에서 `/var/lib/postgresql/data`(700) ·
     `/etc/postgresql.schema.sql` · `/docker-entrypoint-initdb.d/migrate.sh` 를 postgres 소유로. supabase CLI 진입점이 root 로 쓰던 자리가 이 둘뿐임을
     CLI 2.75.0 바이너리의 진입점 문자열로 확인했다.
   - docker-compose: 이미지 `USER postgres` + 일회성 `db-init`(root, 데이터 디렉터리 소유자만 맞춤) → `db` 는 `service_completed_successfully` 뒤.
     `.trivyignore.yaml` 예외 삭제, `docs/security/vuln-scan-report-2026-10.md` IaC · 예외 표 갱신.
   - 회귀 시험 `scripts/security/postgres-nonroot-smoke.sh <image> <cli|compose> [--from <옛 이미지>] [확장…]`.
2. `build(deps)` — vue 3.5.48 · vuetify 3.6.15 · vue-i18n 11.5.2 · `overrides.exceljs`(unzipper ^0.12.5 · uuid ^11.1.1), 앱 uuid ^11.1.1,
   `overrides.vue=$vue`, yarn `resolutions` 같은 값.
   - prop 을 v-model 로 쓰던 9곳 → 지역 사본 + prop 감시(feat/vue-3.5 의 3d18140c). FormDefinition 은 손으로 합치며 `watch` 의 `modelValue` 중복 선언을 정리.
   - vue-tsc 새 오류 4곳(타입만): SystemManagement 헤더 `minWidth`, NewProcessDialog `item.raw.id` → `item.value`, VTextField 예제 값.
   - en.json `tenantInfoField.step4-text` 의 `{Company Name}` → `{'{'}Company Name{'}'}`(vue-i18n 11 은 해석 못 한 문구에서 예외를 던짐).
   - 새 단위 시험: `src/utils/locales/locales.test.js`(10,302 문구 해석 · 리터럴 보간), `src/utils/excelToBpmn.exceljs.test.js`(바꾼 판 확인 · 쓰기 · 엑셀 → BPMN · 스트림 경로 쓰지 않음).
3. `fix(style)` — Vuetify 3.6 이 `.text-*` 의 `font-family` 에서 `!important` 를 빼고 body · button · caption · overline 기본 줄 높이를 바꿔,
   로그인 제목(`text-h2`)이 고딕 → 명조로 바뀌던 것(feat/vue-3.5 가 「원인 못 찾음」으로 남긴 것)을 `src/scss/_variables.scss` 에서 3.4 때 그대로.

## 스캔 결과(전 · 후)

| | 고치기 전(main · CI 49273476434) | 고친 뒤(로컬 `scan.sh`) | 고친 뒤(CI) |
|---|---|---|---|
| npm audit | critical 0 · **high 8** · moderate 26 · low 3 | critical 0 · **high 0** · moderate 26 · low 3, exit 0 | 아래 「CI」 |
| Trivy config | **HIGH 2**(DS-0002 × 2) + 예외 1 | 모든 Dockerfile 0 · 예외 0, exit 0 | 아래 「CI」 |

- `scan.sh` 에 거르기 · 예외를 넣지 않았다. moderate 26 · low 3 은 게이트 밖(eslint · stylelint · vue-tsc · unplugin · vue3-perfect-scrollbar ·
  archiver 등 — 대부분 메이저 올림이 필요, design.md Non-Goals).
- 결과 파일: `evidence/scan-after-npm.txt` · `evidence/scan-after-iac.txt` · `evidence/npm-audit-after.json`.

## 시험

- **Docker 기동**(`scripts/security/postgres-nonroot-smoke.sh`, 결과 `evidence/docker/`) — 이미지를 실제로 빌드: age(베이스 public.ecr.aws/supabase/postgres:15.8.1.085) ·
  ontological(그 age 이미지를 베이스로 — install.sh 와 같은 순서) · compose(supabase/postgres:15.8.1.060).
  - 대조: 원본 085(root 시작) — DB 는 뜨지만 PID 1 uid 0 → 시험이 「root 로 돈다」로 실패(기대대로).
  - age 새 볼륨 · 옛 볼륨(원본 085 로 초기화) — PASS, PID 1 · 서버 uid 105, `CREATE EXTENSION age` + Cypher.
  - ontological 새 볼륨 · 옛 볼륨 — PASS, age · `ontological 0.1.0`.
  - compose db-init 없이(root 소유 빈 디렉터리) — `initdb: error: could not change permissions of directory`(예외 사유 그대로 재현). db-init 뒤 — PASS. 옛 볼륨(060 root 시작으로 초기화) — PASS.
- **단위**(CI 와 같은 Node 22.22.3, `node --test "src/**/*.test.js" "mobile/**/*.test.js"`): main 1307건 중 5 실패, 이 가지 1315건 중 5 실패 — 같은 5건
  `ChatRoomPage.serverContent.test.js`(main 에서도 실패, 무관). 새 8건 통과. 이 맥 기본 Node 25.2.1 에서는 둘 다 `mobile/src/lib/agentChat.test.js` 10건이 더 실패한다(main 도 같음).
- **빌드**: `vue-tsc --noEmit` 오류 0, `vite build` 통과, 휴대폰 웹(`vite.mobile.config.ts --mode web`) 통과.
- **i18n**: 10,302 문구를 vue-i18n 9.14.5 · 11.5.2 메시지 컴파일러로 모두 해석 — 깨진 것은 두 판 모두 `tenantInfoField.step4-text` 하나, 고친 뒤 0. 두 판의 번역 결과가 같다.
- **exceljs 스트림 읽기**(쓰지 않는 경로, 결정 근거): exceljs 가 쓴 파일을 `WorkbookReader` 로 읽기 성공률 — unzipper 0.10.14 7/12 · 0.11.6 7/8 · 0.12.1 2/8 · 0.12.4 1/8 · 0.12.5 0/8.
  브라우저 묶음 `dist/exceljs.min.js` 에는 WorkbookReader · unzipper · archiver 가 없다(JSZip 만).
- **화면(Playwright, 실제 앱 · 실제 백엔드 · 가로채지 않음)**: `playwright/e2e/security-scan-fixes/upgrade-regression.spec.ts`
  - 띄운 것: 빌드 세 벌을 `vite build` → `vite preview`(HMR 없음) — main(origin/main `0bbd4340`, :5341) · 고친 판(:5342) · 대조 vue 3.5.48 + vuetify 3.4.10(:5343),
    로컬 Supabase, completion(기준 트리 main, `DEFAULT_TENANT_ID=oqtfix`, :8199 — 시험 동안만), 시험 테넌트 oqtfix 의 시험관리자. 시험 정의는 지어낸 회사 가나정밀 「휴가 신청」(`ssf_leave_request`, fixtures/).
  - 시나리오 12: 로그인 제목 글꼴 · 주요 화면 8곳 · 목록 안 툴팁(AgentList · SidebarUserList 의 `<v-tooltip v-for>`) · 영어 ↔ 한국어 · 정의 열기 · 편집 모드에서 이름 바꿔 저장(DB XML 확인) ·
    폼 편집 미리보기 · 실행(시작 폼 텍스트 · 날짜 · 여러 줄 → 제출 → 인스턴스 · 제출값 저장 · 다음 할 일 생성) · 대화 메시지 · 엑셀에서 가져오기(시험이 만든 xlsx → BPMN) ·
    프로세스 아키텍처 엑셀 내보내기(받은 xlsx 를 exceljs 로 열어 머리줄 확인) · 고치기 전 빌드 오류 목록과 비교.
  - main: **11 passed · 1 skipped**(비교 단계는 기준 자신이라 건너뜀). 고친 판: **12 passed** — 새 오류 0(`errors-new-in-after.json` 빈 목록, 축약 클래스 이름만 다른 같은 오류는 같은 것으로 셈).
    대조(`E2E_EXPECT_BROKEN=1`): **11 passed · 1 skipped** — 첫 화면 · 프로세스 아키텍처에서 `VTooltip > VOverlay` 렌더 오류 `TypeError: Cannot convert object to primitive value`(기대대로).
  - 화면 비교(`pixel-diff-before-after.txt`, 마지막 실행): 25장 중 8장 0.00%(로그인 · 첫 화면 · 할 일 · 정의 체계도 · 관리 콘솔 · 폼 편집 · 폼 미리보기 · 엑셀에서 가져온 그림). 그 밖은 0.01~0.40% —
    상대 시각 글 · 실행마다 남는 메시지 · 계정 설정 탭 줄 · 프로세스 아키텍처 검색 칸의 몇 px 이동(Vuetify 3.6 컴포넌트 CSS) · 버전 창의 버전 번호. 대화 두 장(1.37% · 1.28%)은 시험이 보낸 메시지 목록 차이.
    계정 설정 탭 줄 · 프로세스 아키텍처 검색 칸의 몇 px 이동(Vuetify 3.6 컴포넌트 CSS). 대화 두 장(2.98% · 1.69%)은 시험이 보낸 메시지 목록 차이.
  - 실행: `E2E_LIVE=1 E2E_USER=<시험관리자> E2E_PASS_FILE=<계정 파일> BASE_URL=http://127.0.0.1:5342 E2E_LABEL=after E2E_BASELINE=<…>/errors-before.json npx playwright test playwright/e2e/security-scan-fixes/upgrade-regression.spec.ts`
- 화면 사진(`openspec/specs/dependency-security/e2e/results/security-scan-fixes/{before,after,v34}/01~25`, 모두 직접 열어 봄 — 로그인 · 툴팁 · 정의 · 저장 · 폼 미리보기 · 실행 창 · 대화 · 엑셀 가져오기).

## PR

- https://github.com/uengine-oss/process-gpt-vue3/pull/269 (가지 `feat/security-scan-fixes`, 초안 아님)

## CI

- 가지 push(커밋 `bcb94751`) 뒤 Security Scan [50334868970](https://github.com/uengine-oss/process-gpt-vue3/actions/runs/50334868970): 다섯 잡 모두 success
  (SCA npm · SCA Maven · Secrets · SAST · IaC).
- PR #269 `gh pr checks`(머리 `a8b1176b` 기준): 14개 모두 success — Security Scan pull_request 실행 [50354690612](https://github.com/uengine-oss/process-gpt-vue3/actions/runs/50354690612) · push 실행 [50354684011](https://github.com/uengine-oss/process-gpt-vue3/actions/runs/50354684011) 다섯 잡씩, Trivy · gitleaks · Semgrep OSS · Gateway deterministic regression.

## 확인할 것

- 셀프호스트 compose 를 쓰는 곳은 다음 `docker compose up` 에서 `db-init` 이 새로 생긴다(데이터 디렉터리 소유자만 맞추고 끝남).
- 로컬 supabase CLI 이미지에 AGE · ontological 을 얹어 쓰던 곳은 `install.sh` 를 다시 돌리면 비루트 이미지가 된다(데이터 유지).
- 디자인 시스템 덮개의 `text-h2` 명조(`--cds-font-voice`)는 이번에 일부러 막았다(3.4 때 화면 그대로) — 켤지는 따로 정할 일.
- 병합 순서: 같은 vue3 앱을 바꾸는 열린 change(handover-driven-process-identification — VerticalSidebar · ko/en, handover-artifact-worktree — 인계 화면)가 나중에 들어오면
  그쪽에서 `vue-tsc` · `locales.test.js` · 이 회귀 시험 · `scan.sh iac` 를 다시 돌린다(spec-check A5).
- spec-check(verify.md) 고칠 것 1 — 예외를 허용하는 요구와 「예외 0」을 못박은 시나리오가 부딪침 → 시나리오를 「예외가 있으면 사유 · 만료일 · 보고서 표」로 고침.
  ⚠️ 항목 가운데 고친 것: 기준(main)을 기준으로 삼던 시나리오를 고정 값으로, 번역 결과 문자열 단언 추가, 언어 · 엑셀 화면 시나리오 추가, GETTING_STARTED 에 db-init 안내,
  보고서 요약 줄, proposal 에 archiver 범위 밖 덧붙임, design 에 배포 그림 · 시나리오 ↔ 시험 표 · 두 Dockerfile 단계가 겹치는 까닭 · 휴대폰 웹 범위.

## 남은 것

- moderate 26 · low 3, vue-i18n legacy 모드(v12 에서 없어짐), 잠금파일 미추적 — design.md Non-Goals.

## 영상

- 데모(실제 앱 · 대역 없음): https://youtu.be/LpEbaRwZZb8 (1:59, 일부 공개, 가로 1920×1080). 이 작업 트리에서 수정한 빌드(vite preview :5342) · 로컬 Supabase · 실행 엔진(completion :8199, 실제 서비스) 환경에 시험 테넌트 oqtfix의 시험관리자로 로그인한다. 로그인 화면 제목(고딕) → 왼쪽 메뉴의 에이전트 · 사람 동료 툴팁(v-for 안 `#activator` 자리) → 계정 설정에서 영어 ↔ 한국어 전환 → 가나정밀(가상 예시) 「휴가 신청」 정의 열기 → ✏️ 편집 모드의 속성 창에서 이름을 「휴가 신청서 제출」로 변경 → 💾 「버전 업」 저장 → 폼 미리보기 → 실행 창에서 윤가람의 시작 폼(이름 · 날짜 · 사유)을 채워 「제출 완료」 → 인스턴스 화면(엔진이 만든 팀장 검토 할 일이 칸반에 표시됨) → 사람 동료에게 메시지 보내기 → 엑셀에서 가져오기(가나정밀 구매 요청 엑셀 → BPMN) → 프로세스 아키텍처 엑셀 내보내기 순으로 진행한다. 녹화 스크립트는 장면마다 결과를 검증하고(제목 글꼴 · 툴팁 문구 · 영어 메뉴 · 저장된 정의 XML · 입력란 종류 · 다음 할 일 · 보낸 메시지 · 가져온 그림 · 받은 xlsx 머리줄), 렌더 오류가 하나라도 나면 실패로 끝낸다. 렌더 오류는 0건이다. 나레이션은 로컬 Qwen3-TTS(안치윤 복제)로 만들었다.
- 구현 설명: https://youtu.be/-Arx-xLeBCE (2:51, 일부 공개). 문제(CI 다섯 잡 중 둘 — npm high 8 · DS-0002 HIGH 2) → 원인(Dockerfile에 USER 없음 · 예외로 가려진 항목 하나 · 의존성 세 갈래) → 취약 버전과 수정 버전 비교표 → 오류와 수정 방법(prop v-model · Vuetify activator — 대조 빌드의 렌더 오류와 수정 버전의 툴팁 · 글자 클래스 — 로그인 제목 전후 · i18n 문구 · exceljs 스트림/overrides) → Docker 비루트 실행(design.md의 순서 그림 두 장 — compose db-init · supabase CLI 이미지) → CI 전후(49273476434 빨강 → 50334868970 초록) → 실제 화면(after/ 사진 확대) → 시험 결과와 미시험 항목(moderate 26 · low 3 범위 밖) → 검수 시 확인 사항 순으로 설명한다. 나레이션은 로컬 Qwen3-TTS로 만들었다.
- 원본 폴더: `pgpt-pro/demo/product/security-scan-fixes-demo-ko/`(record.mjs · sections.json · cut.json · upload.json · NOTES.md), `pgpt-pro/demo/explain/`(slug `security-scan-fixes`).
- 장면 사진: `openspec/specs/dependency-security/e2e/results/security-scan-fixes-demo-ko-frame-01~06.webp`(툴팁 · 영어 화면 · 속성 창에서 이름 변경 · 실행 창 시작 폼 · 인스턴스 칸반 · 엑셀에서 가져온 BPMN).
- 녹화 중 확인한 사항(이 change 범위 밖 · main 빌드에서도 동일, 수정하지 않음):
  - 1280 폭에서 작업을 두 번 누르면 속성 창이 열리며 곧바로 「지침」 칸으로 초점이 이동해, 그림 위 직접 편집이 몇 글자 입력 후 끊긴다(main :5341에서도 동일). 회귀 시험은 1440 폭에서 진행해 통과했고, 영상에서는 속성 창의 「이름」 칸에서 수정했다.
  - 회귀 시험의 실행 단계에서는 이미 시험관리자로 채워진 「팀장」 역할 칸을 눌러 다시 선택한다. 다중 선택 칸이라 기존 선택이 해제된다(시험 사진 `after/20-execute-filled.png`의 빈 팀장 칸). 시험은 통과하지만 의도와 다르다.
    - → 고침(영상 뒤): 역할 칸에 시험관리자가 이미 골라져 있으면 다시 누르지 않고, 골라져 있음을 단언한다. 세 빌드를 다시 돌려 사진을 바꿈(`after/20-execute-filled.png` — 신청자 · 팀장 · 인사팀 모두 시험관리자, 네 칸 다 채워짐).
  - 로그인 이메일 칸의 검사 문구는 영어로 고정되어 있고(`LoginForm.vue` 「E-mail must be valid」), 프로세스 아키텍처 내보내기 파일 이름의 시각은 UTC다.
- 제작 파일 삭제 · 2026-12-19 02:39 · 지운 곳 42곳 · 약 171MB — `pgpt-pro/demo/product/security-scan-fixes-demo-ko/`(녹화 · 편집 · 나레이션 · 최종본 · record.mjs 등 통째), `pgpt-pro/demo/explain/` 의 `diagrams/security-scan-fixes-*.html` 12 · `extra/security-scan-fixes-*.png` 20 · `narration/security-scan-fixes/` · `preview/security-scan-fixes/` · `out/00-security-scan-fixes.*` 4 · `out/segments/security-scan-fixes/` · `scripts/security-scan-fixes.json`, 녹화 · 업로드 scratch(`/tmp/ssfv`). 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(ef6398cc)한 뒤 지웠다. git 이 추적하는 장면 사진 · 시험 사진은 남겼다.
- 검증 · 2026-12-19 02:41 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-19 02:50 · 단계 A+B · 통과 (verify.md)

## 검수 요청

- 검수 요청 · 2026-12-19 02:53
