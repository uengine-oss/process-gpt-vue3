# mcp-server-settings Specification

## Purpose
TBD - created by archiving change mcp-import-all-servers. Update Purpose after archive.
## Requirements
### Requirement: 붙여 넣은 MCP 서버를 모두 등록한다
시스템은 설정 › MCP 서버 › 「새 MCP 서버 추가」에 붙여 넣은 `{"mcpServers": {…}}` 안의 서버를 MUST 모두 테넌트의 MCP 설정에 등록한다.
한 겹 더 감싼 꼴
(`{"mcpServers": {"묶음": {"mcpServers": {…}}}}`)은 안쪽 서버를 모두 등록한다. `mcpServers` 없이 서버 설정 하나만
붙여 넣으면 지금처럼 그 하나를 `custom-server-<시각>` 이름으로 등록한다. `enabled` 가 없는 서버는 켜진 것으로 등록하고,
켜진 새 서버는 하나씩 연결 검증을 시작한다. 등록한 서버 수와 이름을 사용자에게 MUST 알린다.

#### Scenario: 서버 두 개를 한 번에 붙여 넣는다
- **GIVEN** 테넌트에 `e2e-mi-alpha` · `e2e-mi-beta` 라는 MCP 서버가 없다
- **WHEN** 관리자가 두 서버가 든 `{"mcpServers": {"e2e-mi-alpha": {…}, "e2e-mi-beta": {…}}}` 를 붙여 넣고 「추가」를 누른다
- **THEN** 두 서버가 모두 목록에 보이고 테넌트 MCP 설정에 저장된다
- **AND** 「MCP 서버 2개를 추가했습니다: e2e-mi-alpha, e2e-mi-beta」 알림이 보인다

#### Scenario: 감싼 꼴도 안쪽 서버를 모두 받는다
- **GIVEN** 다른 도구에서 내보낸 설정이 `{"mcpServers": {"묶음": {"mcpServers": {"a": {…}, "b": {…}}}}}` 꼴이다
- **WHEN** 관리자가 그대로 붙여 넣고 「추가」를 누른다
- **THEN** `a` 와 `b` 가 등록되고 바깥 이름 `묶음` 은 서버 이름으로 쓰이지 않는다

#### Scenario: 서버 설정 하나만 붙여 넣는다
- **WHEN** 관리자가 `mcpServers` 없이 `{"type": "streamable-http", "url": "…"}` 하나만 붙여 넣고 「추가」를 누른다
- **THEN** 그 설정이 `custom-server-<시각>` 이름으로 하나 등록된다

### Requirement: 이미 있는 이름은 덮어쓰지 않는다
붙여 넣은 서버 이름이 테넌트에 이미 있으면 시스템은 그 서버를 MUST NOT 덮어쓴다. 그 이름은 건너뛰고, 건너뛴 이름과
「목록에서 그 서버를 열어 고치라」는 안내를 MUST 알린다. 서버 설정이 객체가 아닌 항목은 받지 않고 그 이름을 알린다.
등록할 서버가 하나도 없으면 아무것도 저장하지 않고 추가 창을 그대로 두어 사용자가 고쳐 다시 추가할 수 있게 한다.

#### Scenario: 겹치는 이름은 건너뛰고 새 이름만 등록한다
- **GIVEN** 테넌트에 `e2e-mi-alpha`(주소 A)가 이미 있다
- **WHEN** 관리자가 `e2e-mi-alpha`(주소 A′) · `e2e-mi-gamma` 가 든 JSON 을 붙여 넣고 「추가」를 누른다
- **THEN** `e2e-mi-gamma` 만 새로 등록되고 `e2e-mi-alpha` 의 주소는 A 그대로다
- **AND** 「MCP 서버 1개를 추가했습니다」와 「이미 있는 이름이라 건너뜀: e2e-mi-alpha」 알림이 함께 보인다

#### Scenario: 넣을 서버가 없으면 저장하지 않는다
- **GIVEN** 테넌트에 `e2e-mi-beta` 가 이미 있다
- **WHEN** 관리자가 `e2e-mi-beta` 하나만 든 JSON 을 붙여 넣고 「추가」를 누른다
- **THEN** 테넌트 MCP 설정은 바뀌지 않고 추가 창과 붙여 넣은 글이 그대로 남는다
- **AND** 「이미 있는 이름이라 건너뜀: e2e-mi-beta」 알림이 보인다

#### Scenario: 빈 mcpServers 를 추가한다
- **WHEN** 관리자가 기본 글 `{"mcpServers": {}}` 그대로 「추가」를 누른다
- **THEN** 아무것도 저장되지 않고 「추가할 서버가 없습니다」 알림이 보인다

### Requirement: 알림 글은 붙여 넣은 내용을 마크업으로 해석하지 않는다
시스템은 등록 결과 · JSON 형식 오류 알림에 든 글(사용자가 붙여 넣은 이름이나 오류 문구)을 MUST 글자 그대로 보이고,
HTML 로 해석하지 MUST NOT 한다.

#### Scenario: 서버 이름에 꺾쇠가 들어 있다
- **WHEN** 관리자가 `<img src=x onerror=…>` 같은 글을 이름으로 가진 서버를 붙여 넣고 「추가」를 누른다
- **THEN** 알림에는 그 이름이 글자 그대로 보이고 스크립트는 실행되지 않는다

