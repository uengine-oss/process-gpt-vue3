# 설계 — 밤 테마에서 읽기 전용 폼 칸 값이 보이게 (dark-readonly-form-contrast)

구현 뒤에 실제 코드에 맞춰 쓴 설계다(갈래 A).

## 원인

- 끝난 할 일의 폼은 `FormWorkItem.vue` 가 폼 HTML 의 칸을 `disabled="true"` 로 바꿔 그린다(`disableFormHTML`). 칸 컴포넌트(`TextField.vue` 등)는 이를 Vuetify `:disabled` 로 넘겨, 칸이 `v-field--disabled` 가 된다.
- `src/assets/css/globalStyle.css` 의 `.dynamic-form .v-field--disabled` 가 비활성 칸 바탕을 **`#eaeaea !important` 로 박아** 두었다. 테마 토큰을 거치지 않는다.
- 밤 테마는 토큰 레이어(`data-mode="dark"`)와 Vuetify 테마(`DARK_BLUE_THEME`)를 함께 바꾼다(`src/ds/appearance.ts`). 그래서 칸 글자는 밤 테마 글자색 `--cds-text-primary`(#faf9f5)가 되는데, 바탕만 밝은 회색으로 남아 **밝은 바탕 위 밝은 글자**가 된다.
- 고치기 전 빌드(origin/main 0bbd4340)에서 잰 값: 바탕 rgb(234, 234, 234) · 글자 rgb(250, 249, 245) · 대비 **1.14**.

## 결정

- **바탕을 변수 하나로 바꾼다.** `--pg-form-readonly-bg` — `:root` 는 예전 `#eaeaea`, `:root[data-mode='dark']` 는 `var(--cds-bg-neutral-hover)`. 비활성 칸 규칙은 그 변수를 쓴다(`!important` 는 그대로 — Vuetify 칸 바탕보다 앞서야 하는 것은 예전과 같다).
  - `--cds-bg-neutral-hover` 는 밤 테마에서 밝은 색 12% 반투명이다. 어느 어두운 면 위에 놓여도 한 단계 밝은 면이 되고(밝은 테마에서 흰 면 위 #eaeaea 와 같은 역할), 밝은 글자와 대비가 크다. 카드 바탕 위에서 잰 값: 보이는 바탕 rgb(54, 53, 51) · 대비 **11.63**.
- **테마가 정해지기 전에도 맞춘다.** 토큰(`tokens.css`)은 `data-mode` 가 아직 없을 때 OS 가 어두우면(`prefers-color-scheme: dark` · `:root:not([data-mode="light"])`) 밤 테마 값을 쓴다. 바탕 변수도 같은 조건의 media 블록에 넣어, 첫 렌더에서 밝은 바탕 위 밝은 글자가 잠깐이라도 생기지 않게 했다(독립 검토 지적). 보통은 `applyAppearance` 가 부팅 때 `data-mode` 를 늘 단다.
- **글자색은 바꾸지 않는다.** 이미 테마 글자색(밤 테마 `--cds-text-primary`)이다. 다만 밤 테마에서는 비활성 입력의 `-webkit-text-fill-color` 를 `currentColor` 로 둔다 — Safari 처럼 비활성 입력 글자를 흐리게 덧칠하는 브라우저 기본값이 있어도 테마 글자색이 그려지게.
- **밝은 테마(라이트 · 스카이)는 한 글자도 바뀌지 않는다.** 변수의 밝은 값이 예전 글자값 그대로이고, 글자 칠하기 규칙은 밤 테마에만 건다. 라이트 · 스카이는 같은 `data-mode="light"` 라 같은 값이다(화면 시험이 둘 다 잰다).
- 「글자」는 칸에 들어 있는 **값 글자**를 말한다. 칸 이름표(라벨)도 칸 안에 같은 토큰 글자색(`TextField.vue` 의 label 슬롯 `--cds-text-primary`)으로 그려져 값과 같은 대비를 받는다 — 실제 화면 시험은 이름표도 함께 잰다.
- 범위는 `.dynamic-form` 안의 비활성 칸뿐이다. 읽기 전용(`readonly`)만 켠 칸은 Vuetify 가 바탕을 따로 칠하지 않아 테마를 이미 따른다. 속성 패널(`_PropertyPanel.scss`) · 보기 모드 패널(`BpmnPropertyPanel.vue`) · 프로세스 체계 속성(`ProcessHierarchyProperties.vue`)의 비활성 칸은 이미 토큰을 써서 건드리지 않는다.

## 고르지 않은 안

| 안 | 고르지 않은 까닭 |
|---|---|
| `#eaeaea` 를 밝은 테마 토큰(`--cds-bg-neutral` 등)으로도 바꾼다 | 밝은 테마의 모습이 바뀐다(요청: 밝은 테마는 그대로) |
| 밤 테마 바탕을 불투명 면 토큰(`--cds-surface-1`)으로 | 폼이 같은 면 위에 놓이면 칸이 바탕과 구분되지 않는다. 반투명 한 단계 밝은 면은 어느 면 위에서도 칸 모양이 보인다 |
| 비활성 칸의 바탕 규칙을 지운다(Vuetify 기본) | 밝은 테마의 모습이 바뀌고, Vuetify 기본 비활성은 칸 전체를 흐리게(opacity 0.38) 해 값이 다시 안 읽힌다 |
| 칸 컴포넌트마다(`TextField.vue` · `SelectField.vue` …) 밤 테마 색을 넣는다 | 같은 규칙이 여러 곳에 생긴다. 원인은 전역 규칙 하나다 |

## 재사용한 것

- 디자인 토큰 `src/ds/styles/tokens.css` 의 `--cds-bg-neutral-hover` · `--cds-text-primary`, 밤 테마 표시 `data-mode`(`src/ds/appearance.ts`).
- 막대 바탕을 변수로 두고 `:root[data-mode='dark']` 에서만 바꾸는 방식 — 열린 PR #267(dark-editor-toolbar)의 `--pg-bpmn-bar-bg` 와 같은 꼴.
- 대비 재는 방법(보이는 바탕 = 칸 배경을 가장 가까운 불투명 조상 위에 겹친 색, WCAG 대비) — PR #267 의 화면 시험과 같다.

## 여러 사용자 · 여러 대

화면 색만 바뀐다. 저장되는 폼 값 · 폼 HTML · 서버 · DB 는 그대로다. 배포 변화는 없다(프런트 정적 파일).

## 그림

```mermaid
flowchart LR
    W[끝난 할 일 · FormWorkItem] -->|disableFormHTML: disabled=true| F[칸 컴포넌트 TextField 등]
    F -->|Vuetify :disabled| V[.v-field--disabled]
    V --> R{globalStyle.css<br/>.dynamic-form .v-field--disabled}
    R -->|예전: #eaeaea 고정| X[밤 테마: 밝은 바탕 · 밝은 글자 · 대비 1.14]
    R -->|고침: var(--pg-form-readonly-bg)| T{data-mode}
    T -->|light| L[#eaeaea 그대로]
    T -->|dark| D[--cds-bg-neutral-hover · 대비 11.63]
```

```mermaid
classDiagram
    class tokens_css {
        --cds-bg-neutral-hover
        --cds-text-primary
    }
    class globalStyle_css {
        :root --pg-form-readonly-bg = #eaeaea
        :root[data-mode=dark] --pg-form-readonly-bg = --cds-bg-neutral-hover
        .dynamic-form .v-field--disabled 바탕
        밤 테마 비활성 입력 text-fill = currentColor
    }
    class appearance_ts {
        applyAppearance() data-mode · Vuetify 테마
    }
    globalStyle_css ..> tokens_css
    appearance_ts ..> globalStyle_css : data-mode 로 고름
```

## Risks

- 폼이 밝은 면(밤 테마인데 밝게 칠한 카드) 위에 놓이면 반투명 바탕이 밝아질 수 있다. 지금 폼을 담는 카드는 테마 면 토큰을 쓴다.
- 시험이 끝난 할 일을 넣을 때 트리거가 남기는 상태 이력(`todolist_status_history`)은 추가만 되는 감사 기록이라 앱 권한으로 지울 수 없다 — 시험이 남은 줄을 알리고 로컬 DB 에서 따로 지운다(record.md).
