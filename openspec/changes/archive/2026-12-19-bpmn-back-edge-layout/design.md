# 설계 — 대화로 만든 정의의 되돌아가는 연결선 · 끝 이벤트 배치 (bpmn-back-edge-layout)

구현을 마친 뒤 실제 코드에 맞춰 쓴 설계다(곧바로 구현하는 change).

## 원인

대화로 만든 정의(정의 JSON)는 `BPMNXmlGenerator.createBpmnXml` 이 그래프 배치(`graph-algorithm.js` 의 `SugiyamaLayout`)로 그림 좌표를 만든다.
여기서 두 가지가 틀렸다.

1. **되돌아가는 선의 좌표가 (0,0)-(0,0)**
   배치는 순환을 끊으려고 되돌아가는 선(피드백 — 반려 → 앞 단계)을 그래프에서 빼고 계산한다. 그래서 그 선에는 배치 경로가 없고,
   생성기는 대체 경로를 `offsetPos` 로 만들었다. 그런데 `offsetPos` 에는 `center` · `topLeft` 같은 값만 있고 `getPosition` 이 읽는
   `x` · `y` · `width` · `height` 가 없어 모든 점이 (0,0) 이 됐다. 편집기는 길이 0 인 선을 원점에 그리므로 화면에 보이지 않는다.
   서브프로세스 안 선은 `waypoints: []` 로 넘어와 점이 하나도 없는 선이 됐다.
2. **끝 이벤트가 앞 연결선 위에 놓임**
   `assignLayers` 가 BFS 로 계층을 매기면서 노드를 처음 만났을 때 한 번만 꺼냈다. 짧은 길(금액 기준 분기 → 발주)로 먼저 닿은 「발주」는
   계층 5로 꺼내져 뒤 노드(「발주 결과 확인」 6 · 끝 이벤트 7)를 매긴 뒤, 긴 길(팀장 승인 → 승인 결과 → 발주)로 계층이 7로 올라가도
   뒤 노드에 전해지지 않았다. 그래서 「발주 결과 확인」이 「발주」보다 왼쪽, 끝 이벤트가 「발주」와 같은 열에 놓였고,
   「발주 → 발주 결과 확인」 선이 왼쪽으로 꺾여 「발주 결과 확인 → 끝」 선과 포개졌다.
   덧붙여 피드백 선을 찾는 DFS 를 노드 배열 순서(활동이 먼저)로 시작해, 활동 나열 순서에 따라 앞으로 가는 선이 피드백으로 잘릴 수 있었다.

## 결정

