## 1. 판단 함수

- [x] 1.1 `extractMcpServers` — `mcpServers` 안의 서버 모두 · 한 겹 감싼 꼴은 안쪽 모두 · 단일 설정은 `custom-server-<시각>` · 객체가 아닌 값은 `invalid`
- [x] 1.2 `planMcpImport` — 기존 목록에 합치기, 겹치는 이름은 `skipped`(덮어쓰지 않음)
- [x] 1.3 `escapeHtml` — 스낵바(v-html)에 넣을 글 이스케이프
- [x] 1.4 단위 시험 `mcpServerImport.test.js` (11건)

## 2. 화면

- [x] 2.1 `saveNewMCP` 가 판단 함수 결과로 저장 · 새 켜진 서버마다 검증 · 결과 알림
- [x] 2.2 넣을 것이 없으면 저장하지 않고 추가 창 유지 · 경고 알림
- [x] 2.3 `notify` 로 알림 한곳 · `notifyJsonError` 도 이스케이프 경유
- [x] 2.4 한국어 · 영어 문구(`MCPServer.import*`)

## 3. 시험 · 증거

- [x] 3.1 Playwright `playwright/e2e/mcp-server-settings/mcp-import-all-servers.spec.ts` F-MI-01 ~ 03(실제 백엔드, 시험 테넌트, 끝에 MCP 설정 되돌림)
- [x] 3.2 화면 사진 `openspec/specs/mcp-server-settings/e2e/results/mcp-import-all-servers/`
- [x] 3.3 스펙 델타 · design.md · record.md · videos.md
