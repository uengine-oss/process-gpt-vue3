# 검증 — vite-preview-proxy (2026-12-19 00:11 · 단계 A+B)

## 요약
읽은 것: proposal, 스펙 델타(`dev-preview-routing`), design, tasks, record. 함께 대조한 것: 실제 변경 코드(`src/services/gatewayProxyRules.js` · `vite.config.ts` · `gatewayProxyRules.test.js`), 기존 스펙 7개, 열린 change 2개. 모순 · 원칙 위반 · 꼭 필요한데 빠진 것은 찾지 못했다.

주의할 점은 세 가지다.
- proposal 본문은 「개발 서버 동작은 그대로」라고 하는데, 바로 아래 덧붙임과 design 은 개발 서버 동작도 바뀐다고 한다. 바뀌는 화면 주소 목록도 proposal 은 셋, design 은 넷이다.
- 「Accept 없음」 경우는 요구 본문에만 있고 시나리오에는 없다.
- `spaFallbackPlugin` 이 남아 화면 주소를 앱으로 돌리는 방법이 두 갈래가 됐다. 위임 판단으로 까닭은 적혀 있다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | 두 요구끼리는 부딪치지 않는다. 화면 주소는 앱이 받고, `/definition/…` 은 text/html 이면 앱 · 아니면 게이트웨이로 가서 서로 겹치지 않는다 | spec「화면 주소를 앱에 맡긴다」 ·「경로 조각 단위로 프록시한다」 | ✅ | — |
| A1 | proposal What Changes 첫 줄은 「개발 서버 동작은 그대로」, 덧붙임과 design 「개발 서버에서 달라지는 것」은 개발 서버 화면 주소도 바뀐다고 한다. 목록도 proposal 은 3개, design · record 는 `/instance-classifier-demo` 를 더해 4개다 | proposal.md:18-19, design.md:33 | ⚠️ | 첫 줄을 「API 경로 라우팅은 그대로」로 고치고, 목록을 넷으로 맞춘다 |
| A2 | 요구마다 GIVEN/WHEN/THEN 시나리오와 관찰 가능한 결과(HTTP 200 · `text/html` · `<div id="app">` · 게이트웨이 대역 도착)가 있다 | spec 시나리오 8개 | ✅ | — |
| A2 | 요구 본문의 「Accept 가 없을 때」 경우를 다루는 시나리오가 없다 | spec「화면 주소를 앱에 맡긴다」 | ⚠️ | 「Accept: */* 인 요청」 시나리오에 Accept 헤더가 없는 요청을 한 줄 더한다 |
| A2 | 「로그인한 채 새로 고침」 시험은 돌리지 못했다. 스펙 요구는 아니다 | tasks.md 3.4, record.md「물을 것」 | ⚠️ | 시험 계정을 받으면 돌린다(운영 준비 일이며 PO 가 판단할 일은 아니다) |
| A3 | 여러 사용자 · 여러 대 · 권한 · 저장 공간 관점: 로컬 개발 · preview 서버 설정이고, `dist` 와 운영 라우팅(nginx · Spring)은 바뀌지 않는다 | design.md「여러 사용자 · 여러 대」 | ✅ | — |
| A3 | `VITE_UENGINE_GATEWAY_URL` 은 이 change 가 새로 만든 값이 아니지만(`specs/005-prompt-archive/prompt-history.md:666`) `.env.example` 에 없다. 이 change 의 스펙과 시험은 이 값에 기대고 있다 | `.env.example`, spec 요구 2 | ⚠️ | 기존부터 빠져 있던 것이다. 기본값 `http://127.0.0.1:8088` 과 함께 `.env.example` 에 적는다 |
| A4 | 기존 스펙 7개에는 vite · proxy · preview · 화면 주소 라우팅을 다루는 요구가 없다(Grep 결과 0건). 새 capability 의 ADDED 델타뿐이라 MODIFIED 를 옮긴 것도 없다 | `openspec/specs/*/spec.md` | ✅ | — |
| A4 | 화면 사진이 archive 전에 이미 `openspec/specs/dev-preview-routing/e2e/…` 에 들어가 있다. 그 자리에 spec.md 는 아직 없다 | Glob `openspec/specs/dev-preview-routing/**` | ⚠️ | archive 할 때 spec.md 가 함께 생기는지 확인한다 |
| A5 | handover-artifact-worktree 는 겹치지 않는다. handover-driven-process-identification 은 `vite.config.ts` 에 `/process-miner/` 프록시를 더했지만(tasks 2.8 · 8.9) 게이트웨이 키와는 다른 키다. 그 change 의 화면 주소가 생겨도 전체 표 시험이 겹침을 잡는다 | handover-driven-process-identification/tasks.md:22,64 · `gatewayProxyRules.test.js:136` | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 프록시 규칙을 모듈로 빼서 `vite.config.ts` 에 펼쳐 넣는 방식은 `agentProxyRules.js` 의 것을 다시 썼다. 화면 주소를 index.html 로 돌리는 일은 새로 만들지 않고 vite 기본 html fallback 에 맡겼다 | `vite.config.ts:7,267,279` | ✅ | — |
| B1 | `proxyKeyMatches` 는 vite 내부 함수 `doesProxyContextMatchUrl` 을 옮겨 쓴 사본이다. vite 가 이 함수를 내보내지 않아 시험에만 쓴다 | `gatewayProxyRules.js:43`, design Risks | ⚠️ | 위험으로 적혀 있다. vite 를 올릴 때 이 규칙이 바뀌었는지 보는 일을 업그레이드 확인 목록에 남긴다 |
| B2 | 개발 서버에는 화면 주소를 앱으로 돌리는 방법이 두 갈래다: `spaFallbackPlugin` 과 vite html fallback. 지금은 이 플러그인이 꼭 필요하지 않은데도 남겼다 | `vite.config.ts:20-35`, design「결정」 | ⚠️ | 위임 판단과 까닭이 적혀 있다. 후속으로 플러그인을 뺄지 정해 둔다 |
| B2 | 기존 API 계약은 그대로다: 13개 머리, 대상, `changeOrigin`, 순서, `/definition` 의 text/html 우회. `preview.proxy === server.proxy` 라서 같은 표를 두 곳에서 다루지 않는다 | `gatewayProxyRules.js:19-66`, test:115,146,158 | ✅ | — |
| B3 | 사람 말 · 답 · 오류 문구의 뜻을 코드로 읽는 곳이 없다. 정규식은 URL 경로, 라우터 파일의 `path:` 글자, Accept 헤더 형식에만 쓰였고, 모두 구조로 알 수 있는 것이다 | `gatewayProxyRules.js:39,54`, test:30 | ✅ | — |
| B3 | design 형식: classDiagram, sequenceDiagram, 「배포 변화는 없다」, 「여러 사용자 · 여러 대」 절이 모두 있다. 공개 저장소에 쓰면 안 되는 비밀값 · 고객 이름도 없다 | design.md:49-103 | ✅ | — |
| B3 | AGENTS.md 는 시나리오와 `qa_report/tests` 의 Playwright 시험이 1:1 이라고 정한다. 그런데 Playwright 시험은 `playwright/e2e/vite-preview/` 에 있고, 시나리오 둘(같은 표 · 겹침 시험)은 단위 시험으로 확인한다 | openspec/AGENTS.md:22-24 | ⚠️ | 시나리오마다 어느 시험이 확인하는지 record 에 짝지어 적는다 |
| B4 | 요구와 설계가 맞는다. 요구 1은 「preview.proxy 따로 두지 않음」과 단위 시험 · Playwright 로, 요구 2는 `gatewayProxyKey` · `htmlNavigationBypass` 로 이어진다. 요구에 없는 일을 하는 설계도 없다 | design「결정」, tasks 2.1-3.2 | ✅ | — |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-19 00:11 · 단계 all · 모델 opus · 81초 · docs=91458b0a68d61a6c · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
