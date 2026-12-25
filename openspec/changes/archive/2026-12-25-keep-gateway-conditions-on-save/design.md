# 설계 — 정의 편집기 저장 때 게이트웨이 분기 조건 유지

- 상태: 구현됨(2026-12-13, 초안 PR)
- 스펙: `specs/process-definition-editing/spec.md`(이 change 의 델타)
- 바뀐 곳: `src/utils/bpmnXmlToDefinition.js` · `src/components/BPMNXmlGenerator.vue` · `src/utils/legacyProcessDefinition.js` ·
  `src/components/ProcessDefinitionModule.vue` · `src/components/api/ProcessGPTBackend.ts` ·
  `src/components/designer/bpmnModeling/bpmn/panel/SequenceFlowPanel.vue` · 새 모듈 `src/utils/branchConditions.js`(+ 단위 시험) ·
  Playwright `playwright/e2e/process-definition-editing/keep-gateway-conditions-on-save.spec.ts`

## Context

대화로 만든 정의는 정의 JSON 에 분기 정보를 두 가지 갖는다.

- 연결선 조건 `sequences[].condition` — 예: 「승인 필요」 · 「승인 불필요」
- 게이트웨이 판단 근거 `gateways[].conditionData` — 어느 폼의 어느 칸을 보고 고르는지(`"<폼 id>.<칸 key>"` 목록)

정의는 정의 JSON → BPMN XML(`BPMNXmlGenerator`) → 편집기(bpmn-js) → BPMN XML → 정의 JSON(`convertXMLToJSON`) 으로 왕복한다.
이 왕복에서 두 정보가 사라졌다.

1. **연결선 조건(읽기 결함)** — 조건은 XML 의 확장 속성 `uengine:properties` 의 json 에 남아 있었다. 그런데 ProcessGPT 모드의
   `buildSequence` 는 `flow.condition`(XML 에 없는 값)만 보았다. 게다가 편집기는 확장 속성을 `json="…"` **속성** 꼴로 저장하는데,
   예전 코드는 `<uengine:json>` **자식** 꼴만 읽었다. 그래서 편집기 저장 한 번에 정의 JSON 의 조건이 모두 빈 글이 됐다
   (XML 에는 남아 있어 JSON 과 XML 이 어긋남).
2. **게이트웨이 판단 근거(쓰기 결함)** — 대화 생성 정의를 XML 로 만드는 길(`convertLegacyProcessDefinitionToElements` →
   `transformJsonModel` → `createGateway`)이 `conditionData` 를 넘기지 않았고, 게이트웨이 확장 속성에는 `description` 만 썼다.
   XML 에 없으니 첫 편집기 저장에서 정의 JSON 의 `conditionData` 가 `[]` 가 됐다.

실행 엔진은 정의 JSON 을 읽으므로, 저장 뒤의 분기는 연결선 이름과 모델 판단에만 기댔다.

## Goals / Non-Goals

- Goals: 편집기 저장 · 피드백 반영 저장 뒤에도 정의 JSON 의 연결선 조건과 게이트웨이 판단 근거가 저장 전과 같다 ·
  새로 만드는 정의는 XML 에도 판단 근거를 싣는다 · 사용자가 편집기에서 고치거나 비운 값은 존중한다.
- Non-Goals: 엔진의 분기 평가 순서(조건 · 이름 · 모델 판단) · 「결정론적 규칙화」 기능 · 이미 조건을 잃은 채 저장된 정의를 일괄로 되살리기.

## Decisions

1. **읽기: ProcessGPT 모드도 확장 속성의 조건을 읽는다** — `buildSequence` 는 `getPropsJson(flow)`(자식 꼴 · 속성 꼴 모두 읽는 기존 도우미)로
   확장 속성을 읽고, ProcessGPT 모드는 `flow.condition || propsJson.condition`, 다른 모드는 예전처럼 `propsJson.condition || flow.condition`.
   게이트웨이의 `condition` 은 ProcessGPT 모드에서 같은 규칙(다른 모드는 예전처럼 확장 속성만). `properties` 칸은 `serializePropsJson`(기존 도우미)으로 두 꼴 모두에서 옮긴다
   — 예전에는 자식 꼴만 옮겨 편집기 저장 뒤 `properties` 가 `{}` 였다.
