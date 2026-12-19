# 검증 — bpmn-toolbar-lane-overlap (2026-12-19 09:26 · 단계 A+B)

## 요약
proposal, 스펙 델타(새 capability `process-definition-editor-layout`의 ADDED 요구 1개), design, tasks, record를 읽었습니다. 바뀐 코드 `canvasOverlayFit.js`와 `BpmnUengine.vue`의 `safeZoom` · `resetZoom` · `fitDiagramToViewport` · `canvasOverlayInsets`도 직접 읽었습니다. 기존 스펙 7개와 열린 change 2개에는 부딪치는 것이 없습니다. 원칙 위반도 없습니다.

남은 것은 ⚠️뿐입니다.
- 「맞춤」 단추 · Ctrl+0 · 방향 바꾸기 뒤의 맞춤을 확인하는 시나리오와 시험이 없습니다.
- 시나리오의 「위 띠는 그대로」가 코드와 조금 다릅니다.
- design에 sequenceDiagram이 없습니다.
- 프로세스 체계 설계 화면의 회귀 확인(tasks 3.6)이 아직 남았습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1-1 | 겹침 금지(MUST NOT)와 60% 예외(MAY) | 요구 「화면 맞춤은 캔버스 위 도구를 피해 풀 · 레인 이름을 보인다」의 본문 예외와 시나리오 「낮은 창에서는 …」은 `canvasOverlayFit.js:56-57`과 맞습니다. 1024·1440 시나리오는 60% 안쪽이라 서로 부딪치지 않습니다 | ✅ | — |
| A1-2 | 「위 띠는 그대로 둔다」와 코드가 다름 | 시나리오 「낮은 창 …」은 위 띠를 그대로 둔다고 적었습니다. 하지만 `canvasOverlayFit.js:58`(`if (top > limit) top = limit`)은 위 띠 하나만으로 60%를 넘으면 위 띠도 줄입니다 | ⚠️ | 시나리오에 「위 띠만으로 60%를 넘으면 위 띠를 60%로 줄인다」를 덧붙입니다 |
| A1-3 | proposal과 델타가 같은 말을 하는가 | proposal 「What Changes」는 「도구 막대 자리나 처음 화면 맞춤」을 고친다고 했고, 델타는 맞춤만 바꿉니다. 도구 막대를 옮기는 안은 design 「고르지 않은 안」에 까닭과 함께 있습니다. safeZoom의 좌표 고침은 「뜻한 변화」로 적혀 있습니다 | ✅ | — |
| A2-1 | 관찰 가능한 결과 · 시나리오 | 시나리오가 7개입니다. 폭 · 테마 · 모드, 최소 지도 닫힘, 띠 0, 낮은 창, 실제 정의 화면을 다룹니다. 결과는 모두 글자 상자가 겹치는지라는 잴 수 있는 값입니다. 실제 화면 시험은 tasks 3.4에서 끝났습니다(고치기 전 12곳 · 18곳 → 고친 뒤 0곳) | ✅ | — |
| A2-2 | 「맞춤」 단추 · Ctrl+0 · 방향 바꾸기 시나리오가 없음 | 요구 본문은 이 세 계기에도 MUST를 겁니다. 하지만 시나리오는 모두 「처음 연다」뿐입니다. `bpmn-toolbar-lane-overlap.spec.ts`에도 Ctrl · 맞춤 단추 · resetZoom을 쓰는 곳이 없습니다(Grep 0건) | ⚠️ | 「맞춤 단추를 누르거나 Ctrl+0을 누른 뒤에도 레인 이름이 도구와 겹치지 않는다」 시나리오와 e2e 하나를 더합니다 |
| A2-3 | 같은 일을 두 번 · 확대한 뒤 | `scheduleFitDiagramToViewport`(`BpmnUengine.vue:2641`)는 같은 식을 네 번 불러도 결과가 같습니다. 확대 · 이동한 뒤에는 이 규칙을 쓰지 않는다고 design 「Risks」에 적혀 있습니다 | ✅ | — |
| A3-1 | 권한 · 여러 대 · 설정 · 다국어 · 휴대폰 | 화면 자리(viewbox)만 바뀌고 XML · DI · 서버는 그대로입니다. 새 환경 변수와 새 문구는 없습니다. 휴대폰 폭은 까닭과 함께 범위 밖으로 적혀 있습니다 | ✅ | — |
| A3-2 | 공개 저장소 정보 | record.md 「시험」 · 「영상 요청」에 시험 테넌트 이름 `oqtfix`와 시험 포트 · 설정이 남아 있습니다. 실제 고객인지는 확인 못 했습니다 | ⚠️ | 「시험 테넌트」로 일반화합니다 |
| A4-1 | 기존 스펙과의 충돌 · 중복 | `openspec/specs/*/spec.md` 7개에서 레인 · 최소 지도 · 팔레트 · fit-viewport · BpmnUengine을 Grep했고 0건입니다. `bpmn-artifact-display`도 미리보기 복원만 정해 겹치지 않습니다. ADDED만 있어 옮길 원래 요구도 없습니다 | ✅ | — |
| A4-2 | 기존 스펙 수 | 지시는 8개라고 했지만 spec.md는 7개입니다. `openspec/specs/process-definition-editor-layout/`에는 e2e 사진만 있고 spec.md는 없습니다 | ⚠️ | archive 때 spec.md가 생기는지 확인합니다 |
| A5 | 열린 change와 겹침 | `handover-artifact-worktree` · `handover-driven-process-identification`에서 BpmnUengine · ProcessDefinition · 레인을 Grep했고 관련 0건입니다(「맞춤」은 다른 뜻). PR #266 · #267과는 `git merge-tree`로 충돌이 없다고 record 「확인할 것」에 적혀 있습니다 | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1-1 | 맞춤 식을 한 곳으로 모음 | 세 맞춤이 모두 `fitViewboxWithin`(`canvasOverlayFit.js:72`)을 부릅니다(`BpmnUengine.vue:1695` · `:2495` · `:2611`). diagram-js `fit-viewport`에는 띠 인자가 없어 새 함수가 필요합니다 | ✅ | — |
| B1-2 | safeZoom이 기존 함수를 다시 씀 | `BpmnUengine.vue:1685`가 기존 `getDiagramContentBounds()`(`:2545`)를 부릅니다. 두 번째 구현이 없습니다 | ✅ | — |
| B1-3 | 읽기 전용 그림에 같은 결함이 남음 | `BpmnUengineViewer.vue:596`은 아직 `getAbsoluteBBox`(화면 좌표)를 씁니다. 같은 이름의 `getDiagramContentBounds`도 따로 있습니다(`:688`). design 「Risks」는 확대 막대 겹침만 범위 밖으로 적었고, 좌표 결함이 남는다는 점은 적지 않았습니다 | ⚠️ | 범위 밖이라는 까닭을 적고, 다음 change에서 Viewer도 `canvasOverlayFit.js`를 쓰게 합니다 |
| B2-1 | 다른 화면에 번지는 것 | design 「다른 화면에도 번지는 것」에 ProcessDefinition · BpmnUengineField · ProcessHierarchyDesigner · e2e 셋이 적혀 있습니다. 프로세스 체계 설계 화면의 회귀 확인(tasks 3.6)은 아직 `[ ]`입니다 | ⚠️ | 시험 계정으로 3.6을 확인하고 record에 남깁니다 |
| B2-2 | 부모 표시를 문서 전체에서 찾음 | `BpmnUengine.vue:2638`입니다. 캔버스와 겹치는 상자만 센다는 까닭이 design 「부모 화면 표시를 문서 전체에서 찾는 것」에 적혀 있습니다(위임 판단) | ⚠️ | 그대로 둡니다 |
| B2-3 | 기존 계약 | XML · DI, 최소 지도 열림 기억(`process-gpt:bpmn:minimap-open`), `<style>`은 바뀌지 않았습니다. 띠가 없으면 `resetZoom`은 예전과 같습니다(`:2493`) | ✅ | — |
| B3-1 | 뜻을 낱말 · 정규식으로 읽는 코드 | 바뀐 코드는 DOM 상자 좌표와 CSS 선택자 · `data-canvas-overlay` 표시(구조)만 씁니다. 사람 말이나 문구는 읽지 않습니다 | ✅ | — |
| B3-2 | design 형식 | classDiagram, 「배포 변화는 없다」, 「여러 사용자 · 여러 대」 절은 있습니다. 호출 순서 그림은 sequenceDiagram이 아니라 flowchart입니다 | ⚠️ | 정의 열기 → safeZoom · resetZoom · fitDiagramToViewport → canvasOverlayInsets → canvas.viewbox 순서를 sequenceDiagram으로 덧붙입니다 |
| B3-3 | 헌법 파일 | `openspec/config.yaml` · `schemas/*/schema.yaml` · `CLAUDE.md`가 없고 `openspec/AGENTS.md`만 있습니다. 사용자 원칙으로 대신 검토했습니다 | ⚠️ | 확인 못 함 |
| B4-1 | 요구와 설계가 맞는가 | 요구의 맞춤 계기와 세 함수가 맞습니다. 요구의 도구 목록도 `CANVAS_OVERLAY_SELECTORS`(`canvasOverlayFit.js:18`)와 같습니다. design이 요구에 없는 일을 하지도 않습니다(스타일 · 자리는 바꾸지 않음) | ✅ | — |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-19 09:26 · 단계 all · 모델 opus · 74초 · docs=2d3533e5f9d04d82 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
