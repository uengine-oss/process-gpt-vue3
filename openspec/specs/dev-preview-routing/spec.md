# dev-preview-routing Specification

## Purpose
TBD - created by archiving change vite-preview-proxy. Update Purpose after archive.
## Requirements
### Requirement: 개발 서버와 vite preview 는 화면 주소를 앱에 맡긴다

vite 개발 서버와 `vite preview` 는 앱의 화면 주소(라우터 경로 — `/definition-map` · `/definitions/…` · `/definitions-tree` · `/instancelist/…` · `/instance-viewer/…` · `/instance-toplist` · `/version-comparison` 등)를 API 프록시로 보내지 않아야 한다(MUST NOT). 화면 주소로 오는 GET 요청은 `Accept` 가 `text/html` · `*/*` 이거나 없을 때 앱(`index.html`)이 받아야 한다(MUST) — 브라우저 새로 고침과 녹화 · 시험 도구의 준비 확인이 여기에 든다. `vite preview` 는 `server.proxy` 를 그대로 물려받으므로 두 서버는 같은 프록시 규칙을 쓴다.

#### Scenario: preview 에서 인스턴스 목록 주소를 새로 고친다

- **GIVEN** 앱을 `vite build` 로 빌드해 `vite preview` 로 띄웠다
- **WHEN** 브라우저에서 `/instancelist/running` · `/instance-viewer/<id>` · `/instance-toplist` · `/version-comparison` 을 열고 새로 고친다
- **THEN** 응답은 HTTP 200 · `text/html` 이어야 한다(MUST)
- **AND** 앱이 그려져야 하고 「Internal Server Error」 나 빈 500 화면이 보이면 안 된다(MUST NOT)

#### Scenario: Accept 에 text/html 이 없는 요청도 화면 주소는 앱이 받는다

- **GIVEN** `vite preview` 로 띄운 앱
- **WHEN** 녹화 · 시험 도구의 준비 확인처럼 `Accept: */*` 로 `/definition-map` · `/definitions/<id>` · `/definitions-tree` · `/instancelist/running` 을 요청한다
- **THEN** 응답은 HTTP 200 이고 본문은 앱의 `index.html`(`<div id="app">`)이어야 한다(MUST)

#### Scenario: 고치기 전에도 열리던 화면은 그대로 열린다

- **GIVEN** `vite preview` 로 띄운 앱
- **WHEN** `/todolist` · `/definition-map` 을 열고 새로 고친다
- **THEN** 응답은 HTTP 200 이고 앱이 그려져야 한다(MUST)

#### Scenario: 개발 서버도 같은 프록시 표를 쓴다

- **GIVEN** `vite.config.ts` 를 vite 로 읽은 설정(`resolveConfig`)
- **WHEN** 개발 서버의 `server.proxy` 와 preview 의 `preview.proxy` 를 견준다
- **THEN** 둘은 같은 표여야 한다(MUST) — 그래서 개발 서버에서도 `/instance-viewer/<id>` · `/instance-toplist` · `/version-comparison` 은 프록시로 가지 않고 앱이 받는다
- **AND** API 경로의 라우팅은 개발 서버에서도 예전과 같다(MUST)

#### Scenario: 새 화면 주소가 프록시 키와 겹치면 단위 시험이 실패한다

- **GIVEN** `vite.config.ts` 의 프록시 전체와 라우터(`src/router/*.ts`)의 화면 주소
- **WHEN** `node --test src/services/gatewayProxyRules.test.js` 를 돌린다
- **THEN** 어떤 화면 주소도 어떤 프록시 키에도 맞지 않아야 한다(MUST) — 겹치면 「프록시로 가는 화면 주소」 목록과 함께 실패한다
- **AND** `preview.proxy` 가 `server.proxy` 와 같은 표인지도 함께 본다

### Requirement: uEngine 게이트웨이 API 경로는 경로 조각 단위로 프록시한다

uEngine 게이트웨이(`VITE_UENGINE_GATEWAY_URL`, 기본 `http://127.0.0.1:8088`)로 보내는 API 경로 머리 13개(`/definition` · `/version` · `/versions` · `/instance` · `/instances` · `/work-item` · `/worklist` · `/dry-run` · `/start-and-complete` · `/validate` · `/test` · `/download` · `/business-rules`)는 그 경로 조각 전체만 잡아야 한다(MUST): 머리 그대로이거나 바로 뒤가 `/` · `?` 인 주소만 게이트웨이로 보낸다. 대상 · `changeOrigin` · 규칙 순서는 예전과 같아야 한다(MUST).

#### Scenario: API 경로는 예전처럼 게이트웨이로 간다

- **GIVEN** 게이트웨이 자리에 받은 주소를 돌려주는 대역 서버를 두고 그 주소를 `VITE_UENGINE_GATEWAY_URL` 로 준 `vite preview`
- **WHEN** 앱이 부르는 꼴의 API 경로(`/definition/map` · `/definition?basePath=a` · `/versions/a.bpmn` · `/version` · `/instance/1/variables` · `/instances/search/findAll?page=0&size=20` · `/work-item/1` · `/worklist/search/findToDo` · `/download?path=a.txt`)를 `Accept: application/json, text/plain, */*` 로 요청한다
- **THEN** 모든 요청이 바뀌지 않은 경로 · 쿼리 그대로 게이트웨이 대역에 닿아야 한다(MUST)

#### Scenario: 주소창으로 연 /definition/… 은 예전처럼 앱이 받는다

- **GIVEN** `vite preview` 또는 개발 서버
- **WHEN** `Accept: text/html` 인 `GET /definition/raw/a.bpmn` 을 요청한다
- **THEN** 예전처럼 앱의 `index.html` 이 돌아와야 한다(MUST) — XHR · fetch 의 `/definition/…` 은 게이트웨이로 간다

#### Scenario: 경로 조각이 다른 주소는 잡지 않는다

- **GIVEN** 게이트웨이 규칙 `/instance`
- **WHEN** `/instance` · `/instance/1` · `/instance?x=1` · `/instancelist` · `/instances` · `/instance-viewer/1` 을 맞춰 본다
- **THEN** 앞의 셋만 맞아야 하고(MUST) 뒤의 셋은 맞지 않아야 한다(MUST NOT) — `/instances` 는 자기 규칙이 따로 있다

