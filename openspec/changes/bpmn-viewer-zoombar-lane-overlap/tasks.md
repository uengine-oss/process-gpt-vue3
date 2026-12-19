## 1. 재현 · 원인

- [x] 1.1 고치기 전 코드(#271 머리 b7241a2b — 그림 보기는 origin/main 과 같음)를 oqtfix 시험용으로 빌드해 `vite preview`(:5343)로 띄우고, 시험이 넣은 끝난 · 진행 중 할 일의 「프로세스」 탭에서 레인 이름이 확대 막대 밑에 깔리는 것을 잼. 사진 `before-fix/`
- [x] 1.2 원인 — 그림 보기의 맞춤 세 곳(`fitDiagramToViewport` · `focusOnTasks` · `resetZoom`)이 캔버스 전체 기준. `resetZoom` 은 화면 좌표(`getAbsoluteBBox`)로 풀 상자를 잡음

## 2. 고치기

- [x] 2.1 `BpmnUengineViewer.vue` — #271 의 `canvasOverlayFit` 을 import, `canvasOverlayInsets()`, 세 맞춤이 띠를 피해 맞춤, `resetZoom` 의 풀 상자를 도면 좌표(`getDiagramContentBounds`)로
- [x] 2.2 `canvasOverlayFit.js` 에 `nudgeEdgesOutOfBands` — 지금 단계에 맞춰 확대한 뒤 풀 위 · 아래 끝 띠가 도구 띠에 걸치면 띠 바로 바깥으로(첫 고침 뒤 실제 화면 시험이 찾음)

## 3. 시험 · 증거

- [x] 3.1 Playwright `playwright/e2e/process-definition-editing/bpmn-viewer-zoombar-lane-overlap.spec.ts` — 시험이 할 일 둘(끝난 · 진행 중)을 넣고 1440 · 1280 · 1024 × 밝은 · 밤 테마로 「프로세스」 탭을 열어 잼, 끝나면 지움. 고치기 전 빌드(비교) · 고친 빌드
- [x] 3.2 화면 사진 `openspec/specs/process-diagram-viewer-layout/e2e/results/bpmn-viewer-zoombar-lane-overlap/{before-fix,after-fix}/`
- [x] 3.3 단위 `canvasOverlayFit.test.js` — #271 의 7개에 `nudgeEdgesOutOfBands` 4개를 더해 11개
- [x] 3.4 스펙 델타 · design.md · record.md, spec-check