2. **쓰기: 게이트웨이 확장 속성에 판단 근거 · 조건을 싣는다** — 새 순수 함수 `gatewayExtensionProps(gateway)` 가
   `description` · `conditionData`(빈 글 제외) · `condition` 중 값이 있는 것만 담은 객체를 만든다. `createGateway` 가 이것을
   기존 `buildExtension` 으로 싣는다. `convertLegacyProcessDefinitionToElements` 와 `transformJsonModel`(배열 · 객체 두 갈래)은
   `conditionData` · `condition` 을 생성기까지 넘긴다.
3. **저장 직전 보존: `preserveBranchConditions(nextDef, prevDef)`** — 결정 2 는 새로 만드는 정의만 고친다. 이미 저장된 대화 생성 정의의
   XML 에는 판단 근거가 없으므로, XML 에서 온 정의(nextDef)의 빈 값을 이전 버전 정의(prevDef)에서 채운다.
   - 게이트웨이는 id 로, 연결선은 id 로 먼저 찾는다. id 로 못 찾았고 XML 쪽 id 가 생성기가 붙이는 `SequenceFlow_<출발>_<도착>` 일 때만
     (출발, 도착) 짝으로 찾는다 — 대화 생성 정의의 `seq_*` id 가 XML 에서 그 꼴로 바뀌기 때문. 편집기에서 지우고 새로 그린 선은
     bpmn-js 가 `Flow_…` 꼴 새 id 를 붙이므로 짝을 찾지 않는다(새로 그린 선에 옛 조건이 되살아나지 않게).
   - **확장 속성 json 에 키가 적혀 있으면 사용자의 뜻으로 본다** — 편집기 패널에서 조건을 지우면 확장 속성에 `condition: ""` 이
     남는다. 이때는 비어 있어도 되살리지 않는다. 값이 있으면 당연히 덮지 않는다.
   - 서브프로세스(`subProcesses[].children`)도 같은 규칙으로 내려간다.
4. **보존을 거는 자리 두 곳** — 편집기 저장의 `mergeProcessDefinitionActivities`(활동 정보를 이전 정의에서 이어 붙이는 기존 자리)와
   피드백 반영 저장 `applyFeedback`(XML 스냅숏 → 정의 JSON). 두 곳 모두 이미 이전 정의를 손에 쥐고 있다.
5. **연결선 패널은 「지웠음」을 남긴다** — 예전 `SequenceFlowPanel.beforeSave` 는 ProcessGPT 모드에서 조건 칸이 비면 확장 속성의
   `condition` 키를 지웠다. 그러면 결정 3 이 「키 없음 = 예전 XML」로 보고 사용자가 지운 조건을 이전 정의 값으로 되살린다.
   그래서 패널을 열 때 조건이 있었는지(`hadConditionOnOpen`)를 기억해 두고, 있던 조건을 사용자가 지웠을 때만 빈 `condition` 을 남긴다.
   처음부터 조건이 없던 연결선은 예전처럼 키를 지운다(아무것도 안 한 패널 열기 · 닫기가 「지웠음」 표식을 만들지 않게).
   다른 모드(uEngine)의 패널 동작은 그대로다.

## 고르지 않은 안

| 안 | 고르지 않은 까닭 |
|---|---|
| 엔진(completion)이 정의 JSON 에 조건이 없으면 XML 에서 읽기 | 판단 근거는 XML 에도 없어 못 살린다 · JSON 과 XML 의 어긋남은 그대로 남아 편집기 · 다른 소비자가 계속 다른 값을 본다 · 다른 저장소 변경이 든다 |
| 저장 때 이전 정의 값을 늘 덮어쓰기 | 사용자가 편집기에서 바꾸거나 지운 조건이 되살아난다 |
| 이미 저장된 정의를 일괄로 고치는 SQL | 어느 정의가 사용자가 일부러 비운 것인지 가릴 수 없다 · 연결선 조건은 XML 에 남아 있어 다음 저장 때 저절로 돌아온다 |
| 연결선 조건은 보존하지 않고 XML 만 따르기 | 생성기 XML 에는 연결선 조건이 실리므로 대부분은 되지만, 조건이 XML 에 없는 정의(다른 길로 만든 XML)는 예전 결함이 그대로 남는다 |
| 패널이 조건 칸이 비면 늘 빈 `condition` 을 남기기 | 패널을 열었다 닫기만 해도 「지웠음」 표식이 생겨, XML 에 없던 조건을 이전 정의에서 채우지 못하게 된다 |
| `conditionData` 를 XML 의 다른 자리(예: 게이트웨이 속성)에 두기 | 확장 속성 json 은 이미 편집기 패널(「참조 정보」 탭)이 읽고 쓰는 자리다 — 새 자리는 패널과 어긋난다 |