| 결정 | 내용 |
|---|---|
| 계층은 위상 순서(Kahn)로 | `assignLayers` 를 들어오는 선을 모두 본 뒤에 꺼내는 위상 순서로 바꿔 가장 긴 경로 기준 계층을 매긴다. 피드백 표시가 빠져 순환이 남으면 지금까지의 계층으로 이어서 처리(무한 반복 없음). |
| 피드백 DFS 는 시작 이벤트부터 | `markFeedbackEdges` 가 들어오는 선이 없는 노드(시작 이벤트)부터 훑고, 그다음 나머지를 훑는다. |
| 경로 계산은 새 순수 모듈 하나 | `src/utils/bpmnEdgeRoute.js` — `isDegenerateWaypoints` · `routeSequenceFlow` · `repairDegenerateEdgesInXml`. 생성기와 열 때 보정이 같은 계산을 쓴다. DOM 없이 상자 · 점으로 계산하고, XML 보정만 DOMParser 를 쓴다(시험은 linkedom). |
| 되돌아가는 선 경로 | 출발 · 도착 요소와 그 사이 x 범위의 요소마다 위 · 아래 통로 후보(테두리 ±12px, 겹치면 12px 씩 바깥으로 두 칸 더)를 만들고, 출발 요소 위/아래 변 → 통로 → 도착 요소 위/아래 변의 4점 직교 경로를 사전식으로 고른다 — ① 가로지르는 요소 수 ② 레인(풀) 밖 통로가 아닌 것 ③ 앞서 그린 선과 같은 줄에 덜 포개지는 것 ④ 짧은 것. 모든 통로가 막혔어도 ①이 가장 적은 것을 골라 선은 늘 그린다. 출발 · 도착을 함께 품은 그릇(펼친 서브프로세스)은 장애물에서 뺀다(생성기 · 열 때 보정 같은 규칙). 세로 흐름은 축을 바꿔 같은 계산. |
| 앞으로 가는 선(경로가 없을 때) | 오른쪽 변 → 가운데 꺾임 → 왼쪽 변(세로 흐름은 아래 → 위). 배치가 경로를 준 선은 그대로 쓴다. |
| 드문 경우 | 자기 자신으로 돌아오는 선은 오른쪽 변 → 위로 돌아 → 위 변. 계산이 길을 못 내면(통로 후보가 모두 버려지는 경우 — 실제로는 「두 요소 위쪽」 후보가 늘 남음) 두 요소 위쪽을 지나는 직교 경로. |
| 출발 · 도착 위치가 없는 선 | 생성기는 예전처럼 그 선의 그림(`BPMNEdge`)을 쓰지 않는다(요소 자체가 그림에 없는 경우 — 참조 오류). 보정도 그 선을 건드리지 않는다. |
| 열 때 보정 | `BpmnUengine`(정의 편집기의 첫 읽기 · `bpmn` 속성 변경 읽기 · 연결된 프로세스 펼쳐보기) · `BpmnUengineViewer`(인스턴스 그림, 프로세스 개선 비교 화면의 두 그림) · `ProcessFeedbackCompare`(병합 검증이 실패해 「전」 그림을 다시 읽을 때)가 `importXML` 직전에 `repairDegenerateEdgesInXml` 를 부른다. 그릴 수 없는 선만 채우고, 고칠 선이 없거나 읽지 못하면 원문 문자열을 그대로 돌려준다(다시 직렬화하지 않음). 비교 화면의 병합 검증용 `importXML`(경고 비교만, 그리지 않음)은 그대로 둔다. |
| 열기는 편집이 아님 | 보정은 XML 을 읽기 전에 끝나 명령 스택에 남지 않는다. 정의 화면의 떠남 확인(`ProcessDefinitionChat.handleRouteChangeConfirmation`)은 편집 표시(`isChanged`)와 마지막 저장 XML(`lastSavedXML`, 저장 뒤에만 채워짐)로 판단하므로 열기만 해서는 확인 창이 뜨지 않는다(화면 시험으로 확인). |
| 비용 | 고칠 선이 없는 XML 도 `BPMNEdge` 가 있으면 한 번 파싱 · 한 번 훑는다(편집기가 어차피 같은 XML 을 파싱하는 크기, 수십 KB 에 수 ms). 계산은 고칠 선마다 「통로 후보(사이 요소 수 × 6) × 선분 3 × 장애물 수」 — 요소 100개 정의에서 선 하나에 상자 검사 약 18만 번(1 ms 안팎). |
| 저장된 데이터 | DB 를 한꺼번에 고치지 않는다. 보정한 XML 로 편집기가 읽으므로 사용자가 저장하면 고친 경로가 저장된다(proposal 「저장된 데이터는 사용자가 저장할 때 고침」). |

## 고르지 않은 안

