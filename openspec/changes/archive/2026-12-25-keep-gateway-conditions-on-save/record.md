# 기록 — keep-gateway-conditions-on-save

## 원인

정의는 정의 JSON → BPMN XML(`BPMNXmlGenerator`) → 정의 편집기(bpmn-js) → BPMN XML → 정의 JSON(`convertXMLToJSON`) 으로 왕복한다.
이 왕복에서 분기 정보 두 가지가 빠졌다(completion 이 아니라 vue3 쪽 결함).

1. **연결선 조건** — 조건은 XML 확장 속성(`uengine:properties` 의 json)에 남아 있었지만, ProcessGPT 모드의 `buildSequence` 는
   XML 에 없는 `flow.condition` 만 보았다. 또 편집기는 확장 속성을 `json="…"` 속성 꼴로 저장하는데 예전 코드는 `<uengine:json>` 자식 꼴만
   읽었다(`properties` 도 자식 꼴만 옮겨 `{}` 가 됨). 그래서 편집기 저장 한 번에 정의 JSON 의 `sequences[].condition` 이 모두 빈 글이 됐다.
2. **게이트웨이 판단 근거** — 대화 생성 정의를 XML 로 만드는 길(`convertLegacyProcessDefinitionToElements` → `transformJsonModel` →
   `createGateway`)이 `conditionData` 를 넘기지 않았고 확장 속성에는 `description` 만 썼다. XML 에 없으니 첫 편집기 저장에서
   `gateways[].conditionData` 가 `[]` 가 됐다.

## 고친 것

- `src/utils/bpmnXmlToDefinition.js` — 연결선 · 게이트웨이 조건을 확장 속성(자식 꼴 · 속성 꼴 모두, 기존 `getPropsJson`)에서 읽고,
  `properties` 도 두 꼴에서 옮김(기존 `serializePropsJson`). ProcessGPT 모드는 `flow.condition || 확장 속성 condition`.
- 새 모듈 `src/utils/branchConditions.js`
  - `gatewayExtensionProps(gateway)` — 게이트웨이 확장 속성에 실을 `description` · `conditionData` · `condition`.
  - `preserveBranchConditions(nextDef, prevDef)` — XML 에서 온 정의의 빈 분기 조건을 이전 정의에서 채움(게이트웨이는 id,
    연결선은 id → 없으면 XML 쪽 id 가 생성기 꼴 `SequenceFlow_<출발>_<도착>` 일 때만 (출발, 도착)). 확장 속성 json 에 키가 적혀 있으면
    사용자가 비운 것으로 보고 되살리지 않음. 편집기에서 새로 그린 선에는 되살리지 않음. 서브프로세스 포함.
- `src/components/BPMNXmlGenerator.vue` · `src/utils/legacyProcessDefinition.js` — 게이트웨이 `conditionData` · `condition` 을 생성기까지 넘기고 확장 속성에 실음.
- `src/components/ProcessDefinitionModule.vue`(`mergeProcessDefinitionActivities`, 편집기 저장) · `src/components/api/ProcessGPTBackend.ts`
  (`applyFeedback`, 피드백 반영 저장) — 저장 직전에 `preserveBranchConditions` 를 부름.
- `src/components/designer/bpmnModeling/bpmn/panel/SequenceFlowPanel.vue` — ProcessGPT 모드에서 패널을 열 때 있던 조건을 사용자가 지우면
  확장 속성에 빈 `condition` 을 남김(예전에는 키를 지워, 보존 규칙이 지운 조건을 되살렸을 것). 처음부터 없던 조건은 예전처럼 키를 지움.

## 시험

- 단위: `node --test src/utils/branchConditions.test.js` → 10건 통과. `node --test src/utils/bpmnXmlToDefinition.test.js` → 3건 통과
  (왕복 회귀 1건 추가: 편집기 저장 꼴 XML 에서 연결선 조건 · 게이트웨이 판단 근거 · `properties` 가 돌아옴).
  - 회귀 확인: 두 시험 파일을 origin/main 의 `bpmnXmlToDefinition.js` 에 돌리면 읽기 시험(branchConditions 1 · 2번, bpmnXmlToDefinition 3번)이 실패한다.
