# 설계 — 밤 테마에서 프로세스 정의 편집기 도구 막대 색 (dark-editor-toolbar)

구현을 마친 뒤 실제 코드에 맞춰 쓴 설계다(곧바로 구현하는 change).

## 원인

정의 편집기의 도구 막대 세 곳의 바탕이 흰색 반투명 글자값으로 박혀 있었다.

| 막대 | 자리 | 예전 값 |
|---|---|---|
| 편집 모드 팔레트(왼쪽 위 아이콘 줄) | `src/assets/css/globalStyle.css` `.vue-bpmn-diagram-container .djs-palette` | `rgba(255, 255, 255, 0.7)` |
| 편집 모드 글자 크기 · 색 규칙 막대(오른쪽 위) | `src/components/BpmnUengine.vue` `.font-size-controls` | `rgba(255, 255, 255, 0.7)` |
| 읽기 모드 확대 · 축소 막대(오른쪽 위) | `src/components/BpmnUengineViewer.vue` `.desktop-style` · `.mobile-style`(전역 스타일 — 편집기 `BpmnUengine` 도 같은 클래스를 씀) | `rgba(255, 255, 255, 0.6)` |

밤 테마의 어두운 화면 위에서 이 값은 밝은 회색(보이는 색 rgb(165~188))으로 남았다. 막대 안 아이콘은 이미 테마 글자색(`--cds-text-secondary`, 밤 테마에서 밝은 색)을 쓰고 있어
글자 크기 막대 대비 1.04, 확대 막대 1.35 로 거의 보이지 않았다. 팔레트 아이콘은 diagram-js 기본 짙은 회색(`--palette-entry-color`)이라 밝은 회색 바탕 위에서는 보였지만,
바탕만 어둡게 바꾸면 반대로 안 보인다 — 아이콘 색도 함께 테마를 따라야 한다.

## 결정

