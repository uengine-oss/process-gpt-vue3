# 보안 CI 원인 고침 — Dockerfile USER · vue 3.5 · vue-i18n · exceljs 취약점

## 요청

> (채팅 2026-12-18 · vue3 #266 · #267 에이전트 보고) process-gpt-vue3 의 보안 CI 두 가지가 main 에서도 11-30 부터 실패한다. ① IaC: DS-0002(HIGH, USER 없음) — supabase/age/Dockerfile · supabase/ontological/Dockerfile. ② SCA: npm audit high 8건 — vue 3.2.31(3.5.x 에서 고침) · vue-i18n · @intlify/*(메이저 올림) · exceljs 경유 unzipper · archiver · uuid. 사용자: 병합은 진행하고 원인은 별도 보안 change 로 고칠 것.

- 받은 때: 2026-12-18 23:37 · 받은 곳: 채팅
- 요청자 역할: PO(proposal 승인 없이 곧바로 구현)
- 유형: 개선

## 해석한 의도
process-gpt-vue3 보안 CI(IaC · SCA)가 main 에서 다시 초록이 되도록 원인을 고친다.

## Why
11-30 부터 보안 검사가 계속 빨개서 모든 PR 이 「CI 실패」로 보이고, 실제 high 취약점이 남아 있다.

## What Changes
- 두 Dockerfile 에 비루트 USER 를 둔다(동작 확인).
- vue 3.5.x · vue-i18n 11 로 올리고 깨지는 곳을 고친다(기존 feat/vue-3.5 가지가 있으면 참고).
- exceljs 경유 취약점(unzipper · archiver · uuid)은 고친 판으로 올리거나 다른 라이브러리로 바꾼다.
  - (구현 뒤 덧붙임) high 인 unzipper 와 uuid 는 overrides 로 고친 판을 쓴다. archiver 는 moderate(glob 경유)이고 고친 판(8.0)이 ESM 전용 · API 가 바뀌어 exceljs 가 깨지므로 그대로 둔다 — 게이트(high) 밖, 브라우저 묶음에는 없음(design.md 4).
- 전체 단위 시험 · 주요 화면 Playwright 회귀.

## 범위 밖
이 문제와 무관한 화면 · 기능 변경.

## 확인할 것 · 위임 판단
- 고치기 전 상태를 실제 화면 · CI 로 먼저 재현해 남긴다.
- 회귀 시험 · 스펙 시나리오에 넣는다.
