# 검증 — keep-gateway-conditions-on-save (2026-12-13 07:25 · 단계 A+B)

## 요약
proposal · 스펙 델타(새 capability `process-definition-editing`, ADDED 3개) · design · tasks를 읽었습니다. 바뀐 코드도 함께 봤습니다(`branchConditions.js`, `ProcessDefinitionModule.vue`, `ProcessGPTBackend.ts`, `SequenceFlowPanel.vue`, `BPMNXmlGenerator.vue`). 요구끼리, 그리고 요구와 설계 사이에 모순은 없고 원칙 위반도 없습니다. 고치면 좋은 것은 세 가지입니다.
- 엔진에 닿는 `properties`(`conditionFunction`) 동작이 바뀝니다. 이 변화가 design의 Risks에만 적혀 있고 proposal과 스펙에는 없습니다.
- 보존이 거는 자리가 design에는 두 곳으로 적혀 있지만, 실제로는 `mergeProcessDefinitionActivities`를 부르는 네 곳 모두에서 돕니다.
- 빈 이전 정의 · 다른 모드 · 같은 짝이 여럿인 경우의 시나리오가 없습니다.

저장소에는 `openspec/config.yaml`과 `openspec/schemas/`가 없고, 기존 스펙도 8개가 아니라 7개입니다. 그래서 config rules와는 대조하지 못했습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | 요구 1~3이 서로 맞음: 「XML 값이 있거나 확장 속성에 키가 있으면 되살리지 않음」과 「키가 없으면 이전 정의로 채움」이 같은 판정 규칙을 씀 | delta「게이트웨이 판단 근거는 저장 왕복에서 사라지지 않는다」 · 「편집기에서 사용자가 고치거나 비운 분기 조건은 그대로 둔다」 | ✅ | — |
| A1 | proposal의 What Changes에 없는 일이 스펙에 들어 있음 — `properties`를 두 꼴 모두에서 그대로 옮김, 연결선 패널이 빈 `condition`을 남김. proposal에는 「스펙·design은 구현 뒤에 씀」이라는 위임 판단이 있음 | proposal.md 「What Changes」 · 「위임 판단」, delta 요구 1 · 요구 3 | ⚠️ | proposal의 What Changes에 두 항목을 한 줄씩 더함 |
| A2 | 핵심 흐름(레인만 바꿔 저장 · 두 꼴 읽기 · id가 바뀐 선 · 새로 그린 선 · 서브프로세스 · 피드백 저장 · 사용자가 비운 값)마다 시나리오와 관찰 결과가 있음 | delta의 시나리오 12개 | ✅ | — |
| A2 | 빠진 시나리오: ① 이전 정의가 없음(처음 저장 — 코드는 그대로 돌려줌, `branchConditions.js:60`) ② 다른 모드(uEngine)는 「예전처럼」 ③ (출발, 도착) 짝이 같은 선이 둘 이상이면 처음 것을 씀(design Risks에만 있음) | delta 요구 1 · 2, design「Risks」 | ⚠️ | 세 경우에 짧은 시나리오를 더하거나, 요구 본문에 결과를 적음 |
| A2 | 동시 편집은 나중 저장이 이김(예전과 같음) — 이유가 적혀 있음 | design「여러 사용자 · 여러 대일 때」 | ✅ | — |
| A3 | 권한 · 테넌트 · 서버 상태 · 배포에는 변화가 없음(브라우저 안 순수 변환) | design「여러 사용자 · 여러 대일 때」 | ✅ | — |
| A3 | 엔진에 닿는 동작이 바뀜: 편집기 저장 뒤 `sequences[].properties.conditionFunction`이 정의 JSON에 남아 엔진의 분기 판단에 쓰임. 예전에 빠지던 규칙이 다음 저장 때 되살아날 수 있음. proposal「범위 밖」(엔진 평가 방식)과 경계가 애매함 | design「Risks」3번째 항목, delta 요구 1 「properties … 그대로 옮긴다」 | ⚠️ | proposal의 「확인할 것」 또는 스펙 시나리오에 이 변화를 적음 |
| A3 | 공개 저장소 노출: 기록 · 시험에는 자리표시자(`<시험 관리자>`, `E2E_USER=..`)만 있음. 화면 사진에는 시험 계정(example 도메인)만 보임 | record.md:43, Playwright spec:13, after-fix/04-lane-changed.png | ✅ | — |
| A4 | `process-definition-editing`은 기존 스펙에 없는 새 capability라 MODIFIED로 옮길 요구가 없음 | `openspec/specs/*`(7개) | ✅ | — |
| A4 | 기존 스펙과 부딪치지 않고 보완함: 저장·다시 열기 복원. 「preserve one valid schema」는 `elements[]` 파일에 대한 것이라 겹치지 않음 | deep-agent-process-generation「Successful generation is saveable and restorable」 · 「Process definition updates preserve one valid schema」 | ✅ | — |
| A4 | AGENTS.md는 「시나리오 하나에 Playwright 시험 하나(`qa_report/tests`)」를 바람. 이 change는 Playwright 2건(`playwright/e2e/...`)에 나머지는 단위 시험 | openspec/AGENTS.md「Delta format」, tasks 3.1 · 3.3 | ⚠️ | 어느 시나리오를 어느 시험이 덮는지 record.md에 표로 적음 |
| A5 | handover-driven-process-identification의 도출 화면도 같은 `BPMNXmlGenerator`를 씀 → 이제 게이트웨이 확장 속성이 XML에 실릴 수 있음. design이 「확장 속성만 늘고 그리기는 같다」고 적어 둠 | handover-driven-process-identification/design.md「Rendering with the existing modeler」, 이 change의 design「Risks」마지막 항목 | ⚠️ | 그 change의 「The discovered process renders in the existing BPMN modeler」 시험을 한 번 더 돌려 확인 |
| A5 | handover-artifact-worktree와는 겹치는 스펙 · 화면 · API가 없음 | changes/handover-artifact-worktree/specs | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 기존 도우미를 다시 씀: `getPropsJson` · `serializePropsJson`(읽기), `buildExtension`(쓰기). 보존을 거는 자리도 기존 `mergeProcessDefinitionActivities` | `src/utils/bpmnXmlToDefinition.js:166,181`, `BPMNXmlGenerator.vue:666-668`, `ProcessDefinitionModule.vue:255` | ✅ | — |
| B1 | 새 모듈 `branchConditions.js`가 기존 「이전 정의 이어받기」 두 곳과 비슷함. 다른 방향 · 다른 규칙(id가 바뀐 선, 사용자가 비운 키)이라 따로 둔다는 이유가 적혀 있고, 확인 결과 맞음 | `src/utils/bpmnCopilotPayload.ts:560` `mergeElement`, `src/utils/identifiedSupplements.ts:26` `withSupplements`, design「재사용한 모듈」 | ⚠️ | 이유가 적힌 판단으로 받아들임 |
| B2 | 게이트웨이 판단 근거의 정본이 둘(확장 속성 json, `processDefinition.gateways`)이지만, 패널이 이미 두 곳을 맞춰 쓰고 있음. 이 change는 같은 자리를 다시 씀 | `GPTExclusiveGatewayPanel.vue:112-124,220-229` | ✅ | — |
| B2 | 기존 스펙의 계약을 깨는 곳이 없음. 엔진 입력의 변화(`conditionFunction`)는 A3에 적음 | — | ✅ | — |
| B3 | design 형식: classDiagram · sequenceDiagram · 「배포 변화 없음」 · 여러 사용자 · 여러 대 절이 모두 있음 | design.md「그림」 · 「여러 사용자 · 여러 대일 때」 | ✅ | — |
| B3 | 사람 말의 뜻을 코드로 읽는 곳이 없음. id 꼴 비교(`SequenceFlow_${source}_${target}`)와 키가 있는지만 봄 — 구조로 하는 판정 | `branchConditions.js:96`, `:87-101` | ✅ | — |
| B3 | 헌법 문서 `openspec/config.yaml` · `openspec/schemas/*/schema.yaml` · 저장소 `CLAUDE.md`가 없음. config rules와 schema와는 대조하지 못함 | Glob `openspec/*` → AGENTS.md · project.md만 | ⚠️ | 확인 못 함. 다른 브랜치에 있다면 다시 대조 |
| B4 | 요구 1~3이 결정 1~5에 하나씩 대응함. 서브프로세스 · 피드백 저장 · 패널 표식도 다 있음 | design「Decisions」 1~5 | ✅ | — |
| B4 | design은 「보존을 거는 자리 두 곳」이라 하지만, 보존이 `mergeProcessDefinitionActivities` 안에 있어 실제로는 그 함수를 부르는 네 곳(내보내기 콜백 · 저장 두 길 · `optimizeDefinition`)과 `applyFeedback`에서 모두 돎 | `ProcessDefinitionModule.vue:77,874,972,1651`, `ProcessGPTBackend.ts:8096`, design 결정 4 | ⚠️ | 결정 4에 「merge를 부르는 모든 길」로 고쳐 적음. 동작은 요구와 맞음 |

## 고칠 것
없습니다.

## 사람에게 물을 것
없습니다.

판정: 통과

<!-- spec-check · 2026-12-13 07:25 · 단계 all · 모델 opus · 105초 · docs=5d3ce187b43b93a1 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
