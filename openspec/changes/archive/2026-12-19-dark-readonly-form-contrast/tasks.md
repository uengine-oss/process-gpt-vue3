## 1. 재현 · 원인

- [x] 1.1 고치기 전 코드(origin/main 0bbd4340)를 `vite build` → `vite preview`(:5321)로 띄워, 밤 테마 실제 빌드의 CSS 로 비활성 폼 칸을 잼 — 바탕 rgb(234, 234, 234) · 글자 rgb(250, 249, 245) · 대비 1.14. 사진 `before-fix/`
- [x] 1.2 원인 — `globalStyle.css` `.dynamic-form .v-field--disabled` 가 바탕을 `#eaeaea !important` 로 고정. 끝난 할 일은 `FormWorkItem.disableFormHTML` 로 칸이 비활성

## 2. 고치기

- [x] 2.1 `globalStyle.css` — 바탕 변수 `--pg-form-readonly-bg`(밝은 테마 `#eaeaea` 그대로 · 밤 테마 `--cds-bg-neutral-hover`), 비활성 칸 규칙이 변수를 씀
- [x] 2.2 밤 테마에서만 비활성 입력 `-webkit-text-fill-color: currentColor`(브라우저 기본 흐림 막기)

## 3. 시험 · 증거

- [x] 3.1 Playwright `playwright/e2e/forms/dark-readonly-form-contrast.spec.ts` — 실제 빌드의 CSS(로그인 화면의 실제 입력 칸을 복사해 `.dynamic-form` 비활성 칸으로): 밤 테마 대비 4.5 이상 · 밝은 테마 바탕 그대로 · 휴대폰 390 밤 테마. 고치기 전 빌드(비교) · 고친 빌드
- [x] 3.2 화면 사진 `openspec/specs/form-readonly-theme/e2e/results/dark-readonly-form-contrast/{before-fix,after-fix}/`
- [x] 3.3 실제 화면 — 시험이 값이 든 끝난 할 일을 넣고 `/todolist/<id>` 를 밤 · 밝은 테마로 열어 잼(고치기 전 1.14 → 고친 뒤 11.63, 밝은 테마 그대로), 끝나면 지움
- [x] 3.4 단위 시험은 두지 않음 — CSS 한 규칙이라 화면 시험이 계산된 색으로 잰다
- [x] 3.5 스펙 델타 · design.md · record.md, spec-check
