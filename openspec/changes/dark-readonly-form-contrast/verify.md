# 검증 — dark-readonly-form-contrast (2026-12-19 08:29 · 단계 A+B)

## 요약
proposal · 스펙 델타(`form-readonly-theme`) · design · tasks와 실제로 바뀐 코드(`src/assets/css/globalStyle.css:265-288`)를 읽었고, `tokens.css` · `appearance.ts`와 기존 스펙 7개, 열린 change 2개를 맞춰 봤습니다. 모순, 충돌, 원칙 위반은 찾지 못했습니다. 다만 고치면 좋을 점이 셋 있습니다. 스펙에 적힌 「테마 토큰」이라는 말과 밝은 테마에 그대로 박힌 `#eaeaea`가 서로 어긋나고, SHOULD 조건(OS가 어두울 때)에는 시나리오가 없고, design에는 sequenceDiagram이 없습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | 밝은 테마와 밤 테마의 결과가 서로 부딪치지 않음 | spec 「읽기 전용(비활성) 폼 칸은 테마를 따라 값이 읽힌다」: 밤 테마는 대비 ≥4.5, 밝은 테마는 `#eaeaea` 그대로. proposal What Changes와 같은 말 | ✅ | — |
| A1 | 「바탕색을 테마 토큰으로 정해야 한다(MUST)」와 밝은 테마 값의 어긋남 | 밝은 테마 값은 `--cds-*` 토큰이 아니라 `globalStyle.css:269`의 `#eaeaea` 그대로. 고르지 않은 안 표에는 「밝은 테마 모습 유지」라는 까닭이 적혀 있음 | ⚠️ | 스펙 문구를 「테마별 변수(`--pg-form-readonly-bg`)로」처럼 고쳐, 밝은 테마는 일부러 예전 값을 남긴다고 밝힐 것 |
| A2 | 요구마다 관찰할 수 있는 결과와 시나리오가 있음 | 시나리오 4개: 밤 테마, 밝은 테마, 휴대폰 폭, 끝난 할 일의 `/todolist/<id>` 화면 | ✅ | — |
| A2 | SHOULD(`data-mode`가 없고 OS가 어두울 때)를 확인할 시나리오가 없음 | 요구 본문 마지막 문장. 구현은 `globalStyle.css:275-279`에 있음 | ⚠️ | `prefers-color-scheme: dark` · `data-mode` 없음 시나리오를 하나 더하거나, 이 조건을 시험하지 않는다는 위임 판단을 적을 것 |
| A2 | 대비를 재는 대상이 「값 글자」로만 정해짐 | design 「결정」에는 이름표(라벨)도 잰다고 했지만 스펙에는 라벨 요구가 없음 | ⚠️ | 라벨도 지킬 것이면 스펙 THEN에 넣고, 아니면 design의 말을 참고로 낮출 것 |
| A3 | 접근성(WCAG 4.5:1)과 휴대폰 폭이 들어 있음. 권한 · 여러 대 · 저장은 해당 없음 | spec 시나리오 1·3, design 「여러 사용자 · 여러 대」 | ✅ | — |
| A3 | 공개 저장소에 쓴 예시 값 | 시나리오 값의 「가나정밀」. 가상 이름으로 보이지만 실제 회사가 아닌지는 확인하지 못함 | ⚠️ | 실제 고객 이름이 아닌지 확인하고, 아예 「예시상사」처럼 누가 봐도 가상인 이름으로 바꿀 것 |
| A4 | 기존 스펙과 충돌하거나 겹치는 것 없음 | `openspec/specs/*/spec.md` 7개에서 disabled · readonly · dark · data-mode · 테마를 찾았으나 나온 것 없음. 새 capability `form-readonly-theme`(ADDED)라 MODIFIED로 옮길 것도 없음 | ✅ | — |
| A4 | 기존 스펙 수가 안내와 다름 | 안내는 8개라고 했지만 실제 `openspec/specs/*/spec.md`는 7개 | ⚠️ | 확인 못 함. 다른 가지에 스펙이 하나 더 있는지 볼 것 |
| A5 | 열린 change와 겹치지 않음 | `handover-artifact-worktree`와 `handover-driven-process-identification`은 프로세스 식별 · 조직 마이닝을 다루고 폼 · 테마 · CSS를 건드리지 않음 | ✅ | — |
| A5 | change 디렉터리 밖에서 열린 PR #266 · #267(dark-editor-toolbar)과 같은 파일을 건드릴 수 있음 | design 「재사용한 것」, 커밋 5b9fb80f에 「합쳐 보기 — 충돌 없음」이라고 적혀 있음 | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 새로 만든 것은 CSS 변수 하나이고, 값은 기존 토큰을 다시 씀 | `globalStyle.css:272`가 `tokens.css:185`의 `--cds-bg-neutral-hover`를 씀. 글자색은 기존 `--cds-text-primary`(`tokens.css:173`) | ✅ | — |
| B1 | 칸 컴포넌트마다 따로 고치지 않고 원인인 전역 규칙 하나만 바꿈 | design 「고르지 않은 안」 4번째 줄. 다른 비활성 칸 규칙(`_PropertyPanel.scss:723`, `BpmnPropertyPanel.vue:930`, `ProcessHierarchyProperties.vue:12569`)은 건드리지 않음 | ✅ | — |
| B2 | 기존 계약을 깨지 않음. 밝은 테마는 값이 같고, 글자 칠하기는 밤 테마에만 걸림 | `globalStyle.css:269,286`. `appearance.ts:50`은 sky와 light 모두 `data-mode="light"`라 같은 값을 받음 | ✅ | — |
| B2 | 이른 렌더용 media 블록이 토큰 레이어와 같은 조건을 씀 | `globalStyle.css:275-277`과 `tokens.css:208-209`가 둘 다 `:root:not([data-mode="light"])`. 특이도 (0,2,0)이라 `:root` 기본값을 덮음 | ✅ | — |
| B3 | 사람 말의 뜻을 정규식이나 낱말로 읽는 코드가 없음(CSS만 바뀜). 새 환경 변수 · 권한 · 서버 변경도 없음 | `globalStyle.css:265-288` | ✅ | — |
| B3 | design 형식: classDiagram 있음, 「배포 변화는 없다」 있음, 「여러 사용자 · 여러 대」 절 있음. sequenceDiagram은 없고 flowchart로 대신함 | design.md 「그림」 · 「여러 사용자 · 여러 대」. `openspec/config.yaml`과 `openspec/schemas/`는 저장소에 없어 맞춰 보지 못함 | ⚠️ | CSS만 바꾸는 변경이라 sequenceDiagram을 그릴 흐름이 없다는 위임 판단을 한 줄 적을 것 |
| B4 | 요구와 설계가 1:1로 맞음. 바탕 변수는 MUST 1·3, 밤 테마 대비는 MUST 2, media 블록은 SHOULD, 시험은 tasks 3.1–3.3 | design 「결정」, tasks.md | ✅ | — |
| B4 | 설계가 요구 밖의 일을 함: 밤 테마의 `-webkit-text-fill-color: currentColor`, 라벨 대비 측정 | `globalStyle.css:286-288`, design 「결정」 | ⚠️ | 이 규칙이 지키는 결과(Safari에서도 대비 ≥4.5)를 스펙 요구나 시나리오에 적을 것 |
| B4 | 시험이 감사 기록(`todolist_status_history`)을 남김 | design Risks, record.md. 로컬 DB에서만 생김 | ⚠️ | 시험이 남기는 줄을 지우는 방법을 tasks에도 적을 것 |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-19 08:29 · 단계 all · 모델 opus · 62초 · docs=54879f94bd9e4933 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
