# 기록 — bpmn-back-edge-layout

## 원인

대화로 만든 정의(정의 JSON)는 `BPMNXmlGenerator.createBpmnXml` 이 `graph-algorithm.js` 의 `SugiyamaLayout` 로 그림 좌표를 만든다. 두 곳이 틀렸다.

1. **되돌아가는 선 (0,0)-(0,0)** — 배치는 순환을 끊으려고 되돌아가는 선(반려 → 앞 단계)을 그래프에서 빼고 계산해 그 선에는 경로가 없다.
   생성기의 대체 계산(`createSequenceEdges` → `getPosition`)은 `offsetPos` 를 읽었는데 거기에는 `center` · `topLeft` 같은 값만 있고
   `x` · `y` · `width` · `height` 가 없어 모든 점이 (0,0) 이 됐다. 편집기는 길이 0 인 선을 원점에 그려 보이지 않았다(이름표만 왼쪽 위).
   서브프로세스 안 선은 `waypoints: []` 로 넘어와 점이 하나도 없는 선이 됐다.
2. **끝 이벤트가 앞 연결선 위** — `assignLayers` 가 BFS 로 노드를 처음 만난 때 한 번만 꺼냈다. 짧은 길로 먼저 닿은 노드(「발주」)의 계층이
   긴 길로 늦게 올라가도 뒤 노드(「발주 결과 확인」 · 끝 이벤트)에 전해지지 않아, 뒤 단계가 앞 열에 놓이고 끝 이벤트가 「발주」와 같은 열에서
   선이 포개졌다. 덧붙여 피드백 선을 찾는 DFS 를 노드 배열 순서(활동이 먼저)로 시작해, 활동 나열 순서에 따라 앞으로 가는 선이 잘릴 수 있었다.

같은 꼴이 로컬 DB 의 대화 생성 정의 6건(되돌아가는 선 7개)에 있었다(로컬 시험 테넌트의 12-13 시험 원본 포함 — 읽기만 함). 6건 모두 열 때 보정으로 다시 계산해 보니 그릴 수 없는 선이 0, 새로 생긴 가로지름이 0이었다(남은 1건은 원래 있던 앞으로 가는 선의 가로지름).

## 고친 것

- 새 모듈 `src/utils/bpmnEdgeRoute.js`
  - `isDegenerateWaypoints(points)` — 점이 둘 미만이거나 모두 한 자리면 그릴 수 없는 선.
  - `routeSequenceFlow(source, target, { horizontal, obstacles, bounds, routed })` — 직교 경로. 앞으로 가는 선은 오른쪽 변 → 가운데 꺾임 → 왼쪽 변,
    되돌아가는 선은 요소마다 위 · 아래 통로 후보(테두리 ±12px, 겹치면 바깥으로 두 칸 더) 중 다른 요소를 가로지르지 않는 가장 짧은 4점 경로.
    레인 밖 통로 · 앞서 그린 선과 같은 줄에 포개지는 길이에 벌점. 세로 흐름은 축을 바꿔 같은 계산.
  - `repairDegenerateEdgesInXml(xml)` — 저장된 XML 에서 그릴 수 없는 선만 골라 `BPMNShape` 위치로 채움(평면마다, 펼친 서브프로세스 안 선은 그 상자를 경계로).
    고칠 선이 없으면 원문 문자열 그대로.
- `src/components/BPMNXmlGenerator.vue` `createSequenceEdges` — 배치 경로가 없는 선을 `activityPos`(중심 · 크기)로 `routeSequenceFlow` 계산, 레인 상자를 경계로.
- `src/components/autoLayout/graph-algorithm.js` — `assignLayers` 를 위상 순서(Kahn, 가장 긴 경로)로, 남은 순환은 지금까지의 계층으로 이어서 처리.
  `markFeedbackEdges` 는 들어오는 선이 없는 노드(시작 이벤트)부터 DFS.
- 열 때 보정 — `src/components/BpmnUengine.vue`(첫 읽기 · `bpmn` 변경 읽기 · 연결된 프로세스 펼쳐보기 `resolveXml`) ·
  `src/components/BpmnUengineViewer.vue`(`importDiagram`) · `src/components/ui/ProcessFeedbackCompare.vue`(병합 검증 실패 뒤 「전」 그림을 다시 읽을 때)가 `importXML` 직전에 `repairDegenerateEdgesInXml`.
