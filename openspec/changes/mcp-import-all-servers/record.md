# 기록 — mcp-import-all-servers

## 원인

설정 › MCP 서버 › 「새 MCP 서버 추가」의 저장 함수(`MCPServer.vue` `saveNewMCP`)가 붙여 넣은 `mcpServers` 에서
`Object.keys(mcpServers)[0]` — 첫 이름 하나만 꺼내 저장했다. 나머지 서버는 알림 없이 버려졌다. 같은 이름이 이미 있으면
조용히 덮어썼고, 기본 글 `{"mcpServers": {}}` 그대로 추가하면 빈 값에서 예외가 나 아무 반응이 없었다.
튜토리얼 리허설(2026-12-12)에서 서버 두 개를 한 번에 붙여 넣었을 때 하나만 등록된 것이 이 결함이다.

## 고친 것

- 새 모듈 `src/components/pages/account-settings/mcpServerImport.js`
  - `extractMcpServers` — `mcpServers` 안의 서버를 모두 꺼냄(한 겹 감싼 꼴은 안쪽 모두, 단일 설정은 예전처럼 `custom-server-<시각>`),
    객체가 아닌 설정은 받지 않고 이름을 돌려줌.
  - `planMcpImport` — 기존 목록에 합치되 겹치는 이름은 덮어쓰지 않고 건너뜀.
  - `escapeHtml` — 스낵바(v-html)에 넣을 글 이스케이프.
- `MCPServer.vue` `saveNewMCP` — 위 결과로 저장하고, 켜진 새 서버마다 검증을 시작하고, 「MCP 서버 N개를 추가했습니다: …」 ·
  「이미 있는 이름이라 건너뜀: … — 바꾸려면 목록에서 그 서버를 열어 고쳐 주세요.」를 알림. 넣을 것이 없으면 저장하지 않고 창을 둠.
- 알림 한곳(`notify`)으로 모으고, 기존 JSON 형식 오류 알림도 이스케이프를 거치게 함(오류 문구에 붙여 넣은 글 일부가 들어감).
- 문구: `src/utils/locales/ko.json` · `en.json` 의 `MCPServer.importAdded · importSkippedExisting · importInvalid · importNoServers · importFailed`.

## 시험

- 단위: `node --test src/components/pages/account-settings/mcpServerImport.test.js` → 11건 통과.
- 전체 단위(`npm run test:unit`): 1318건 중 1313 통과 · 5 실패 — 실패 5건은 모두 `src/views/chat/ChatRoomPage.serverContent.test.js`
  이고 깨끗한 origin/main(0bbd4340)에서도 똑같이 5건 실패한다(이 change 와 무관).
- 화면(Playwright, 실제 백엔드 · 가로채지 않음): `playwright/e2e/mcp-server-settings/mcp-import-all-servers.spec.ts`
  - 실행: 이 작업 트리 개발 서버(로컬 Supabase · 시험 전용 테넌트) — `UX_BASE_URL=http://127.0.0.1:5291 UX_ACCOUNTS=<계정 파일> MI_SHOTS=<사진 폴더> npx playwright test playwright/e2e/mcp-server-settings`
  - F-MI-01 서버 두 개 붙여 넣기 → 둘 다 등록 · 알림 「MCP 서버 2개를 추가했습니다」 — 통과
  - F-MI-02 겹치는 이름(alpha) + 새 이름(gamma) → gamma 만 등록, alpha 주소 그대로, 건너뜀 알림 — 통과
  - F-MI-03 넣을 서버 없음 → 저장 안 함 · 추가 창 유지 · 건너뜀 알림 — 통과
  - 3 passed (13.2s). 서버 주소는 연결되지 않는 `http://127.0.0.1:9/…` 라 목록의 「검증 실패」는 정상.
  - 시험이 끝나면 시험 테넌트의 MCP 설정을 시작 때 값(없음)으로 되돌림 — 확인함.
- 화면 사진(`openspec/specs/mcp-server-settings/e2e/results/mcp-import-all-servers/`, PC 1440×860):
  - `01-paste-two-servers.png` — 두 서버를 붙여 넣은 추가 창
  - `02-both-registered.png` — 둘 다 목록에 · 「MCP 서버 2개를 추가했습니다: e2e-mi-alpha, e2e-mi-beta」
  - `03-duplicate-skipped.png` — 「1개를 추가했습니다: e2e-mi-gamma」 + 「이미 있는 이름이라 건너뜀: e2e-mi-alpha …」
  - `04-nothing-to-add-editor-stays.png` — 저장하지 않고 창 유지 · 건너뜀 알림
- 휴대폰 폭: 휴대폰 화면은 설정 메뉴 구조가 달라(탭 대신 다른 이동) 이번 시험에 넣지 않았다 — 추가 저장 함수는 같은 것을 쓴다.

## 확인할 것

- 겹치는 이름은 확인 창 없이 건너뛴다(design.md 결정 2). 덮어쓰기는 목록의 편집으로 — 알림에 그 길을 적었다.
- 두 관리자가 동시에 추가하면 나중 저장이 이기는 성질은 예전과 같다(이 change 범위 밖).

## PR

- 초안 PR: https://github.com/uengine-oss/process-gpt-vue3/pull/264 (가지 `feat/mcp-import-all-servers`)

## 남은 것

- 없음.
- 검증 · 2026-12-13 07:02 · 단계 A+B · 통과 (verify.md)

## 검수 요청

- 검수 요청 · 2026-12-13 07:05
