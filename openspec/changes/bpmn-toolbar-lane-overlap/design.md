# 설계 — BPMN 편집기 도구 막대가 레인 이름을 가리지 않게 (bpmn-toolbar-lane-overlap)

구현 뒤에 실제 코드에 맞춰 쓴 설계다(갈래 A).

## 원인

- 정의 편집기 캔버스 위에는 도구가 떠 있다 — 편집 모드 팔레트(왼쪽 위, 좁은 폭에서 여러 줄) · 글자 크기 막대(오른쪽 위), 읽기 모드 확대 막대(오른쪽 위) · 「읽기 모드입니다」 안내(왼쪽 위, `ProcessDefinition.vue`), 최소 지도(왼쪽 아래, 기본 열림 · 약 334 × 200px).
- 화면 맞춤 세 곳이 모두 **캔버스 전체**를 기준으로 도면을 가운데 놓았다.
  - `fitDiagramToViewport`(읽기 모드 — 바로 · 두 프레임 뒤 · 120ms · 350ms 에 다시, 여백 24 · 최대 1.5배)
  - 정의를 연 뒤의 `safeZoom`(50ms 뒤, 여백 50 · 최대 1배)
  - `resetZoom`(불러오기 끝 · 확대 막대 「맞춤」 · Ctrl+0 · 방향 바꾸기 뒤 — diagram-js `fit-viewport`)
- 풀 · 레인 이름은 도면 **왼쪽 끝 띠**에 세로로 길게 그려진다. 도면이 캔버스 높이를 거의 다 쓰면 왼쪽 위 도구 · 왼쪽 아래 최소 지도가 그 띠 위에 그대로 얹혔다.
- 덧붙은 결함: `safeZoom` 이 풀 상자를 `canvas.getAbsoluteBBox` 로 잡았다. 이 값은 **지금 확대율이 곱해진 화면 좌표**라, 앞의 `resetZoom` 이 먼저 줄여 두면 상자가 작게 잡혀 1배율로 크게 맞춰졌다(도면이 캔버스를 넘쳐 아래 레인이 최소 지도 밑으로 밀림).
- 고치기 전 빌드(origin/main 0bbd4340)의 편집기 시험 페이지(같은 `BpmnUengine`)에서 잰 것: 1024 폭에서 예시 정의 「구매 요청」의 「소프트웨어」 · 「하드웨어」(편집 모드) · 「소프트웨어」 · 「기타」(읽기 모드) 레인 이름이 최소 지도 밑에 깔렸다.

## 결정

- **도구가 차지하는 위 · 아래 띠를 잰 뒤 그 띠를 뺀 자리에 맞춘다.** `src/components/customBpmn/canvasOverlayFit.js`
  - `overlayInsets(캔버스 상자, 도구 상자들)` — 캔버스 위쪽 절반에서 시작하는 도구는 위 띠, 아래쪽 절반에서 끝나는 도구는 아래 띠. 도구와 도면 사이 8px. 두 띠가 캔버스 높이의 60% 를 넘으면 아래 띠부터 줄인다(낮은 창에서 도면이 사라지지 않게).
  - `fitViewboxWithin(도면 상자, 캔버스 크기, 띠, {padding, maxZoom, minZoom})` — 띠를 뺀 높이와 캔버스 폭으로 배율을 정하고, 도면 가운데를 그 자리 가운데에 놓는다. **띠가 0 이면 예전 식과 같은 결과**다(단위 시험이 견준다).
  - `findOverlayRects(root, selectors)` — 숨은 것 · 크기 없는 것을 뺀 도구 상자(화면 좌표).
