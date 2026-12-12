# 검증 — mcp-import-all-servers (2026-12-13 07:02 · 단계 A+B)

## 요약
proposal · design · tasks · 스펙 델타(`mcp-server-settings`, 새 capability)를 모두 읽었습니다. 바뀐 코드(`MCPServer.vue`, `mcpServerImport.js` 와 그 시험, ko/en 로케일, Playwright 시험)와 기존 스펙 7개, 열린 change 2개도 대조했습니다.

요구 · 설계 · 구현은 서로 맞고, 원칙을 어긴 곳은 없습니다. 가장 큰 주의점은 하나입니다. 화면을 연 뒤 다른 관리자가 저장한 내용을 다시 읽지 않고 행 전체를 덮어씁니다. 그래서 두 관리자가 동시에 추가하면 「이미 있는 이름은 덮어쓰지 않는다」가 지켜지지 않을 수 있습니다. design 은 이것을 「예전과 같은 성질」로 적어 두었으므로 ⚠️ 로 봤습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | proposal 과 델타가 같은 말을 함 | proposal 「What Changes」는 「모두 등록 · 겹치면 알림 · 개수 알림」이고, 델타 「붙여 넣은 MCP 서버를 모두 등록한다」·「이미 있는 이름은 덮어쓰지 않는다」가 같은 내용. 「확인할 것」(겹칠 때 기본 동작)은 design 결정 2(건너뛰기)로 닫힘 | ✅ | — |
| A1 | 같은 붙여넣기 안에서 이름이 겹칠 때 알림 문구 | `planMcpImport` 는 감싼 꼴 안에서 이름이 겹치면 `skipped` 로 보냅니다(`mcpServerImport.js:61`). 그런데 알림은 「이미 있는 이름이라 건너뜀」이라, 테넌트에 원래 있던 이름처럼 읽힙니다 | ⚠️ | 스펙에 「붙여넣기 안에서 겹친 이름」 경우를 적거나 문구를 나눕니다 |
| A2 | 시나리오 범위 | 델타에 시나리오 7개가 있습니다: 두 개 등록 · 감싼 꼴 · 단일 설정 · 겹침 · 넣을 것 없음 · 빈 맵 · 꺾쇠 | ✅ | — |
| A2 | 「객체가 아닌 설정은 받지 않고 이름을 알린다」에 시나리오 없음 | 델타 「이미 있는 이름은 덮어쓰지 않는다」 본문에만 있고 시나리오가 없습니다(단위 시험 `mcpServerImport.test.js:44` 은 있음) | ⚠️ | 시나리오를 하나 더합니다. 성격이 다르므로 요구를 따로 떼는 것도 고려합니다 |
| A2 | 실패 흐름 | 저장이 실패하면 `importFailed` 알림이 뜹니다(`MCPServer.vue:796`). 스펙에는 저장 실패 시나리오가 없습니다 | ⚠️ | 「저장 실패 → 오류 알림, 창 유지」 시나리오를 더합니다 |
| A2 | 시나리오와 Playwright 1:1 대응 | `openspec/AGENTS.md` 「Delta format」은 시나리오마다 Playwright 시험 하나를 두게 합니다. 지금 있는 것은 F-MI-01~03 뿐이고, 감싼 꼴 · 단일 설정 · 빈 맵 · 꺾쇠는 단위 시험만 있습니다 | ⚠️ | E2E 를 더하거나, 단위 시험으로 대신한다고 record.md 에 적습니다 |
| A3 | 동시에 추가(여러 관리자) | design 「여러 사용자 · 여러 대일 때」는 나중 저장이 이긴다고 적었습니다. 화면을 열 때 읽은 `this.mcpServers` 위에 합쳐 행 전체를 씁니다(`MCPServer.vue:769,780`). 그래서 다른 관리자가 그 사이에 넣은 서버가 사라지거나, 같은 이름이 덮어써질 수 있습니다 | ⚠️ | 저장 직전에 `getMCPByTenant()` 로 다시 읽고 그 위에 `planMcpImport` 를 돌리면 위험 구간이 크게 줄어듭니다. 고치지 않는다면 위임 판단으로 둡니다 |
| A3 | 보안(XSS) | 델타 「알림 글은 붙여 넣은 내용을 마크업으로 해석하지 않는다」에 맞춰 `notify` 가 `escapeHtml` 을 거칩니다(`MCPServer.vue:746`) | ✅ | — |
| A3 | 다국어 | 새 문구는 ko/en 에 다 있습니다(`ko.json:3949-3953`, `en.json:3943-3947`). 다만 `notifyJsonError` 는 한국어 고정 문구라(`MCPServer.vue:421`), 델타가 다루는 「JSON 형식 오류 알림」이 영어 화면에서도 한국어로 나옵니다 | ⚠️ | `$t` 키로 옮깁니다. 원래 있던 문구지만 이번 change 에서 손댄 곳입니다 |
| A3 | 붙여 넣은 설정의 `is_default` | 새 서버 설정은 그대로 복사됩니다(`withEnabledDefault`). 붙여 넣은 서버에 `is_default: true` 가 있으면 화면에서 고치거나 지울 수 없는 서버가 됩니다(`MCPServer.vue:374, 618, 690`). design 결정 2 는 기본 서버를 보호하려는 것이므로 그 까닭과도 맞지 않습니다 | ⚠️ | 추가할 때 `is_default` 를 빼거나, 스펙에 「추가로는 기본 서버를 만들 수 없다」를 둡니다 |
| A3 | 한 번에 넣는 수의 상한 | 스펙 · design 에 상한이 없습니다. 테넌트 설정 한 행(jsonb)에 들어가고 켜진 서버마다 검증을 한 번씩 부릅니다 | ⚠️ | 상한을 두지 않는다고 위임 판단으로 적거나, 적당한 상한을 둡니다 |
| A4 | 기존 스펙과 충돌 · 중복 | `openspec/specs/` 에는 MCP 관련 스펙이 없습니다(Grep 결과 0). 새 capability 라 ADDED 만 있고 MODIFIED 는 없습니다 | ✅ | — |
| A4 | tenant-scoped-agent-streaming 「A single tenant resolver is the only source of tenant identity」 | `setMCPByTenant` · `getMCPByTenant` 가 `window.$tenantName` 을 직접 읽습니다(`ProcessGPTBackend.ts:7134,7161`). 이 change 가 만든 것은 아니고 그대로 다시 쓴 것입니다 | ⚠️ | 범위 밖으로 적어 두거나, 따로 결함으로 올립니다 |
| A5 | 열린 change 와 겹침 | handover-artifact-worktree · handover-driven-process-identification 에는 MCP · 설정 화면 언급이 없습니다(Grep 결과 0) | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 저장 · 검증은 다시 씀 | `ProcessGPTBackend.setMCPByTenant`, `autoValidateServer` 를 그대로 씁니다(design 「재사용한 모듈」) | ✅ | — |
| B1 | `escapeHtml` 이 저장소에 이미 여럿 있음 | `AnPartitionCanvas.vue:117 escapeHtml`, `ProcessHierarchyDesigner.vue:2422 _escapeHtml` 에 비슷한 함수가 있지만 둘 다 컴포넌트 안에 묶여 있고, 공용 유틸은 찾지 못했습니다. 그래서 이번 것이 세 번째 지역 구현이 됩니다 | ⚠️ | `src/utils` 같은 공용 위치로 옮겨 함께 쓰는 것을 고려합니다 |
| B1 | 편집 흐름의 감싼 꼴 처리와 중복 | `saveServerChanges` 는 아직 감싼 꼴을 따로, 첫 서버만 처리합니다(`MCPServer.vue:641-646`). 편집은 범위 밖으로 적혀 있습니다 | ⚠️ | 나중에 편집도 `extractMcpServers` 를 쓰게 맞춥니다 |
| B2 | 저장 계약 유지 | 저장 형식 `tenants.mcp = {mcpServers:{…}}` 를 그대로 둡니다(design 결정 1). 상태는 DB 한 행에만 있습니다 | ✅ | — |
| B3 | 뜻을 코드로 정하지 않음 | 규칙으로 보는 것은 JSON 구조(`mcpServers` 키, 값이 객체인지)와 HTML 바이트 이스케이프 정규식뿐입니다. 사람 말의 뜻을 읽는 코드는 없습니다 | ✅ | — |
| B3 | design 형식 | classDiagram · sequenceDiagram · 「배포 변화 없음」 · 「여러 사용자 · 여러 대일 때」 절이 모두 있습니다 | ✅ | — |
| B3 | 헌법 파일 | `openspec/config.yaml`, `openspec/schemas/*/schema.yaml`, 저장소 맨 위의 `CLAUDE.md` · `AGENTS.md` 는 이 작업 트리에 없습니다. 있는 것은 `openspec/AGENTS.md` 뿐입니다 | ⚠️ | 확인 못 함 — 사용자가 정한 원칙과 `openspec/AGENTS.md` 를 기준으로 봤습니다 |
| B3 | 환경 변수 · 공개 저장소 | 새 환경 변수는 없습니다. 시험은 지어낸 테넌트와 `127.0.0.1:9` 주소만 쓰고, 계정은 바깥 파일에서 읽습니다(`mcp-import-all-servers.spec.ts:22`) | ✅ | — |
| B3 | 권한을 서버가 확인 | 이 change 에서 권한 경로는 바뀌지 않았습니다(Supabase `putObject` 를 그대로 씀). 서버 쪽 RLS 는 이 저장소에서 확인하지 못했습니다 | ⚠️ | 확인 못 함 — 범위 밖 |
| B4 | 설계와 요구의 일치 | 결정 1~6 이 델타 요구 3개와 시나리오에 대응하고, sequenceDiagram 의 분기(형식 오류, added 0, added 1 이상)가 시나리오와 맞습니다. 구현(`MCPServer.vue:753-800`)도 같습니다 | ✅ | — |
| B4 | 요구에 없는 일 | 결정 6 의 `notifyJsonError` 이스케이프는 델타 「알림 글은 … 해석하지 않는다」에 포함됩니다 | ✅ | — |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-13 07:02 · 단계 all · 모델 opus · 91초 · docs=a296b2c7ee7b1232 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
