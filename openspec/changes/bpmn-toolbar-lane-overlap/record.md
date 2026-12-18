# 기록 — bpmn-toolbar-lane-overlap

## 원인

정의 편집기 캔버스 위에는 도구가 떠 있다 — 편집 모드 팔레트(왼쪽 위) · 글자 크기 막대(오른쪽 위), 읽기 모드 확대 막대(오른쪽 위) · 「읽기 모드입니다」 안내(왼쪽 위, `ProcessDefinition.vue`), 최소 지도(왼쪽 아래, 기본 열림). 화면 맞춤 세 곳(`fitDiagramToViewport` · 정의를 연 뒤의 `safeZoom` · `resetZoom`)이 모두 캔버스 전체를 기준으로 도면을 가운데 놓아, 도면 왼쪽 끝 띠에 세로로 그려지는 풀 · 레인 이름이 왼쪽 위 도구 · 왼쪽 아래 최소 지도 밑에 깔렸다.

덧붙은 결함: `safeZoom` 이 풀 상자를 `canvas.getAbsoluteBBox`(지금 확대율이 곱해진 화면 좌표)로 잡아, 앞의 `resetZoom` 이 먼저 줄여 두면 상자가 작게 잡혀 1배율로 크게 맞춰졌다 — 편집 모드에서 도면이 캔버스를 넘치고 아래 레인 이름이 최소 지도 밑으로 밀렸다.

## 고친 것

- `src/components/customBpmn/canvasOverlayFit.js`(새 파일)
  - `overlayInsets(캔버스 상자, 도구 상자들)` — 도구가 캔버스 위 · 아래에서 차지하는 띠(px). 위쪽 절반에서 시작하면 위 띠, 아래쪽 절반에서 끝나면 아래 띠, 도구와 도면 사이 8px, 두 띠 합이 캔버스 높이의 60% 를 넘으면 아래 띠부터 줄임.
  - `fitViewboxWithin(도면 상자, 캔버스 크기, 띠, 여백 · 배율)` — 띠를 뺀 자리에 가운데 맞춤. 띠가 0 이면 예전 식과 같다.
  - `findOverlayRects(root, selectors)` — 숨은 것 · 크기 없는 것을 뺀 도구 상자. 도구 목록 `.djs-palette` · `.djs-minimap` · `.font-size-controls` · `.desktop-position` · `.mobile-position` · `[data-canvas-overlay]`.
- `src/components/BpmnUengine.vue`
  - `canvasOverlayInsets()` — 편집기 안의 도구와, 부모 화면이 `data-canvas-overlay` 를 단 것을 모아 띠를 잰다.
  - `fitDiagramToViewport` · `safeZoom` 이 `fitViewboxWithin` 으로 띠를 피해 맞춘다(여백 · 배율은 예전 값 그대로).
  - `safeZoom` 의 풀 상자를 도면 좌표로 — 이미 있는 `getDiagramContentBounds()` 를 부른다(독립 검토 뒤 — 같은 일을 두 번 구현하지 않게).
  - `resetZoom` — `fit-viewport` 뒤 띠가 있으면 같은 도면 상자를 띠 안에 다시 맞춘다(띠가 없으면 그대로).
- `src/components/ProcessDefinition.vue` — 「읽기 모드입니다」 안내에 `data-canvas-overlay`.
- 스타일(`<style>`)은 건드리지 않았다. 도구 막대의 자리 · 모양 · 색은 그대로다.

## 시험

- 띄운 것: 이 작업 트리를 `vite build`(`VITE_FF_DEV_ROUTES=true` — 편집기 시험 페이지를 열려고) → `vite preview`(HMR 없음). 고치기 전 빌드(origin/main 0bbd4340, :5321) · 띠만 고친 빌드(`safeZoom` 의 좌표 고침 전, :5332) · 다 고친 빌드(:5333).
- 단위 `src/components/customBpmn/canvasOverlayFit.test.js`: **7 passed** — 1024 정의 화면 꼴의 상자로 위 띠 56 · 아래 띠 220, 캔버스 밖 · 크기 없는 상자 빼기, 60% 상한, 띠 0 이면 예전 `fitDiagramToViewport` 식과 같은 배율 · 자리, 띠가 있으면 도면 위 · 아래 끝이 띠 안쪽, 배율 한도와 잘못된 입력, 도구 목록.
- 전체 단위(`node --test "src/**/*.test.js" "mobile/**/*.test.js"`): 1314건 중 1299 통과 · 15 실패 — 실패는 손대지 않은 두 파일 `src/views/chat/ChatRoomPage.serverContent.test.js`(5) · `mobile/src/lib/agentChat.test.js`(10, Node 25 의 `globalThis.localStorage` 탓)로 이 change 와 무관(같은 날 vite-preview-proxy 작업 트리에서도 같음).
- Playwright `playwright/e2e/process-definition-editing/bpmn-toolbar-lane-overlap.spec.ts` — 편집기 시험 페이지 `/bpmn-auto-layout-e2e`(로그인 없이 같은 `BpmnUengine` 편집기, 저장소의 예시 정의 `public/case/uengine6-definitions/01-purchase-request.bpmn`(레인 5) · `02-srms.bpmn`(레인 6)). 처음 맞춘 화면에서 풀 · 레인 이름 글자 상자(`playwright-lane-*` · `playwright-participant-*` 의 `text`)와 도구 상자가 겹치는지 화면 좌표로 잰다. 1024 × 768 · 1440 × 860 × 밝은 · 밤 테마 × 읽기 · 편집 모드 × 정의 둘.
  - 고치기 전 빌드(`E2E_EXPECT_BROKEN=1`): **9 passed · 2 skipped** — 비교 시험 「1024 읽기 · 편집 모드에서 레인 이름이 가린다」가 가린 곳을 찾음. 사진의 잰 값: 1024 편집 「소프트웨어」 · 「하드웨어」 ← 최소 지도, 1024 읽기 「기타」 · 「소프트웨어」 ← 최소 지도, 1440 편집 SRMS 「PL」 · 「PM」 ← 최소 지도(도면이 1배율로 캔버스를 넘침).
  - 띠만 고친 빌드: **4 passed · 4 failed · 3 skipped** — 읽기 모드 넷은 통과, 편집 모드 넷은 여전히 가림 → `safeZoom` 의 화면 좌표 상자가 원인임을 확인하고 도면 좌표로 고침.
  - 다 고친 빌드(독립 검토 뒤 고친 코드로 다시 빌드한 마지막 실행, :5333): **9 passed · 3 skipped(50.0s)** — 여덟 경우 × 정의 둘 모두 가린 이름 0곳, 그리고 「1024 · 최소 지도를 닫아 둔 채」(열림 기억 `false`, 닫힌 단추만 셈) 읽기 · 편집 모드 × 정의 둘도 0곳.
  - 건너뛴 것: 「실제 정의 화면」 두 항목(1024 · 1440, `E2E_USER` · `E2E_PASS` · `E2E_DEF_ID`) — 시험 계정을 이 회차에서 쓰지 못했다(「물을 것」).
  - 실행: `E2E_LANES=1 BASE_URL=http://127.0.0.1:5333 npx playwright test playwright/e2e/process-definition-editing/bpmn-toolbar-lane-overlap.spec.ts`
