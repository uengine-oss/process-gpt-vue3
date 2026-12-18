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
  - 건너뛴 것: 「실제 화면 — 끝난 할 일의 폼 칸이 밤 테마에서 읽힌다」(`E2E_USER` · `E2E_PASS` · `E2E_TODO_ID`) — 시험 계정을 이 회차에서 쓰지 못했다(「물을 것」).
  - 실행: `E2E_FORMS=1 E2E_PHONE_VIEWPORT=390x844 BASE_URL=http://127.0.0.1:5322 npx playwright test playwright/e2e/forms/dark-readonly-form-contrast.spec.ts`
- 단위: CSS 한 규칙이라 새 단위 시험은 두지 않았다.
- 화면 사진(`openspec/specs/form-readonly-theme/e2e/results/dark-readonly-form-contrast/`, 모두 직접 열어 봄 — 잰 값 상자 포함):
  - `before-fix/css-01-dark-login-field.png`(밝은 회색 칸에 밝은 글자, 대비 1.14) · `css-02-light-login-field.png` · `css-03-phone-dark-login-field.png`
  - `after-fix/css-01-dark-login-field.png`(어두운 칸에 밝은 글자, 대비 11.63) · `css-02-light-login-field.png`(예전 그대로) · `css-03-phone-dark-login-field.png`(390 · 밤 테마) · `css-04-sky-login-field.png`(스카이 — 예전 그대로)

## 확인할 것

- 이 사진들은 실제 빌드의 CSS 를 로그인 화면의 실제 입력 칸으로 잰 것이다. 끝난 할 일 화면 그 자체는 아직 찍지 못했다 — 실제 화면 시험과 데모 영상은 시험 계정을 받은 뒤에 한다.
- 범위는 `.dynamic-form` 안의 비활성 칸뿐이다. 속성 패널 · 보기 모드 패널 · 프로세스 체계 속성의 비활성 칸은 이미 토큰을 써서 건드리지 않았다.
- 열린 PR #267(dark-editor-toolbar)도 `globalStyle.css` 를 바꾸지만 다른 자리(정의 편집기 도구 막대, 500 줄 근처)다. 이 change 는 265 줄 근처의 한 규칙만 바꾼다.
- 배포 변화 없음(프런트 정적 파일만).

- 열린 가지와 합쳐 보기(`git merge-tree`, 2026-12-19): `feat/dark-editor-toolbar`(#267) · `feat/bpmn-back-edge-layout`(#266) 와 각각 합쳐도 **충돌 없음**.

## 물을 것

- 실제 화면(끝난 할 일의 폼)을 시험 · 녹화하려면 시험 테넌트 oqtfix 의 시험관리자 계정 파일 경로와, 값이 들어 있는 폼으로 끝난 할 일 하나가 필요하다. 이 회차에서는 계정 파일을 찾지 못했고, 로컬 DB 에 시험 계정을 직접 만드는 것은 권한 검사기가 막았다.
- 검증 · 2026-12-19 01:08 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-19 01:14 · 단계 A+B · 통과 (verify.md)
