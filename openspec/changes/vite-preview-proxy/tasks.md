## 1. 재현 · 원인

- [x] 1.1 고치기 전 코드(origin/main 0bbd4340)를 `vite build` → `vite preview`(:5311)로 띄워 재현 — `/instancelist/running` · `/instance-viewer/abc` · `/instance-toplist` · `/version-comparison` 새로 고침이 HTTP 500(빈 본문), `Accept: */*` 로는 `/definition-map` · `/definitions/<id>` · `/definitions-tree` 도 500. 사진 `before-fix/`
- [x] 1.2 원인 — 게이트웨이 프록시 키가 글자 머리 맞춤. preview 는 `server.proxy` 를 물려받지만 개발 서버의 `spaFallbackPlugin`(configureServer)은 거치지 않음

## 2. 고치기

- [x] 2.1 `src/services/gatewayProxyRules.js` — 게이트웨이 API 머리 13개를 경로 조각 키(`^/instance(?:[/?]|$)`)로 만드는 `buildGatewayProxies`, `/definition` 의 주소창 우회는 그대로(`htmlNavigationBypass`)
- [x] 2.2 `vite.config.ts` — 게이트웨이 규칙 13개를 `...buildGatewayProxies(uengineGatewayTarget)` 로 바꿈(같은 자리 · 같은 순서 · 같은 대상). `spaFallbackPlugin` · 다른 프록시는 그대로

## 3. 시험 · 증거

- [x] 3.1 단위 `src/services/gatewayProxyRules.test.js` — 라우터의 화면 주소가 어떤 프록시 키에도 안 걸림(실제 `vite.config.ts` 를 vite 로 읽어 전체 표로 확인, `preview.proxy === server.proxy`), 게이트웨이 API 경로 꼴 25개는 게이트웨이 규칙으로, 예전 글자 키가 화면 주소를 잡던 것을 기록
- [x] 3.2 Playwright `playwright/e2e/vite-preview/preview-screen-refresh.spec.ts`(실제 빌드 · preview) — 고치기 전 빌드 500 확인(비교), 고친 빌드에서 화면 주소 열기 · 새로 고침 200 · 앱 그려짐, `Accept: */*` 도 index.html, API 경로는 게이트웨이(대역)로
- [x] 3.3 화면 사진 `openspec/specs/dev-preview-routing/e2e/results/vite-preview-proxy/{before-fix,after-fix}/`
- [ ] 3.4 로그인한 채 새로 고침(같은 시험의 마지막 항목) — 시험 계정을 받으면 돌린다(record.md 「물을 것」)
- [x] 3.5 스펙 델타 · design.md · record.md, spec-check
