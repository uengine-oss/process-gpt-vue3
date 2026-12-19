# 검증 — bpmn-back-edge-layout (2026-12-17 20:35 · 단계 A+B)

## 요약
proposal · 스펙 델타(새 capability `process-diagram-layout`, 요구 3개) · design · tasks · record를 읽었습니다. 고친 코드도 함께 봤습니다(`src/utils/bpmnEdgeRoute.js`, `graph-algorithm.js` 의 `assignLayers` · `markFeedbackEdges`, `BPMNXmlGenerator.vue:1312-1352`, 열 때 보정을 부르는 화면 세 곳). 기존 스펙은 7개만 있고(요청에는 8개로 적혀 있음), `openspec/config.yaml` · `schemas/` · `CLAUDE.md` 도 없습니다. 그래서 `openspec/AGENTS.md` 와 사용자가 정한 원칙을 기준으로 삼았습니다.

모순이나 원칙 위반(❌)은 찾지 못했습니다. 주의할 것은 두 가지입니다.
- 요구 3의 「보정 때문에 열기가 실패하지 않는다」(MUST)를 코드가 구조적으로 보장하지 않습니다. 보정 도중 예외가 나면 그대로 밖으로 나갑니다.
- `record.md` 에 실제 사람 이름으로 보이는 「안치윤 복제」(목소리 복제)가 적혀 있습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1-1 | proposal ↔ 델타 일치 | proposal 「What Changes」 세 줄(되돌아가는 선 경로 · 열 때 보정 · 계층/피드백)이 요구 1·3·2와 하나씩 맞음. 「저장할 때 고침」도 요구 3에 있음 | ✅ | — |
| A1-2 | 요구 3 「도형이 없으면 XML 을 바꾸지 않는다」의 범위 | 스펙은 「연결선의 출발 · 도착 도형이 없으면 XML 을 MUST 바꾸지 않고 그대로 연다」고 씀. 코드는 그 선만 건너뛰고 나머지 그릴 수 없는 선은 고침(`bpmnEdgeRoute.js:322`) | ⚠️ | 문구를 「그 연결선은 건드리지 않는다(고칠 수 있는 다른 선만 채운다)」로 좁힌다 |
| A1-3 | 요구 1의 「위 · 아래 변에서 나간다」와 드문 경우 | 자기 자신으로 돌아오는 선은 오른쪽 변에서 나감(design 「드문 경우」, `bpmnEdgeRoute.js:101-111`). 스펙에는 이 경우가 없음 | ⚠️ | 요구 1에 「자기 자신으로 돌아오는 선은 예외」 한 줄을 보탠다 |
| A1-4 | 요구 2의 MUST(뒤 열) 지킬 수 있는가 | DFS 로 피드백을 표시하면 남은 그래프에 순환이 없고, Kahn 방식이라 가장 긴 경로가 보장됨(`graph-algorithm.js:210-235,1449-1451`). 생성기는 `layerConstraints` 를 넘기지 않음(`BPMNXmlGenerator.vue:1985`) | ✅ | — |
| A2-1 | 시나리오 · 관찰 가능한 결과 | 요구마다 GIVEN/WHEN/THEN 이 있음. 막힌 통로, 세로 흐름, 나열 순서, 저장, 떠날 때 확인 창, 못 읽는 XML 까지 덮음 | ✅ | — |
| A2-2 | 같은 일을 두 번 | 두 번째 보정은 원문을 그대로 돌려줌(record 「시험」 단위 11건 중). 다만 스펙 시나리오로는 없음(「다시 열면 보정 없이」가 간접적으로 덮음) | ✅ | — |
| A2-3 | 시작 이벤트가 여럿 · 전부 순환 | 요구 2에 「들어오는 선이 없는 요소가 하나도 없으면 첫 요소부터」가 있음. 시작이 여럿인 경우는 시나리오가 없음 | ⚠️ | 시작 이벤트 두 개 시나리오를 선택적으로 보탠다 |
| A3-1 | 권한 · 여러 사용자 | 저장은 기존 버전 저장 경로를 그대로 씀. 서버 · DB · 공유 상태를 새로 쓰지 않음(design 「여러 사용자 · 여러 대」) | ✅ | — |
| A3-2 | 성능 | design 「비용」에 파싱 1회 · 상자 검사 횟수 추정이 있음 | ✅ | — |
| A3-3 | 휴대폰 · 테마 | 1024 밤 테마와 휴대폰 390(PC 안내)을 화면 시험으로 확인(record ⑥⑦) | ✅ | — |
| A3-4 | 공개 저장소 개인정보 | `record.md:80` 「로컬 Qwen3-TTS(안치윤 복제)」 — 실제 사람 이름인지 확인하지 못함. 시연 회사는 지어낸 이름(가나정밀)임 | ⚠️ | 이름을 지우고 「복제 목소리」 정도로 바꾼다 |
| A4-1 | 기존 스펙과 충돌 · 중복 | `openspec/specs/*` 에서 BPMNXmlGenerator · waypoint · importXML · layout 을 찾았으나 맞는 요구가 없음. 새 capability 라 MODIFIED 델타도 없음 | ✅ | — |
| A4-2 | bpmn-artifact-display · 「저장된 프로세스 미리보기의 process_id 경유」 | 이 미리보기는 열 때 생성기로 XML 을 만듦. 이 change 는 결과 그림만 좋게 할 뿐 「열 때 생성」 계약은 그대로 둠 | ✅ | — |
| A5-1 | handover-driven-process-identification · 「The discovered process renders in the existing BPMN modeler」 | 도출 화면도 `createBpmnXml` 을 써서 계층 규칙이 바뀐 영향을 받음. design 「Risks」와 record 「확인할 것」에 적혀 있음 | ⚠️ | 두 change 가 병합된 뒤 도출 화면을 한 번 확인한다(적힌 대로) |
| A5-2 | handover-artifact-worktree | BPMN · 생성기와 관련된 내용이 없음(Grep 0건) | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1-1 | 직교 경로 계산이 하나 더 생김 | 새 `routeSequenceFlow` 와 기존 `EdgeRouterOrthogonal.computeWaypoints` · `spRouteInternalFeedback` · `findOrthogonalPath` 가 같은 일을 함. design 「고르지 않은 안」에 실제로 돌려 본 결과(도킹 자리 겹침)와 합칠 계획 ①②가 까닭과 함께 적혀 있음 | ⚠️ | 합칠 계획 ①을 후속 change 로 등록해 둔다 |
| B1-2 | 기존 모듈 재사용 | `SugiyamaLayout` 은 고쳐서 씀. 생성기와 열 때 보정이 같은 함수를 부름(`BPMNXmlGenerator.vue:1340`, `bpmnEdgeRoute.js:325`). 보정은 `uengineJsonElementToAttr` 와 같은 자리에 붙음(`BpmnUengine.vue:358-360`) | ✅ | — |
| B2-1 | 같은 상태를 두 곳에서 다룸 | 보정은 읽기 전 문자열 변환일 뿐이라 명령 스택이나 `isChanged` 를 건드리지 않음. 저장은 기존 경로를 씀 | ✅ | — |
| B2-2 | `SugiyamaLayout` 을 함께 쓰는 곳 | 옛 내부 자동 정렬 · `subprocess-pass` 도 계층 규칙이 바뀜. design 「Risks」에 부르는 곳이 없다고 적혀 있음. 편집기 단추는 `structured-layout` 을 씀 | ✅ | — |
| B3-1 | 뜻을 정규식 · 낱말로 읽는가 | 들어간 정규식은 `/BPMNEdge/.test(xml)`(`bpmnEdgeRoute.js:254`) 하나로, XML 구조를 보는 것이지 사람 말을 읽는 것이 아님 | ✅ | — |
| B3-2 | design 형식 | classDiagram · sequenceDiagram · 「배포 변화 없음」 · 「여러 사용자 · 여러 대」 절이 모두 있음 | ✅ | — |
| B3-3 | 새 설정 값 · 서버 권한 | 새 환경 변수가 없고 서버 경로도 바뀌지 않음 | ✅ | — |
| B4-1 | 요구 3 「보정 때문에 열기가 실패하지 않는다」(MUST)와 코드 | try 는 파싱(`:258-262`)과 직렬화(`:354-358`)만 감쌈. 그 사이(`:266-351`)에서 예외가 나면 이렇게 됨: `BpmnUengine.vue:360` 은 `.then` 안이라 importXML 을 건너뛰고 catch 로 감. `BpmnUengineViewer.vue:331` 은 동기 예외가 `importDiagram` 밖으로 나감. 실제로 예외를 내는 입력은 찾지 못함 | ⚠️ | 함수 몸 전체를 try 로 감싸 예외가 나면 `unchanged` 를 돌려주게 하고, 단위 시험을 하나 보탠다 |
| B4-2 | 요구 3의 보정 대상 화면 | 정의 편집기(첫 읽기 · `bpmn` 변경), 연결된 프로세스 펼쳐보기, 인스턴스 그림, 비교 화면 「전」 그림이 모두 구현됨(`BpmnUengine.vue:360,470,2086`, `BpmnUengineViewer.vue:331`, `ProcessFeedbackCompare.vue:183`) | ✅ | — |
| B4-3 | 요구 1 · 2와 설계 | 통로를 고르는 사전식 순서 ①~④, 그릇을 장애물에서 빼는 규칙, 도형이 없는 선을 건너뛰는 규칙이 스펙 · design · 코드에서 같음(`bpmnEdgeRoute.js:161,178-180`, `BPMNXmlGenerator.vue:1330`) | ✅ | — |
| B4-4 | 설계가 요구보다 더 하는 일 | 앞으로 가는 선(경로가 없을 때)과 자기 자신으로 돌아오는 선의 경로는 design 에만 있고 스펙에는 없음. 요구 1의 「그릴 수 있는 경로」 안에 들어가므로 계약을 넘지는 않음 | ✅ | — |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-17 20:35 · 단계 all · 모델 opus · 95초 · docs=f12c39d297272c42 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
