## 1. 재현 · 원인

- [x] 1.1 고치기 전 코드로 실제 화면에서 재현 — 예전 생성기가 만든 「구매 요청 승인」(지어낸 회사) XML 을 시험 테넌트에 넣고 정의 화면을 열어, 반려 선 두 개가 그려지지 않고(이름표만 왼쪽 위) 「발주 결과 확인」 · 끝 이벤트가 「발주」 앞 열에 놓여 선이 포개지는 것을 사진으로 남김
- [x] 1.2 같은 결함이 로컬 DB 의 대화 생성 정의 6건(로컬 시험 테넌트의 12-13 시험 원본 포함)에 있음을 확인 — 되돌아가는 선 7개가 (0,0)-(0,0)
- [x] 1.3 원인 ① 경로 없는 선의 대체 계산이 `offsetPos`(중심 x/y 없음)를 읽어 (0,0) ② `assignLayers` BFS 가 늦게 올라간 계층을 뒤 노드에 전하지 않음 ③ 피드백 DFS 를 노드 배열 순서로 시작

## 2. 고치기

- [x] 2.1 새 모듈 `src/utils/bpmnEdgeRoute.js` — `isDegenerateWaypoints` · `routeSequenceFlow`(직교 경로, 되돌아가는 선은 요소를 피하는 위 · 아래 통로) · `repairDegenerateEdgesInXml`(그릴 수 없는 선만 채움)
- [x] 2.2 `BPMNXmlGenerator.createSequenceEdges` — 배치 경로가 없는 선(되돌아가는 선 · 서브프로세스 안 선)을 요소 위치로 계산
- [x] 2.3 `graph-algorithm.js` — `assignLayers` 위상 순서(가장 긴 경로) · `markFeedbackEdges` 시작 이벤트부터
- [x] 2.4 열 때 보정 — `BpmnUengine`(첫 읽기 · `bpmn` 변경 읽기 · 연결된 프로세스 펼쳐보기) · `BpmnUengineViewer`(그림 보기) · `ProcessFeedbackCompare`(「전」 그림 다시 읽기)
- [x] 2.5 독립 검토 뒤 — 그릇(펼친 서브프로세스) 장애물 제외 · 막힌 통로 · 자기 자신으로 돌아오는 선 · 드문 대체 경로도 직교

## 3. 시험 · 증거

- [x] 3.1 단위 `src/utils/bpmnEdgeRoute.test.js`(11) · `src/components/autoLayout/graph-algorithm.test.js`(2) · `src/components/BPMNXmlGenerator.layout.test.js`(6 — 실제 생성기를 esbuild 로 묶어 가로 · 세로 흐름) — 새 시험 8건(graph-algorithm 2 · 생성기 6)은 고치기 전 코드(origin/main)에서 모두 실패함을 확인
- [x] 3.2 전체 단위 시험 — 결과는 record.md 「시험」. 실패 5건은 origin/main 에서도 같은 `ChatRoomPage.serverContent.test.js`
- [x] 3.3 Playwright `playwright/e2e/process-definition-editing/bpmn-back-edge-layout.spec.ts`(실제 앱 · 실제 백엔드 · 시험 테넌트) — 고치기 전 빌드(비교) · 고친 빌드
- [x] 3.4 화면 사진 `openspec/specs/process-diagram-layout/e2e/results/bpmn-back-edge-layout/{before-fix,after-fix}/` — PC · 좁은 창 밤 테마 · 휴대폰
- [x] 3.5 스펙 델타 · design.md · record.md, spec-check
- [x] 3.6 시험 · 시연 정의와 저장 때 생긴 행 지움