## 재사용한 모듈

- `bpmnXmlToDefinition.js` 의 `getPropsJson` · `serializePropsJson`(자식 꼴 · 속성 꼴 모두 읽기) — 새로 만들지 않고 연결선 · 게이트웨이에 씀
- `BPMNXmlGenerator.buildExtension` — 게이트웨이 확장 속성 쓰기
- `ProcessDefinitionModule.mergeProcessDefinitionActivities` — 이전 정의를 이어 붙이는 기존 자리에 한 줄
- 게이트웨이 「참조 정보」 패널 · 연결선 조건 패널 — 그대로(확장 속성 json 을 읽고 쓰는 기존 화면)
- 비슷한 「이전 정의 보강 이어받기」가 두 곳 있지만 쓰지 않았다.
  - `bpmnCopilotPayload.ts` `mergeElement` — 코파일럿에 보낼 정의를 만들 때 id 가 같은 요소끼리 필드 단위로 합친다. 연결선 id 가 바뀌는
    경우((출발, 도착) 짝)와, 사용자가 비운 값(확장 속성의 빈 키)을 가리는 규칙이 없다.
  - `identifiedSupplements.ts` `withSupplements` — 식별 결과를 정식 정의에 올릴 때 게이트웨이 `conditionData` 를 무조건 이어받는다
    (흐름은 식별 결과가 정본이라는 다른 방향). 편집기 저장에서는 사용자가 지운 값까지 되살리게 된다.
  - 두 곳 모두 쓰임새가 다르고 고치면 그쪽 동작이 바뀌므로, 저장 왕복 전용의 작은 순수 함수로 따로 두었다.

## 여러 사용자 · 여러 대일 때

- 모두 브라우저 안의 순수 변환이다. 서버 상태 · 새 테이블 · 새 호출이 없다.
- 보존은 그 화면이 열 때 읽어 둔 이전 정의를 쓴다. 두 사람이 같은 정의를 동시에 고치면 나중 저장이 이기는 성질은 예전과 같다
  (이 change 는 바꾸지 않음). 저장되는 내용이 줄지 않을 뿐이다.
- 배포 변화 없음(프런트 정적 파일만).

## 그림

```mermaid
classDiagram
    class ProcessDefinitionModule_vue {
        <<component>>
        convertXMLToJSON(xml)
        mergeProcessDefinitionActivities(next, prev)
    }
    class ProcessGPTBackend_ts {
        <<module>>
        applyFeedback(...)
    }
    class bpmnXmlToDefinition_js {
        <<module>>
        convertXMLToJSON(xml, id)
        buildGateway(gateway) condition+conditionData+properties
        buildSequence(flow) condition+properties
        getPropsJson(node)
        serializePropsJson(node, props)
    }
    class branchConditions_js {
        <<module>>
        gatewayExtensionProps(gateway) object|null
        preserveBranchConditions(nextDef, prevDef) nextDef
    }
    class BPMNXmlGenerator_vue {
        <<component>>
        transformJsonModel(model)
        createGateway(element)
        buildExtension(doc, props)
    }
    class legacyProcessDefinition_js {
        <<module>>
        convertLegacyProcessDefinitionToElements(def)
    }
    class SequenceFlowPanel_vue {
        <<component>>
        hadConditionOnOpen
        beforeSave() 지운 조건은 빈 condition 으로 남김
    }
    class proc_def {
        <<table>>
        id
        definition : jsonb gateways, sequences
        bpmn : xml
    }
    legacyProcessDefinition_js --> BPMNXmlGenerator_vue : Gateway 요소에 conditionData 넘김
    BPMNXmlGenerator_vue --> branchConditions_js : gatewayExtensionProps
    ProcessDefinitionModule_vue --> bpmnXmlToDefinition_js : XML → 정의
    ProcessDefinitionModule_vue --> branchConditions_js : preserveBranchConditions
    ProcessGPTBackend_ts --> bpmnXmlToDefinition_js : XML → 정의
    ProcessGPTBackend_ts --> branchConditions_js : preserveBranchConditions
    ProcessDefinitionModule_vue --> proc_def : 저장
    SequenceFlowPanel_vue --> bpmnXmlToDefinition_js : 확장 속성 json (condition 키)
```

