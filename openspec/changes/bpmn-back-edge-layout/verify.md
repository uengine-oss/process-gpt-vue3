# 검증 — bpmn-back-edge-layout (2026-12-17 20:17 · 단계 A+B)

## 요약
proposal · 스펙 델타(`process-diagram-layout`, 요구 3개 추가) · design · tasks · record · 앞선 verify.md(20:09)를 읽었습니다. 바뀐 코드(`bpmnEdgeRoute.js` · `BPMNXmlGenerator.vue:1306-1357` · `graph-algorithm.js` `assignLayers` · `markFeedbackEdges` · `BpmnUengine.vue` · `BpmnUengineViewer.vue` · `ProcessFeedbackCompare.vue`)와 기존 7개 스펙 · 열린 change 2개를 맞대 보았습니다.
지난 검증의 ❌ 두 개는 해소되었습니다. 스펙은 「가로지르지 않는 통로가 없으면 가장 덜 가로지르는 경로」로 고쳐졌고, design에는 기존 경로 함수를 쓰지 못하는 까닭과 합칠 계획이 적혔습니다.
남은 것은 기록끼리 맞지 않는 곳(tasks · record의 화면 목록 · 시험 개수 · 고친 빌드의 화면 시험 결과 빈칸)과 작은 경계 사례뿐입니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1-1 | 가로지름 요구와 위험 기록이 이제 맞음 | 델타 「되돌아가는 연결선은 그릴 수 있는 경로를 가진다」(없으면 가장 적게 가로지름 · 시나리오 「가로지르지 않는 통로가 없으면…」) ↔ design Risks · `bpmnEdgeRoute.js:142`(벌점 방식) | ✅ | — |
| A1-2 | proposal과 델타가 같은 말을 함 | proposal What Changes에 계층 할당 · 피드백 DFS 고침이 들어감. Impact에 새 capability와 화면 세 곳이 적힘 ↔ 델타 요구 3개 | ✅ | — |
| A1-3 | 「모든 연결선」에 경로를 쓴다는 요구와 생성기의 건너뛰기가 어긋남 | 델타 요구 1 「모든 연결선에 그릴 수 있는 그림 경로를 MUST 쓴다」 ↔ `BPMNXmlGenerator.vue:1330-1333`(경로가 없고 출발 · 도착 위치도 없는 선은 `BPMNEdge`를 아예 쓰지 않음, 예전부터 그랬음) | ⚠️ | 요구에 「출발 · 도착 요소의 위치가 없으면 그 선의 그림은 쓰지 않는다」 예외를 적거나, 위임 판단으로 남긴다 |
| A1-4 | 경로를 못 고른 경우의 대체 경로가 「테두리에서 시작하는 직교 경로」 요구에 어긋남 | 시나리오 「가로지르지 않는 통로가 없으면…」(테두리 · 직교) ↔ `bpmnEdgeRoute.js:181-185`(후보가 없으면 중심 → 중심 두 점. 대각선이고, 두 상자의 중심이 같으면 한 점에 뭉침). 자기 자신으로 가는 선은 같은 x를 오르내리는 선이 됨 | ⚠️ | 드문 경계 사례다. 대체 경로도 테두리에서 시작하는 직교 경로로 만들거나, 범위 밖으로 적는다 |
| A2-1 | 요구마다 관찰 가능한 결과 · 시나리오가 있음 | 세 요구 모두 시나리오가 있음 — 가로 · 세로 흐름, 통로가 다 막힘, 나열 순서, 열기 · 저장, 열기만 하면 안 바뀜, 읽지 못하는 XML | ✅ | — |
| A2-2 | 지난 검증의 빠진 흐름이 채워짐 | 「열기만 하면 바뀐 것으로 보지 않는다」 · 「고칠 수 없는 XML 은 그대로 연다」 시나리오가 들어감. 비교 화면 「전」 그림도 요구 3에 들어감 | ✅ | — |
| A3-1 | 여러 사용자 · 권한 · 설정 | 화면 안 순수 계산이고 새 서버 상태 · 권한 · 환경 변수가 없음(design 「여러 사용자 · 여러 대」). 저장은 기존 버전 저장을 씀 | ✅ | — |
| A3-2 | 성능 비용이 적힘 | design 「비용」(파싱 한 번, 요소 100개에 선 하나당 약 1 ms). `BPMNEdge`가 없으면 곧바로 원문을 돌려줌(`bpmnEdgeRoute.js:232`) | ✅ | — |
| A3-3 | 공개 저장소의 테넌트 이름 | proposal 「요청」 · tasks 1.2에 「테넌트 oqt」가 남음. record.md:15는 「로컬 시험 테넌트」로 바꿈 | ⚠️ | 확인 못 함. 실제 고객 테넌트라면 proposal · tasks에서도 일반 이름으로 바꾼다 |
| A3-4 | 휴대폰 · 밤 테마 | `after-fix/w1-narrow-dark.png` · `p1-phone-desktop-only.png`(설계 화면은 PC 전용 안내) | ✅ | — |
| A4-1 | 기존 스펙과 충돌 없음 | 7개 스펙에 waypoint · 레이아웃 · 연결선 요구가 없음(Grep). `bpmn-artifact-display` 「저장된 프로세스 미리보기의 process_id 경유」와도 부딪치지 않음 | ✅ | — |
| A4-2 | MODIFIED 델타 없음 | ADDED만 있음. 새 capability이고 `openspec/specs/process-diagram-layout/`에는 아직 e2e 결과 사진만 있음 | ✅ | — |
| A5-1 | handover-driven-process-identification과 겹침 | 그 화면도 같은 생성기를 씀. design Risks 첫 항목과 record 「확인할 것」에 병합 뒤 확인이 적혀 있음 | ⚠️ | 적힌 대로 병합 뒤 도출 화면을 열어 확인한다(위임 판단) |
| A5-2 | handover-artifact-worktree와 겹침 없음 | 생성기 · 편집기 파일을 언급하지 않음(Grep) | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1-1 | 경로 계산을 새로 만든 까닭과 합칠 계획이 적힘 | design 「고르지 않은 안 — 저장소에 이미 있는 경로 계산을 다시 쓰기」. `subprocess-pass.js:128-158`을 직접 확인함 — bpmn-js `businessObject.$type`을 받고 게이트웨이끼리만 다루며, 통로를 전체 상자 밖 28px에 둠. 적힌 까닭이 코드와 맞음 | ⚠️ | 합칠 계획(구조 배치 엔진 이전 change)을 이어 갈 일로 남긴다. Process GPT 본판을 찾아봤는지는 적혀 있지 않음(확인 못 함) |
| B1-2 | 배치와 읽기 직전 변환은 기존 것을 씀 | `SugiyamaLayout`은 고쳐 씀. 보정은 `uengineJsonElementToAttr`와 같은 자리에 붙음(`BpmnUengine.vue:358-360,469-470,2086`) | ✅ | — |
| B2-1 | 열기는 편집이 아니라는 계약이 맞음 | `ProcessDefinitionChat.vue:774-777`은 `isChanged` · `lastSavedXML`로 떠남 확인을 판단함. 보정은 import 전에 끝나 명령 스택에 남지 않음 | ✅ | — |
| B2-2 | 서브프로세스 그릇 처리는 생성기 · 보정이 같은 규칙을 씀 | `routeSequenceFlow` 안에서 출발 · 도착을 함께 품은 상자를 장애물에서 뺌(`bpmnEdgeRoute.js:159-162`). 생성기 · 보정 모두 이 함수를 거침 | ✅ | — |
| B2-3 | `SugiyamaLayout`을 쓰는 옛 자동 정렬도 바뀜 | `__applyAutoLayoutInternal` · `subprocess-pass`. design Risks에 회귀 시험이 없다고 적힘 | ⚠️ | 위임 판단으로 적혀 있음. 쓰임이 남아 있다면 회귀 시험 하나를 보탠다 |
| B3-1 | design 형식을 지킴 | classDiagram · sequenceDiagram · 「배포 변화 없음」 · 「여러 사용자 · 여러 대」 절이 있음 | ✅ | — |
| B3-2 | 사람 말을 정규식으로 읽지 않음 | 정규식은 `/BPMNEdge/`(XML 구조 검사, `bpmnEdgeRoute.js:232`)뿐이고 `.includes('Gateway')`는 기존 코드임 | ✅ | — |
| B3-3 | 헌법 문서를 찾지 못함 | `openspec/config.yaml` · `openspec/schemas/*/schema.yaml` · `CLAUDE.md` · `AGENTS.md`가 작업 트리에 없음. 스펙도 8개가 아니라 7개임 | ⚠️ | 확인 못 함. 다른 위치에 있으면 그 기준으로 다시 본다 |
| B4-1 | 요구와 설계 결정이 하나씩 맞음 | 요구 1 ↔ 「되돌아가는 선 경로」, 요구 2 ↔ 「계층은 위상 순서」 · 「피드백 DFS」, 요구 3 ↔ 「열 때 보정」 · 「열기는 편집이 아님」 | ✅ | — |
| B4-2 | tasks · record · 그림에서 비교 화면이 빠짐 | 요구 3 · design 「열 때 보정」 · `ProcessFeedbackCompare.vue:183`에는 있는데, tasks 2.4 · record 「고친 것」 · classDiagram에는 없음 | ⚠️ | 세 곳에 `ProcessFeedbackCompare`를 보탠다 |
| B4-3 | 시험 기록끼리 맞지 않고 결과가 빔 | tasks 3.1 「bpmnEdgeRoute.test.js(8)」 ↔ record 「10건」. record 「고친 빌드: 결과는 아래 「마지막 실행」」이라 썼지만 그런 절이 없음. 그런데 tasks 3.3은 [x]임 | ⚠️ | 고친 빌드의 Playwright 결과(통과 수)를 record에 적고, 시험 개수를 맞춘다 |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-17 20:17 · 단계 all · 모델 opus · 84초 · docs=8aa6087f4de22462 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