- **편집기 자동 정렬(구조 배치 엔진 `structured-layout`)로 생성기를 바꾸기** — 편집기 자동 정렬은 bpmn-js 모델러 위에서 돈다(`computeModelerLayout(bpmnModeler)`). 생성기는 모델러 없이 XML 문자열을 만들므로 엔진을 옮기려면 생성 흐름 전체를 바꿔야 한다. 결함 범위를 넘는다.
- **열 때 `modeling.layoutConnection` 로 다시 그리기** — 읽기 모드는 모델링 서비스가 없는 화면이 있고, 명령 스택을 거쳐 「바뀜」 표시 · 되돌리기 기록이 생긴다. XML 을 읽기 전에 고치는 편이 읽기 · 편집 · 인스턴스 화면에 똑같이 듣는다.
- **열 때 요소 배치까지 다시 계산** — 이미 저장된 정의는 사람이 옮긴 좌표일 수 있어 건드리지 않는다. 끝 이벤트가 앞 열에 놓인 예전 정의는 편집기의 자동 정렬로 다시 배치할 수 있다(record.md 「확인할 것」).
- **DB 일괄 보정 SQL** — 운영 데이터 일괄 변경은 범위 · 권한이 크다. 열 때 보정 + 사용자 저장으로 충분하다.
- **(0,0)-(0,0) 선을 XML 에서 지우기** — 선 자체(sequenceFlow)는 실행 엔진이 쓰므로 그림만 지우면 편집기가 선을 새로 만들 수 없다.
- **저장소에 이미 있는 경로 계산을 다시 쓰기(독립 검토 B1-1)** — 찾아본 세 가지 모두 이 자리에서 바로 쓸 수 없어 새 순수 함수를 만들었다.
  - `bpmn-auto-layout/subprocess-pass.js` 의 `spRouteInternalFeedback` — bpmn-js 도형(`businessObject.$type`)을 받고 **게이트웨이 → 게이트웨이**만 다루며, 통로를 **모든 노드를 감싼 상자 바깥**(위 · 아래 28px)에 둔다. 레인이 여럿인 풀에서는 반려 선이 늘 풀 가장자리로 돌아 레인 밖으로 나간다.
  - `sequence-flow-final-layouter.js` — bpmn-js `Layouter` 서비스(모델러 · 요소 레지스트리 · 캔버스 필요). 모델러 없이 XML 을 만드는 생성기와 XML 을 읽기 전 단계에서는 부를 수 없다.
  - `structured-layout` 의 `routeSequenceFlows` · `feedback-channels` — `captureLayoutInput(모델러 요소)` 로 만든 입력과 배치 계획 전체를 받아 모든 선을 함께 예약하며 그린다. 한 선만 채우는 데 쓰려면 그 입력 모델 전체를 꾸며야 한다.
  - `edge-router-orthogonal.js` 의 `EdgeRouterOrthogonal.computeWaypoints(source, target, obstacles, options)` — 모델러 없이 상자로 직교 경로를 내는 순수 함수(편집기 레이아웃터 `sequence-flow-final-layouter` 가 씀). **시연 정의에 그대로 돌려 봤다**: 두 반려 선 모두 「분기 왼쪽 → 위로 → 구매 요청서 작성의 오른쪽 변 (224,60)」으로 나왔다. 그 점은 앞으로 가는 선 「구매 요청서 작성 → 예산 확인」이 떠나는 자리이고, 두 반려 선은 y=60 에서 서로 포개진다(`matchingPortsOnly` 를 켜도 같은 꼴). 이 함수는 이미 그린 선 · 쓰인 도킹 자리를 모르므로, 생성기가 여러 선을 한꺼번에 채우는 데 그대로 쓰면 결함(선이 겹쳐 흐름을 오해)이 다른 꼴로 남는다.
  - `graph-algorithm.js` `generateEdgeCoordinates` 안의 `findOrthogonalPath` — 같은 격자 A* 방식이고, 메서드 안의 닫힌 함수라 밖에서 부를 수 없으며, 피드백으로 뺀 선에는 돌지 않는다(위와 같은 도킹 겹침 문제도 같다).
  - **합칠 계획**: ① 가까운 쪽 — `EdgeRouterOrthogonal.computeWaypoints` 에 「이미 그린 선분 · 쓰인 도킹 자리」 비용(지금 `routeSequenceFlow` 의 `routed` 벌점과 같은 것)을 넣으면 `routeSequenceFlow` 는 그 함수를 부르는 얇은 감싸개가 된다(편집기 레이아웃터 결과가 바뀌므로 별도 change 로 회귀 시험과 함께). ② 먼 쪽 — 생성기를 구조 배치 엔진으로 옮기는 일(모델러 없이 `captureLayoutInput` 꼴의 입력을 만드는 어댑터가 먼저 필요)을 하면 `SugiyamaLayout` 생성 경로와 `routeSequenceFlow` 를 함께 걷어 낸다. 그때까지 `bpmnEdgeRoute` 는 「그림 경로가 없는 선 채우기」 한 가지만 맡는다.

## 재사용한 모듈

- `graph-algorithm.js` 의 `SugiyamaLayout`(피드백 표시 · 계층 · 좌표) — 계층 할당 · 피드백 DFS 시작점만 고쳤다. 편집기 자동 정렬(`applyAutoLayout`)은 `structured-layout` 엔진을 써서 이 변경과 무관하다. 같은 클래스를 쓰는 옛 내부 함수 `__applyAutoLayoutInternal` · `subprocess-pass` 도 같은 계층 규칙(긴 경로)을 따르게 된다.
- `uengineXmlTransform.uengineJsonElementToAttr` 와 같은 자리(읽기 직전 XML 문자열 변환)에 보정을 붙였다.
- `legacyProcessDefinition.convertLegacyProcessDefinitionToElements`(대화 정의 → 생성기 입력)는 그대로.

## 여러 사용자 · 여러 대

화면 안에서만 도는 순수 계산이다. 서버 · DB · 공유 상태를 새로 쓰지 않는다. 같은 정의를 여러 사람이 열어도 각자 같은 결과로 보정되고,
저장은 기존 저장 경로(버전 저장)를 그대로 탄다. 배포 변화 없음(프런트 정적 파일만).

## 그림