- 전체 단위(`npm run test:unit`): 1318건 중 1313 통과 · 5 실패 — 5건은 모두 `src/views/chat/ChatRoomPage.serverContent.test.js` 이고
  깨끗한 origin/main(0bbd4340)에서도 똑같이 실패한다(이 change 와 무관).
- 생성기 왕복(브라우저에서 실제 `legacyProcessDefinition` → `BPMNXmlGenerator.createBpmnXml` → `convertXMLToJSON`, 일회 확인):
  게이트웨이 3개 · 분기 연결선 6개인 대화 생성 정의로 —
  고친 코드: XML 게이트웨이 확장 속성에 `conditionData` 가 실리고, 돌아온 정의의 판단 근거 3개 · 조건 6개가 처음 값과 같음.
  고치기 전 코드: 확장 속성에 `description` 만, 돌아온 정의의 판단 근거 3개 모두 `[]` · 조건 6개 모두 빈 글.
- 화면(Playwright, 실제 백엔드 · 가로채지 않음, PC 1440×860):
  `playwright/e2e/process-definition-editing/keep-gateway-conditions-on-save.spec.ts`
  - 실행: `E2E_LIVE=1 E2E_USER=<시험 관리자> E2E_PASS=<계정 파일> E2E_DEF_ID=<시험 정의 id> BASE_URL=http://127.0.0.1:5292 npx playwright test playwright/e2e/process-definition-editing/keep-gateway-conditions-on-save.spec.ts`
    (고치기 전 비교는 origin/main 개발 서버에 `E2E_EXPECT_LOST=1`)
  - 시험 정의: 시험 전용 테넌트에 대화 생성 정의 하나(게이트웨이 3개 · 각 판단 근거 1개 · 분기 연결선 6개, 이 수정 전 생성기가 만든 XML 그대로 — XML 에 판단 근거 없음)를 넣고
    고치기 전 · 고친 뒤 화면에 각각 한 벌씩 씀. 시나리오: ✏️ → 레인 담당자만 바꿈 → 💾 → 버전 창 「저장」 → DB 의 정의 JSON 확인.
  - 고치기 전(origin/main, 포트 5293): 통과(조건이 사라짐을 확인) — 저장 뒤 판단 근거 `[[],[],[]]`, 분기 연결선 조건 0/6.
  - 고친 뒤(이 가지, 포트 5292): 통과 — 판단 근거 3개 그대로, 분기 연결선 조건 6/6 그대로, 다시 열어 패널에도 보임.
  - 두 번째 시험(이어서): 연결선 `SequenceFlow_gw_approval_needed_owner_approval` 패널에서 조건 「승인 필요」를 지우고 패널 저장 → 💾 → 「저장」.
    고친 뒤: 통과 — 저장된 `condition` 빈 글 · `properties.condition` 빈 글, 다른 연결선 「승인 불필요」 그대로, 다시 열어도 칸이 빔.
    패널만 예전 코드로 되돌려 같은 두 시험을 돌리면 두 번째 시험이 실패한다(`Expected: ""` · `Received: "승인 필요"` — 지운 조건이 되살아남) → 패널 수정이 필요함을 확인.
  - 마지막 실행(두 번째 spec-check 뒤 고친 코드, 새 시험 정의): 2 passed (1.5m).
