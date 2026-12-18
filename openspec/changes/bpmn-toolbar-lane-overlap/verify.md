# 검증 — bpmn-toolbar-lane-overlap (2026-12-19 01:23 · 단계 A+B)

## 요약
읽은 문서는 proposal, 스펙 델타, design, tasks, record, 지난 verify입니다. 스펙 델타는 새 capability `process-definition-editor-layout`의 ADDED 1개입니다. 바뀐 코드(`canvasOverlayFit.js`, `BpmnUengine.vue`의 `safeZoom` · `resetZoom` · `fitDiagramToViewport` · `canvasOverlayInsets`, `ProcessDefinition.vue`)와 `BpmnUengine*`를 import하는 곳도 모두 Grep했습니다. 지난 회차의 ❌(번지는 화면 목록이 사실과 다름)는 design 「다른 화면에도 번지는 것」과 tasks 3.6에 실제 import대로 고쳐져 있습니다. 남은 것은 ⚠️뿐입니다. 시나리오 「위 띠는 그대로」가 코드와 조금 다르고, sequenceDiagram이 없고, 실제 정의 화면 시험을 아직 돌리지 못했습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1-1 | 겹침 금지(MUST NOT)와 60% 예외(MAY) | spec 「화면 맞춤은 캔버스 위 도구를 피해 풀 · 레인 이름을 보인다」 본문의 예외와 시나리오 「낮은 창에서는 …」은 `canvasOverlayFit.js:56-57`과 맞습니다. 1024 시나리오의 띠는 56+220으로 60% 안쪽이라 서로 부딪치지 않습니다(record 「시험」) | ✅ | — |
| A1-2 | 「위 띠는 그대로 둔다」와 코드 | 시나리오 「낮은 창 …」은 위 띠를 그대로 둔다고 적었습니다. 하지만 `canvasOverlayFit.js:58` `if (top > limit) top = limit`는 위 띠 하나만으로 60%를 넘으면 위 띠도 줄입니다(지난 회차 지적이 그대로 남음) | ⚠️ | 시나리오에 「위 띠만으로 60%를 넘으면 위 띠를 60%로 줄인다」를 덧붙입니다 |
| A1-3 | 띠 0이면 예전과 같음, safeZoom 좌표 고침 | 「띠를 피하는 맞춤 식」으로 범위를 좁혔고, safeZoom이 달라지는 것은 「뜻한 변화」로 적었습니다. design 「결정」도 같은 말을 합니다 | ✅ | — |
| A1-4 | proposal과 델타가 같은 말을 하는가 | proposal은 「도구 막대 자리나 처음 화면 맞춤」을 고친다고 했고, 델타는 맞춤만 바꿉니다. 자리를 옮기는 안은 design 「고르지 않은 안」에 까닭과 함께 있습니다 | ✅ | — |
| A2-1 | 관찰 가능한 결과 · 시나리오 | 시나리오가 7개입니다. 폭 2 × 테마 2 × 모드 2, 최소 지도 닫힘, 도구 없음, 낮은 창, 실제 화면을 다룹니다. 결과는 모두 글자 상자가 겹치는지라는 잴 수 있는 값입니다 | ✅ | — |
| A2-2 | 실제 정의 화면 시나리오를 아직 확인하지 않음 | tasks 3.4 · 3.6이 `[ ]`입니다. 이 시험은 env가 없으면 건너뜁니다(`bpmn-toolbar-lane-overlap.spec.ts:208`). record 「물을 것」에 까닭이 적혀 있습니다 | ⚠️ | 시험 계정을 받으면 돌리고 결과를 record에 남깁니다 |
| A2-3 | 같은 일을 두 번 · 확대 뒤 | `scheduleFitDiagramToViewport`(`BpmnUengine.vue:2641`)는 같은 식을 네 번 다시 불러도 결과가 같습니다. 확대 · 이동 뒤에는 이 규칙을 쓰지 않는다고 design 「Risks」에 적혀 있습니다 | ✅ | — |
| A3-1 | 권한 · 여러 사용자 · 설정 · 다국어 | design 「여러 사용자 · 여러 대」: viewbox만 바뀌고 XML · DI · 서버는 그대로입니다. 새 환경 변수와 새 문구는 없습니다(`E2E_*`는 시험 전용). 휴대폰 폭은 범위 밖이라고 까닭과 함께 적혀 있습니다 | ✅ | — |
| A3-2 | 공개 저장소 정보 | record.md 「물을 것」에 시험 테넌트 이름 `oqtfix`가 남아 있습니다(실제 고객인지는 확인 못 함) | ⚠️ | 「시험 테넌트」로 일반화합니다 |
| A4-1 | 기존 스펙과의 충돌 · 중복 | `openspec/specs/*/spec.md` 7개에서 minimap · lane · 레인 · BpmnUengine · viewbox · palette · ProcessDefinition을 Grep했고 0건입니다. ADDED만 있어 MODIFIED로 옮길 원래 요구도 없습니다 | ✅ | — |
| A4-2 | 기존 스펙 수 | 지시는 8개라고 했지만 실제 spec.md는 7개입니다. `process-definition-editor-layout/`에는 e2e 결과 사진만 있습니다 | ⚠️ | 확인 못 함. archive 때 spec.md가 생기는지 확인합니다 |
| A5 | 열린 change와 겹침 | `handover-artifact-worktree` · `handover-driven-process-identification`에서 같은 낱말 Grep이 0건입니다. PR #266 · #267과는 줄이 겹치지 않는다고 record 「확인할 것」에 적혀 있습니다 | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1-1 | 맞춤 식을 한 곳으로 모음 | 세 맞춤이 모두 `fitViewboxWithin`(`canvasOverlayFit.js:72`)을 부릅니다(`BpmnUengine.vue:1695`, `:2495`, `:2611`). diagram-js `fit-viewport`에는 띠 인자가 없어 새 함수가 필요합니다 | ✅ | — |
| B1-2 | safeZoom이 기존 함수를 다시 씀 | `BpmnUengine.vue:1685`가 기존 `getDiagramContentBounds()`를 부릅니다. 두 번째 구현이 없습니다 | ✅ | — |
| B1-3 | Viewer에 같은 결함이 남음 | `BpmnUengineViewer.vue:596`은 아직 `getAbsoluteBBox`(화면 좌표)를 씁니다. design은 Viewer에 「이 수정이 닿지 않는다」고만 적었고, 같은 결함이 남는다는 점과 범위 밖인 까닭은 적지 않았습니다 | ⚠️ | 범위 밖이라고 까닭과 함께 적고, 뒤 change에서 Viewer도 `canvasOverlayFit.js`를 쓰게 합니다 |
| B2-1 | 번지는 화면 목록 | design 「다른 화면에도 번지는 것」의 `ProcessDefinition.vue:404` · `BpmnUengineField.vue:132` · `ProcessHierarchyDesigner.vue:1138` · e2e 셋은 Grep한 실제 import와 맞습니다. Viewer를 쓰는 화면은 「닿지 않음」으로 바로잡혔습니다 | ✅ | — |
| B2-2 | 부모 표시를 문서 전체에서 찾음 | `BpmnUengine.vue:2638`입니다. 캔버스와 겹치는 것만 센다는 까닭이 design 「부모 화면 표시를 문서 전체에서 찾는 것」에 적혀 있습니다(위임 판단) | ⚠️ | 그대로 둡니다 |
| B2-3 | 기존 계약 | XML · DI, 최소 지도 열림 기억(`process-gpt:bpmn:minimap-open`), `<style>`은 바뀌지 않았습니다. 띠가 없으면 `resetZoom`은 예전과 같습니다(`:2493`) | ✅ | — |
| B3-1 | 뜻을 낱말 · 정규식으로 읽는 코드 | 바뀐 코드는 DOM 상자 좌표와 CSS 선택자 · `data-` 표시(구조)만 씁니다. 사람 말이나 문구를 읽지 않습니다 | ✅ | — |
| B3-2 | design 형식 | classDiagram, 「배포 변화는 없다」, 「여러 사용자 · 여러 대」 절은 있습니다. 호출 순서 그림이 sequenceDiagram이 아니라 flowchart입니다(지난 회차 지적이 그대로 남음) | ⚠️ | 정의 열기 → safeZoom · resetZoom → canvasOverlayInsets → canvas.viewbox 순서를 sequenceDiagram으로 덧붙입니다 |
| B3-3 | 헌법 파일 | `openspec/config.yaml` · `schemas/*/schema.yaml` · `CLAUDE.md`가 없고 `openspec/AGENTS.md`만 있습니다 | ⚠️ | 확인 못 함. 사용자 원칙으로 대신 검토했습니다 |
| B4-1 | 요구와 설계가 맞는가 | 요구의 맞춤 계기(처음 열기 · 「맞춤」 · Ctrl+0 · 방향 바꾸기)가 세 함수와 맞습니다. 요구의 도구 목록도 `CANVAS_OVERLAY_SELECTORS`(`canvasOverlayFit.js:18`)와 같습니다. 단위 시험 · Playwright가 시나리오마다 있습니다(tasks 3.1 · 3.2) | ✅ | — |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-19 01:23 · 단계 all · 모델 opus · 69초 · docs=e2cc065ea31ac616 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
