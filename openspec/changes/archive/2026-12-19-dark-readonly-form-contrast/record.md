# 기록 — dark-readonly-form-contrast

## 원인

`src/assets/css/globalStyle.css` 의 `.dynamic-form .v-field--disabled` 가 폼 안 비활성 칸의 바탕을 `#eaeaea !important` 로 박아 두었다. 끝난 할 일의 폼은 `FormWorkItem.vue` 의 `disableFormHTML` 이 칸을 `disabled="true"` 로 바꿔 그리므로, 그 칸들이 모두 이 규칙을 받는다.

밤 테마는 토큰 레이어(`data-mode="dark"`)와 Vuetify 테마를 함께 바꿔 칸 글자가 밝은 색(`--cds-text-primary` #faf9f5)이 되는데, 바탕만 밝은 회색으로 남았다. 고치기 전 빌드에서 잰 값은 바탕 rgb(234, 234, 234) · 글자 rgb(250, 249, 245) · 대비 **1.14** 였다.

## 고친 것

- `src/assets/css/globalStyle.css`
  - 바탕 변수 `--pg-form-readonly-bg` — `:root` 는 예전 `#eaeaea` 그대로, `:root[data-mode='dark']` 는 `var(--cds-bg-neutral-hover)`(밝은 색 12% 반투명 — 어두운 면 위 한 단계 밝은 면).
  - `.dynamic-form .v-field--disabled` 가 그 변수를 쓴다(`opacity` · `pointer-events` · `!important` 는 그대로).
  - 밤 테마에서만 비활성 입력 · 글 상자의 `-webkit-text-fill-color` 를 `currentColor` 로 — Safari 처럼 비활성 입력 글자를 흐리게 덧칠하는 브라우저 기본값이 있어도 테마 글자색이 그려지게.
  - 테마가 정해지기 전(`data-mode` 없음) OS 가 어두우면 토큰(`tokens.css`)과 같은 조건(`prefers-color-scheme: dark` · `:root:not([data-mode='light'])`)으로 밤 테마 바탕을 쓴다(독립 검토 뒤 보탬).
- 밝은 테마(라이트 · 스카이)는 바뀌지 않는다.

## 시험

- 띄운 것: 이 작업 트리를 `vite build` → `vite preview`(HMR 없음). 고치기 전 빌드(origin/main 0bbd4340, :5321) · 고친 빌드(:5322), 앱은 로컬 Supabase(:54321)에 붙음.
- Playwright `playwright/e2e/forms/dark-readonly-form-contrast.spec.ts`
  - 「실제 빌드의 CSS」 시험 — 로그인 화면의 실제 이메일 칸(Vuetify VTextField 가 그린 DOM)을 복사해 `.dynamic-form` 상자에 넣고 비활성 표시(`v-field--disabled`)와 값(「2026-12-19 · 가나정밀 구매 요청 · 1,250,000원」, 지어낸 예시)을 붙여, 같은 테마 상자 안에서 앱의 CSS 묶음(globalStyle · 토큰 · Vuetify 테마) 그대로 잰다. 글자색과 「보이는 바탕」(칸 배경을 가장 가까운 불투명 조상 배경 위에 겹친 색)의 WCAG 대비.
  - 고치기 전 빌드(`E2E_EXPECT_BROKEN=1`, :5321): **3 passed · 1 skipped** — 밤 테마 바탕 rgb(234, 234, 234) · 글자 rgb(250, 249, 245) · 대비 1.14(4.5 미만을 기대값으로 확인), 밝은 테마 바탕 rgb(234, 234, 234) · 대비 4.5 이상, 휴대폰 390 밤 테마 대비 4.5 미만.
  - 고친 빌드(:5322, 독립 검토 뒤 고친 코드로 다시 빌드한 마지막 실행): **4 passed · 1 skipped(9.7s)** — 밤 테마 바탕 `rgba(222, 220, 209, 0.12)` → 보이는 색 rgb(54, 53, 51) · 글자 rgb(250, 249, 245) · 대비 **11.63**, 라이트 · 스카이 테마 바탕 rgb(234, 234, 234) 그대로 · 대비 4.5 이상, 휴대폰 390 밤 테마 대비 11.63. 칸 안에 뜬 이름표가 있으면 그 글자 대비도 함께 잰다(실제 화면 시험용 — 로그인 칸에는 이름표가 없다).
  - 「실제 화면」 시험(2026-12-19 계정을 받은 뒤) — 이 작업 트리를 oqtfix 시험용으로 빌드(`VITE_TENANT_OVERRIDE=oqtfix` · `VITE_MODE=ProcessGPT` · `VITE_GS_MODE=false`, 커밋하지 않는 `vite.oqtfix.config.ts` 로 completion 프록시를 :8199 로)해 `vite preview` — 고치기 전 빌드(origin/main, :5341) · 고친 빌드(:5342), completion(기준 트리 main, `DEFAULT_TENANT_ID=oqtfix`, :8199 — 시험 동안만). 시험관리자로 로그인해, 시험이 정의 「휴가 신청 (가나정밀)」(`ssf_leave_request`)의 첫 단계로 **값이 든 끝난 할 일**(인스턴스 한 줄 · 할 일 한 줄 — 정하윤 · 2026-12-29 ~ 12-31 · 「연말 가족 행사 참석 — 인수인계는 윤가람 님께 마쳤습니다.」, 지어낸 예시)을 넣고 `/todolist/<id>` 를 밤 · 밝은 테마로 연 뒤 지운다.
    - 고치기 전: **1 passed** — 밤 테마 비활성 칸 3개(사원 이름 · 휴가 시작일 · 종료일) 바탕 rgb(234, 234, 234) · 글자 rgb(250, 249, 245) · 최저 대비 **1.14**(값이 안 보임), 밝은 테마 rgb(234, 234, 234) · 16.36.
    - 고친 뒤: **1 passed** — 밤 테마 칸 3개 바탕 `rgba(222, 220, 209, 0.12)` · 최저 대비 **11.63**, 밝은 테마 바탕 rgb(234, 234, 234) 그대로 · 16.36. 휴가 사유(글 상자)는 읽기 전용 글 상자(`.form-text-area__readonly`)로 그려져 이미 토큰 색이다.
    - 고친 빌드 전체(5개): **5 passed** — 실제 빌드의 CSS 넷(밤 · 라이트 · 스카이 · 휴대폰) + 실제 화면.
    - 정리: 넣은 할 일 · 인스턴스 · 실행 속성(`task_execution_properties`)은 시험이 지우고 0줄인지 확인한다. 할 일을 넣을 때 트리거가 남기는 상태 이력(`todolist_status_history`)은 추가만 되는 감사 기록이라 앱 권한으로 지울 수 없어, 시험이 남은 줄을 알리고 로컬 DB 에서 그 할 일 id 의 줄만 지웠다(이 회차 시험 실행 4번 · 4줄). 시험 테넌트 oqtfix 의 할 일 · 인스턴스 수는 시험 전과 같다(할 일 4).
    - 실행: `E2E_FORMS=1 E2E_PHONE_VIEWPORT=390x844 E2E_USER=<시험관리자> E2E_PASS_FILE=<계정 파일> BASE_URL=http://127.0.0.1:5342 npx playwright test playwright/e2e/forms/dark-readonly-form-contrast.spec.ts`
  - 실행: `E2E_FORMS=1 E2E_PHONE_VIEWPORT=390x844 BASE_URL=http://127.0.0.1:5322 npx playwright test playwright/e2e/forms/dark-readonly-form-contrast.spec.ts`
- 단위: CSS 한 규칙이라 새 단위 시험은 두지 않았다.
- 화면 사진(`openspec/specs/form-readonly-theme/e2e/results/dark-readonly-form-contrast/`, 모두 직접 열어 봄 — 잰 값 상자 포함):
  - `before-fix/css-01-dark-login-field.png`(밝은 회색 칸에 밝은 글자, 대비 1.14) · `css-02-light-login-field.png` · `css-03-phone-dark-login-field.png`
  - `before-fix/todo-dark.png`(실제 끝난 할 일 · 밤 테마 — 밝은 칸에 값이 안 보임, 대비 1.14) · `todo-light.png`
  - `after-fix/todo-dark.png`(같은 화면 — 어두운 칸에 값이 보임, 대비 11.63) · `todo-light.png`(밝은 테마 그대로)
  - `after-fix/css-01-dark-login-field.png`(어두운 칸에 밝은 글자, 대비 11.63) · `css-02-light-login-field.png`(예전 그대로) · `css-03-phone-dark-login-field.png`(390 · 밤 테마) · `css-04-sky-login-field.png`(스카이 — 예전 그대로)

## 확인할 것

- 같은 할 일 화면의 「프로세스」 그림(읽기 전용 그림 `BpmnUengineViewer`)에서 밤 테마 확대 막대가 밝은 회색이고 세로 레인 이름(「팀장」 · 「인사팀」)을 덮는 것이 보였다. 막대 색은 열린 PR #267(dark-editor-toolbar)이 고치는 것이고, 그림 보기의 겹침은 이 change 범위 밖이다(bpmn-toolbar-lane-overlap 은 편집기 `BpmnUengine` 만 고침).
- 범위는 `.dynamic-form` 안의 비활성 칸뿐이다. 속성 패널 · 보기 모드 패널 · 프로세스 체계 속성의 비활성 칸은 이미 토큰을 써서 건드리지 않았다.
- 열린 PR #267(dark-editor-toolbar)도 `globalStyle.css` 를 바꾸지만 다른 자리(정의 편집기 도구 막대, 500 줄 근처)다. 이 change 는 265 줄 근처의 한 규칙만 바꾼다.
- 배포 변화 없음(프런트 정적 파일만).

- 열린 가지와 합쳐 보기(`git merge-tree`, 2026-12-19): `feat/dark-editor-toolbar`(#267) · `feat/bpmn-back-edge-layout`(#266) 와 각각 합쳐도 **충돌 없음**.

## 물을 것

- 없음(시험 계정은 2026-12-19 조정자가 알려 줌).

## 영상

- 데모(실제 앱 · 대역 없음): https://youtu.be/FTuWobYzzkQ (1:16, 일부 공개, 가로 1920×1080). 같은 앱의 수정 전 빌드(origin/main, 127.0.0.1:5341)와 수정 후 빌드(127.0.0.1:5342)를 비교했다. 두 빌드 모두 oqtfix 시험용으로 빌드해 로컬 Supabase에 연결했으며, 시험관리자로 로그인했다. 녹화 스크립트가 완료된 할 일 「휴가 신청서 작성」(가나정밀 · 정하윤 · 2026-12-29 ~ 12-31 — 가상의 예시)을 직접 생성하고 업무 목록의 「완료됨」 칸에서 연다. 수정 전 빌드의 밤 테마에서는 사원 이름 · 휴가 시작일 · 종료일 칸이 밝은 회색이라 값이 보이지 않지만(대비 1.14), 수정 후 빌드의 밤 테마에서는 값이 보인다(11.63). 이어서 계정 설정의 「테마 설정」에서 「라이트」로 바꾸고 다시 열면 칸 배경은 기존과 같은 #eaeaea다(16.36). 녹화 스크립트는 장면마다 입력 칸의 대비를 측정하며, 수정 전 빌드가 4.5 미만이 아니거나 수정 후 빌드가 4.5 이상이 아니거나 밝은 테마의 배경이 #eaeaea가 아니면 중단한다. 생성한 할 일 · 인스턴스는 녹화 스크립트가 삭제했고, 트리거가 남긴 상태 이력 한 줄은 로컬 DB에서 해당 할 일 id로만 삭제했다(남은 시험 데이터 0줄). 내레이션은 로컬 Qwen3-TTS(안치윤 복제)다.
- 구현 설명: https://youtu.be/jmzPsLqHxl8 (2:21, 일부 공개). 문제(수정 전 화면을 재현한 슬라이드 · 대비 1.14) → 원인(`disableFormHTML`이 입력 칸을 비활성화하는 경로, `globalStyle.css`의 규칙 하나가 배경을 #eaeaea로 고정, 밤 테마는 토큰과 Vuetify 테마를 함께 변경) → 변경 사항(`--pg-form-readonly-bg`가 `data-mode`에 따라 값을 선택) → 결정 사항 · 채택하지 않은 대안 → 실제 화면(시험 사진 `todo-dark`의 수정 전 · 후 화면을 잘라 확대, 밝은 테마) → 시험 결과(CSS 수준 밤 · 라이트 · 스카이 · 휴대폰 390, 실제 화면) → 제외 범위(휴가 사유 입력란, 할 일 화면 프로세스 그림의 확대 막대) → 검수 사항 순으로 설명한다. 내레이션은 로컬 Qwen3-TTS다.
- 원본 폴더: `pgpt-pro/demo/product/dark-readonly-form-contrast-demo-ko/`(record.mjs · sections.json · cut.json), `pgpt-pro/demo/explain/`(slug `dark-readonly-form-contrast-ko`). 업로드 후 삭제했다(아래 줄).
- 장면 사진: `openspec/specs/form-readonly-theme/e2e/results/dark-readonly-form-contrast-demo-ko-frame-01~04.webp`(업무 목록 「완료됨」 · 수정 전 밤 테마 · 수정 후 밤 테마 · 밝은 테마).
- 녹화 중 확인한 사항(이 change 범위 밖): 할 일 화면의 「프로세스」 그림에 있는 확대 막대가 밤 테마에서 밝은 회색으로 표시되며 세로 레인 이름을 가린다(「확인할 것」 첫 줄과 같음). 시험 테넌트 정의(`ssf_leave_request`)의 첫 단계 그림 이름이 「휴가 신청서 작성(after)」로 표시되는데, 다른 시험이 남긴 정의 데이터이므로 확인만 하고 수정하지 않았다.
- 제작 파일 삭제 · 2026-12-19 09:50 · 지운 곳 32곳 · 약 88MB — `pgpt-pro/demo/product/dark-readonly-form-contrast-demo-ko/` 폴더 전체(녹화 rec/ · 편집 ed/ · frames/ · 나레이션 · out/ · record.mjs · sections.json · cut.json · upload.json), `pgpt-pro/demo/explain/` 의 `diagrams/dark-readonly-form-contrast-ko-*.html` 8 · `extra/dark-readonly-form-contrast-ko-*.png` 12 · `narration/dark-readonly-form-contrast-ko/` · `preview/dark-readonly-form-contrast-ko/` · `out/00-dark-readonly-form-contrast-ko.*` 4 · `out/segments/dark-readonly-form-contrast-ko/` · `scripts/dark-readonly-form-contrast-ko.json`, 녹화 · 업로드용 scratch 2곳과 프레임 확인용 임시 폴더 1곳. 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고, 링크를 push(3cd82b9f)한 뒤 지웠다. git 이 추적하는 시험 사진 · 장면 사진은 남겼다.

## PR

- https://github.com/uengine-oss/process-gpt-vue3/pull/270 (2026-12-19 · 초안 아님 · base main)

## 영상 요청

- 영상 · 2026-12-19 01:25 · 못 만듦 · 실제 화면 데모에 로그인이 필요한데 시험 테넌트 oqtfix 시험관리자 계정 파일 경로를 받지 못함(로컬 DB 계정 직접 생성은 권한 검사기가 막음) — 계정을 받으면 실제 화면 시험과 영상 두 편을 이어서 만든다
- 검증 · 2026-12-19 08:29 · 단계 A+B · 통과 (verify.md)
- 영상 · 2026-12-19 08:38 · 만드는 중 · 에이전트가 녹화
- 영상 · 2026-12-19 09:30 · 만드는 중 · 에이전트가 녹화

## 검수 요청

- 검수 요청 · 2026-12-19 09:50