- 화면 사진(`openspec/specs/process-definition-editing/e2e/results/keep-gateway-conditions-on-save/`):
  - `after-fix/01-definition-before.png` — 시험 정의를 연 편집기
  - `after-fix/02-gateway-reference-before-save.png` — 저장 전 게이트웨이 「참조 정보」 탭(판단 근거 칸)
  - `after-fix/03-flow-condition-before-save.png` — 저장 전 연결선 패널(조건 「승인 필요」)
  - `after-fix/04-lane-changed.png` · `05-save-dialog.png` · `06-saved.png` — 레인 담당자 변경 · 버전 창 · 저장 뒤
  - `after-fix/07-stored-definition-after-save.png` — 저장된 정의 JSON 의 판단 근거 · 조건(화면 아래 겹침 상자)
  - `after-fix/08-gateway-reference-after-save.png` · `09-flow-condition-after-save.png` — 다시 연 뒤에도 판단 근거 · 조건이 보임
  - `after-fix/10-flow-condition-cleared.png` — 연결선 패널에서 조건 칸을 비운 모습
  - `after-fix/11-stored-after-clear.png` — 저장된 정의 JSON: 지운 연결선은 빈 글, 다른 연결선은 「승인 불필요」 그대로
  - `after-fix/12-flow-condition-after-clear-reload.png` — 다시 연 뒤에도 조건 칸이 빔
  - `before-fix/01` ~ `07` — 같은 순서, `07` 에서 판단 근거 `[]` · 조건 빈 글
- spec-check 뒤 고친 것: ① (출발, 도착) 대체 짝짓기를 생성기 꼴 id 에만 쓰도록 좁힘 + 단위 시험 1건(새로 그린 선 · 위 10건에 포함)
  ② 연결선 패널이 지운 조건을 빈 `condition` 으로 남기게 함 + 화면 시험 1건(위 두 번째 시험). 두 가지를 고친 뒤 화면 시험 두 개를 처음부터 다시 돌려 사진 01~12 를 새로 찍음.
- 휴대폰 폭: 정의 편집기는 휴대폰 화면 대상이 아니어서 찍지 않았다(저장 변환은 같은 함수).
- **12-17 실제 앱 재시험(영상 회차)** — 이 작업 트리를 `vite build` → `vite preview`(:5292, HMR 없음) · 로컬 Supabase · completion(기준 트리 main, `DEFAULT_TENANT_ID=oqtfix`, :8199 — 화면을 새로 열 때 호출하는 `/completion/set-tenant`)으로 띄우고,
  로그인한 실제 화면에서 정의 체계도 → 정의 → ✏️ → 저장 → 다시 열기를 실행했다. 시험 정의는 가상으로 만든 「구매 요청 승인」(가나정밀, 게이트웨이 2 · 판단 근거 2 · 분기 연결선 4 중 반려 경로만 조건 없음,
  XML은 수정 전 생성기가 만든 것).
  - 시험에 추가한 항목(spec 파일만 수정): 시험 1b 「조건이 빈 연결선에 패널에서 새로 입력한 조건이 저장 뒤 정의에 남고, 다시 열어도 보인다」 · 좁은 창(1024, 밤 테마)에서 다시 열기 · 휴대폰 폭(390)에서는 편집기 대신 「PC에서 열어 주세요」 안내 ·
    화면 크기 `E2E_VIEWPORT` · 선에서 누를 지점을 이름표에 가리지 않는 곳으로 선택(저장 뒤 이름표 위치가 바뀌어 두 번째 시험에서 선을 누르지 못했던 문제).
  - 실행: `E2E_VIEWPORT=1280x720 E2E_NARROW_VIEWPORT=1024x768 E2E_PHONE_VIEWPORT=390x844 E2E_NEW_FLOW_ID=SequenceFlow_gw_approval_result_request_purchase E2E_NEW_CONDITION='팀장이 반려함' E2E_GATEWAY_ID=gw_amount_check E2E_FLOW_ID=SequenceFlow_gw_amount_check_team_approval …` → **5 passed (2.6m)**.
  - 사진 `openspec/specs/process-definition-editing/e2e/results/keep-gateway-conditions-on-save/real-app-1217/` — PC 1280: `01`~`12`(앞선 시험과 같은 순서) · `n1`~`n3`(조건 입력 → 저장된 정의 JSON → 다시 열어도 보임),
    좁은 창 1024 밤 테마: `w1`~`w3`, 휴대폰 390: `p1-phone-desktop-only`. 모두 직접 열어 확인함(빈 화면 · 넘침 · 가림 없음).
  - 시험 · 녹화 뒤 정리: `kgc-*` 정의와 연결된 폼 · 버전 · 모델 색인 · 사용 기록 · 잠금 · 저장 시 생성된 프로세스 지도 행을 삭제하고 남은 행이 0임을 확인.
  - 실제 화면에서 확인한 사항(이 change와 무관, 수정하지 않음): 대화로 생성한 정의의 **되돌아가는 연결선**(반려 → 앞 단계)은 생성기의 그림 좌표가 (0,0)-(0,0)이라 편집기에 그려지지 않고,
    끝 이벤트가 앞 연결선 위에 놓이기도 한다(`BPMNXmlGenerator` 배치 — 시험 정의는 그림 좌표만 수정). 밤 테마에서 편집기 도구 막대의 배경이 밝은 회색으로 남는다.
