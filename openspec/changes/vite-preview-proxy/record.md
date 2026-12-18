# 기록 — vite-preview-proxy

## 원인

`vite.config.ts` 의 uEngine 게이트웨이 프록시 키 13개(`'/definition'` · `'/version'` · `'/instance'` …)가 글자 머리 맞춤이라, 같은 글자로 시작하는 화면 주소까지 게이트웨이로 보냈다.

- `/instance` → `/instancelist/…` · `/instance-viewer/…` · `/instance-toplist` · `/instance-classifier-demo`
- `/version` → `/version-comparison`
- `/definition` → `/definition-map` · `/definitions/…` · `/definitions-tree`(이 키에는 `Accept: text/html` 이면 앱으로 돌리는 우회가 있어, 브라우저 새로 고침은 되고 `Accept: */*` 요청만 500)

개발 서버에서는 `spaFallbackPlugin`(configureServer)이 `/definition-map` · `/instancelist` 를 프록시보다 먼저 `index.html` 로 돌려 가려졌다. `vite preview` 는 `server.proxy` 를 그대로 물려받지만 `configureServer` 훅은 부르지 않아, 화면 주소를 새로 고치면 게이트웨이(로컬에는 없음 → `ECONNREFUSED`)로 가 빈 본문 500 이 났다.

## 고친 것

- `src/services/gatewayProxyRules.js`(새 파일) — 게이트웨이 API 머리 13개를 「경로 조각 전체」 키(`^/instance(?:[/?]|$)`)로 만드는 `buildGatewayProxies(target)`. 대상 · `changeOrigin` · 순서는 예전 그대로, `/definition` 의 주소창 우회(`htmlNavigationBypass`)도 그대로 옮김. `agentProxyRules.js` 와 같은 방식.
- `vite.config.ts` — 게이트웨이 규칙 13개 자리를 `...buildGatewayProxies(uengineGatewayTarget)` 로. `preview.proxy` 는 따로 두지 않아 개발 서버와 같은 표를 쓴다. `spaFallbackPlugin` 과 다른 프록시는 건드리지 않음.
- 운영 빌드 결과물(`dist`)은 바뀌지 않는다 — 프록시 설정은 개발 · preview 서버에서만 쓰인다.

## 시험

- 띄운 것: 이 작업 트리를 `vite build` → `vite preview`(HMR 없음). 고치기 전 빌드(origin/main 0bbd4340, :5311, 게이트웨이 없음) · 고친 빌드(:5312, `VITE_UENGINE_GATEWAY_URL=http://127.0.0.1:18088` — 시험이 띄우는 게이트웨이 대역). 앱은 로컬 Supabase(:54321)에 붙음.
- 고치기 전 재현(curl, :5311): 브라우저와 같은 `Accept: text/html` 로 `/instancelist/running` · `/instance-viewer/abc` · `/instance-toplist` · `/version-comparison` → **500 text/plain**(preview 로그 `http proxy error … ECONNREFUSED 127.0.0.1:8088`), `/definition-map` · `/definitions/…` · `/definitions-tree` → 200(우회). `Accept: */*`(curl 기본)로는 `/definition-map` · `/definitions/purchase_request` · `/instancelist/running` 모두 **500**. `/todolist` 는 200.
- Playwright `playwright/e2e/vite-preview/preview-screen-refresh.spec.ts`
  - 고치기 전 빌드(`E2E_EXPECT_BROKEN=1`, :5311): **1 passed · 4 skipped** — 화면 주소 넷 새로 고침 500, `Accept: */*` 의 `/definition-map` · `/definitions/<id>` 500, `/todolist` · `/definition-map` 브라우저 열기 200.
  - 고친 빌드(:5312, 게이트웨이 대역 :18088): **3 passed · 2 skipped(9.1s)** — ① 화면 주소 여섯(`/instancelist/running` · `/instance-viewer/abc` · `/instance-toplist` · `/version-comparison` · `/todolist` · `/definition-map`) 열기 · 새로 고침 모두 200 `text/html` · 앱 그려짐 ② `Accept: */*` 로 화면 주소 일곱 모두 200 · `<div id="app">` ③ API 경로 아홉(`/definition/map` · `/definition?basePath=a` · `/versions/a.bpmn` · `/version` · `/instance/1/variables` · `/instances/search/findAll?…` · `/work-item/1` · `/worklist/search/findToDo` · `/download?path=a.txt`)이 경로 · 쿼리 그대로 게이트웨이 대역에 닿음, 주소창으로 연 `/definition/raw/a.bpmn`(text/html)은 예전처럼 앱.
  - 건너뛴 것: 「로그인한 채 인스턴스 목록 · 정의 체계도를 새로 고친다」 — 시험 계정(E2E_USER · E2E_PASS)을 이 회차에서 쓰지 못했다(「물을 것」).
  - 실행: `E2E_PREVIEW=1 BASE_URL=http://127.0.0.1:5312 E2E_GATEWAY_STUB_PORT=18088 npx playwright test playwright/e2e/vite-preview/preview-screen-refresh.spec.ts`