| 결정 | 내용 |
|---|---|
| 막대 바탕은 테마 변수 하나로 | `globalStyle.css` 에 `--pg-bpmn-bar-bg`(0.7) · `--pg-bpmn-bar-bg-soft`(0.6)를 두고 세 막대가 이것을 쓴다. 밝은 테마(`:root`)는 예전 글자값 그대로, 밤 테마(`:root[data-mode='dark']`)는 `color-mix(in srgb, var(--cds-surface-1) 92% / 88%, transparent)`. |
| 팔레트 아이콘 · 구분선 · 테두리 | diagram-js 가 `.djs-parent` 에 정의한 팔레트 색 변수를 밤 테마에서만 덮는다 — `--palette-entry-color: var(--cds-text-secondary)`, `--palette-separator-color: var(--cds-border-strong)`, `--palette-border-color: var(--cds-border)`, `--palette-background-color: var(--cds-surface-1)`, `--palette-toggle-hover-background-color: var(--cds-bg-neutral-hover)`. 특이도는 `:root[data-mode='dark'] .djs-parent`(0,3,0)로 diagram-js 기본(0,1,0)보다 높다. 마우스를 올렸을 때 색(기존 `--v-theme-primary` 규칙)은 그대로. |
| 밝은 테마 | 바꾸지 않는다 — 변수의 밝은 값이 예전 글자값과 같아 계산된 색 문자열까지 같다(화면 시험이 `rgba(255, 255, 255, 0.7)` · `0.6` 그대로인지 본다). diagram-js 팔레트 변수도 밝은 테마에서는 덮지 않는다. |
| 표면 토큰 | 밤 테마 캔버스 바탕(`--cds-surface-2` #1f1e1d)보다 한 단 올라온 `--cds-surface-1`(#30302e)을 쓴다 — 막대가 캔버스와 구분되면서도 어둡다. |

## 고르지 않은 안

- **밝은 테마까지 토큰(`--cds-surface-2` 흰색)을 `color-mix` 로 칠하기** — 보기에는 같지만 계산된 색이 `color(srgb …)` 꼴로 바뀌어 다른 화면 · 시험이 기대하는 `rgba(…)` 와 어긋날 수 있다. 「밝은 테마는 그대로」를 글자 그대로 지키려고 밝은 값은 예전 글자값으로 둔다.
- **막대마다 `[data-mode='dark'] .xxx { background: … }` 를 따로 쓰기** — 같은 값이 세 파일에 흩어진다. 변수 하나로 모았다.
- **Vuetify 테마 클래스(`.v-theme--dark`)로 고르기** — 이 앱의 밤 테마 기준은 `src/ds/appearance.ts` 가 `<html>` 에 붙이는 `data-mode` 다(토큰 `tokens.css` 도 같은 기준).

## 재사용한 것

- 디자인 토큰 `src/ds/styles/tokens.css` 의 `--cds-surface-1` · `--cds-text-secondary` · `--cds-border(-strong)` · `--cds-bg-neutral-hover`(밤 테마 값이 이미 있음).
- `color-mix` 는 `src/ds/components/PgButton.vue` · `src/ds/vuetify-bridge/overrides.css` 와 같은 방식.
- diagram-js 의 팔레트 색 변수(`--palette-*`) — 규칙을 새로 쓰지 않고 변수만 덮는다.

## 여러 사용자 · 여러 대

스타일만 바뀐다. 서버 · DB · 공유 상태 · 설정 값 없음. 배포 변화 없음(프런트 정적 파일만).

## 그림

```mermaid
classDiagram
    class tokens_css {
        :root[data-mode=dark]
        --cds-surface-1
        --cds-text-secondary
        --cds-border-strong
    }
    class globalStyle_css {
        --pg-bpmn-bar-bg
        --pg-bpmn-bar-bg-soft
        :root[data-mode=dark] .djs-parent 팔레트 변수
        .djs-palette 바탕
    }
    class BpmnUengine_vue {
        .font-size-controls 바탕
    }
    class BpmnUengineViewer_vue {
        .desktop-style / .mobile-style 바탕
    }
    globalStyle_css --> tokens_css : 밤 테마 값
    BpmnUengine_vue --> globalStyle_css : var(--pg-bpmn-bar-bg)
    BpmnUengineViewer_vue --> globalStyle_css : var(--pg-bpmn-bar-bg-soft)
```

```mermaid
sequenceDiagram
    participant U as 사용자
    participant A as appearance.ts
    participant H as html[data-mode]
    participant C as CSS 변수
    participant E as 정의 편집기 막대
    U->>A: 화면 설정 「밤」
    A->>H: data-mode="dark"
    H->>C: --pg-bpmn-bar-bg = surface-1 92% · --palette-entry-color = text-secondary
    C->>E: 팔레트 · 글자 크기 막대 · 확대 막대가 어두운 바탕 · 밝은 아이콘
    U->>A: 화면 설정 「밝게」
    A->>H: data-mode="light"
    H->>C: 예전 값(흰색 반투명 · diagram-js 기본 아이콘 색)
```

## Risks

- `.desktop-style` · `.mobile-style` 은 `BpmnUengineViewer` 의 전역 스타일이다. 그림 보기는 정의 편집기 말고도 인스턴스 진행 · 할 일 · 버전 비교 · 프로세스 검토 등 약 20개 화면(26개 파일)이 쓴다 — 그 화면들의 확대 막대도 밤 테마에서 함께 어두워진다(의도한 방향, 밝은 테마는 그대로). 스펙 요구에 이 범위를 적었다.
- `color-mix` 를 모르는 오래된 브라우저 — `@supports not (color: color-mix(…))` 에서 밤 테마 막대 바탕을 불투명 `--cds-surface-1` 로 대신한다(투명해지지 않게).
- 테마를 바꾸는 화면(계정 설정 「테마 설정」)과 편집기는 다른 화면이라, 열린 편집기에서 테마가 바뀌는 경우는 시험하지 않았다. CSS 변수라 바뀌면 곧바로 따라간다(데모는 테마를 바꾼 뒤 정의를 연다).
- 화면 시험은 시험 전용 정의의 편집 잠금을 열기 전에 지운다 — 남이 편집 중인 정의에는 돌리지 않는다(시험 파일 머리말에 적음).
