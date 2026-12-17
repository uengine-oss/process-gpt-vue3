# 검증 — bpmn-back-edge-layout (2026-12-17 20:25 · 단계 A+B)

## 요약
proposal · 델타 스펙(새 capability `process-diagram-layout`, 요구 3개) · design · tasks를 읽었습니다. 기존 스펙 7개 가운데 관련된 `bpmn-artifact-display` · `deep-agent-process-generation`, 열린 change 2개, 바뀐 코드(`bpmnEdgeRoute.js` · `BPMNXmlGenerator.vue` · `graph-algorithm.js` · 열 때 보정을 붙인 세 화면)를 함께 봤습니다. 요구 · 설계는 대체로 맞습니다. 가장 큰 지적은 재사용(B1)입니다. 이미 있는 순수 직교 경로 계산 두 가지가 design 「고르지 않은 안」에 빠져 있습니다. 모델러 없이 상자와 장애물로 경로를 내는 `EdgeRouterOrthogonal.computeWaypoints`, 그리고 같은 `SugiyamaLayout` 안의 `findOrthogonalPath`입니다. 그래서 `routeSequenceFlow`가 근거 없는 두 번째 구현이 됩니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1-1 | proposal ↔ 델타 일치 | proposal 「What Changes」 3항목(경로 계산 · 열 때 보정 · 계층/피드백)이 요구 3개 「…그릴 수 있는 경로를 가진다」 · 「뒤 단계는 앞 단계보다 뒤에」 · 「…열 때 보정된다」에 하나씩 맞음. 「저장된 데이터는 사용자가 저장할 때 고침」도 같은 말 | ✅ | — |
| A1-2 | MUST 「가장 짧은 통로」 ↔ SHOULD 「레인 밖 · 포개짐 피함」 | spec 요구 1: 막히지 않은 통로 중 가장 짧은 것을 MUST로 고르라고 함. 그런데 `bpmnEdgeRoute.js:155-156`은 레인 밖(+5000) · 포개짐(×50) 벌점을 더함 → 막히지 않은 더 짧은 길보다 긴 길이 뽑힐 수 있음 | ⚠️ | 문구를 「가로지르지 않는 통로 가운데 길이 + 벌점이 가장 작은 것」으로 맞춤 |
| A1-3 | 자기 자신으로 돌아오는 선 | spec 요구 1은 되돌아가는 선이 「위 · 아래 변에서 나간다」고 함. design 「드문 경우」 · 코드(`:96-106`)는 오른쪽 변에서 나가 위 변으로 들어옴 | ⚠️ | 스펙에 「자기 자신으로 돌아오는 선은 예외」 한 줄을 넣음 |
| A2-1 | 실패 · 빈 상태 · 같은 일 두 번 | 요구 3 시나리오 「고칠 수 없는 XML 은 그대로 연다」. 다시 보정해도 결과가 같은지는 `bpmnEdgeRoute.test.js:148`에서 확인. 「열기만 하면 바뀐 것으로 보지 않는다」 시나리오 있음 | ✅ | — |
| A2-2 | 서브프로세스 안 선 · 다른 보정 화면의 시나리오 | 요구 1 본문은 「서브프로세스 안의 선」을, 요구 3은 「연결된 프로세스 펼쳐보기 · 인스턴스 그림 · 비교 화면 「전」」을 대상으로 적음. 시나리오는 정의 화면만 있음 | ⚠️ | 펼친 서브프로세스 안 선 1개 · 인스턴스 그림 보기 1개 시나리오를 보탬 |
| A3-1 | 성능 · 한도 | design 「비용」: 파싱 1회, 요소 100개 기준 선 하나에 약 1 ms | ✅ | — |
| A3-2 | 공개 저장소의 테넌트 이름 | proposal 「요청」에 「테넌트 oqt」가 그대로 있음(record.md에는 「시험 테넌트 oqtfix」) | ⚠️ | 실제 고객 테넌트인지 확인 못 함. 일반 이름(「로컬 시험 테넌트」)으로 바꿈 |
| A3-3 | 권한 · 여러 테넌트 · 설정 | 화면에서만 도는 순수 계산이고 새 환경 변수가 없음(design 「여러 사용자 · 여러 대」) | ✅ | — |
| A4-1 | 기존 스펙과 충돌 | `bpmn-artifact-display` 「저장된 프로세스 미리보기의 process_id 경유」(열 때 생성)와 `deep-agent-process-generation`의 「BPMN flow … restored」는 그림(DI)만 고치는 이 change와 부딪치지 않음. 같은 capability가 따로 있지도 않음 | ✅ | — |
| A4-2 | MODIFIED 옮김 | 델타가 ADDED뿐이라 해당 없음 | ✅ | — |
| A5-1 | `handover-driven-process-identification` | `process-identification` 「The discovered process renders in the existing BPMN modeler」 — `HandoverMiningDetail.vue`가 `createBpmnXml`을 부름. 계층 규칙이 바뀌는 영향은 design 「Risks」에 적혀 있음 | ⚠️ | 두 change를 병합한 뒤 도출 화면 확인(이미 적혀 있음) |
| A5-2 | `handover-artifact-worktree` | 산출물 저장소 · 브랜치만 바꾸고 그림 · 생성기와는 겹치지 않음 | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1-1 | 직교 경로 계산이 두 번째 구현임 | `src/components/autoLayout/edge-router-orthogonal.js:346` `EdgeRouterOrthogonal.computeWaypoints(source, target, obstacles, options)`는 모델러 없이 상자 · 장애물로 직교 경로를 내는 순수 함수이고, `BpmnUengine.vue:103`에서 이미 불러 옴. `graph-algorithm.js:1312` `findOrthogonalPath`도 같은 배치 안에서 앞으로 가는 선을 장애물을 피해 그림. design 「고르지 않은 안」은 세 가지(`spRouteInternalFeedback` · `sequence-flow-final-layouter` · `structured-layout`)만 다루고 이 둘은 빠짐 | ❌ | 둘 중 하나를 다시 쓴다(예: 피드백 선도 `generateEdgeCoordinates`에서 경로를 받게 하거나 `computeWaypoints`에 상자를 넘김). 못 쓰면 그 까닭을 design에 적고 「합칠 계획」에 넣음. 참고할 기존 기록: `bpmn-waypoints-refresh.js:5` 「레인/참가자 규칙 불일치」, 실패 때 오른쪽→왼쪽 직선 |
| B1-2 | `SugiyamaLayout` · 읽기 직전 변환 자리 | design 「재사용한 모듈」: 계층 · 피드백만 고치고, 보정은 `uengineJsonElementToAttr`와 같은 자리에 붙임(`BpmnUengine.vue:2086`) | ✅ | — |
| B2-1 | 같은 상태를 두 곳에서 다룸 | 화면 쪽에서 읽은 뒤 waypoint를 다시 계산하는 곳(`BpmnWaypointsRefresh` · `layoutConnection`)은 .vue에서 부르지 않음. 보정은 `importXML` 전 한 곳뿐 | ✅ | — |
| B2-2 | 떠날 때 확인 창 계약 | `ProcessDefinitionChat.vue:762-775`가 `lastSavedXML`로 비교함 — design 「열기는 편집이 아님」과 맞음 | ✅ | — |
| B2-3 | 생성기를 부르는 다른 화면 | `createBpmnXml`을 부르는 곳: `ChatRoomPage` · `ProcessFeedback` · `ProcessDefinitionModule` · `ProcessDefinitionChat` · `HandoverMiningDetail`. 계층 규칙 변경이 모두에 미치는데, Risks는 도출 화면과 옛 자동 정렬만 적음 | ⚠️ | Risks에 영향받는 화면 목록을 보탬 |
| B3-1 | design 형식 | classDiagram · sequenceDiagram · 「배포 변화 없음」 · 「여러 사용자 · 여러 대」 절이 모두 있음 | ✅ | — |
| B3-2 | 뜻을 코드로 읽음 | 변경 코드의 정규식은 `/BPMNEdge/.test(xml)`(`bpmnEdgeRoute.js:249`) 하나이고 XML 구조를 보는 것이라 허용됨. 사람 말을 읽는 코드는 없음 | ✅ | — |
| B3-3 | 헌법 파일 | `openspec/config.yaml` · `openspec/schemas/*` · `CLAUDE.md` · `AGENTS.md`가 이 작업 트리에 없음. 기존 스펙도 8개가 아니라 7개임 | ⚠️ | 확인 못 함. 사용자 원칙으로만 판정함 |
| B4-1 | 요구 ↔ 설계 | 요구 1 → 「되돌아가는 선 경로」 · 「출발 · 도착 위치가 없는 선」. 요구 2 → 「계층은 위상 순서」 · 「피드백 DFS」. 요구 3 → 「열 때 보정」 · 「열기는 편집이 아님」 · 「저장된 데이터」. 설계가 요구에 없는 일을 하지는 않음 | ✅ | — |
| B4-2 | 보정 대상 화면 | 요구 3이 말한 화면이 모두 붙어 있음: `BpmnUengine.vue:360,470,2086` · `BpmnUengineViewer.vue:331` · `ProcessFeedbackCompare.vue:183`. 붙지 않은 `importXML`은 `BpmnUengineViewer.vue:459`(파싱만) · `BpmnLLM.vue`(템플릿에서 안 씀)뿐 | ✅ | — |

## 고칠 것
1. (B1-1) `routeSequenceFlow`는 이미 있는 순수 직교 경로 계산과 같은 일을 하는 두 번째 구현입니다. 대상은 `edge-router-orthogonal.js`의 `EdgeRouterOrthogonal.computeWaypoints`, 그리고 `graph-algorithm.js` `SugiyamaLayout.generateEdgeCoordinates`의 `findOrthogonalPath`입니다. 둘 중 하나를 다시 쓰세요. 못 쓰면 design 「고르지 않은 안」에 까닭을 적고 「합칠 계획」에 넣으세요.

## 사람에게 물을 것
없음

판정: 고칠 것 1 · 물을 것 0

<!-- spec-check · 2026-12-17 20:25 · 단계 all · 모델 opus · 122초 · docs=432a5d39c5c83a70 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
