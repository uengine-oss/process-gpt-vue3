# 설계 — MCP 서버 추가 창에서 붙여 넣은 서버를 모두 등록

- 상태: 구현됨(2026-12-13, 초안 PR)
- 스펙: `specs/mcp-server-settings/spec.md`(이 change 의 델타)
- 바뀐 곳: `src/components/pages/account-settings/MCPServer.vue` · 새 모듈 `mcpServerImport.js`(+ 단위 시험) · `src/utils/locales/ko.json`, `en.json` · Playwright `playwright/e2e/mcp-server-settings/`

## Context

설정 › MCP 서버의 「새 MCP 서버 추가」는 다른 도구에서 쓰던 `{"mcpServers": {…}}` 묶음을 붙여 넣는 창이다. 예전 저장 함수는
`Object.keys(mcpServers)[0]` 으로 **첫 서버만** 꺼내 저장했고, 나머지는 알림 없이 버렸다. 같은 이름이 이미 있으면 조용히 덮어썼고,
빈 `mcpServers` 를 추가하면 예외가 나서 아무 반응이 없었다.

## Goals / Non-Goals

- Goals: 붙여 넣은 서버를 모두 등록 · 이미 있는 이름은 덮어쓰지 않고 알림 · 몇 개를 넣었는지 알림 · 판단을 화면 밖 순수 함수로 떼어 단위 시험.
- Non-Goals: MCP 서버 검증(mcp-validator) · 서버별 도구 고르기 · 기존 서버 고치기(편집) 흐름 · 휴대폰 전용 설정 화면.

## Decisions

1. **판단은 순수 함수 두 개로** — `extractMcpServers(parsed)` 가 붙여 넣은 값에서 `{key, config}` 목록과 받지 않은 이름(`invalid`)을
   꺼내고, `planMcpImport(existing, incoming)` 가 기존 목록과 합친 결과(`merged`)·등록한 이름(`added`)·건너뛴 이름(`skipped`)을 낸다.
   화면(`saveNewMCP`)은 이 결과로 저장 · 알림만 한다. 저장 형식(`tenants.mcp = {mcpServers: {…}}`)과 저장 함수(`setMCPByTenant`)는 그대로다.
2. **겹치는 이름은 건너뛴다(덮어쓰기 확인 창 없음)** — 기존 서버를 바꾸는 길은 이미 목록의 ✏️(편집)이다. 추가 창에서 덮어쓰면
   기본 서버(`is_default`)나 스킬이 쓰는 서버를 실수로 바꿀 수 있다. 그래서 건너뛰고 「목록에서 그 서버를 열어 고치라」고 알린다.
3. **넣을 것이 없으면 저장하지 않고 창을 둔다** — 사용자가 붙여 넣은 글을 잃지 않고 이름만 바꿔 다시 누를 수 있게.
4. **한 겹 감싼 꼴은 안쪽을 모두** — 예전 코드가 받던 꼴이라 유지하되, 안쪽도 첫 것만이 아니라 모두 받는다. 바깥 이름은 버린다.
5. **`mcpServers` 없는 단일 설정은 예전 그대로** — `custom-server-<시각>` 하나. 키가 서버 이름처럼 보이는 맵을 추측해 여러 개로
   나누지 않는다(추측이 틀리면 설정 하나를 쪼개 버린다).
6. **알림 글 이스케이프** — 앱 셸의 스낵바는 `v-html` 로 그린다. 서버 이름 · JSON 오류 문구(V8 은 입력 일부를 오류에 담는다)를
   그대로 넣으면 마크업으로 해석된다. 화면 알림 함수 `notify` 가 글을 이스케이프하고 줄바꿈만 `<br>` 로 바꾼다.
   기존 `notifyJsonError` 도 이 함수를 거치게 했다.

## 고르지 않은 안

| 안 | 고르지 않은 까닭 |
|---|---|
| 겹치면 확인 창(덮어쓸까요?) | 기존 편집 길과 겹치고, 여러 개를 한 번에 넣을 때 창이 여러 번 뜬다 · 기본 서버를 실수로 바꿀 위험 |
| 겹치면 이름을 바꿔(`-2`) 등록 | 같은 서버가 두 번 생겨 에이전트 도구 목록이 겹친다 |
| 하나만 받는다고 알리기 | 요청에서 「모두 가져오기 우선」 · 다른 도구 설정을 그대로 옮기는 쓰임과 어긋남 |

## 재사용한 모듈

- 저장: `ProcessGPTBackend.setMCPByTenant`(그대로) · 검증: 기존 `autoValidateServer`(새로 넣은 켜진 서버마다 한 번)
- 알림: 앱 셸 스낵바(`window.$app_`) — 다른 화면과 같은 자리 · 같은 색 규칙(success · warning · error)

## 여러 사용자 · 여러 대일 때

- 테넌트 설정 한 행(`tenants.mcp`)을 화면이 읽은 목록 위에 합쳐 통째로 쓰는 방식은 예전과 같다. 두 관리자가 동시에 추가하면
  나중 저장이 이긴다(예전부터 같은 성질 — 이 change 는 바꾸지 않음).
- 서버 쪽 변화 없음 · 배포 변화 없음(프런트 정적 파일만).

## 그림

```mermaid
classDiagram
    class MCPServer_vue {
        <<module>>
        mcpServers
        newJsonText
        saveNewMCP()
        notify(message, color)
        notifyJsonError(error)
        autoValidateServer(key, config)
    }
    class mcpServerImport_js {
        <<module>>
        extractMcpServers(parsed) servers+invalid
        planMcpImport(existing, incoming) merged+added+skipped
        escapeHtml(text)
    }
    class ProcessGPTBackend {
        <<module>>
        getMCPByTenant()
        setMCPByTenant(data)
    }
    class tenants {
        <<table>>
        id
        mcp : jsonb mcpServers
    }
    MCPServer_vue --> mcpServerImport_js : 판단
    MCPServer_vue --> ProcessGPTBackend : 저장
    ProcessGPTBackend --> tenants : upsert mcp
```

```mermaid
sequenceDiagram
    actor 관리자
    participant 화면 as MCPServer.vue
    participant 판단 as mcpServerImport.js
    participant 백엔드 as setMCPByTenant
    participant 검증 as mcp-validator
    관리자->>화면: JSON 붙여 넣기 · 「추가」
    화면->>화면: JSON.parse
    alt 형식 오류
        화면-->>관리자: 「JSON 형식이 올바르지 않습니다」(이스케이프)
    else 파싱 성공
        화면->>판단: extractMcpServers(parsed)
        판단-->>화면: servers, invalid
        화면->>판단: planMcpImport(mcpServers, servers)
        판단-->>화면: merged, added, skipped
        alt added 가 0개
            화면-->>관리자: 건너뜀 · 받지 않음 · 「추가할 서버가 없습니다」 (저장 안 함, 창 유지)
        else added 가 1개 이상
            화면->>백엔드: {mcpServers: merged}
            백엔드-->>화면: 저장됨
            loop 켜진 새 서버마다
                화면->>검증: validateServer(key, config)
            end
            화면-->>관리자: 「MCP 서버 N개를 추가했습니다」(+ 건너뜀 안내)
        end
    end
```

배포 변화 없음.

## Risks / Trade-offs

- 겹치는 이름을 건너뛰므로, 같은 이름으로 설정을 「바꾸려고」 붙여 넣은 사용자는 알림을 보고 편집으로 가야 한다(알림에 그 길을 적음).
- 이미 저장된 데이터에는 영향이 없다(추가 동작만 바뀜).
