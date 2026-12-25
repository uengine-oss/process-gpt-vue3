# form-readonly-theme Specification

## Purpose
TBD - created by archiving change dark-readonly-form-contrast. Update Purpose after archive.
## Requirements
### Requirement: 읽기 전용(비활성) 폼 칸은 테마를 따라 값이 읽힌다

폼(`DynamicForm` 을 품은 `.dynamic-form`) 안의 비활성 칸(`v-field--disabled` — 끝난 할 일의 폼, 값을 고칠 수 없게 잠근 칸)은 바탕색을 테마 토큰으로 정해야 한다(MUST). 밤 테마(`data-mode="dark"`)에서는 비활성 칸의 값 글자(입력된 값 — 테마 글자색)와 보이는 바탕(칸 배경을 가장 가까운 불투명 조상 배경 위에 겹친 색)의 대비가 WCAG 본문 기준 4.5:1 이상이어야 한다(MUST). 밝은 테마(`data-mode="light"`, 라이트 · 스카이)의 비활성 칸 바탕은 예전과 같은 `#eaeaea`(rgb(234, 234, 234))여야 한다(MUST). 테마가 정해지기 전(`data-mode` 없음)에 OS 가 어두우면 토큰과 같은 조건으로 밤 테마 바탕을 쓴다(SHOULD).

#### Scenario: 밤 테마에서 비활성 칸의 값이 읽힌다

- **GIVEN** 밤 테마(`pg-appearance = dark`)로 연 앱
- **WHEN** 폼 안의 칸이 비활성으로 그려진다(값: 「2026-12-19 · 가나정밀 구매 요청 · 1,250,000원」)
- **THEN** 칸 바탕은 `#eaeaea` 가 아니어야 한다(MUST NOT)
- **AND** 칸 글자와 보이는 바탕의 대비는 4.5 이상이어야 한다(MUST) — 고치기 전에는 바탕 rgb(234, 234, 234) · 글자 rgb(250, 249, 245) · 대비 1.14 였다

#### Scenario: 밝은 테마의 비활성 칸은 예전 그대로다

- **GIVEN** 밝은 테마(`pg-appearance = light` 또는 `sky` — 둘 다 `data-mode="light"`)로 연 앱
- **WHEN** 폼 안의 칸이 비활성으로 그려진다
- **THEN** 칸 바탕은 rgb(234, 234, 234) 이어야 하고(MUST) 글자 대비는 4.5 이상이어야 한다(MUST)

#### Scenario: 휴대폰 폭에서도 밤 테마 비활성 칸이 읽힌다

- **GIVEN** 휴대폰 폭(390 × 844) · 밤 테마로 연 앱
- **WHEN** 폼 안의 칸이 비활성으로 그려진다
- **THEN** 칸 글자와 보이는 바탕의 대비는 4.5 이상이어야 한다(MUST)

#### Scenario: 끝난 할 일의 폼을 밤 테마로 연다

- **GIVEN** 값이 들어 있는 폼으로 끝난 할 일과, 그 할 일을 볼 수 있는 사용자
- **WHEN** 밤 테마에서 `/todolist/<할 일 id>` 를 연다
- **THEN** 폼의 비활성 칸마다 글자 대비가 4.5 이상이어야 한다(MUST)
- **AND** 같은 화면을 밝은 테마로 열면 비활성 칸 바탕은 rgb(234, 234, 234) 이어야 한다(MUST)

