# 검증 — dark-editor-toolbar (2026-12-17 20:56 · 단계 A+B)

## 요약
proposal · 스펙 델타(`process-definition-editor-theme`, ADDED 1건) · design · tasks와 실제로 바뀐 CSS(`globalStyle.css` · `BpmnUengine.vue` · `BpmnUengineViewer.vue`), 그리고 화면 시험을 읽었다. 스타일만 고치는 결함 수정이고, 테마 변수와 diagram-js 팔레트 변수를 다시 써서 두 번째 구현이 없다. ❌는 없다. 지적은 셋이며 모두 가볍다. 요구의 범위가 다른 화면의 확대 막대까지 넓은데 그 시나리오가 없다. 「모든 테마」에 대비 조건을 걸었는데 스카이 테마와 밝은 테마의 마우스 올린 항목은 재지 않았다. `openspec/config.yaml`이 없어 config rules는 확인하지 못했다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | proposal과 델타가 같은 말을 함 | proposal 「What Changes」(바탕 · 아이콘 · 구분선이 테마를 따름, 밝은 테마는 그대로)가 델타 요구 「밤 테마에서 정의 편집기 도구 막대는 밤 테마 색을 따른다」의 MUST · MUST NOT과 맞음 | ✅ | — |
| A1 | 요구 범위가 제목보다 넓음 | 델타 6행: 확대 막대 규칙이 `BpmnUengineViewer`를 쓰는 다른 화면(인스턴스 진행 · 버전 비교 등)에도 적용됨. 요구 제목과 proposal 「범위 밖: 무관한 화면」은 정의 편집기만 말함 | ⚠️ | proposal What Changes에 「그림 보기를 쓰는 다른 화면의 확대 막대도 함께 바뀜(의도)」을 한 줄 적는다(design Risks에는 이미 있음) |
| A2 | 시나리오의 관찰 결과 | 5개 시나리오 모두 휘도 0.1 미만 · 대비 3:1 · `rgba(…)` 값처럼 잴 수 있는 결과가 있고, 화면 시험 `playwright/e2e/process-definition-editing/dark-editor-toolbar.spec.ts` 4개 test와 이어짐 | ✅ | — |
| A2 | 다른 화면 확대 막대의 시나리오 없음 | 델타 6행은 다른 화면에도 적용한다고 했지만 시나리오와 시험은 정의 화면만 봄 | ⚠️ | 인스턴스 진행 화면 하나를 밤 테마로 여는 시나리오를 더하거나, 요구 문장을 「같은 클래스를 써서 함께 바뀜」이라는 설명으로 낮춘다 |
| A2 | 열린 편집기에서 테마를 바꾸는 경우 | design Risks 3번에 시험하지 않았다고 까닭과 함께 적음(CSS 변수라 곧바로 따라감) | ⚠️ | 위임 판단으로 둔다 |
| A3 | 접근성: 「모든 테마」 대비를 다 재지 않음 | 델타 8행은 마우스 올린 강조색을 포함해 모든 테마에서 3:1 이상을 MUST로 둠. 시험의 hover 측정은 밤 테마 test(183–235행)에만 있고, 스카이 테마 test는 없음 | ⚠️ | 밝은 테마 · 스카이 테마의 hover 대비를 시험에 더하거나, MUST 범위를 밤 테마로 좁힌다 |
| A3 | 권한 · 여러 대 · 설정 · 다국어 | 스타일만 바뀜, 새 문구나 환경 변수 없음(design 「여러 사용자 · 여러 대」). 휴대폰 폭 동작은 기존 안내 `ko.json:6154`로 확인함 | ✅ | — |
| A3 | 오래된 브라우저 | `globalStyle.css:493` `@supports not (color-mix)`에서 불투명 `--cds-surface-1`로 대신함 | ✅ | — |
| A4 | 기존 스펙과의 충돌 · 중복 | `openspec/specs/*` 7개(과제는 8개라 했으나 실제로는 7개)에 테마 · `data-mode` · 팔레트 · 편집기 요구가 없음. Grep 결과 일치 0건. 새 capability라 MODIFIED도 없음 | ✅ | — |
| A4 | 휴대폰 PC 안내 시나리오 | 델타 10행에 기존 동작을 확인용으로 적는다고 밝힘. `simple-ui-mobile-work`에 같은 요구는 없음 | ✅ | — |
| A5 | 열린 change와 겹침 | `handover-artifact-worktree`(인계 저장소)는 겹치지 않음. `handover-driven-process-identification`은 기존 BPMN 모델러로 그리므로 확대 막대 색이 함께 바뀌지만 이 change와 같은 방향이고 계약 충돌은 없음 | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 디자인 토큰 다시 씀 | `src/ds/styles/tokens.css:167,174,181,185`(밤 테마 `--cds-surface-1` · `--cds-text-secondary` · `--cds-border-strong` · `--cds-bg-neutral-hover`가 이미 있음) | ✅ | — |
| B1 | diagram-js 팔레트 변수만 덮음 | `globalStyle.css:501–507` `:root[data-mode='dark'] .djs-parent { --palette-* }`. 규칙을 새로 쓰지 않음 | ✅ | — |
| B1 | 같은 값을 한 곳에 모음 | `--pg-bpmn-bar-bg(-soft)` 한 곳(`globalStyle.css:484–491`)을 세 막대(`globalStyle.css:515`, `BpmnUengine.vue:3435`, `BpmnUengineViewer.vue:1524,1531`)가 씀. `color-mix`는 `PgButton.vue` · `overrides.css`와 같은 방식 | ✅ | — |
| B2 | 테마 판정 기준 | `src/ds/appearance.ts:50`이 늘 `data-mode`를 `dark`/`light`로 정함. OS 다크 블록(`tokens.css:208–209 :not([data-mode=light])`)과도 어긋나지 않음 | ✅ | — |
| B2 | 마우스 올린 색 규칙 그대로 | `globalStyle.css:472` `.entry:hover { color: rgb(var(--v-theme-primary)) }`를 바꾸지 않음(design 결정 표) | ✅ | — |
| B3 | 그림 · 배포 · 여러 대 절 | design에 classDiagram · sequenceDiagram, 「배포 변화 없음」, 「여러 사용자 · 여러 대」 절이 있음 | ✅ | — |
| B3 | config.yaml 헌법 | `openspec/config.yaml`과 `schemas/*/schema.yaml`이 저장소에 없음. 남은 기준은 `openspec/AGENTS.md`뿐 | ⚠️ | 확인 못 함. 사용자 원칙으로만 검증함 |
| B3 | 뜻을 코드로 읽음 · 비밀 · 실명 | 바뀐 코드는 CSS뿐이라 정규식 · 낱말 판정이 없음. 시험 데이터는 「구매 요청 승인」(지어낸 회사)이고 이메일 · 비밀값 없음 | ✅ | — |
| B3 | 시험 위치 관례 | `AGENTS.md`는 시나리오를 `qa_report/tests`와 1:1로 잇는다고 함. 이 change는 `playwright/e2e/...`를 씀 | ⚠️ | 현재 저장소 관례가 `playwright/e2e`라면 AGENTS.md를 따로 고치는 일로 남긴다 |
| B4 | 설계와 요구 일치 | 요구의 세 막대 · 아이콘 · 구분선 · 테두리 · 밝은 테마 불변이 design 결정 표와 원인 표에 하나씩 대응함. 요구에 없는 일(`--palette-background-color`, 토글 hover)은 같은 팔레트 색 범위 안 | ✅ | — |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-17 20:56 · 단계 all · 모델 opus · 73초 · docs=98a91e23e4fe6984 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