- 인스턴스 그림 보기(`BpmnUengineViewer`)와 개선 비교 화면은 같은 `repairDegenerateEdgesInXml` 을 부른다 — 화면 시험은 정의 화면으로 하고, 그 함수는 단위 시험으로 확인했다.
- 독립 검토(spec-check) 뒤 보탬: 통로 고르기를 사전식(가로지름 수 → 레인 밖 아님 → 덜 포개짐 → 짧음)으로 — 시연 정의 · 저장된 6건의 결과는 바뀌지 않음을 확인.
  그리고 출발 · 도착을 품은 그릇(펼친 서브프로세스)은 장애물에서 뺌(생성기 · 보정 같은 규칙), 통로가 모두 막혀도 가로지름이 가장 적은 길로 그림,
  자기 자신으로 돌아오는 선은 오른쪽 변 → 위로 돌아 위 변, 계산이 길을 못 낸 드문 경우도 직교 경로로 — 단위 시험 3건 추가.

## 시험

- 단위(`node --test`, Node 22):
  - `src/utils/bpmnEdgeRoute.test.js` 11건 — 그릴 수 없는 경로 판별, 되돌아가는 선이 테두리에서 시작 · 끝나고 사이 요소를 가로지르지 않음(가로 · 세로 흐름), 같은 도착 요소로 돌아가는 두 선이 포개지지 않음, 그릇(펼친 서브프로세스)은 장애물이 아님, 통로가 다 막혀도 그림, 자기 자신으로 돌아오는 선, 저장된 XML 의 (0,0)-(0,0) · waypoint 없는 선 보정(다른 선 그대로, 두 번째 보정은 원문 그대로), XML 이 아니면 원문.
  - `src/components/autoLayout/graph-algorithm.test.js` 2건 — 긴 길로 늦게 닿은 노드 뒤의 계층이 함께 밀림, 활동 나열 순서와 상관없이 반려 선만 피드백.
  - `src/components/BPMNXmlGenerator.layout.test.js` 6건 — 실제 생성기(.vue 의 script 를 esbuild 로 묶음 · DOM 은 linkedom)로 시연 정의를 가로 · 세로 흐름 각각: 반려 선 경로, 어떤 선도 다른 요소를 가로지르지 않음, 뒤 단계가 뒤 열 · 끝 이벤트가 맨 끝.
  - **회귀 확인**: 생성기 6건 · 계층 2건을 origin/main(0bbd4340) 코드에서 돌리면 8건 모두 실패한다(`한 점에 뭉침: [(0,0),(0,0)]`, `notify_requester(724) 이 place_order(854) 보다 앞에 놓임`, `order(6) → notify(5)` 등).