```mermaid
classDiagram
    class BPMNXmlGenerator {
        createBpmnXml(jsonModel, horizontal)
        createAutoLayout(jsonModel)
        createSequenceEdges(...)
    }
    class SugiyamaLayout {
        markFeedbackEdges() 시작 이벤트부터 DFS
        assignLayers() 위상 순서 · 가장 긴 경로
        generateEdgeCoordinates()
    }
    class bpmnEdgeRoute {
        isDegenerateWaypoints(points)
        routeSequenceFlow(source, target, options)
        repairDegenerateEdgesInXml(xml)
    }
    class BpmnUengine {
        importXML 직전 보정
    }
    class BpmnUengineViewer {
        importDiagram 직전 보정
    }
    class ProcessFeedbackCompare {
        「전」 그림 다시 읽을 때 보정
    }
    BPMNXmlGenerator --> SugiyamaLayout : 배치
    BPMNXmlGenerator --> bpmnEdgeRoute : 경로 없는 선
    BpmnUengine --> bpmnEdgeRoute : 열 때 보정
    BpmnUengineViewer --> bpmnEdgeRoute : 열 때 보정
    ProcessFeedbackCompare --> bpmnEdgeRoute : 열 때 보정
```

```mermaid
sequenceDiagram
    participant Chat as 대화(정의 JSON)
    participant Gen as BPMNXmlGenerator
    participant Lay as SugiyamaLayout
    participant Route as bpmnEdgeRoute
    participant DB as proc_def
    participant Ed as 정의 편집기(BpmnUengine)
    Chat->>Gen: createBpmnXml(정의)
    Gen->>Lay: run() — 피드백 표시(시작 이벤트부터) · 계층(위상 순서) · 좌표 · 앞으로 가는 선 경로
    Lay-->>Gen: 요소 좌표 · 선 경로(되돌아가는 선은 없음)
    Gen->>Route: routeSequenceFlow(출발, 도착, 장애물, 레인 상자)
    Route-->>Gen: 직교 경로
    Gen->>DB: XML 저장(대화 저장 흐름)
    Ed->>DB: 정의 읽기
    Ed->>Route: repairDegenerateEdgesInXml(XML) — 예전 (0,0)-(0,0) 선만
    Route-->>Ed: 보정된 XML(고칠 선 없으면 원문)
    Ed->>Ed: importXML · 사용자가 저장하면 보정 경로가 DB 에
```

## Risks

- 업무 식별 도출 화면(`HandoverMiningDetail.vue`, 열린 change `handover-driven-process-identification`)도 `BPMNXmlGenerator.createBpmnXml` 로 그림을 만든다. 계층 규칙이 바뀌어 짧은 길 · 긴 길이 만나는 도출 결과의 뒤 단계가 예전보다 오른쪽 열로 갈 수 있다(올바른 쪽). 그 화면의 단위 시험(`handover*.test.js`)은 생성기를 부르지 않아 영향이 없고 전체 단위 시험에서 통과했다. 두 change 가 병합된 뒤 도출 화면을 한 번 열어 본다.
- 서브프로세스 가상 노드의 열 맞춤(`assignLayers` 뒤 `__realSubProcessId` 노드를 대표 노드 계층에 맞춤)은 옛 내부 자동 정렬만 쓰는 표시다. 생성기(`createAutoLayout`)는 서브프로세스를 보통 노드 하나로 넣어 이 맞춤을 타지 않는다.
- 옛 내부 자동 정렬(`__applyAutoLayoutInternal` · `__applyLegacyAutoLayout` · `subprocess-pass`)은 저장소에서 부르는 곳이 없다(편집기 단추는 `applyAutoLayout` — 구조 배치 엔진). 그래서 그 경로를 덮는 회귀 시험은 더하지 않았다(편집기 단추는 구조 배치 엔진을 쓰고, 그 회귀 묶음 `e2e/bpmn-auto-layout` 도 그 엔진을 본다 — 이 변경은 그 엔진을 바꾸지 않아 돌리지 않았다). 편집기의 「자동 레이아웃」 단추는 화면 시험 4로 확인했다.

- 옛 내부 자동 정렬(`__applyAutoLayoutInternal`)도 같은 `SugiyamaLayout` 를 쓰므로, 짧은 길 · 긴 길이 만나는 그림에서 요소가 예전보다 오른쪽 열로 갈 수 있다(올바른 쪽). 현재 편집기 단추는 구조 배치 엔진을 쓴다.
- 되돌아가는 선이 많은 정의에서는 통로가 모두 막혀 다른 요소를 지나는 경로를 고를 수 있다(가로지름에 큰 벌점을 주고 가장 덜 나쁜 것을 고름). 그래도 선은 그려진다.
- 보정은 그림만 채운다 — 예전 정의의 요소 배치(끝 이벤트 열)는 그대로다.
