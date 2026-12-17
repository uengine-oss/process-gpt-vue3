# 검증 — dark-editor-toolbar (2026-12-17 20:49 · 단계 A+B)

## 요약
proposal · 스펙 델타(새 capability `process-definition-editor-theme`) · design · tasks · record, 그리고 바뀐 코드(`globalStyle.css` · `BpmnUengine.vue` · `BpmnUengineViewer.vue`)와 Playwright 시험을 읽었다. 요구 · 설계 · 코드는 서로 맞고, 이미 있는 디자인 토큰과 diagram-js 변수를 다시 썼다. 고칠 것은 하나다. tasks 3.1 · 3.3 은 시험 결과가 record.md 에 있다고 하지만, record.md 의 「시험」 · 「확인할 것」 절은 아직 비어 있다. 그리고 확대 막대(`BpmnUengineViewer`)는 정의 편집기 말고도 약 20개 화면이 함께 쓰는데, 스펙과 design 은 두 곳만 쓴다고 적었다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | proposal 「바탕 · 아이콘 · 구분선이 테마 변수를 따름, 밝은 테마 그대로」와 델타 요구 「밤 테마에서 정의 편집기 도구 막대는 밤 테마 색을 따른다」가 같은 말을 한다 | proposal.md What Changes · spec.md 요구 | ✅ | — |
| A1 | 대비 3:1 을 밝은 테마에도 요구하는지 요구 본문에서는 분명하지 않다(밤 테마 문장 안에 있음). 그런데 「밝은 테마는 그대로다」 시나리오는 팔레트 · 글자 크기 막대의 대비만 보고 확대 막대는 빼놓았다 | spec.md 요구 6–7행 · 시나리오 「밝은 테마는 그대로다」 | ⚠️ | 대비 요구가 어느 테마에 걸리는지 한 문장으로 정하고, 시나리오가 다루는 막대를 그에 맞춘다 |
| A1 | tasks 3.1 · 3.3 은 「단위 시험 영향 없음을 확인(record.md)」 · 「고친 빌드」 결과가 있다고 하지만, record.md 의 「시험」 · 「확인할 것」은 「(아래에 채움)」 그대로다 | tasks.md 3.1 · 3.3 · record.md 23–29행 | ❌ | 고치기 전 · 고친 빌드의 화면 시험 결과(잰 밝기 · 대비 값)와 단위 시험 실행 결과를 record.md 에 적는다. 결과가 없으면 체크를 푼다 |
| A2 | 시나리오가 읽기 · 편집 모드, 밝은 테마, 1024 폭, 휴대폰 폭을 다루고, 관찰 값(휘도 < 0.1 · 대비 ≥ 3:1 · rgba 값)도 적혀 있다 | spec.md 시나리오 5개 | ✅ | — |
| A2 | 같은 화면에서 테마를 바꾸는 경우(밤 ↔ 밝은)를 보는 시나리오가 없다. 시험은 테마마다 따로 로그인해서 연다 | design.md sequenceDiagram(테마 전환) · dark-editor-toolbar.spec.ts | ⚠️ | 열린 편집기에서 테마를 바꾸면 막대 색이 바로 따라가는지 시나리오 하나를 더한다(CSS 변수라 따라갈 것으로 보이지만 검증은 없다) |
| A2 | 세 번째 테마 「스카이」(`data-mode="light"`)가 「밝은 테마」에 들어가는지 적혀 있지 않다 | src/ds/appearance.ts:12,50 · spec.md | ⚠️ | 스펙에 「밝은 · 스카이 테마는 그대로」라고 적는다 |
| A3 | 접근성(WCAG 비텍스트 대비 3:1)은 요구로 들어 있다. 권한 · 다중 사용자 · 저장 · 설정 값과는 상관없는 스타일 변경이다 | spec.md 7행 · design.md 「여러 사용자 · 여러 대」 | ✅ | — |
| A3 | 팔레트 항목에 마우스를 올렸을 때 색(`--v-theme-primary`)이 밤 테마 바탕(#30302e)과 대비가 충분한지는 요구에도 시험에도 없다 | globalStyle.css:472–474 · design.md 결정 표 | ⚠️ | 위임 판단으로 적거나, 시험에 hover 대비 측정을 더한다 |
| A3 | 휴대폰 시나리오는 한국어 문구 「이 화면은 PC에서 열어 주세요」에 묶여 있다(시험은 `/PC에서 열어/`로 찾음) | spec.md 시나리오 「휴대폰 폭…」 · src/utils/locales/ko.json:6154 | ⚠️ | 시험이 문구 대신 안내 요소의 구조(클래스 · 테스트 id)로 찾게 하거나, 한국어 로캘에서 돈다는 전제를 적는다 |
| A4 | 기존 스펙 7개(지시문에는 8개라고 했지만 `openspec/specs/*/spec.md` 는 7개다)에는 밤 테마 · 도구 막대 · 팔레트 · 확대 · PC 안내를 다루는 요구가 없어 충돌 · 중복이 없다. 새 capability 를 ADDED 로 추가하므로 MODIFIED 에서 빠뜨린 것도 없다 | openspec/specs/* · bpmn-artifact-display 「Generated artifacts use format-appropriate previews」(BPMN 미리보기를 렌더링한다는 것만 정함, 색 규정 없음) | ✅ | — |
| A4 | 휴대폰 PC 안내와 1024 폭에서 읽기 모드로 열린다는 것은 이미 있는 동작인데, 다른 스펙에 없던 것을 이 스펙이 처음 적는다 | spec.md 시나리오 「좁은 창」 · 「휴대폰 폭」 | ⚠️ | 이미 있는 동작을 이 capability 에 적은 것이라고 메모해 둔다(나중에 화면 배치 스펙이 생기면 그쪽으로 옮긴다) |
| A5 | 열린 change `handover-artifact-worktree` · `handover-driven-process-identification` 은 Viewer · BpmnUengine · 테마를 건드리지 않는다 | Grep 결과 없음 | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 디자인 토큰(`--cds-surface-1` · `--cds-text-secondary` · `--cds-border(-strong)` · `--cds-bg-neutral-hover`), diagram-js `--palette-*` 변수, 기존 `color-mix` 방식을 다시 썼다. 두 번째 구현이 없다 | src/ds/styles/tokens.css:167–185 · globalStyle.css:484–500 · design.md 「재사용한 것」 | ✅ | — |
| B1 | 막대 바탕 변수 `--pg-bpmn-bar-bg(-soft)` 하나에 세 막대를 모아 값이 흩어지지 않는다 | globalStyle.css:484–491 · BpmnUengine.vue:3435 · BpmnUengineViewer.vue:1524,1531 | ✅ | — |
| B2 | 밤 테마를 가리는 기준이 `appearance.ts` 가 `<html>` 에 붙이는 `data-mode` 와 같다. appearance.ts 가 `data-mode` 를 늘 dark 나 light 로 정하므로 OS 다크 설정과 엇갈리지 않는다 | src/ds/appearance.ts:50 · tokens.css:208–209 | ✅ | — |
| B2 | `.desktop-style` · `.mobile-style` 은 Viewer 의 전역 스타일이고, Viewer 는 WorkItem · InstanceProgress · VersionComparison · ProcessReviewDetail 등 약 20개 화면에서 쓴다. design Risks 는 「정의 편집기 · 그림 보기 둘」이라고 적었다. 스펙 범위(정의 편집기)보다 실제로 바뀌는 화면이 넓다 | design.md Risks 89행 · `BpmnUengineViewer` 를 쓰는 26개 파일(Grep) | ⚠️ | design Risks 를 실제 영향 범위로 고친다. 스펙 요구 범위를 「BPMN 보기 · 편집기의 확대 막대」로 넓히거나, 정의 편집기 밖은 범위 밖이라고 적는다 |
| B2 | 시험이 `lock` 행을 `id = DEF_ID` 조건만으로 지운다. 공용 시험 테넌트에서는 다른 사람의 편집 잠금도 지울 수 있다 | dark-editor-toolbar.spec.ts:66 · tasks.md 3.5 | ⚠️ | 지우는 조건에 시험 사용자를 더하거나, 시험 전용 정의만 쓴다는 전제를 문서에 적는다 |
| B3 | design 형식을 갖췄다 — classDiagram · sequenceDiagram · 「배포 변화 없음」 · 「여러 사용자 · 여러 대」 절. 사람 말의 뜻을 정규식 · 낱말로 읽는 코드는 없다(바뀐 것은 CSS뿐. 시험의 `innerHTML.includes("'pencil'")` 은 아이콘 이름이라는 구조로 찾는 것) | design.md · globalStyle.css · BpmnUengine.vue · BpmnUengineViewer.vue | ✅ | — |
| B3 | `openspec/config.yaml` · `openspec/schemas/*/schema.yaml` · 저장소 `CLAUDE.md` 가 이 작업 트리에 없어 config rules 와는 맞춰 보지 못했다(`openspec/AGENTS.md` · `project.md` 만 확인). 새 환경 변수 · 비밀값 · 실명은 없다(「지어낸 회사」) | Glob 결과 | ⚠️ | config · schema 가 다른 곳에 있다면 경로를 알려 준다 |
| B4 | 요구의 세 막대 · 아이콘 · 구분선 · 테두리 · 밝은 테마 보존은 모두 설계 결정 표와 코드에 들어 있고, 설계에 요구 밖의 일이 없다(토글 hover 바탕 덮기는 팔레트 색 맞추기에 딸린 일) | spec.md 요구 · design.md 결정 표 · globalStyle.css:494–500 | ✅ | — |
| B4 | `color-mix` 를 모르는 브라우저에서는 밤 테마 막대가 투명해진다. 이것은 design Risks 에 지원 브라우저와 함께 적혀 있다 | design.md Risks 90행 | ⚠️ | 위임 판단으로 받아들일 수 있다. 원하면 `:root[data-mode='dark']` 에 불투명 대체값을 먼저 선언해 둔다 |

## 고칠 것
1. tasks 3.1 · 3.3 은 체크되어 있고 시험 결과가 record.md 에 있다고 하지만, record.md 의 「시험」 · 「확인할 것」 절은 비어 있다. 고치기 전 · 고친 빌드의 화면 시험 결과(밝기 · 대비 값)와 단위 시험 실행 결과를 적는다. 결과가 없으면 체크를 푼다.

## 사람에게 물을 것
없음

판정: 고칠 것 1 · 물을 것 0

<!-- spec-check · 2026-12-17 20:49 · 단계 all · 모델 opus · 104초 · docs=bb8064c6f48eac27 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
