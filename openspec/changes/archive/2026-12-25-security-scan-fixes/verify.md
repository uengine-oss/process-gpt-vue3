# 검증 — security-scan-fixes (2026-12-19 02:50 · 단계 A+B)

## 요약
proposal · 델타(`specs/dependency-security/spec.md`, ADDED 5개) · design · tasks를 읽었습니다. 기존 스펙 7개(지시에는 8개라 했으나 `openspec/specs/*/spec.md`는 7개)와 열린 change 두 개도 함께 봤고, 바뀐 Dockerfile · compose · scan.sh · package.json · 시험 파일을 직접 대조했습니다. 결함을 숨기지 않고 원인을 고쳤고 예외는 0개입니다. 세 이미지를 비루트로 띄우는 회귀 시험도 있어서 ❌는 없습니다.

주의할 것은 두 가지입니다.
- 운영 배포 경로(yarn) 위의 의존성 트리를 확인하는 시나리오가 없습니다.
- 열린 change `handover-driven-process-identification`이 새로 생긴 게이트(번역 문구 해석 · IaC)에 걸릴 수 있습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | 요구끼리 모순 없음 | 「보안 검사는 High 이상 0건」(예외는 마지막 수단) ↔ `.trivyignore.yaml` `misconfigurations: []` · 보고서 「예외」 표 「없음」 | ✅ | — |
| A1 | proposal과 델타의 범위 차이 | proposal What Changes는 「두 Dockerfile」인데, 델타 「데이터베이스 컨테이너는 비루트로 돈다」는 `docker-compose/supabase-postgres-age`와 compose `db-init`까지 세 개 | ⚠️ | proposal에 세 번째 Dockerfile(기존 예외 제거)과 `db-init` 추가를 덧붙임으로 적기 |
| A1 | 「모든 Dockerfile 0건」의 뜻이 두 가지로 읽힘 | 같은 요구의 IaC 시나리오. 예외를 허용하면서 「0건」이라 하면, 무시 목록을 적용한 뒤 0건인지 원래 0건인지 모호함 | ⚠️ | 「`.trivyignore.yaml` 적용 후 0건」으로 적기 |
| A2 | 관찰 결과와 시나리오 | 요구 5개 모두 GIVEN/WHEN/THEN이 있고, 시험과의 짝은 design 「시나리오와 시험」 표에 있음 | ✅ | — |
| A2 | KPI 목표 내보내기 시나리오 없음 | 「엑셀 읽기 · 쓰기는…」 본문에는 KPI 목표 내보내기가 있으나, 시나리오는 프로세스 아키텍처 내보내기뿐 | ⚠️ | 시나리오에 KPI 내보내기를 넣거나 본문에서 빼기 |
| A2 | 주요 화면 목록이 요구 본문과 시나리오에서 다름 | 「앱 프레임워크와 번역 라이브러리…」 본문에는 설정 · 로그인이 있고 프로세스 아키텍처는 없음. 「주요 화면이 올리기 전과 같이 열린다」 시나리오에는 프로세스 아키텍처가 있음 | ⚠️ | 두 목록을 하나로 맞추기 |
| A2 | 같은 일을 두 번 · 재시작 흐름에 시나리오 없음 | design 「여러 사용자 · 여러 대」는 `db-init`을 다시 돌려도 바뀌는 것이 없고 호스트 재시작에도 괜찮다고 하나, 스펙 시나리오가 없음 | ⚠️ | 「이미 맞춘 디렉터리에서 다시 up」 시나리오 추가(선택) |
| A2 | 실행 시나리오가 꺼질 수 있음 | 「정의 편집 · 폼 · 실행이 그대로 된다」의 「다음 할 일이 생긴다」는 `upgrade-regression.spec.ts:357`에서 `E2E_NO_ENGINE=1`이면 건너뜀 | ⚠️ | record에 실행기 켠 상태로 돌렸는지 적기 |
| A3 | 보안 · 권한 | db 컨테이너는 비루트, root 단계는 일회성 `db-init`에서 데이터 디렉터리만 chown(`docker-compose.yaml:653-671`) | ✅ | — |
| A3 | 운영 설치 경로(yarn) 확인 없음 | `deploy-prod.yaml:36` `yarn install --frozen-lockfile`. 스펙 「엑셀 읽기 · 쓰기…」는 yarn `resolutions`를 MUST로 두지만 시나리오 · 시험은 npm audit · npm 트리만 봄. `overrides.vue=$vue`는 npm에만 있는 문법 | ⚠️ | yarn으로 푼 트리에서 vue 하나 · unzipper ≥0.12.5 · uuid ≥11.1.1인지 보는 시나리오 또는 기록 추가 |
| A3 | 게이트가 시간에 따라 바뀜 | 잠금파일 없이 매번 새로 풀고, advisory DB도 계속 바뀜. 「npm 의존성에 High가 없다」는 코드가 그대로여도 나중에 깨질 수 있음 | ⚠️ | 「검사 시점의 advisory 기준」이라고 적기 |
| A3 | 남겨 둔 moderate · 휴대폰 화면 회귀 | design Non-Goals(archiver · moderate 26), 「시나리오와 시험」의 휴대폰 웹은 빌드만 확인. 둘 다 까닭이 적혀 있음 | ⚠️ | — (위임 판단으로 적혀 있음) |
| A3 | 개인정보 · 비밀값 | evidence · 시험에서 비밀값 패턴이 나오지 않음. 화면 사진의 계정은 `*.oqtfix.example`, 회사는 지어낸 「가나정밀」 | ✅ | — |
| A3 | 운영 문서 | `docs/GETTING_STARTED.md:91-92`(`db-init` exited 0이 정상, 실패 시 확인 방법), 보고서 IaC · 예외 표 갱신. 새 운영 환경 변수 없음(`PGNR_SKIP_INIT` · `E2E_*`는 시험용이고 스크립트 머리말에 설명) | ✅ | — |
| A4 | 기존 스펙과 충돌 · 중복 없음 | `openspec/specs/*`에서 vuetify · i18n · exceljs · Dockerfile · trivy · xlsx를 Grep해도 0건. 새 capability `dependency-security`이고 MODIFIED 없음 | ✅ | — |
| A4 | 「주요 화면 같게」와 기존 화면 스펙의 관계 | 기존 스펙(`simple-ui-mobile-work`, `bpmn-artifact-display` 등)의 화면 계약을 바꾸지 않음. 휴대폰 화면 회귀는 빌드만 확인(A3 참고) | ✅ | — |
| A4 | 스펙 개수가 지시와 다름 | 지시는 8개, 실제는 7개 | ⚠️ | 확인 못 함 — 빠진 스펙이 있는지 사람이 확인 |
| A5 | handover-artifact-worktree와 겹침 | package.json · Dockerfile · locales · compose 언급 없음(Grep) | ✅ | — |
| A5 | handover-driven-process-identification과 겹침 | tasks 1.9 · 3.4(i18n ko/en, 사이드바 메뉴 = `VerticalSidebar`), 8.12(compose `process-miner` 서비스 · Dockerfile 추가) | ⚠️ | 그 change를 병합할 때 `locales.test.js` 해석 시험 · IaC DS-0002(USER) · `docker-compose.yaml` 충돌을 확인하라고 양쪽 tasks에 적기 |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 기존 것을 다시 씀 | 전후 측정에 `scripts/security/scan.sh`(CI와 같은 스크립트), 기존 가지 `feat/vue-3.5`의 커밋 3d18140c, 화면 시험은 기존 change의 build→preview 방식, 글자 클래스는 Vuetify `$typography`(`src/scss/_variables.scss`) | ✅ | — |
| B1 | 두 Dockerfile에 같은 RUN | `supabase/age/Dockerfile:43-48` · ontological 쪽. 빌드 문맥이 달라 공용 스크립트를 COPY할 수 없다는 까닭과 「함께 고친다」 주석이 있음 | ⚠️ | — (까닭 적힘) |
| B1 | 두 번째 구현 없음 | exceljs를 그대로 두고 overrides만 씀(대체 라이브러리를 들이지 않음). 회귀 시험 `postgres-nonroot-smoke.sh`는 같은 일을 하는 기존 스크립트 없음(`scripts/security/` Glob) | ✅ | — |
| B2 | 기존 계약 · 상태 충돌 없음 | 다른 서비스의 `depends_on db: service_healthy`는 그대로, `db-init`은 db 앞에만 붙음(design 배포 그림 · `docker-compose.yaml:679-681`) | ✅ | — |
| B2 | 같은 이미지 빌드 정의를 두 서비스가 함께 씀 | `build: &db-build` / `*db-build`, 같은 `image` 태그. 동작은 맞음 | ✅ | — |
| B3 | design 형식 | sequenceDiagram 2개, 배포 flowchart, classDiagram은 「새 모듈 없음」으로 생략, 「여러 사용자 · 여러 대」 · 「배포 변화」 절 있음 | ✅ | — |
| B3 | 뜻을 정규식 · 낱말로 읽는 코드 없음 | 바뀐 시험의 정규식은 구조만 봄: `excelToBpmn.exceljs.test.js:60-95`(코드 식별자 · XML 태그), `locales.test.js:52`(AST type) | ✅ | — |
| B3 | 공개 저장소 정보 | 운영 보안 빈틈은 없음. 「운영 DB는 관리형」 정도이고 CI 실행 링크는 공개 저장소 링크 | ✅ | — |
| B3 | 시나리오를 Playwright에 1:1로 두는 규약에서 벗어남 | `openspec/AGENTS.md`는 시나리오마다 Playwright 시험을 하나씩 둔다고 함. design 「시나리오와 시험」은 스캐너 · 단위 · 셸 시험으로 짝을 맞춘 까닭을 적음 | ⚠️ | — (까닭 적힘) |
| B3 | 증거 파일 위치 | 화면 사진 · 결과가 archive 전부터 `openspec/specs/dependency-security/e2e/results/`에 있음. spec.md 없는 capability 폴더이고, 다른 스펙에는 이런 폴더가 없음 | ⚠️ | change 폴더(`evidence/`)로 옮기거나 저장소 관례를 확인 |
| B4 | 요구와 설계가 일치함 | 요구 5개가 design 1~4절과 「시나리오와 시험」 표에 하나씩 대응. 판도 맞음: vue 3.5.48 ≥3.5.42, vue-i18n 11.5.2 ≥11.4.14, vuetify 3.6.15 ≥3.6.4, unzipper ^0.12.5, uuid ^11.1.1(`package.json:142-159,232-255`) | ✅ | — |
| B4 | 설계가 요구 밖의 일을 함 | 지역 사본 9곳 · FormDefinition 감시자 정리 · 타입 4곳은 「주요 화면이 올리기 전과 같이 동작」을 지키려는 일 | ✅ | — |
| B4 | yarn `resolutions`를 고른 까닭과 시험 | design 4절은 deploy-prod가 yarn을 쓴다고 하지만 이를 확인하는 시험이 「시나리오와 시험」 표에 없음(A3과 같은 지적) | ⚠️ | A3 조치와 함께 |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-19 02:50 · 단계 all · 모델 opus · 146초 · docs=570064fab091ef57 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