- 시험 뒤 정리: 시험 전용 테넌트에 만든 시험 정의(`c2fix-gw-*`)와 딸린 폼 · 버전 · 모델 색인 · 사용 기록 · 잠금 · 프로세스 지도(저장 때 생긴, 시험 정의만 든 행)를 지움 — 실행마다 지웠고 마지막에 남은 행 0 확인.

## 확인할 것

- **이미 조건을 잃은 채 저장된 정의는 되살아나지 않는다.** 이전 버전 정의도 이미 비어 있기 때문이다.
  - 연결선 조건은 XML 에 남아 있으므로 다음 편집기 저장 때 정의 JSON 으로 저절로 돌아온다.
  - 게이트웨이 판단 근거는 XML 에도 없었으므로 「참조 정보」 탭에서 다시 지정해야 한다(일괄 복구 SQL 은 만들지 않음 — design.md 「고르지 않은 안」).
- 같은 생성기를 쓰는 업무 식별 도출 화면의 XML 에도 게이트웨이 `conditionData` · `condition` 이 실릴 수 있다(확장 속성만 늘고 그리기는 같음).
  열린 change `handover-driven-process-identification` 과 나중에 병합되는 쪽에서 도출 화면을 한 번 열어 볼 것.
- 편집기 저장 뒤 연결선 `properties` 가 비지 않으므로, 편집기에서 만든 「결정론적 규칙화」 규칙(`conditionFunction`)도 이제 정의 JSON 에 남아
  엔진의 분기 판단에 쓰인다(예전에는 편집기 저장 때 빠졌다 — design.md Risks). 규칙을 만든 정의는 저장 뒤 분기가 규칙대로 가는지 볼 것.
- 피드백 반영 저장(`applyFeedback`)은 같은 함수를 부르는 한 줄이다 — 단위 시험(같은 함수)으로만 확인, 화면 시험은 하지 않음.
- 연결선 패널에서 있던 조건을 지우면 확장 속성에 빈 `condition` 이 남아 그 뜻대로 저장된다(화면 시험으로 확인).
  게이트웨이 패널은 예전처럼 저장할 때 `conditionData` 키를 늘 쓰므로, 패널이 판단 근거를 다시 모으며 줄인 값도 사용자 뜻으로 본다(design.md Risks).

## PR

- 초안 PR: https://github.com/uengine-oss/process-gpt-vue3/pull/265 (가지 `feat/keep-gateway-conditions-on-save`, 커밋 af13404d)

## 남은 것

- 없음.
- 검증 · 2026-12-13 07:09 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-13 07:13 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-13 07:23 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-13 07:25 · 단계 A+B · 통과 (verify.md)



## 영상