- 전체 단위(`node --test "src/**/*.test.js" "mobile/**/*.test.js"`, 마지막 코드): 1326건 중 1321 통과 · 5 실패 — 5건은 모두 `ChatRoomPage.serverContent.test.js` 로 origin/main 에서도 같은 실패(이 change 와 무관).
- 화면(Playwright, 실제 앱 · 실제 백엔드 · 가로채지 않음): `playwright/e2e/process-definition-editing/bpmn-back-edge-layout.spec.ts`
  - 띄운 것: 이 작업 트리를 `vite build` → `vite preview`(HMR 없음) — 고치기 전 빌드(origin/main 과 같은 코드, :5293) · 고친 빌드(:5294), 로컬 Supabase, completion(기준 트리 main, `DEFAULT_TENANT_ID=oqtfix`, :8199 — 시험 동안만), 시험 테넌트 oqtfix 의 시험관리자.
  - 시험 정의(지어낸 회사 가나정밀 「구매 요청 승인」 — 예산 부족 · 팀장 반려 두 반려 선, 짧은 길 · 긴 길이 「발주」에서 만남): 대화 결과와 같은 꼴의 정의 JSON 을 넣고, 그림 XML 은 같은 생성기 코드를 브라우저(Chromium)에서 돌려 만듦 — `bel-purchase-request`(고치기 전 생성기 XML), `bel-purchase-request-new`(고친 생성기 XML). 모델 호출은 하지 않음(대역: 미리 넣은 정의 JSON).
  - 고치기 전 빌드(`E2E_EXPECT_BROKEN=1`): **1 passed** — 반려 선 두 개가 화면 그림에서 (0,0)-(0,0), 「발주 결과 확인」이 「발주」보다 왼쪽.
  - 고친 빌드(마지막 실행 — 독립 검토 뒤 고친 코드로 다시 빌드): **7 passed (1.4m)** —
    ① 예전 정의를 열면 반려 선 두 개가 그려지고 다른 요소를 가로지르지 않음 ② 편집 모드에서 다른 정의로 옮겨도 저장 확인 창 없음(저장된 XML 은 아직 (0,0))
    ③ 고친 생성기 정의: 모든 선이 그릴 수 있고 가로지름 없음 · 뒤 단계가 오른쪽 · 끝 이벤트 맨 끝 ④ 편집기 저장 뒤 DB XML 의 반려 선 경로가 (0,0) 아님 · 다시 열면 같은 경로
    ⑤ 예전 정의를 「자동 레이아웃」으로 다시 배치하면 뒤 단계가 오른쪽 · 끝 이벤트 맨 끝(저장 안 함) ⑥ 1024 밤 테마에서도 반려 선 ⑦ 휴대폰 390 에서는 PC 안내.
    실행: `E2E_LIVE=1 E2E_USER=<시험관리자> E2E_PASS=<계정 파일> BASE_URL=http://127.0.0.1:5294 E2E_DEF_ID=bel-purchase-request E2E_NEW_DEF_ID=bel-purchase-request-new E2E_SAVE=1 E2E_AUTOLAYOUT=1 E2E_VIEWPORT=1440x860 E2E_NARROW_VIEWPORT=1024x768 E2E_PHONE_VIEWPORT=390x844 npx playwright test playwright/e2e/process-definition-editing/bpmn-back-edge-layout.spec.ts`
    (실행 사이마다 시험 정의를 처음 상태로 되돌림 — 저장 시험이 정의를 바꾸므로)
  - 마지막 수정(자기 자신으로 돌아오는 선 · 드문 대체 경로)은 그 빌드 뒤의 것이라 화면 시험은 다시 돌리지 않았다 — 시연 정의의 생성 결과 좌표가 바뀌지 않음을 node 하네스로 확인했고, 단위 시험 19건이 통과한다.
- 화면 사진(`openspec/specs/process-diagram-layout/e2e/results/bpmn-back-edge-layout/`, 모두 직접 열어 봄):
  - `before-fix/01-saved-definition-opened.png` · `02-back-edges-on-screen.png` — 반려 선 없음(이름표만 왼쪽 위) · 「발주 결과 확인 ↔ 발주 완료」 선 포개짐, 아래 상자는 화면 그림의 경로(빈 값)
  - `after-fix/01` · `02` — 같은 정의를 고친 빌드로 연 화면, 반려 선 두 개가 그려짐(아래 상자: 화면 그림의 경로)
  - `after-fix/03-new-definition-opened.png` — 고친 생성기로 만든 정의: 발주 → 발주 결과 확인 → 발주 완료 차례로
  - `after-fix/04-edit-mode.png` · `05-save-dialog.png` · `06-stored-after-save.png`(저장된 XML 의 경로 — DB 에서 읽어 아래 상자로) · `07-reopened-after-save.png`
  - `after-fix/08-auto-layout.png` — 예전 정의를 편집기 「자동 레이아웃」으로 다시 배치(저장하지 않음)
  - `after-fix/w1-narrow-dark.png`(1024 · 밤 테마) · `p1-phone-desktop-only.png`(390 — 설계 화면은 PC 전용 안내)
  - 데모 영상 장면: `bpmn-back-edge-layout-demo-ko-frame-01~04.webp`(고치기 전 · 열 때 보정 · 저장된 경로 · 고친 생성기 정의)

## 확인할 것

