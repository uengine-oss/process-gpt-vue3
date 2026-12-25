## 1. 원인 찾기

- [x] 1.1 시험 테넌트에서 대화 생성 정의를 편집기로 저장해 재현 — 저장 뒤 게이트웨이 `conditionData` 가 `[]`, 게이트웨이에서 나가는 연결선 `condition` 이 모두 빈 글(XML 에는 연결선 조건이 남음)
- [x] 1.2 빠지는 자리 확인 — ① `buildSequence`(ProcessGPT 모드)가 확장 속성의 조건을 읽지 않음 · 편집기 저장 꼴(`json="…"` 속성)을 읽지 않음 ② 생성기 길(`convertLegacyProcessDefinitionToElements` → `transformJsonModel` → `createGateway`)이 `conditionData` 를 XML 에 싣지 않음

## 2. 고치기

- [x] 2.1 `bpmnXmlToDefinition.js` — 연결선 · 게이트웨이 조건을 확장 속성(자식 꼴 · 속성 꼴 모두)에서 읽고, `properties` 도 두 꼴에서 옮김
- [x] 2.2 새 모듈 `branchConditions.js` — `gatewayExtensionProps`(XML 에 실을 게이트웨이 확장 속성) · `preserveBranchConditions`(이전 정의에서 빈 분기 조건 채우기, 확장 속성에 키가 적혀 있으면 사용자 뜻으로 보고 되살리지 않음, 서브프로세스 포함)
- [x] 2.3 `BPMNXmlGenerator.vue` · `legacyProcessDefinition.js` — 게이트웨이 `conditionData` · `condition` 을 생성기까지 넘기고 확장 속성에 실음
- [x] 2.4 저장 두 길에 보존 걸기 — `ProcessDefinitionModule.mergeProcessDefinitionActivities`(편집기 저장) · `ProcessGPTBackend.applyFeedback`(피드백 반영 저장)
- [x] 2.5 `SequenceFlowPanel.vue` — 열 때 있던 조건을 사용자가 지우면 확장 속성에 빈 `condition` 을 남김(지운 조건이 이전 정의 값으로 되살아나지 않게)
- [x] 2.6 (출발, 도착) 대체 짝짓기는 생성기 꼴 id(`SequenceFlow_<출발>_<도착>`)에만 — 새로 그린 연결선에는 되살리지 않음

## 3. 시험 · 증거

- [x] 3.1 단위 `src/utils/branchConditions.test.js`(10건 — 새로 그린 선 포함) · `src/utils/bpmnXmlToDefinition.test.js` 왕복 회귀 1건 추가 — 고치기 전 변환기에서는 실패함을 확인
- [x] 3.2 브라우저에서 실제 생성기 코드로 왕복(정의 JSON → XML → 정의 JSON) — 고친 코드는 판단 근거 3개 · 조건 6개 그대로, 고치기 전 코드는 모두 빔
- [x] 3.3 Playwright `playwright/e2e/process-definition-editing/keep-gateway-conditions-on-save.spec.ts` — 시험 테넌트 · 실제 백엔드, 고치기 전(비교) · 고친 뒤 각각 실행. 두 번째 시험(패널에서 조건 지우기)은 패널만 예전 코드로 돌리면 실패함을 확인
- [x] 3.4 화면 사진 `openspec/specs/process-definition-editing/e2e/results/keep-gateway-conditions-on-save/{before-fix,after-fix}/`
- [x] 3.5 시험 테넌트에 만든 시험 정의 · 폼 · 버전 · 프로세스 지도 행 지움
- [x] 3.6 스펙 델타 · design.md · record.md · videos.md
