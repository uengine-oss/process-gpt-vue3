# 설계 — 밤 테마에서 프로세스 정의 편집기 도구 막대 · 연결선 색 (dark-editor-toolbar)

구현을 마친 뒤 실제 코드에 맞춰 쓴 설계다(곧바로 구현하는 change). 12-18 사용자 피드백(「Bpmn edge (transition) 색이 검정이라 밤테마에서 안보이는 문제도 보이네」)으로
연결선 · 화살촉 · 선 이름표를 더했다(아래 「재작업 — 연결선」).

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

## 재작업 — 연결선(12-18)

### 원인
`CustomBpmnRenderer.drawConnection` 이 시퀀스 플로를 늘 `stroke="black"` 과 검정 화살촉(`createCustomMarker(…, 'black')`)으로 그렸다. SVG 속성에 박힌 검정이라
밤 테마 캔버스 · 레인 채움(`--cds-surface-2` #1f1e1d — 화면 시험이 잰 rgb(31,30,29)) 위에서 대비가 1.26 으로 거의 보이지 않았다. 선 이름표는 이미 테마 글자색(`.djs-label text { fill: var(--cds-text-primary) }`)이라 보였다.

### 결정
| 결정 | 내용 |
|---|---|
| 색은 렌더러 토큰으로 | `dsPalette` 에 토큰 `flow`(기본 `#000000`)를 더하고 `drawConnection` 이 `dsColor('flow')` 로 선 · 줄 건너뛰기 경로 · 화살촉을 그린다. 밤 테마에서만 `globalStyle.css` 의 `--bpmn-flow: var(--cds-text-secondary)` 가 있어 `dsPalette` 의 `--bpmn-<토큰>` 덮어쓰기 규칙으로 밝은 글자색(#c2c0b6)이 된다. 밝은 테마 · 스카이는 이 변수가 없어 검정 그대로. |
| 테마 전환 | 이미 있는 길 — `appearance.ts` 가 `resetDsPaletteCache()` 뒤 `pg:appearance-changed` 를 쏘고, 편집기(`BpmnUengine.repaintForAppearance`)가 모든 요소를 다시 그린다. 연결선도 이때 새 색으로 그려진다. 그림 보기(`BpmnUengineViewer`)는 이 신호를 받지 않아 다시 열 때 새 색을 따른다 — 테마는 계정 설정의 「테마 설정」(다른 화면)에서만 바꾸므로 그림 보기가 열린 채 바뀌는 일이 드물고, 도형 색도 예전부터 같은 동작이라 이 change 에서 늘리지 않았다(위임 판단). |
| 저장 데이터 | 렌더러가 그릴 때만 색을 정한다. BPMN XML · DI 에 색 속성을 쓰지 않는다(화면 시험이 밤 테마에서 저장한 XML 의 연결선 DI 에 색 속성이 0개임을 본다). |
| 사용자가 지정한 선 색 | **예전처럼 그리지 않는다.** 이 렌더러는 지금도 시퀀스 플로에 늘 검정을 넘겨(bpmn-js `getStrokeColor` 의 덮어쓰기 인자) DI 의 `color:border-color` · `bioc:stroke` 를 보여 주지 않았고, 앱에는 선 색을 고르는 화면도 없다(색 규칙은 태스크 대상). 다른 도구에서 가져온 정의에 선 색이 있어도 저장된 값은 그대로 남고(XML 왕복 보존), 화면은 테마 색으로 그린다. 지정 색을 살리면 밝은 테마의 그림이 바뀌고(「밝은 테마는 그대로」 위반), 사용자가 고른 어두운 색은 밤 테마에서 다시 안 보인다. |
| 상태 · 비교 색이 앞선다 | 인스턴스 그림의 완료 · 건너뜀 · 실행 중 · 오류 · 경고, 버전 비교의 추가 · 삭제 · 변경 색은 `globalStyle.css` 의 `!important` 규칙이라 렌더러 속성보다 앞선다(바뀌지 않음). |
| 범위 | 시퀀스 플로만. 메시지 플로 · 연관선(데이터 연결)은 이 렌더러가 그리지 않고 bpmn-js 기본 색(검정)으로 남는다 — 이 앱의 대화 생성 정의에는 없다. |

## 고르지 않은 안

- **밝은 테마까지 토큰(`--cds-surface-2` 흰색)을 `color-mix` 로 칠하기** — 보기에는 같지만 계산된 색이 `color(srgb …)` 꼴로 바뀌어 다른 화면 · 시험이 기대하는 `rgba(…)` 와 어긋날 수 있다. 「밝은 테마는 그대로」를 글자 그대로 지키려고 밝은 값은 예전 글자값으로 둔다.
- **막대마다 `[data-mode='dark'] .xxx { background: … }` 를 따로 쓰기** — 같은 값이 세 파일에 흩어진다. 변수 하나로 모았다.
- **Vuetify 테마 클래스(`.v-theme--dark`)로 고르기** — 이 앱의 밤 테마 기준은 `src/ds/appearance.ts` 가 `<html>` 에 붙이는 `data-mode` 다(토큰 `tokens.css` 도 같은 기준).

## 재사용한 것

- 캔버스 색 토큰 해석기 `src/components/customBpmn/dsPalette.js`(`dsColor` · `--bpmn-<토큰>` 덮어쓰기 · 테마 전환 때 캐시 비움)와 편집기의 테마 전환 다시 그리기(`repaintForAppearance`) — 연결선 색도 같은 길을 탄다.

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
    class dsPalette_js {
        flow 토큰(기본 #000000)
        --bpmn-flow 덮어쓰기
    }
    class CustomBpmnRenderer_js {
        drawConnection: dsColor('flow') 선 · 화살촉
    }
    CustomBpmnRenderer_js --> dsPalette_js : 그릴 때 색
    dsPalette_js --> globalStyle_css : 밤 테마 --bpmn-flow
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
    H->>C: --pg-bpmn-bar-bg = surface-1 92% · --palette-entry-color = text-secondary · --bpmn-flow = text-secondary
    C->>E: 팔레트 · 글자 크기 막대 · 확대 막대가 어두운 바탕 · 밝은 아이콘
    A->>E: pg:appearance-changed → repaintForAppearance(모든 요소 다시 그림)
    E->>E: 연결선 · 화살촉을 dsColor('flow') 로(밤 테마 밝은 글자색)
    U->>A: 화면 설정 「밝게」
    A->>H: data-mode="light"
    H->>C: 예전 값(흰색 반투명 · diagram-js 기본 아이콘 색)
```

## Risks

- `.desktop-style` · `.mobile-style` 은 `BpmnUengineViewer` 의 전역 스타일이다. 그림 보기는 정의 편집기 말고도 인스턴스 진행 · 할 일 · 버전 비교 · 프로세스 검토 등 약 20개 화면(26개 파일)이 쓴다 — 그 화면들의 확대 막대도 밤 테마에서 함께 어두워진다(의도한 방향, 밝은 테마는 그대로). 스펙 요구에 이 범위를 적었다.
- `color-mix` 를 모르는 오래된 브라우저 — `@supports not (color: color-mix(…))` 에서 밤 테마 막대 바탕을 불투명 `--cds-surface-1` 로 대신한다(투명해지지 않게).
- 테마를 바꾸는 화면(계정 설정 「테마 설정」)과 편집기는 다른 화면이라, 열린 편집기에서 테마가 바뀌는 경우는 시험하지 않았다. 막대는 CSS 변수라 바뀌면 곧바로 따라가고, 연결선은 편집기의 다시 그리기(`repaintForAppearance`)를 탄다(데모는 테마를 바꾼 뒤 정의를 연다).
- 화살촉 marker id 는 예전처럼 `custom-arrow` 하나다(연결선마다 같은 id 의 marker 를 붙이고, `url(#custom-arrow)` 는 문서에서 먼저 나온 것을 쓴다). 한 화면에 편집기와 그림 보기가 함께 열린 채 테마가 바뀌면 옛 색 화살촉이 남을 수 있다 — 테마는 계정 설정(다른 화면)에서만 바꾸고, 다시 열면 모두 새 색이라 지금은 그대로 두었다. 생기면 id 에 색을 붙인다(`custom-arrow-<hex>`).
- 실행 상태 · 버전 비교 색이 연결선 테마 색보다 앞서는 것은 기존 `!important` 규칙을 그대로 둔 것이라 따로 화면 시험을 두지 않았다 — 인스턴스 그림 시험 데이터가 이 change 범위 밖이다.
- 화면 시험은 시험 전용 정의의 편집 잠금을 열기 전에 지운다 — 남이 편집 중인 정의에는 돌리지 않는다(시험 파일 머리말에 적음).