- 단위 `src/services/gatewayProxyRules.test.js`: **7 passed** — 라우터 화면 주소(견본 값으로 바꾼 것 + 앱이 코드로 만드는 주소) × 게이트웨이 키 겹침 없음, 실제 `vite.config.ts` 를 vite `resolveConfig` 로 읽은 프록시 전체(39개) × 화면 주소 겹침 없음 · `preview.proxy === server.proxy`, 게이트웨이 API 경로 꼴 25개는 게이트웨이 규칙으로, 예전 글자 키가 화면 주소를 잡던 것 기록, `/definition` 주소창 우회 그대로.
  - 같은 시험을 고치기 전 설정(origin/main 의 `vite.config.ts`)에 돌리면 `/instancelist/running ← /instance` · `/version-comparison ← /version` · `/definition-map ← /definition` 등 일곱 주소가 걸린다(손으로 확인).
- 전체 단위(`node --test "src/**/*.test.js" "mobile/**/*.test.js"`): 1314건 중 1299 통과 · 15 실패 — 실패는 손대지 않은 두 파일 `src/views/chat/ChatRoomPage.serverContent.test.js`(5) · `mobile/src/lib/agentChat.test.js`(10, Node 25 의 `globalThis.localStorage` 탓 `getItem is not a function`)로 이 change 와 무관.
- 화면 사진(`openspec/specs/dev-preview-routing/e2e/results/vite-preview-proxy/`, 모두 직접 열어 봄):
  - `before-fix/01` ~ `04` — 새로 고친 화면 주소 넷의 빈 500 화면(잰 값 상자: 주소 · HTTP 500 · text/plain · 본문 0자)
  - `after-fix/01` ~ `04` — 같은 주소를 새로 고친 뒤 앱이 그려진 화면(로그인 전이라 로그인 화면, 잰 값 상자: HTTP 200 · text/html)
  - 휴대폰 390 · 밤 테마 사진은 두지 않았다 — 서버 라우팅 고침이라 화면 폭 · 테마와 무관하다.

## 확인할 것

- 개발 서버에서도 화면 주소 일부(`/instance-viewer/<id>` · `/instance-toplist` · `/version-comparison` · `/instance-classifier-demo`)가 이제 게이트웨이 대신 앱으로 간다. 같은 원인의 같은 결함이라 함께 고쳐진다. API 경로의 라우팅은 개발 서버 · preview 모두 그대로다.
- `spaFallbackPlugin` 은 이제 없어도 되지만 개발 서버 동작을 그대로 두려고 남겼다.
- 운영 · 배포 변화 없음.

## 물을 것

- 로그인한 화면(인스턴스 목록 · 정의 체계도)을 새로 고치는 시험과 영상 장면을 찍으려면 시험 테넌트 oqtfix 의 시험관리자 계정 파일 경로가 필요하다. 이 회차에서는 계정 파일을 찾지 못했고, 로컬 DB 에 시험 계정을 직접 만드는 것은 권한 검사기가 막았다. 화면 주소 쪽 시험은 로그인 없이도 결함 · 고침을 그대로 보여 준다(500 은 로그인 전에 서버에서 나던 것).
- 검증 · 2026-12-19 00:09 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-19 00:11 · 단계 A+B · 통과 (verify.md)