- 데모(실제 앱 · 대역 없음): https://youtu.be/WlSEyH6fa-8 (1:58, 일부 공개, 가로 1920×1080). 이 작업 트리를 빌드한 Process GPT 화면(로컬 Supabase · completion)에 시험 관리자로 로그인해 정의 체계도 → 「구매 요청 승인」 → 「수정」 → 금액 기준 분기의 「참조 정보」(판단 근거: 구매 요청서 · 요청 금액) → 「500만 원 초과」 조건 → 조건이 비어 있는 반려 경로에 「팀장이 반려함」 입력 → 💾 → 버전 창의 「저장」 → 실행 엔진이 읽는 정의 JSON(DB에서 읽어 화면 위 카드로 표시 — 조건 4개 · 판단 근거 2개) → 정의 체계도에서 다시 열기(판단 근거 · 입력한 조건 그대로 유지) → 조건을 지우고 저장 → 다시 열어도 비어 있는 상태를 보여 주었다. 정의(가나정밀 — 지어낸 예시)는 대화로 생성한 정의와 같은 형태로 미리 넣었고, XML은 수정 전 생성기가 만든 것이다(그림 좌표만 손봄). 나레이션은 로컬 Qwen3-TTS(안치윤 복제).
- 구현 설명: https://youtu.be/dhBs5kLExQE (3:25, 일부 공개). 문제(슬라이드) → 원인(저장 왕복 과정의 쓰기 · 읽기 두 곳의 허점) → 구성(바뀐 파일 일곱 개 · 새 모듈 branchConditions.js) → 저장 직전 판단 순서 → 새로 정한 사항 · 독립 검토에서 고친 사항을 정리한 표 → 실제 화면(데모 녹화의 저장된 정의 카드 · 다시 연 패널) → 시험 결과 → 남은 일 순서. 나레이션은 로컬 Qwen3-TTS.
- 원본 폴더: `pgpt-pro/demo/product/keep-gateway-conditions-demo-ko/`(record.mjs — 앱은 이 작업 트리에서 `vite build` → `vite preview`, 시험 · 시연 정의는 scratch의 `demo_def.py` · `gen_xml.mjs` · `relayout.py` · `make_sql.py`) · `pgpt-pro/demo/explain/`(slug `keep-gateway-conditions-ko`) · 업로드한 설명 영상의 사본 `pgpt-pro/demo/product/keep-gateway-conditions-explain-ko/`.
- 장면 사진: `openspec/specs/process-definition-editing/e2e/results/keep-gateway-conditions-demo-ko-frame-01~06.webp`(프로세스 화면 · 참조 정보 · 조건 입력 · 저장된 정의 카드 · 다시 연 조건 · 지운 조건). 시험 사진은 `keep-gateway-conditions-on-save/real-app-1217/`(위 「시험」).
- 12-15 공장 회차 영상(격리 시험 화면 사진 + macOS 목소리)은 쓰지 않았다. 그 로컬 사본(`factory-1215/media/keep-gateway-conditions-on-save/`)은 아래 제작 파일 삭제에 포함했다.

- 제작 파일 삭제 · 2026-12-17 07:36 · 지운 곳 19곳 · 약 226MB — `pgpt-pro/demo/product/keep-gateway-conditions-demo-ko/`(녹화 · 편집 · 나레이션 · 최종본) · `keep-gateway-conditions-explain-ko/`, `pgpt-pro/demo/explain/` 의 `diagrams/keep-gateway-conditions-ko-*.html` · `extra/keep-gateway-conditions-ko-*.png` · `narration/keep-gateway-conditions-ko/` · `preview/keep-gateway-conditions-ko/` · `out/00-keep-gateway-conditions-ko.*` · `scripts/keep-gateway-conditions-ko.json`, 녹화용 빌드 · 시연 정의 스크립트 · 업로드 기록이 든 scratch(`worktrees/pgfix-1213/scratch/kgc-video/`), 12-15 공장 사본 `factory-1215/media/keep-gateway-conditions-on-save/`. 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(d62a4bd2)한 뒤 지웠다. git 이 추적하는 시험 사진 · 장면 사진 · spec 은 남겼고, 로컬 DB 의 시험 · 시연 정의(`kgc-*`)와 딸린 행도 지웠다(새 데모 계정은 만들지 않음 — 시험 테넌트 oqtfix 의 시험 관리자 계정을 씀).

## 영상 요청

- 영상 요청 · 2026-12-16 22:00 · PO · (글 없음)
- 영상 · 2026-12-17 05:40 · 만드는 중 · 에이전트가 실제 앱 화면으로 녹화(12-17 규칙)

## 승인

- 2026-12-18T04:12:32+09:00 · proposal · PO · 검토자
- 2026-12-18T04:12:32+09:00 · spec · 비즈니스 · 검토자
- 2026-12-18T04:12:32+09:00 · design · 아키텍트 · 검토자

## 검수 요청

- 검수 요청 · 2026-12-19 00:01