```mermaid
sequenceDiagram
    actor 사용자
    participant 편집기 as 정의 편집기(bpmn-js)
    participant 모듈 as ProcessDefinitionModule.vue
    participant 변환 as bpmnXmlToDefinition.js
    participant 보존 as branchConditions.js
    participant DB as proc_def
    사용자->>편집기: ✏️ · 레인 담당자 변경(또는 연결선 패널에서 조건 지움) · 💾 · 「저장」
    Note over 편집기: 있던 조건을 지우면 확장 속성에 condition "" 이 남음
    편집기->>모듈: saveXML() (확장 속성은 json="…" 속성 꼴)
    모듈->>변환: convertXMLToJSON(xml)
    변환->>변환: buildSequence — getPropsJson 으로 condition 읽기
    변환->>변환: buildGateway — propsJson.conditionData 읽기
    변환-->>모듈: 새 정의 JSON
    모듈->>모듈: mergeProcessDefinitionActivities(새 정의, 이전 정의)
    모듈->>보존: preserveBranchConditions(새 정의, 이전 정의)
    alt XML 에서 값이 왔거나 확장 속성에 키가 적혀 있음
        보존-->>모듈: 그대로(사용자 값 존중)
    else 비었고 키도 없음(예전 XML)
        보존-->>모듈: 이전 정의의 conditionData · condition 채움(id, 없으면 출발·도착)
    end
    모듈->>DB: definition · bpmn 저장(버전)
    DB-->>사용자: 다시 열면 패널에 조건 · 판단 근거가 보임
```

배포 변화 없음.

## Risks / Trade-offs

- 이미 조건을 잃은 채 저장된 정의는 이 수정만으로 판단 근거가 돌아오지 않는다 — 이전 버전 정의에도 이미 `[]` 이기 때문이다.
  연결선 조건은 XML 에 남아 있으므로 다음 편집기 저장 때 정의 JSON 으로 돌아온다. 게이트웨이 판단 근거는 「참조 정보」 탭에서 다시 지정해야 한다.
- 이전 정의와 (출발, 도착) 짝이 같은 연결선이 둘 이상이면 처음 것의 조건을 쓴다. 대화 생성 정의에서는 같은 짝의 연결선이 둘인 일이 없다.
- 편집기 저장 뒤 `sequences[].properties` · `gateways[].properties` 가 확장 속성 내용으로 채워진다(예전에는 속성 꼴을 못 읽어 `{}`).
  엔진(completion 의 분기 판단)은 연결선 `properties` 의 `conditionFunction`(「결정론적 규칙화」로 만든 규칙)과 `condition` 을 읽는다.
  그래서 편집기에서 만든 결정론적 규칙이 이제 저장 뒤에도 정의 JSON 에 남아 엔진에 닿는다(예전에는 편집기 저장 때 함께 빠졌다).
  규칙을 만든 사용자의 뜻에 맞는 변화지만 동작이 바뀌는 곳이므로 적어 둔다. 엔진의 분기 평가 방식 자체는 이 change 범위 밖이다.
- 게이트웨이 패널은 저장할 때 `conditionData` 키를 늘 쓴다(예전 그대로). 패널이 판단 근거를 다시 모을 때 이전 폼 목록에 없는 폼의 칸은
  빠질 수 있는데(예전부터의 패널 동작), 키가 적혀 있으므로 결정 3 은 이를 사용자 뜻으로 보고 되살리지 않는다. 이 change 는 패널의 그 동작을 바꾸지 않는다.
- 같은 생성기(`BPMNXmlGenerator`)를 쓰는 다른 화면(업무 식별 도출 화면 등)의 XML 에도 이제 게이트웨이 `conditionData` · `condition` 이
  실릴 수 있다. 확장 속성이 늘 뿐 그리기는 같다.
