## 1. IaC · Dockerfile (DS-0002)

- [x] 1.1 supabase/age · supabase/ontological Dockerfile: 빌드 단계 `USER root`, 마지막 단계에서 데이터 디렉터리 · CLI 가 쓰는 두 파일을 postgres 소유로 두고 `USER postgres`
- [x] 1.2 docker-compose/supabase-postgres-age Dockerfile `USER postgres` + compose 일회성 `db-init`(root, 소유자만 맞춤) · `db` 는 `service_completed_successfully` 뒤
- [x] 1.3 `.trivyignore.yaml` 의 DS-0002 예외 지우기, `docs/security/vuln-scan-report-2026-10.md` 예외 표 · IaC 표 고치기
- [x] 1.4 회귀 시험 `scripts/security/postgres-nonroot-smoke.sh` — CLI 진입점 흉내(새 볼륨 · 옛 볼륨) · compose(root 소유 디렉터리, db-init 있음 · 없음) · age · ontological 확장
- [x] 1.5 세 이미지를 실제로 빌드해 시험 8가지 실행(`evidence/docker/`)

## 2. SCA · npm (high 8)

- [x] 2.1 vue 3.5.48(`resolutions` · `overrides.vue=$vue`), vuetify 3.6.15, vue-i18n 11.5.2, `overrides.exceljs` unzipper ^0.12.5 · uuid ^11.1.1(yarn `resolutions` 도), 앱 uuid ^11.1.1
- [x] 2.2 feat/vue-3.5 의 props 고침(3d18140c) · 타입 고침 가져오기, FormDefinition 손으로 합치기(감시자 중복 정리)
- [x] 2.3 vue-tsc 새 오류 4곳(타입만)
- [x] 2.4 vue-i18n 11 해석 오류 문구 하나(리터럴 보간) + 모든 문구 해석 단위 시험
- [x] 2.5 exceljs Node 경로 단위 시험(쓰기 · uuid · 엑셀 → BPMN), 스트림 경로를 쓰지 않는다는 지킴 시험
- [x] 2.6 Vuetify 3.6 의 글자 클래스 변화(font-family !important · 줄 높이)를 3.4 때 그대로 — `_variables.scss`

## 3. 시험

- [x] 3.1 로컬 `scan.sh npm` · `scan.sh iac` — high 0 · 예외 0
- [x] 3.2 `vue-tsc --noEmit` 0 · `vite build` · 휴대폰 웹 빌드 통과
- [x] 3.3 전체 단위 시험 — 실패 목록이 main 과 같음
- [x] 3.4 실제 앱 회귀 `playwright/e2e/security-scan-fixes/upgrade-regression.spec.ts` — main · 고친 판 · 대조(vuetify 3.4.10) 세 빌드
- [x] 3.5 가지 push 뒤 CI Security Scan 초록

## 4. 문서 · 검수

- [x] 4.1 스펙 델타 `specs/dependency-security/spec.md` · design.md
- [x] 4.2 spec-check — 고칠 것 1(시나리오가 예외 0 을 못박음) 고친 뒤 통과
- [x] 4.3 영상 두 편(데모 · 구현 설명) — record.md 「## 영상」
- [x] 4.4 review-request · PR