- **좌우 띠는 비우지 않는다.** 레인 이름 띠는 도면 왼쪽 끝에서 위아래로 이어지므로, 위아래 띠를 비우면 어느 레인 이름도 도구에 깔리지 않는다. 최소 지도 폭(330px 남짓)만큼 왼쪽을 비우면 1024 폭에서 도면이 너무 작아진다.
- **도구 목록:** 편집기 안의 `.djs-palette` · `.djs-minimap` · `.font-size-controls` · `.desktop-position` · `.mobile-position`, 그리고 부모 화면이 캔버스 위에 띄운 것은 **`data-canvas-overlay` 표시**로 찾는다(`ProcessDefinition.vue` 「읽기 모드입니다」 안내에 달았다). 클래스 이름으로 부모 화면의 구조를 짐작하지 않는다.
- **세 맞춤 모두 같은 규칙을 쓴다.**
  - `fitDiagramToViewport` — 띠를 넣은 `fitViewboxWithin` 으로(여백 · 배율 그대로).
  - `safeZoom` — 같은 식으로, 그리고 풀 상자를 **도면 좌표**로 잡는다 — 이미 있는 `getDiagramContentBounds()` 를 부른다(풀이 없을 때의 길은 예전 그대로). 띠가 0 이어도 `safeZoom` 의 결과는 예전과 다를 수 있다 — 화면 좌표 결함을 고친 뜻한 변화다.
  - `resetZoom` — `fit-viewport` 뒤 띠가 있으면 같은 도면 상자(`viewbox().inner`)를 띠 안에 다시 맞춘다(여백 0 · 최대 1배 — `fit-viewport` 와 같은 조건). 띠가 없으면 아무것도 하지 않아 예전과 같다.
- **도구 막대의 자리 · 모양은 옮기지 않는다.** 열린 PR #267(dark-editor-toolbar)이 같은 도구 막대의 **색**(`globalStyle.css` · `BpmnUengine.vue` 스타일 3434 줄 근처 · `BpmnUengineViewer.vue`)을 바꾼다. 이 change 는 스타일을 건드리지 않고 화면 맞춤 코드(스크립트)만 바꿔 겹치는 줄이 없다.
- 저장되는 BPMN XML · DI 는 바뀌지 않는다 — 화면에 보이는 자리(viewbox)만 바뀐다.

### 부모 화면 표시를 문서 전체에서 찾는 것

`[data-canvas-overlay]` 는 `document` 에서 찾되, `overlayInsets` 가 **캔버스와 겹치는 상자만** 센다. 다른 편집기 · 다른 화면 구석에 단 표시는 캔버스와 겹치지 않아 빠지고, 캔버스 위에 떠 있는 것이면 실제로 캔버스를 가리는 것이니 피하는 것이 맞다. 맞춤은 정의를 열 때 · 맞춤 동작 때만 돌아, 그 순간 캔버스 위에 대화상자가 떠 있을 일은 드물다(떠 있으면 그만큼 띠가 생길 뿐 도면은 보인다). 부모 화면 구조(어느 조상까지 올라갈지)를 편집기가 짐작하지 않으려고 이렇게 했다.

### 다른 화면에도 번지는 것

바뀐 편집기 `BpmnUengine.vue` 를 쓰는 곳은 정의 화면 `ProcessDefinition.vue`, 폼 안의 프로세스 칸 `BpmnUengineField.vue`, 프로세스 체계 설계 `ProcessHierarchyDesigner.vue`, 그리고 시험 페이지(`views/e2e/` 셋)다. 이 화면들도 캔버스 위에 팔레트 · 최소 지도 · 확대 막대가 있으면 같은 규칙으로 맞춘다 — 같은 도구가 같은 자리를 가리던 것이라 **뜻한 개선**으로 본다. 도구가 없는 화면(미리 보기 `mini-preview` 등)은 띠가 0 이라 예전과 같다.

인스턴스 진행 · 할 일 · 실행 중 인스턴스 · 버전 관리 등은 손대지 않은 읽기 전용 그림 `BpmnUengineViewer.vue` 를 써서 **이 수정이 닿지 않는다**(그쪽의 맞춤은 예전 그대로). 실제 화면 회귀 확인은 시험 계정을 받은 뒤 프로세스 체계 설계 화면 하나로 한다(`record.md` 「물을 것」).

## 고르지 않은 안

