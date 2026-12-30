# gateway-login-paths Specification

## Purpose
TBD - created by archiving change gateway-exact-paths. Update Purpose after archive.
## Requirements
### Requirement: 게이트웨이는 예외 주소를 정확히 비교한다

게이트웨이는 첫 경로 조각이 `completion` · `memento` · `agent` · `mcp` · `robo` 인 주소에 로그인 확인을 해야 한다(MUST). 예외는 아래 일곱 주소뿐이며, 요청에 적힌 경로가 목록과 글자 그대로 같을 때만 예외로 다뤄야 한다(MUST). 물음표 뒤의 값은 비교에 넣지 않는다. 다른 출처의 사전 확인(OPTIONS)은 이 규칙보다 먼저 게이트웨이가 답한다.

- `/completion/complete` · `/completion/vision-complete`
- `/completion/set-tenant`
- `/completion/invite-user` · `/completion/create-user` · `/completion/update-user` · `/completion/set-initial-info`

#### Scenario: 예외 주소는 예전처럼 엔진에 닿는다

- **WHEN** 토큰 없이 예외 주소를 요청한다
- **THEN** 게이트웨이는 `/completion` 을 뗀 경로와 물음표 뒤의 값을 바꾸지 않고 엔진에 넘겨야 한다(MUST)

#### Scenario: 글자가 다르면 다른 주소로 본다

- **WHEN** 예외 주소의 `/completion/` 뒤에 글자 · 끝 빗금 · 하위 경로를 더하거나 그 뒤의 대소문자 · 인코딩을 바꿔 토큰 없이 요청한다
- **THEN** 응답은 401 이고 요청은 엔진에 닿지 않아야 한다(MUST)

#### Scenario: 새 주소는 로그인 확인을 받는다

- **WHEN** 예외 목록에 없는 `/completion` 아래 주소를 토큰 없이 요청한다
- **THEN** 응답은 401 이어야 한다(MUST)

### Requirement: 로그인한 호출과 다른 라우트는 그대로 지나간다

게이트웨이는 맞는 토큰을 `Authorization: Bearer` 헤더나 `access_token` 쿠키로 받으면 요청을 넘겨야 한다(MUST). 위 다섯 서비스가 아닌 주소에는 이 규칙을 적용하지 않아야 한다(MUST NOT).

#### Scenario: 화면과 휴대폰의 호출

- **GIVEN** 서명과 테넌트가 맞는 토큰
- **WHEN** 화면이 쿠키로, 휴대폰 앱이 헤더로 토큰을 실어 `/completion/upload` 를 요청한다
- **THEN** 요청은 엔진에 닿아야 한다(MUST)

#### Scenario: 토큰이 틀리다

- **WHEN** 서명 · 만료 · 테넌트가 맞지 않는 토큰으로 확인할 주소를 요청한다
- **THEN** 응답은 401 이고 요청은 뒤 서비스에 닿지 않아야 한다(MUST)

#### Scenario: 다른 출처의 사전 확인

- **WHEN** 휴대폰 앱이 `/completion/upload` 에 OPTIONS 사전 확인을 보낸다
- **THEN** 게이트웨이는 토큰 없이도 200 으로 답해야 한다(MUST)

#### Scenario: 화면 주소와 다른 서비스

- **WHEN** 토큰 없이 `/external-forms/<id>` · `/lite/…` · `/mcp-validator/…` · `/agent-router/…` 를 요청한다
- **THEN** 요청은 예전과 같은 서비스에 닿아야 한다(MUST)

### Requirement: 앞단 프록시용 머리글은 설정한 설치에서만 넘긴다

게이트웨이는 기본으로 이름이 `x-playground-` 로 시작하는 머리글과 `x-sso-proxy-key` 를 뒤 서비스로 넘기지 않아야 한다(MUST NOT). `GATEWAY_FORWARD_FRONT_PROXY_HEADERS=true` 로 설정한 설치에서는 넘겨야 한다(MUST). 이름의 대소문자는 가리지 않으며, 모든 라우트에 같이 적용한다.

#### Scenario: 기본 설치

- **WHEN** 대소문자가 섞인 이 머리글을 여러 번 실어 요청한다
- **THEN** 뒤 서비스가 받은 요청에는 이 머리글이 하나도 없어야 한다(MUST)
- **AND** 다른 머리글은 그대로여야 한다(MUST)

#### Scenario: 게이트웨이 앞에 프록시를 둔 설치

- **GIVEN** `GATEWAY_FORWARD_FRONT_PROXY_HEADERS=true`
- **WHEN** 프록시가 이 머리글을 붙여 요청한다
- **THEN** 뒤 서비스는 그 값을 받아야 한다(MUST)

