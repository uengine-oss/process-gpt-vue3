# process-definition-editing Specification

## Purpose
TBD - created by archiving change keep-gateway-conditions-on-save. Update Purpose after archive.
## Requirements
### Requirement: 정의 편집기 저장은 연결선 분기 조건을 지킨다
시스템은 정의 편집기 저장(BPMN XML → 정의 JSON) 때 연결선의 분기 조건을 XML 확장 속성(`uengine:properties` 의 json)에서 MUST 읽어
정의 JSON 의 `sequences[].condition` 에 남긴다. 확장 속성은
생성기가 쓰는 자식 요소 꼴(`<uengine:json>…</uengine:json>`)과 편집기(bpmn-js)가 쓰는 속성 꼴(`json="…"`)을
MUST 둘 다 읽는다. ProcessGPT 모드에서도 같다(ProcessGPT 모드는 XML 의 `condition` 값을 먼저, 없으면 확장 속성의 조건을 쓴다.
다른 모드는 예전처럼 확장 속성의 조건을 먼저, 없으면 XML 의 `condition` 값을 쓴다). ProcessGPT 모드에서는 게이트웨이의 `condition` 도 같은 순서로 읽는다(다른 모드는 예전처럼 확장 속성의 조건만 읽는다).
저장된 `sequences[].properties` · `gateways[].properties` 에는 확장 속성 내용을 MUST 그대로 옮긴다.

#### Scenario: 레인 담당자만 바꿔 저장해도 연결선 조건이 남는다
- **GIVEN** 대화로 만든 정의가 있고, 게이트웨이 `gw_approval_needed` 에서 나가는 두 연결선의 조건이 「승인 필요」 · 「승인 불필요」다
- **WHEN** 사용자가 정의 편집기에서 ✏️ 를 누르고 레인 담당자만 바꾼 뒤 💾 → 버전 창 「저장」을 누른다
- **THEN** 저장된 정의 JSON 에서 두 연결선의 `condition` 은 「승인 필요」 · 「승인 불필요」 그대로다
- **AND** 정의를 다시 열어 연결선을 두 번 누르면 조건 칸에 「승인 필요」가 보인다

#### Scenario: 확장 속성의 두 꼴을 모두 읽는다
- **GIVEN** 한 XML 의 연결선 조건은 `json="{&quot;condition&quot;:&quot;승인 필요&quot;}"` 속성으로, 다른 XML 의 연결선 조건은 `<uengine:json>{"condition":"승인"}</uengine:json>` 자식으로 들어 있다
- **WHEN** ProcessGPT 모드에서 두 XML 을 정의 JSON 으로 바꾼다
- **THEN** 두 정의의 연결선 `condition` 은 각각 「승인 필요」 · 「승인」이다

### Requirement: 게이트웨이 판단 근거는 저장 왕복에서 사라지지 않는다
시스템은 게이트웨이의 판단 근거(`gateways[].conditionData`)와 조건(`gateways[].condition`)을 저장 왕복에서 MUST 지킨다.
판단 근거는 「폼 id.칸 key」 목록이다. 정의 JSON → BPMN XML 로 만들 때 게이트웨이 확장 속성에 싣고, BPMN XML → 정의 JSON 으로 저장할 때 되돌린다.
판단 근거가 XML 에 없는 예전 정의(이 수정 전에 대화로 만든 정의)는, 저장 직전에 이전 버전 정의 JSON 의 값을
같은 게이트웨이 id 로 찾아 MUST 채운다. 연결선 조건도 XML 에서 오지 못했으면 이전 정의에서 연결선 id 로 찾아 MUST 채운다.
id 로 못 찾았고 XML 쪽 id 가 생성기가 붙이는 `SequenceFlow_<출발>_<도착>` 이면 (출발, 도착) 짝으로 찾는다. 편집기에서 새로 그린
연결선(생성기 꼴이 아닌 id)에는 옛 조건을 MUST NOT 되살린다. 서브프로세스 안의 게이트웨이 · 연결선도 같다. 피드백으로 정의를
고쳐 저장하는 길(정의 변경 반영)도 같은 규칙을 MUST 따른다.

#### Scenario: 대화로 만든 정의를 편집기에서 저장해도 판단 근거가 남는다
- **GIVEN** 대화로 만든 정의의 게이트웨이 세 개가 각각 판단 근거(`conditionData`) 하나씩을 갖고, 그 정의의 XML 에는 판단 근거가 없다
- **WHEN** 사용자가 정의 편집기에서 레인 담당자만 바꿔 저장한다
- **THEN** 저장된 정의 JSON 의 세 게이트웨이 `conditionData` 는 저장 전과 같다
- **AND** 다시 연 편집기에서 게이트웨이를 두 번 눌러 「참조 정보」 탭을 열면 판단 근거 칸이 보인다

