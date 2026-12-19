# 설계 — 그림 보기 확대 막대가 레인 이름을 가리지 않게 (bpmn-viewer-zoombar-lane-overlap)

구현 뒤에 실제 코드에 맞춰 쓴 설계다(갈래 A). change bpmn-toolbar-lane-overlap(#271)의 후속이다. 가지는 #271 위에 쌓았고, #271 다음에 병합한다.

## 원인

- 읽기 전용 그림 `src/components/BpmnUengineViewer.vue` 는 편집기와 따로 화면 맞춤 세 곳을 가진다.
  - `fitDiagramToViewport`(처음 그릴 때 — 바로 · 두 프레임 뒤 · 120ms · 350ms, 여백 24 · 최대 1.5배)
  - `focusOnTasks`(진행 중 인스턴스 — 지금 단계에 맞춤, 여백 180 · 최대 1.2배)
  - `resetZoom`(확대 막대 「맞춤」 등 — 여백 50 · 최대 1배)
- 셋 모두 **캔버스 전체**를 기준으로 가운데 놓았다. 확대 막대(`.desktop-position`, 오른쪽 위)가 캔버스 위에 떠 있어, 그림이 캔버스 높이를 거의 다 쓰면 위쪽 끝이 막대 밑에 깔렸다.
- 할 일 화면의 「프로세스」 탭은 좁은 칸이라 그림이 **세로 레인**으로 그려지고, 레인 이름이 위쪽 끝 한 줄에 놓인다. 그래서 「팀장」 · 「인사팀」 같은 레인 이름이 막대 밑에 깔렸다. 편집기(#271)를 고칠 때 본 것과 같은 결함이다.
- 덧붙은 결함: `resetZoom` 이 풀 상자를 `canvas.getAbsoluteBBox`(지금 확대율이 곱해진 화면 좌표)로 잡았다 — 편집기 `safeZoom` 과 같은 결함이다.

## 결정

- **편집기와 같은 규칙을 그대로 쓴다.** #271 의 `src/components/customBpmn/canvasOverlayFit.js`(`overlayInsets` · `fitViewboxWithin` · `findOverlayRects`)를 import 해, 도구가 차지하는 위 · 아래 띠를 뺀 자리에 맞춘다. 띠가 0 이면 예전 식과 같은 결과다.
  - `canvasOverlayInsets()` — 편집기와 같은 메서드. 그림 보기 안의 확대 막대(`.desktop-position` · `.mobile-position`)와, 부모 화면이 `data-canvas-overlay` 를 단 것을 센다.
  - `fitDiagramToViewport` · `resetZoom` — 그림 전체를 띠 안에 맞춘다(여백 · 배율은 예전 값 그대로).
  - `focusOnTasks` — 지금 단계 상자를 띠 안의 가운데에 놓는다(여백 180 · 최대 1.2배 그대로). 그런데 지금 단계에 맞춰 확대하면 도면이 캔버스보다 커져, **풀 위 끝(세로 레인의 이름 줄)이 확대 막대 띠에 걸칠 수 있다**(첫 고침 뒤 실제 화면 시험이 1440 · 1024 진행 중 할 일에서 찾음). 그래서 맞춘 뒤 `nudgeEdgesOutOfBands` 로 한 번 더 본다 — 풀 위 · 아래 끝 띠(레인 머리 두께 30)가 도구 띠에 걸쳐 있으면 그 끝이 띠 바로 바깥에 오도록 도면을 옮긴다. 끝 띠가 화면 밖이면(맞춘 단계에서 멀면) 옮기지 않고, 옮기면 지금 단계가 띠 밖 자리를 벗어날 때도 옮기지 않는다. 지금 단계에 맞추면 일부 레인 이름이 캔버스 밖으로 나가는 것은 가린 것이 아니라 예전부터의 확대 동작이다.
  - `nudgeEdgesOutOfBands` 는 `canvasOverlayFit.js` 에 더했다(단위 시험 4개). 편집기의 맞춤은 늘 도면 전체를 띠 안에 맞추므로 쓰지 않는다.
  - `resetZoom` 의 풀 상자는 도면 좌표(`getDiagramContentBounds()`)로 잡는다.
- **막대의 자리 · 모양 · 색은 그대로다.** 막대 색(밤 테마에서 밝은 회색)은 열린 PR #267 이 고친다. 이 change 는 `<script>` 의 맞춤 코드만 바꿔 #267 과 겹치는 줄이 없다.
- 저장되는 BPMN XML · 인스턴스 데이터는 바뀌지 않는다 — 화면에 보이는 자리(viewbox)만 바뀐다.

## 고르지 않은 안

| 안 | 고르지 않은 까닭 |
|---|---|
| 확대 막대를 캔버스 밖(위쪽 줄)으로 옮긴다 | 그림 칸 높이가 줄고 여러 화면(인스턴스 진행 · 버전 비교 등)의 모양이 바뀐다. #267 의 막대 스타일 줄과 겹친다 |
| 그림 보기에 맞춤 함수를 따로 새로 쓴다 | 편집기와 같은 일을 두 번 구현하게 된다. #271 의 함수를 그대로 쓴다 |
| `focusOnTasks` 는 그대로 둔다 | 지금 단계에 맞춘 화면에서 그 단계가 막대 밑에 깔릴 수 있다. 같은 규칙으로 맞춘다 |
| 지금 단계에 맞출 때 확대를 줄여 풀 전체를 띠 안에 넣는다 | 지금 단계가 작아져 이름표를 읽기 어려워진다(예전 확대 동작의 목적). 끝 띠만 옮긴다 |

## 재사용한 것

- `canvasOverlayFit.js`(#271)와 그 단위 시험 — 띠가 0 이면 예전 식과 같은지 견준다.
- 그림 보기에 이미 있던 `getDiagramContentBounds` · `syncCanvasInteractionState`.

## 여러 사용자 · 여러 대

화면에 보이는 자리만 바뀐다. 저장 · 서버 · DB 는 그대로다. 배포 변화는 없다(프런트 정적 파일).

## 그림

```mermaid
classDiagram
    class canvasOverlayFit_js {
        +overlayInsets(container, overlays, options)
        +fitViewboxWithin(bounds, size, insets, options)
        +findOverlayRects(root, selectors)
        +nudgeEdgesOutOfBands(view, bounds, size, insets, keep) 이 change
    }
    class BpmnUengineViewer_vue {
        canvasOverlayInsets(rect)
        fitDiagramToViewport()
        focusOnTasks()
        resetZoom()
    }
    class BpmnUengine_vue {
        canvasOverlayInsets(rect) (#271)
    }
    BpmnUengineViewer_vue ..> canvasOverlayFit_js : 이 change
    BpmnUengine_vue ..> canvasOverlayFit_js : #271
```

```mermaid
sequenceDiagram
    participant W as 할 일 화면 「프로세스」 탭
    participant V as BpmnUengineViewer
    participant F as canvasOverlayFit
    W->>V: 그림 불러오기
    V->>V: scheduleFitDiagramToViewport (바로 · 두 프레임 · 120ms · 350ms)
    V->>F: overlayInsets(캔버스, 확대 막대 · data-canvas-overlay)
    F-->>V: 위 띠 · 아래 띠
    V->>F: fitViewboxWithin(도면 상자, 캔버스, 띠)
    F-->>V: viewbox
    alt 진행 중 인스턴스
        V->>F: fitViewboxWithin(지금 단계 상자, 캔버스, 띠, 여백 180)
        V->>F: nudgeEdgesOutOfBands(맞춘 viewbox, 풀 상자, 띠, 지금 단계)
        F-->>V: 풀 위 끝이 띠 바로 아래 오게 옮긴 viewbox
    end
    V->>V: canvas.viewbox(…) — 레인 이름이 막대 아래 자리에
```

## Risks

- 받아들인 예외(스펙 요구 본문): 띠 합이 캔버스 높이의 60% 를 넘는 낮은 창, 끝 띠를 옮기면 지금 단계가 벗어나는 경우 — 둘 다 도면 · 지금 단계를 보이게 두는 쪽을 골랐다.
- 풀이 여럿이면 `nudgeEdgesOutOfBands` 는 모든 풀을 묶은 상자의 위 · 아래 끝만 본다. 위아래로 쌓인 풀 사이의 이름 줄은 따로 보지 않는다.

- 띠만큼 그림이 조금 작아 보일 수 있다(확대 막대 높이 약 40px).
- 그림 보기를 쓰는 다른 화면(인스턴스 진행 · 실행 중 인스턴스 · 버전 비교 등)도 같은 규칙으로 맞춘다 — 같은 막대가 같은 자리를 가리던 것이라 뜻한 개선이다. 이 change 의 실제 화면 시험은 할 일 「프로세스」 탭으로 했다.
