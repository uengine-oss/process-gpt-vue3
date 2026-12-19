## 1. 재현 · 원인

- [x] 1.1 고치기 전 코드(origin/main 0bbd4340, `VITE_FF_DEV_ROUTES=true`)를 `vite build` → `vite preview`(:5321)로 띄워 편집기 시험 페이지(같은 `BpmnUengine`)에서 잼 — 1024 폭 편집 · 읽기 모드에서 「구매 요청」의 아래 레인 이름이 최소 지도 밑에 깔림. 사진 `before-fix/`
- [x] 1.2 원인 — 맞춤 세 곳(`fitDiagramToViewport` · `safeZoom` · `resetZoom`)이 캔버스 전체 기준. `safeZoom` 은 화면 좌표(`getAbsoluteBBox`)로 풀 상자를 잡아 1배율로 크게 맞춤

## 2. 고치기

- [x] 2.1 `src/components/customBpmn/canvasOverlayFit.js` — `overlayInsets` · `fitViewboxWithin` · `findOverlayRects`
- [x] 2.2 `BpmnUengine.vue` — `canvasOverlayInsets()`, 세 맞춤이 띠를 피해 맞춤, `safeZoom` 의 풀 상자를 도면 좌표로(`getDiagramContentBounds`)
- [x] 2.3 `ProcessDefinition.vue` — 「읽기 모드입니다」 안내에 `data-canvas-overlay`

## 3. 시험 · 증거

- [x] 3.1 단위 `src/components/customBpmn/canvasOverlayFit.test.js` — 띠 재기 · 캔버스 밖 · 60% 상한 · 띠 0 이면 예전 식과 같음 · 띠 안에 놓임 · 배율 한도
- [x] 3.2 Playwright `playwright/e2e/process-definition-editing/bpmn-toolbar-lane-overlap.spec.ts` — 편집기 시험 페이지, 1024 · 1440 × 밝은 · 밤 테마 × 읽기 · 편집 모드 × 예시 정의 둘, 최소 지도 닫힘. 고치기 전 빌드(비교) · 띠만 고친 빌드(편집 모드 실패 확인) · 다 고친 빌드
- [x] 3.3 화면 사진 `openspec/specs/process-definition-editor-layout/e2e/results/bpmn-toolbar-lane-overlap/{before-fix,after-fix}/`
- [x] 3.4 실제 정의 화면(`/definitions/<id>`) — 시험 정의 둘을 넣고 1024 · 1440 × 밝은 · 밤 × 읽기 · 편집 모드로 잼(고치기 전 12곳 · 18곳 → 고친 뒤 0곳), 끝나면 지움
- [x] 3.5 스펙 델타 · design.md · record.md, spec-check
- [x] 3.6 다른 화면 회귀(같은 편집기를 쓰는 프로세스 체계 설계 `ProcessHierarchyDesigner.vue`) — `/process-hierarchy?id=<시험 정의>` 를 1440 · 1024 × 밝은 · 밤 테마로 열어 잼: 고치기 전 4곳 · 8곳(최소 지도) → 고친 뒤 0곳. 인스턴스 진행 등은 `BpmnUengineViewer.vue` 라 닿지 않음(후속 change bpmn-viewer-zoombar-lane-overlap)