- **예전에 저장된 정의의 요소 배치는 그대로다.** 열면 반려 선은 보이지만 「발주 결과 확인」 · 끝 이벤트가 앞 열에 놓인 배치는 남는다. 편집기 팔레트의 「자동 레이아웃」으로 다시 배치할 수 있다(화면 시험 4로 확인). 저장해야 DB 에 남는다.
- 저장된 데이터는 사용자가 저장할 때만 바뀐다(일괄 SQL 없음). 열기만 해서는 바뀐 것으로 보지 않는다.
- 업무 식별 도출 화면(열린 change `handover-driven-process-identification`)도 같은 생성기를 쓴다 — 두 change 가 병합된 뒤 도출 화면을 한 번 열어 볼 것.
- 이 가지와 열린 PR #265(keep-gateway-conditions-on-save)가 모두 `BPMNXmlGenerator.vue` 를 고친다 — 서로 다른 자리(이 가지: 맨 위 import 한 줄 · `createSequenceEdges`, #265: 세 번째 import 줄 뒤 · 게이트웨이 변환 · `createGateway`)라 글자 충돌은 나지 않을 것으로 본다.
- 검증 · 2026-12-17 20:09 · 단계 A+B · 고칠 것 2 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-17 20:17 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-17 20:25 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)

## PR

- https://github.com/uengine-oss/process-gpt-vue3/pull/266 (가지 `feat/bpmn-back-edge-layout`)

## 영상

- 데모(실제 앱 · 모델 대역): https://youtu.be/rmzvU-JTqrI (1:31, 일부 공개, 가로 1920×1080). 이 작업 트리를 빌드한 Process GPT 화면 두 벌(고치기 전 · 고친 코드, 로컬 Supabase · completion)에 시험관리자로 로그인해, 고치기 전 코드에서 반려 선 두 개가 보이지 않고 끝 이벤트가 앞 열에 놓인 「구매 요청 승인」(가나정밀 — 지어낸 예시) → 고친 코드에서 왼쪽 프로세스 목록으로 같은 정의를 열면 반려 선이 그려짐 → ✏️ → 💾 → 버전 창 「저장」 → 저장된 정의 XML 의 반려 선 경로(DB 에서 읽어 화면 아래 상자로 표시) → 고친 생성기로 다시 만든 정의(발주 → 발주 결과 확인 → 발주 완료 차례로)를 보여 주었다. 대역: 모델이 정의를 만드는 단계 대신 같은 꼴의 정의 JSON 을 넣었고, 그림 XML 은 같은 생성기 코드(고치기 전 · 고친 코드)를 Chromium 에서 돌려 만들었다. 나레이션은 로컬 Qwen3-TTS(안치윤 복제).
- 구현 설명: https://youtu.be/JLBNsWwxxeg (2:21, 일부 공개). 문제(고치기 전 실제 화면 슬라이드) → 원인(되돌아가는 선의 대체 경로 (0,0) · 계층을 한 번만 매김) → 바뀐 곳(파일 다섯 개 · 새 모듈) → 반려 선의 길을 고르는 순서 → 새로 정한 것 · 고르지 않은 안 · 독립 검토 → 실제 화면(열 때 보정 · 고친 생성기) → 시험 결과 · 시험하지 않은 것 → 검수할 때. 나레이션은 로컬 Qwen3-TTS.
- 원본 폴더: `pgpt-pro/demo/product/bpmn-back-edge-layout-demo-ko/`(record.mjs — 앱은 이 작업 트리에서 `vite build` → `vite preview`), `pgpt-pro/demo/explain/`(slug `bpmn-back-edge-layout-ko`).
- 장면 사진: `openspec/specs/process-diagram-layout/e2e/results/bpmn-back-edge-layout-demo-ko-frame-01~04.webp`.

- 제작 파일 삭제 · 2026-12-17 20:31 · 지운 곳 27곳 · 약 86MB — `pgpt-pro/demo/product/bpmn-back-edge-layout-demo-ko/`(녹화 · 편집 · 나레이션 · 최종본), `pgpt-pro/demo/explain/` 의 `diagrams/bpmn-back-edge-layout-ko-*.html` 7 · `extra/bpmn-back-edge-layout-ko-*.png` 10 · `narration/bpmn-back-edge-layout-ko/` · `preview/bpmn-back-edge-layout-ko/` · `out/00-bpmn-back-edge-layout-ko.*` 4 · `out/segments/bpmn-back-edge-layout-ko/` · `scripts/bpmn-back-edge-layout-ko.json`, 업로드 기록 scratch. 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(ef3b932f)한 뒤 지웠다. git 이 추적하는 시험 사진 · 장면 사진은 남겼다.
- 검증 · 2026-12-17 20:30 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-17 20:33 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-17 20:35 · 단계 A+B · 통과 (verify.md)

## 검수 요청

- 검수 요청 · 2026-12-17 20:37
