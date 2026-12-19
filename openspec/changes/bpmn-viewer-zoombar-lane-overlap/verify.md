# 검증 — bpmn-viewer-zoombar-lane-overlap (2026-12-19 12:36 · 단계 A+B)

## 요약
proposal · 스펙 델타(`process-diagram-viewer-layout`) · design · tasks와, 바뀐 코드(`BpmnUengineViewer.vue`, `canvasOverlayFit.js`), e2e 시험, 그리고 열린 change #271을 읽었습니다. #271의 `canvasOverlayFit`을 그대로 다시 써서 두 번째 구현은 없습니다. 원칙을 어긴 곳도 찾지 못했습니다.
주의할 점은 세 가지입니다. 시나리오 2의 「가운데에 놓아야(MUST)」와 「옮겨야(MUST)」가 서로 부딪칩니다. 풀이 여럿일 때 생기는 예외가 design Risks에만 있고 스펙의 MUST NOT 예외에는 없습니다. `canvasOverlayInsets` 메서드가 편집기 코드와 한 줄도 다르지 않게 복사돼 있습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | proposal과 델타가 같은 말을 함(세 맞춤 · 밝은/밤 테마 · 가로/세로 레인 · `canvasOverlayFit` 재사용) | proposal.md 「What Changes」 ↔ spec 「그림 보기의 화면 맞춤은 확대 막대를 피해…」 | ✅ | — |
| A1 | 시나리오 「진행 중 할 일에서 지금 단계에 맞춰도…」의 THEN은 지금 단계를 「띠 아래 자리의 가운데」에 두라고 함(MUST). 그런데 바로 이어 끝 띠를 옮기라고 함(MUST). 옮기고 나면 지금 단계는 가운데에 있지 않음 | spec 시나리오 2 · `canvasOverlayFit.js:149` | ⚠️ | 「가운데에 놓은 뒤, 끝 띠가 걸치면 옮긴다(이때 가운데에서 벗어날 수 있다)」처럼 순서와 결과를 함께 적기 |
| A1 | 요구 본문의 MUST NOT 예외는 ①·② 둘뿐임. design Risks에는 「위아래로 쌓인 풀 사이의 이름 줄은 따로 보지 않는다」가 있음. 이 경우 MUST NOT을 지킬 수 없는데 스펙 예외에 빠져 있음 | design.md 「Risks」 ↔ spec 요구 본문 | ⚠️ | 스펙 예외에 ③으로 넣기(design에 까닭은 적혀 있음) |
| A2 | 처음 맞춤 · 지금 단계 맞춤 · 띠 0 · 시험 데이터 정리 시나리오가 있음 | spec 시나리오 1~4 | ✅ | — |
| A2 | 요구에는 확대 막대 「맞춤」(`resetZoom`)과 좌표계 고침(`getAbsoluteBBox` → `getDiagramContentBounds`)이 들어 있음. 이를 확인하는 시나리오는 없음(이미 줄여 둔 화면에서 「맞춤」을 누르는 경우) | spec 요구 본문 · `BpmnUengineViewer.vue:594` | ⚠️ | 「줄인 뒤 맞춤을 눌러도 레인 이름이 막대와 겹치지 않는다」 시나리오를 더하거나, 시험하지 않은 범위라고 적기 |
| A2 | 그림 보기는 읽기 전용이어서 취소 · 권한 없음 · 동시 실행 흐름은 해당하지 않음 | proposal 「What Changes」 | ✅ | — |
| A3 | 휴대폰 폭은 SHOULD로 두고 따로 확인한다고 까닭을 적음 | spec 요구 본문 「휴대폰 폭…」 | ⚠️ | 위임 판단으로 적혀 있음. 후속 확인 항목으로 남기기 |
| A3 | 권한 · 테넌트 · 설정 값: 저장되는 데이터 변화 없음(MUST NOT). 새 앱 환경 변수 없음(`E2E_*`는 시험 전용) | spec 요구 본문 · e2e spec.ts:25-39 | ✅ | — |
| A3 | 시험이 남기는 상태 이력(`todolist_status_history`)은 지울 수 없어 할 일 id만 알림 | spec 시나리오 4 · e2e spec.ts:15-16 | ⚠️ | 시험 테넌트에 남는 감사 기록을 정리하는 절차를 문서에 남기기 |
| A3 | 공개 저장소: 시나리오에 정의 이름 「휴가 신청 (가나정밀)」이 있음. 시험 코드는 `ssf_leave_request`와 지어낸 사람 이름만 씀 | spec 시나리오 1 · e2e spec.ts:38,166 | ⚠️ | 확인 못 함: 「가나정밀」이 실제 고객 이름이 아닌지 확인하기(지어낸 이름이라면 그대로 둠) |
| A4 | 기존 스펙 7개(`openspec/specs/*`)를 `BpmnUengineViewer`, 확대 막대, zoom으로 찾아 봤으나 겹치는 것 없음. 새 capability라 MODIFIED 없음 | `openspec/specs/bpmn-artifact-display/spec.md` 등 | ✅ | (요청문에는 스펙이 9개라고 했지만 실제로는 7개만 있음) |
| A5 | #271 `bpmn-toolbar-lane-overlap`과 같은 모듈(`canvasOverlayFit.js`)을 바꾸고, 같은 규칙(60% 상한 · 띠 0이면 예전 식)을 두 capability에 각각 적음 | #271 spec 「화면 맞춤은 캔버스 위 도구를 피해…」 · proposal 「#271 위에 쌓고 다음에 병합」 | ⚠️ | 병합 순서는 적혀 있음. 60% 상한과 띠 0 규칙이 한쪽만 바뀌지 않도록, 델타에서 「#271 요구를 따른다」로 참조만 하는 것을 생각해 볼 것 |
| A5 | `handover-artifact-worktree` · `handover-driven-process-identification`: 같은 화면 · 모듈을 다루지 않음(이름과 범위로 판단, 본문은 확인 못 함) | `openspec/changes/*` | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | `overlayInsets` · `fitViewboxWithin` · `findOverlayRects`를 import해서 그대로 씀. 맞춤 함수를 새로 만들지 않음 | `BpmnUengineViewer.vue:149` · `canvasOverlayFit.js` | ✅ | — |
| B1 | `canvasOverlayInsets()`가 편집기의 메서드를 그대로 복사한 것임(같은 일을 하는 코드가 두 벌) | `BpmnUengine.vue:2634-2640` ↔ `BpmnUengineViewer.vue:752-758` | ⚠️ | `canvasOverlayFit.js`에 `insetsForContainer(container, rect)` 같은 함수를 하나 두고 두 컴포넌트가 함께 부르기 |
| B1 | `nudgeEdgesOutOfBands`를 공용 모듈에 더하고 단위 시험 4개를 붙임 | `canvasOverlayFit.js:130-150` · tasks 3.3 | ✅ | — |
| B2 | 저장 데이터와 서버 계약은 그대로이고 viewbox만 바뀜. 막대의 스타일 줄은 건드리지 않아 #267과 겹치지 않음 | design.md 「결정」 | ✅ | — |
| B2 | 부모 화면의 `data-canvas-overlay`를 `document` 전체에서 찾음. 그래도 `overlayInsets`가 캔버스와 겹치지 않는 상자는 빼므로, 다른 화면에 있는 막대 때문에 잘못 맞춰지지는 않음 | `BpmnUengineViewer.vue:756` · `canvasOverlayFit.js:52` | ✅ | — |
| B3 | 사람 말의 뜻을 정규식이나 낱말로 읽는 코드 없음. 화면 좌표 계산뿐임 | `canvasOverlayFit.js` 전체 | ✅ | — |
| B3 | design 형식: classDiagram · sequenceDiagram · 「배포 변화는 없다」 · 「여러 사용자 · 여러 대」 절이 모두 있음 | design.md 「그림」 · 「여러 사용자 · 여러 대」 | ✅ | — |
| B3 | 헌법 문서 `openspec/config.yaml`과 `openspec/schemas/*`가 이 작업 트리에 없음(`openspec/AGENTS.md` · `project.md`만 있음) | Glob `openspec/*` | ⚠️ | 확인 못 함: config rules와 견줄 수 없었음. 사용자가 정한 원칙과 AGENTS.md를 기준으로 봄 |
| B4 | 요구의 세 맞춤이 코드 세 곳과 맞음(`fitDiagramToViewport` `:726-730`, `resetZoom` `:594-610`, `focusOnTasks` `:1240-1250`) | BpmnUengineViewer.vue | ✅ | — |
| B4 | 「풀이 여럿이면 위 · 아래 끝만 본다」는 설계의 한계가 요구의 MUST NOT 예외에 없음(A1 두 번째 줄과 같은 문제) | design.md 「Risks」 | ⚠️ | A1에서 적은 대로 스펙에 예외 ③을 넣기 |
| B4 | 「그림 보기를 쓰는 다른 화면(인스턴스 진행 · 버전 비교)도 같은 규칙으로 맞춘다」고 했으나, 실제 화면 시험은 할 일 「프로세스」 탭만 함 | design.md 「Risks」 마지막 줄 | ⚠️ | 다른 화면은 시험하지 않았다는 것을 PR 본문에 남기거나, 한 화면 정도는 사진으로 확인하기 |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-19 12:36 · 단계 all · 모델 opus · 84초 · docs=00fd6e25fe2cf4a6 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