#### Scenario: 새로 만드는 정의는 XML 에 판단 근거를 싣는다
- **GIVEN** 대화 생성기가 만든 정의 JSON 의 게이트웨이에 `conditionData` 와 `description` 이 있다
- **WHEN** 그 정의로 BPMN XML 을 만든다
- **THEN** 게이트웨이 확장 속성 json 에 `description` 과 `conditionData` 가 함께 들어 있다
- **AND** 그 XML 을 다시 정의 JSON 으로 바꾸면 `conditionData` 와 연결선 `condition` 이 처음 값과 같다

#### Scenario: 연결선 id 가 바뀌어도 (출발, 도착) 으로 조건을 찾는다
- **GIVEN** 이전 정의의 연결선 id 는 `seq_need` 이고, XML 에서 돌아온 같은 연결선의 id 는 `SequenceFlow_gw_need_approval_approve` 이며 조건이 비어 있다
- **WHEN** 저장 직전에 이전 정의로 분기 조건을 채운다
- **THEN** 그 연결선의 `condition` 은 이전 정의의 「승인 필요」가 된다

#### Scenario: 편집기에서 새로 그린 연결선에는 옛 조건을 되살리지 않는다
- **GIVEN** 이전 정의에 게이트웨이 → 「팀장 승인」 연결선(조건 「승인 필요」)이 있었고, 사용자가 편집기에서 그 선을 지우고 같은 두 노드 사이에 새로 그려 새 선의 id 가 `Flow_0abc123` 이다
- **WHEN** 정의를 저장한다
- **THEN** 새 선의 `condition` 은 빈 글이다

#### Scenario: 서브프로세스 안의 분기 조건도 지킨다
- **GIVEN** 이전 정의의 서브프로세스 안 게이트웨이 `sub_gw` 의 판단 근거가 `["sub_form.ok"]`, 그 게이트웨이에서 나가는 연결선 조건이 「통과」다
- **WHEN** XML 에서 돌아온 정의의 서브프로세스 안에서 둘이 비어 있는 채 저장한다
- **THEN** 저장된 정의의 서브프로세스 안 판단 근거와 연결선 조건은 이전 값과 같다

#### Scenario: 피드백 반영으로 저장해도 판단 근거가 남는다
- **GIVEN** 판단 근거가 XML 에 없는 대화 생성 정의가 있다
- **WHEN** 사용자가 피드백으로 정의를 고쳐 새 버전으로 저장한다(XML 스냅숏 → 정의 JSON)
- **THEN** 새 버전 정의의 게이트웨이 판단 근거는 이전 버전과 같다

### Requirement: 편집기에서 사용자가 고치거나 비운 분기 조건은 그대로 둔다
시스템은 이전 정의로 분기 조건을 채울 때, XML 에서 온 값이 비어 있지 않으면 MUST NOT 덮어쓴다. 또 확장 속성 json 에
그 키(`condition` · `conditionData`)가 적혀 있으면 — 사용자가 편집기에서 직접 비운 것이므로 — 빈 값이어도 MUST NOT 되살린다.
이를 위해 ProcessGPT 모드의 연결선 패널은 열 때 있던 조건을 사용자가 지우면 확장 속성에 빈 `condition` 을 남긴다.
처음부터 조건이 없던 연결선은 예전처럼 키를 남기지 않는다. 게이트웨이 패널은 예전처럼 저장할 때 `conditionData` 키를 늘 쓴다.

#### Scenario: 편집기에서 바꾼 조건은 이전 값으로 덮지 않는다
- **GIVEN** 이전 정의의 연결선 조건은 「승인 필요」, 게이트웨이 판단 근거는 `["p_branch_review_form.need_approval"]` 다
- **WHEN** 사용자가 편집기에서 조건을 「금액이 500만 원을 넘음」으로, 판단 근거를 `["p_branch_review_form.amount"]` 로 바꿔 저장한다
- **THEN** 저장된 정의에는 바꾼 값이 남는다

#### Scenario: 연결선 패널에서 지운 조건은 저장 뒤에도 비어 있다
- **GIVEN** 대화로 만든 정의의 연결선 `SequenceFlow_gw_approval_needed_owner_approval` 조건이 「승인 필요」다
- **WHEN** 사용자가 편집기에서 그 연결선을 두 번 눌러 조건 칸을 비우고 패널을 저장한 뒤, 💾 → 버전 창 「저장」을 누른다
- **THEN** 저장된 정의 JSON 에서 그 연결선의 `condition` 은 빈 글이고 `properties` 에 빈 `condition` 이 적혀 있다
- **AND** 같은 게이트웨이의 다른 연결선 조건 「승인 불필요」는 그대로다
- **AND** 정의를 다시 열어 그 연결선 패널을 열면 조건 칸이 비어 있다

#### Scenario: 확장 속성에 빈 키가 적힌 값은 되살리지 않는다
- **GIVEN** 이전 정의의 연결선 조건과 게이트웨이 판단 근거에 값이 있다
- **WHEN** XML 에서 온 정의의 확장 속성에 `{"condition": ""}` · `{"conditionData": []}` 가 적힌 채 저장한다
- **THEN** 저장된 정의의 연결선 `condition` 은 빈 글, 게이트웨이 `conditionData` 는 빈 목록이다

