# 검증 — dark-readonly-form-contrast (2026-12-19 01:14 · 단계 A+B)

## 요약
proposal, 스펙 델타(form-readonly-theme, ADDED 1개), design, tasks, record, 이전 verify를 읽었습니다. 바뀐 코드 `src/assets/css/globalStyle.css:265-288`, 토큰 `src/ds/styles/tokens.css`, Playwright 시험도 직접 확인했습니다. 지난 검증의 지적 가운데 세 가지는 반영되었습니다. OS 어두움 media 블록, 스카이 테마 시험, 이름표(라벨) 대비가 그것입니다. 원인은 고정색 한 규칙이고, 이것을 테마 변수 하나로 바꿨습니다. 범위가 좁고 원칙 위반도 없습니다. 남은 큰 빈틈은 실제 끝난 할 일 화면 시나리오가 아직 돌지 않았다는 것입니다(tasks 3.3).

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | proposal 「테마 토큰을 따르게 · 밝은 테마는 그대로」와 델타의 MUST가 같은 말을 함 | proposal.md What Changes · spec.md 「읽기 전용(비활성) 폼 칸은 테마를 따라 값이 읽힌다」 | ✅ | — |
| A1 | 밤 테마는 「#eaeaea 아님」, 밝은 테마는 「#eaeaea」로 `data-mode`에 따라 갈림. OS 어두움 SHOULD도 `:root:not([data-mode='light'])` 조건이라 밝은 테마 MUST와 부딪치지 않음 | spec.md 본문 · `globalStyle.css:275-279` | ✅ | — |
| A1 | 제목은 「읽기 전용(비활성)」인데 본문은 `v-field--disabled`만 다룸. `readonly`만 켠 칸은 design에만 범위 밖으로 적혀 있음 | spec.md 본문 · design.md 「결정」 마지막 항 | ⚠️ | 스펙 본문에 「`readonly`만 켠 칸은 범위 밖(이미 테마를 따름)」을 한 줄 넣기 |
| A2 | 시나리오 4개 모두 관찰 가능한 결과(계산된 바탕색 · 대비 4.5)가 있음. 이 기능에 맞는 흐름(밤/밝은 테마 · 휴대폰 · 실제 화면)을 다룸 | spec.md 시나리오 1–4 | ✅ | — |
| A2 | 시나리오 「끝난 할 일의 폼을 밤 테마로 연다」가 아직 검증되지 않음(시험 계정이 없어 건너뜀, 까닭은 적혀 있음) | tasks.md 3.3 `[ ]` · record.md 「물을 것」 · playwright spec 184-185행 | ⚠️ | 계정을 받으면 3.3을 돌려 결과와 사진을 record에 남긴 뒤 archive |
| A2 | 본문 SHOULD 「테마가 정해지기 전 OS 어두움」에 시나리오가 없음 | spec.md 본문 마지막 문장 | ⚠️ | `colorScheme: 'dark'`로 `data-mode` 없이 여는 시나리오와 시험을 보태거나, SHOULD 근거를 design에 둔 채 그대로 두기 |
| A3 | 접근성(WCAG 4.5:1), 휴대폰(390×844), 스카이 테마를 시험이 다룸. 이름표 대비도 잼 | spec.md 시나리오 2 · 3 · playwright spec 93행 · 170-178행 | ✅ | — |
| A3 | 권한 · 여러 사용자 · 환경 변수 · 저장은 해당 없음(CSS만 바뀜) | design.md 「여러 사용자 · 여러 대」 | ✅ | — |
| A3 | 공개 저장소의 record에 시험 테넌트 이름 `oqtfix`가 남아 있음(지난 검증의 지적이 반영되지 않음) | record.md 「물을 것」 | ⚠️ | 공개해도 되는 이름인지 확인하고, 아니면 「시험 테넌트」로만 적기 |
| A4 | 기존 스펙 7개(요청에는 8개라고 되어 있으나 실제로는 7개)에 폼 · 테마 · disabled · 대비를 다루는 요구가 없음(Grep 0건). 새 capability를 ADDED로 둔 것이 맞음. MODIFIED는 없음 | `openspec/specs/*/spec.md` Grep | ✅ | — |
| A5 | 열린 change 두 개(handover-artifact-worktree, handover-driven-process-identification)는 같은 CSS · 화면 · 스펙을 바꾸지 않음 | `openspec/changes/*` Grep(globalStyle · FormWorkItem · DynamicForm) | ✅ | — |
| A5 | 열린 PR #267(dark-editor-toolbar)이 같은 `globalStyle.css`의 다른 자리를 바꿈 | record.md 「확인할 것」 | ⚠️ | 합칠 때 충돌만 확인 |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 새 색을 만들지 않고 기존 토큰 `--cds-bg-neutral-hover`와 `data-mode`를 다시 씀. 변수 방식은 PR #267과 같은 꼴 | `src/ds/styles/tokens.css:185` · `:230` · design.md 「재사용한 것」 | ✅ | — |
| B1 | 이미 따로 처리하던 세 곳은 건드리지 않음. 전역 규칙 하나만 고쳐 두 번째 구현이 없음 | `_PropertyPanel.scss:723` · `BpmnPropertyPanel.vue:930` · `ProcessHierarchyProperties.vue:12569` | ✅ | — |
| B2 | 바탕 상태를 변수 하나가 정함. 밤 테마 조건은 토큰과 같음(`[data-mode='dark']`, 그리고 media 블록의 `:not([data-mode='light'])`). `opacity` · `pointer-events` · `!important`는 그대로 | `globalStyle.css:268-284` · `tokens.css:208-209` | ✅ | — |
| B2 | `.dynamic-form`은 FormWorkItem 말고도 `ExternalForms.vue` · `InstanceOutput.vue` · `OutputCard.vue` · `WorkItem.vue` · `ProcessFeedbackDrawer.vue`에 있음. 이 화면들의 비활성 칸도 함께 바뀌는데 design은 끝난 할 일만 다룸 | `src/**` Grep `dynamic-form` | ⚠️ | 영향받는 화면 목록을 design에 적기. 특히 외부 폼(`ExternalForms`)도 부팅 때 `data-mode`를 받는지 확인 |
| B3 | 사람 말의 뜻을 코드로 읽는 부분이 없음. 시험의 `/\/auth\/login/`은 URL 구조를 보는 것이라 괜찮음 | `globalStyle.css:265-288` · playwright spec 189행 | ✅ | — |
| B3 | 형식: classDiagram, 「배포 변화는 없다」, 「여러 사용자 · 여러 대」 절은 있음. sequenceDiagram 대신 flowchart를 씀. `openspec/config.yaml` · `schemas/`가 저장소에 없어 형식 원문은 확인 못 함 | design.md 「그림」 · `openspec/` Glob(AGENTS.md · project.md만 있음) | ⚠️ | 「CSS만 바뀌어 호출 순서가 없으므로 sequenceDiagram 생략」을 한 줄 적기 |
| B4 | 결정(변수, 밤 테마 text-fill, OS 어두움 media)이 요구의 MUST · SHOULD와 하나씩 맞고, 요구 밖의 일은 하지 않음 | design.md 「결정」 · spec.md 본문 | ✅ | — |
| B4 | 시험은 로그인 칸 DOM을 복사해 잰 것이라 `disableFormHTML`을 거친 실제 칸이 아님(Risks에 적혀 있음) | design.md 「Risks」 · record.md 「시험」 | ⚠️ | A2의 3.3 실제 화면 시험으로 메우기 |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-19 01:14 · 단계 all · 모델 opus · 50초 · docs=f7816f7a49d9c19e · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