- 화면 사진(`openspec/specs/process-definition-editor-layout/e2e/results/bpmn-toolbar-lane-overlap/`, 직접 열어 봄 — 오른쪽 아래 상자에 잰 값):
  - `before-fix/harness-{1024,1440}-{light,dark}-{edit,read}-N.png` — 아래 레인 이름이 최소 지도 밑(1440 편집 모드는 도면이 넘침)
  - `after-fix/` 같은 이름 — 도면이 팔레트 · 막대 아래와 최소 지도 위 사이에 놓이고 가린 이름 0곳, `harness-1024-minimap-closed-{edit,read}.png`(최소 지도 닫힘)
  - 편집기 시험 페이지는 위쪽 앱 막대가 흰색으로 캔버스 위를 덮어 그려진다(시험 페이지 자체의 모양, 이 change 와 무관). 사진은 시험 페이지의 것이라 실제 정의 화면과 테두리 · 폭이 다르다.

## 확인할 것

- 열린 PR #267(dark-editor-toolbar)과 함께 병합될 때: #267 은 같은 도구 막대의 **색**을 바꾼다 — `globalStyle.css`(`.djs-palette` 바탕 · 팔레트 변수), `BpmnUengine.vue` `<style>` 3434 줄 근처 `.font-size-controls` 바탕, `BpmnUengineViewer.vue` 확대 막대 바탕, `CustomBpmnRenderer.js` · `dsPalette.js`. 이 change 는 `BpmnUengine.vue` 의 `<script>`(import 한 줄, `safeZoom` 1665 줄 근처, `resetZoom` 2500 줄 근처, `fitDiagramToViewport` 2605 줄 근처)와 `ProcessDefinition.vue` 한 줄만 바꿔 **겹치는 줄이 없다**. 두 가지를 main 에 차례로 합쳐도 같은 파일의 다른 덩어리다.
- 열린 PR #266(bpmn-back-edge-layout)도 `BpmnUengine.vue` 의 `<script>` 를 바꾼다(import · 359 · 470 · 2082 줄 근처). 이 change 와 겹치는 덩어리는 없다.
- 바뀐 편집기 `BpmnUengine.vue` 를 쓰는 다른 화면 — 폼 안의 프로세스 칸(`BpmnUengineField.vue`) · 프로세스 체계 설계(`ProcessHierarchyDesigner.vue`)도 캔버스 위 도구가 있으면 같은 규칙으로 맞춘다(뜻한 개선, design.md 「다른 화면에도 번지는 것」). 인스턴스 진행 · 할 일 · 실행 중 인스턴스 · 버전 관리는 손대지 않은 `BpmnUengineViewer.vue` 를 써서 이 수정이 닿지 않는다. 실제 화면 회귀 확인은 시험 계정을 받은 뒤 프로세스 체계 설계 화면 하나로 한다.
- 도면이 띠만큼 작게 보일 수 있다(최소 지도가 열려 있으면 아래 약 220px 를 비움). 최소 지도를 닫으면 띠도 작아진다(닫힌 단추만 셈).
- 사용자가 확대 · 이동한 뒤의 화면은 바뀌지 않는다 — 처음 맞춤과 「맞춤」 동작(확대 막대 · Ctrl+0 · 방향 바꾸기)만.
- 배포 변화 없음(프런트 정적 파일만).

- 열린 가지와 합쳐 보기(`git merge-tree`, 2026-12-19): `feat/dark-editor-toolbar`(#267) · `feat/bpmn-back-edge-layout`(#266) 와 각각 합쳐도 **충돌 없음**.

## 물을 것

- 실제 정의 화면(`/definitions/<id>`, 1024 · 1440, 밝은 · 밤 테마, 읽기 · 편집 모드)을 시험 · 녹화하려면 시험 테넌트 oqtfix 의 시험관리자 계정 파일 경로와 레인이 있는 시험 정의 하나가 필요하다. 이 회차에서는 계정 파일을 찾지 못했고, 로컬 DB 에 시험 계정을 직접 만드는 것은 권한 검사기가 막았다.
- 검증 · 2026-12-19 01:15 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-19 01:20 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-19 01:23 · 단계 A+B · 통과 (verify.md)
