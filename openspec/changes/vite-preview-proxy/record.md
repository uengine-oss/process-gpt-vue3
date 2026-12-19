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

## 영상

- 데모(실제 앱 · 대역 없음 · 로그인 없음): https://youtu.be/y0GOtldRu0I (1:12, 일부 공개, 가로 1920×1080). 이 작업 트리에서 빌드한 Process GPT 두 벌을 `vite preview`로 띄워 비교했다 — 고치기 전 빌드(:5311, origin/main 0bbd4340의 `vite.config.ts`) · 고친 빌드(:5312)이며, 둘 다 로컬 Supabase를 사용한다. 이번 회차에는 시험 계정이 없어 로그인하지 않았으며, 앱은 로그인 화면을 표시한다. 고치기 전 빌드에서는 `/todolist`를 열면 로그인 화면이 나오지만, `/instancelist/running`을 열고 새로 고치면 HTTP 500 · text/plain · 본문 0자의 빈 화면이 나온다. `/version-comparison`도 500이며, 페이지 안에서 보낸 준비 확인 요청(`Accept: */*`)에도 `/definition-map` · `/instancelist/running`이 500을 반환한다. 고친 빌드에서는 같은 주소가 200 text/html을 반환해 앱이 로그인 화면을 표시하고, 준비 확인 요청도 200 · 앱 index.html을 반환한다. 화면 위 띠와 가운데 상자는 브라우저 주소창이 녹화에 나오지 않아 녹화 도구가 확인한 주소 · 응답을 덧붙인 표시다. 녹화 스크립트는 장면마다 상태 코드 · 형식 · 빈 화면 · 로그인 화면 이동을 확인하고, 예상과 다르면 멈춘다. 나레이션은 로컬 Qwen3-TTS(안치윤 복제)로 생성했다.
- 구현 설명: https://youtu.be/cjInD_TwVkM (2:30, 일부 공개). 문제(슬라이드) → 원인(글자 머리 맞춤 — 화면 주소 × 잡던 키 × Accept 표) → 개발 서버에서 문제가 드러나지 않은 이유(`spaFallbackPlugin` · `bypass`, preview는 `server.proxy`만 물려받는다) → 변경 사항(`gatewayProxyRules.js` · `vite.config.ts` · `preview.proxy` 없음 · 요청 경로) → 판단 순서(경로 조각 키 표) → 결정 사항 · 선택하지 않은 대안 넷 → 실제 화면(수정 전 · 후 시험 사진 확대) → 시험 결과와 시험하지 않은 항목(로그인한 상태에서 새로 고침) → 정리 · 검수 사항 순으로 설명한다. 나레이션은 로컬 Qwen3-TTS로 생성했다.
- 원본 폴더: `pgpt-pro/demo/product/vite-preview-proxy-demo-ko/`(record.mjs · sections.json · cut.json · upload.json), `pgpt-pro/demo/explain/`(slug `vite-preview-proxy-ko`).
- 장면 사진: `openspec/specs/dev-preview-routing/e2e/results/vite-preview-proxy-demo-ko-frame-01~04.webp`(수정 전 새로 고침 500 빈 화면 · 수정 전 준비 확인 요청 500 · 수정한 빌드 200 로그인 화면 · 수정한 빌드 준비 확인 요청 200).
- 대역: 없다. 화면은 실제 빌드 그대로이며, 게이트웨이는 로컬에 없다(수정한 빌드의 게이트웨이 대상 :18088에는 수신 중인 서비스가 없지만, 화면 주소 요청은 게이트웨이에 도달하지 않으므로 영향이 없다).
- 녹화에서 본 것: 새 결함은 없다.
- 제작 파일 삭제 · 2026-12-19 00:42 · 지운 곳 35곳 · 약 310MB — `pgpt-pro/demo/product/vite-preview-proxy-demo-ko/`(녹화 · 편집 · 나레이션 · 최종본 · record.mjs 등 통째), `pgpt-pro/demo/explain/` 의 `diagrams/vite-preview-proxy-ko-*.html` 8 · `extra/vite-preview-proxy-ko-*.png` 12 · `narration/vite-preview-proxy-ko/` · `preview/vite-preview-proxy-ko/` · `out/00-vite-preview-proxy-ko.*` 4 · `out/segments/vite-preview-proxy-ko/` · `scripts/vite-preview-proxy-ko.json`, `chapters/capture/slides/` 의 제목 카드 2, scratch 의 녹화용 빌드 두 벌(`vpp-dist-before` · `vpp-dist-after`) · 대본 초안 · 업로드 기록. 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(0a7b0ccc)한 뒤 지웠다. git 이 추적하는 시험 사진 · 장면 사진은 남겼다.

## 확인할 것

- 개발 서버에서도 화면 주소 일부(`/instance-viewer/<id>` · `/instance-toplist` · `/version-comparison` · `/instance-classifier-demo`)가 이제 게이트웨이 대신 앱으로 간다. 같은 원인의 같은 결함이라 함께 고쳐진다. API 경로의 라우팅은 개발 서버 · preview 모두 그대로다.
- `spaFallbackPlugin` 은 이제 없어도 되지만 개발 서버 동작을 그대로 두려고 남겼다.
- 운영 · 배포 변화 없음.

## 물을 것

- 로그인한 화면(인스턴스 목록 · 정의 체계도)을 새로 고치는 시험과 영상 장면을 찍으려면 시험 테넌트 oqtfix 의 시험관리자 계정 파일 경로가 필요하다. 이 회차에서는 계정 파일을 찾지 못했고, 로컬 DB 에 시험 계정을 직접 만드는 것은 권한 검사기가 막았다. 화면 주소 쪽 시험은 로그인 없이도 결함 · 고침을 그대로 보여 준다(500 은 로그인 전에 서버에서 나던 것).
- 검증 · 2026-12-19 00:09 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-19 00:11 · 단계 A+B · 통과 (verify.md)

## 검수 요청

- 검수 요청 · 2026-12-19 00:43

## PR

- https://github.com/uengine-oss/process-gpt-vue3/pull/268 (2026-12-19 00:44 열림 · main 대상 · draft 아님)