| 안 | 고르지 않은 까닭 |
|---|---|
| 팔레트를 캔버스 밖(위쪽 줄)으로 옮긴다 | 캔버스 높이가 줄고 편집 화면 모양이 바뀐다. PR #267 과 같은 스타일 줄을 건드려 충돌한다. 최소 지도 겹침은 그대로 남는다 |
| 최소 지도를 처음에는 닫아 둔다 | 사용자가 고른 열림 · 닫힘 기억(`process-gpt:bpmn:minimap-open`)을 바꾸는 제품 결정이다. 도구 막대 겹침은 남는다 |
| 왼쪽에 도구 폭만큼 여백을 둔다 | 1024 폭에서 최소 지도 폭 330px 를 빼면 도면이 너무 작아진다 |
| 도면이 그려진 뒤 레인 이름이 가리면 화면을 옮긴다 | 화면이 두 번 움직인다. 띠를 먼저 재면 한 번에 맞는다 |

## 재사용한 것

- 기존 `getDiagramContentBounds` (풀이 있으면 풀, 없으면 요소 — `fitDiagramToViewport` 와 이제 `safeZoom` 도 부름)와 `fitDiagramToViewport` 의 여백 · 배율 값 — 식만 띠를 넣은 함수로 옮겼다.
- 시험에서 레인 · 풀을 찾는 `playwright-lane-*` · `playwright-participant-*` 표시(`addTestClassesToElements`).

## 여러 사용자 · 여러 대

화면에 보이는 자리만 바뀐다. 저장 · 서버 · DB 는 그대로다. 배포 변화는 없다(프런트 정적 파일).

## 그림

```mermaid
flowchart TD
    O[정의 열기 · 맞춤 단추 · Ctrl+0 · 방향 바꾸기] --> F{맞춤 함수}
    F --> A[fitDiagramToViewport<br/>읽기 모드]
    F --> B[safeZoom<br/>정의를 연 뒤]
    F --> C[resetZoom<br/>fit-viewport 뒤]
    A & B & C --> I[canvasOverlayInsets<br/>도구 상자 → 위 · 아래 띠]
    I --> W[fitViewboxWithin<br/>띠를 뺀 자리에 가운데]
    W --> V[canvas.viewbox]
    I -.도구.-> P[.djs-palette · .djs-minimap · .font-size-controls ·<br/>.desktop-position · .mobile-position · data-canvas-overlay]
```

```mermaid
classDiagram
    class canvasOverlayFit_js {
        +CANVAS_OVERLAY_SELECTORS
        +PARENT_CANVAS_OVERLAY_SELECTOR
        +overlayInsets(container, overlays, options)
        +fitViewboxWithin(bounds, size, insets, options)
        +findOverlayRects(root, selectors)
    }
    class BpmnUengine_vue {
        canvasOverlayInsets(rect)
        fitDiagramToViewport()
        safeZoom()
        resetZoom()
    }
    class ProcessDefinition_vue {
        읽기 모드 안내 [data-canvas-overlay]
    }
    BpmnUengine_vue ..> canvasOverlayFit_js
    BpmnUengine_vue ..> ProcessDefinition_vue : 표시로 찾음
```

## Risks

- 도구가 많고 창이 낮으면(띠 합이 캔버스 높이의 60% 넘음) 아래 띠를 줄여 최소 지도가 아래 레인 이름을 조금 덮을 수 있다. 그때는 도면을 보이게 두는 쪽을 골랐다.
- 사용자가 확대 · 이동한 뒤의 화면은 이 규칙과 무관하다(처음 맞춤과 「맞춤」 동작만).
- 실제 정의 화면 시험은 시험 계정이 있어야 돈다(`record.md` 「물을 것」). 이 회차에서는 같은 `BpmnUengine` 을 띄우는 편집기 시험 페이지에서 쟀다.
- 휴대폰 폭은 정의 편집기 대신 PC 안내가 나와 범위 밖이다(`.mobile-position` 은 좁은 데스크톱 창의 확대 막대라 도구 목록에 둔다).
