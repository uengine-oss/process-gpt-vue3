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
- **12-18 실제 앱 재시험(영상 회차)** — 이 작업 트리를 `vite build` → `vite preview`(:5291, HMR 없음)로 실행하고 로컬 Supabase · completion(기준 트리 main, `DEFAULT_TENANT_ID=oqtfix`, :8197 — 화면을 열 때 호출하는 `/completion/set-tenant`)에 연결해,
  시험 관리자로 로그인한 실제 화면에서 시험했다.
  - 추가한 시험 항목(spec 파일만): 화면 크기 `E2E_VIEWPORT`(기본값은 기존과 같은 1440x860) · F-MI-04 좁은 창(1024) 어두운 테마에서 서버 두 개를 붙여 넣어 모두 등록되는지 확인했다 ·
    F-MI-05 휴대폰 폭(390) 설정 화면에는 MCP 서버 탭이 없음을 확인했다(계정 설정 · 테마 설정만 표시되며, 관리 설정은 PC 화면에서 가능하다).
  - 실행: `BASE_URL=http://127.0.0.1:5291 UX_BASE_URL=http://127.0.0.1:5291 UX_ACCOUNTS=<계정 파일> MI_SHOTS=<사진 폴더> E2E_VIEWPORT=1280x720 E2E_NARROW_VIEWPORT=1024x768 E2E_PHONE_VIEWPORT=390x844 npx playwright test playwright/e2e/mcp-server-settings` → **5 passed (38.1s)**.
  - 사진 `openspec/specs/mcp-server-settings/e2e/results/mcp-import-all-servers/real-app-1218/` — PC 1280: `01`~`04`(앞선 시험과 같은 순서) ·
    좁은 창 1024 어두운 테마: `w1-paste-two-narrow-dark` · `w2-both-registered-narrow-dark` · 휴대폰 390: `p1-phone-settings-no-mcp-tab`. 모두 직접 열어 확인했다(빈 화면 · 넘침 · 가림 현상은 없었다).
  - 시험 · 녹화가 끝날 때마다 시험 테넌트의 MCP 설정을 초기 값(없음)으로 되돌렸음을 확인했다.
  - 앞선 세 번은 로그인 단계에서 멈췄다. 공용 로컬 DB가 시험 중 복구 모드에 들어갔고(이 맥의 DB 컨테이너는 에뮬레이션으로 실행된다), 화면을 열 때 호출하는 completion :8199가 내려가 있었다.
    이 작업용 completion(:8197)으로 바꿔 다시 실행한 결과 통과했다 — 제품 결함은 아니었다.

## 확인할 것

- 겹치는 이름은 확인 창 없이 건너뛴다(design.md 결정 2). 덮어쓰기는 목록의 편집으로 — 알림에 그 길을 적었다.
- 두 관리자가 동시에 추가하면 나중 저장이 이기는 성질은 예전과 같다(이 change 범위 밖).

## PR

- 초안 PR: https://github.com/uengine-oss/process-gpt-vue3/pull/264 (가지 `feat/mcp-import-all-servers`)

## 남은 것

- 없음.
- 검증 · 2026-12-13 07:02 · 단계 A+B · 통과 (verify.md)



## 영상

- 데모(실제 앱 · 대역 없음): https://youtu.be/Ca-OypMnZVY (1:18, 일부 공개, 가로 1920×1080). 이 작업 트리를 빌드한 Process GPT 화면(로컬 Supabase · completion)에 시험 관리자로 로그인해 설정 › MCP 서버 → 「새 MCP 서버 추가」에 서버 두 개(ganada-docs · ganada-erp)를 붙여 넣기 → 둘 다 등록 · 「MCP 서버 2개를 추가했습니다」 → 이미 있는 이름(ganada-docs) + 새 이름(ganada-hr) → 새 이름만 등록 · 건너뜀 알림 → 이미 있는 이름만(ganada-erp) → 저장하지 않고 창 유지 → 목록의 ✏️로 ganada-docs를 열어 기존 주소가 그대로 유지됨을 보여 주었다. 서버 주소는 예약 도메인(`mcp.ganada.example`)이고 이 환경에는 MCP 검증 서비스가 없어 「검증 실패」로 보인다. 내레이션은 로컬 Qwen3-TTS(안치윤 복제)로 제작했다.
- 구현 설명: https://youtu.be/UXGSOG1Ag2g (2:38, 일부 공개). 문제(슬라이드) → 원인(첫 이름만 가져오던 저장 함수) → 구성(새 모듈 mcpServerImport.js · 바뀐 곳) → 판단 순서 → 결정 사항 · 채택하지 않은 대안을 정리한 표 → 실제 화면(시험 사진 02 · 03 · 04 · w2 확대) → 시험 결과 · 미실시 항목 → 마무리 순서로 설명했다. 내레이션은 로컬 Qwen3-TTS로 제작했다.
- 원본 폴더: `pgpt-pro/demo/product/mcp-import-all-servers-demo-ko/`(record.mjs — 앱은 이 작업 트리에서 `vite build` → `vite preview`) · `pgpt-pro/demo/explain/`(slug `mcp-import-all-servers-ko`).
- 장면 사진: `openspec/specs/mcp-server-settings/e2e/results/mcp-import-all-servers-demo-ko-frame-01~05.webp`(붙여 넣기 · 둘 다 등록 · 건너뜀 · 창 유지 · 편집으로 본 원래 주소). 시험 사진은 `mcp-import-all-servers/real-app-1218/`에 있다(위 「시험」 참조).
- 12-15 공장 회차 영상(격리 화면 사진 + macOS 목소리)은 쓰지 않았다. 해당 로컬 사본(`factory-1215/media/mcp-import-all-servers/`)은 제작 파일 삭제 대상이다.

- 제작 파일 삭제 · 2026-12-18 22:45 · 지운 곳 28곳 · 약 69MB — `pgpt-pro/demo/product/mcp-import-all-servers-demo-ko/`(녹화 · 편집 · 나레이션 · 최종본), `pgpt-pro/demo/explain/` 의 `diagrams/mcp-import-all-servers-ko-*.html` · `extra/mcp-import-all-servers-ko-*.png` · `narration/mcp-import-all-servers-ko/` · `preview/mcp-import-all-servers-ko/` · `out/00-mcp-import-all-servers-ko.*` · `scripts/mcp-import-all-servers-ko.json`, 12-15 공장 사본 `factory-1215/media/mcp-import-all-servers/`, 업로드 기록 · 윤문 사본이 든 scratch(`worktrees/pgfix-1213/scratch/mi-video/` 의 yt · polish · probe 등). 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(1c820161)한 뒤 지웠다. git 이 추적하는 시험 사진 · 장면 사진 · spec 은 남겼다. 녹화용 앱 빌드(scratch `mi-video/dist`)는 같은 날 deepagents change 녹화에도 쓰여 그 뒤에 지운다. 시험 테넌트 MCP 설정은 처음 값(없음)으로 되돌렸다.

## 영상 요청

- 영상 요청 · 2026-12-18 04:11 · PO · (글 없음)
- 영상 · 2026-12-18 21:13 · 만드는 중 · 에이전트가 실제 앱 화면으로 녹화(12-17 규칙)

## 검수 요청

- 검수 요청 · 2026-12-25 09:47
