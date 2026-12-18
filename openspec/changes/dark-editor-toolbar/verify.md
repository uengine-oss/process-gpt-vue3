# 검증 — dark-editor-toolbar (2026-12-18 21:52 · 단계 A+B)

## 요약
proposal · 스펙 델타(새 capability `process-definition-editor-theme`) · design · tasks를 읽었고, 바뀐 코드(`globalStyle.css:481-518`, `BpmnUengine.vue:3435`, `BpmnUengineViewer.vue:1524,1531`, `CustomBpmnRenderer.js:887`, `dsPalette.js:25`)도 대조했습니다. 문서와 코드가 서로 맞고, 원칙 위반이나 기존 스펙과의 충돌은 없습니다. 다만 스펙에서 MUST로 정한 동작 두 가지에 시나리오나 시험이 없습니다. 하나는 「테마 전환 시 다시 그리기」, 다른 하나는 「실행 상태 · 비교 색이 앞선다」입니다. 둘 다 design에 까닭이 적혀 있어 ⚠️입니다. 참고로 이 저장소에는 `openspec/config.yaml` · `openspec/schemas/` · `CLAUDE.md` · `AGENTS.md`가 없고, 기존 스펙도 8개가 아니라 7개입니다. 그래서 헌법은 「사용자가 정한 원칙」만 기준으로 삼았습니다.

## A. 요구사항
| # | 항목 | 근거(파일 · 요구) | 판정 | 조치 제안 |
|---|---|---|---|---|
| A1 | proposal과 델타가 같은 말을 함 | proposal What Changes(막대 세 개, 확대 막대가 다른 화면에도 적용됨, 연결선은 보이는 색만 바뀜) ↔ spec 두 요구 | ✅ | — |
| A1 | 「밝은 테마는 그대로」와 「사용자 지정 선 색은 그리지 않음」 | spec 「연결선 · 화살촉 · 선 이름표」 요구 44행 ↔ design 「사용자가 지정한 선 색」(예전에도 검정을 넘겨 DI 색을 무시했다고 적음) | ✅ | 예전 동작을 그대로 유지하므로 모순이 없음 |
| A1 | 「모든 테마에서 hover 강조색 대비 3:1 이상」 vs 「밝은 테마는 MUST NOT 바뀜」 | spec 요구1 8·9행. 밝은 테마 시나리오는 아이콘 대비만 확인하고 hover는 확인하지 않음 | ⚠️ | 밝은 테마 hover 대비를 시나리오에 넣거나, 이 조건을 밤 테마로 한정 |
| A2 | 막대 요구의 시나리오(밤 편집 · 밤 읽기 · 밝은 테마 · 1024 · 휴대폰) | spec 요구1, 시나리오 5개 | ✅ | — |
| A2 | 「테마를 바꾸면 열린 편집기는 다시 그린다」에 시나리오가 없음 | spec 요구2 45행, design Risks(「열린 편집기에서 테마가 바뀌는 경우는 시험하지 않았다」) | ⚠️ | 시나리오 하나를 추가하거나, 요구 문장을 「위임 판단」으로 낮춤 |
| A2 | 「실행 상태 · 버전 비교 색이 MUST 앞선다」에 시나리오가 없음 | spec 요구2 45행, design Risks(시험 데이터가 범위 밖이라고 적음) | ⚠️ | 위임 판단으로 적혀 있음. 나중에 인스턴스 그림 시험에 넣기 |
| A3 | 접근성(대비 3:1 · 4.5:1), 휴대폰 폭, 좁은 창 | spec 요구1 · 요구2 | ✅ | — |
| A3 | 오래된 브라우저(`color-mix` 미지원) | design Risks, `globalStyle.css:495` `@supports not` 대체 | ✅ | 스펙에는 없지만 스타일 대체로 충분 |
| A3 | 권한 · 여러 사용자 · 설정 값 · 개인정보 | design 「여러 사용자 · 여러 대」: 스타일만 바뀜. 시험 데이터는 지어낸 회사(tasks 1.1) | ✅ | 해당 없음 |
| A4 | 기존 스펙과의 충돌 | `openspec/specs/*/spec.md` 7개에서 테마 · 편집기 · 팔레트 · BpmnUengine을 Grep → 맞는 것 없음. `bpmn-artifact-display`는 채팅 산출물 viewer여서 무관 | ✅ | 새 capability(ADDED만)이므로 MODIFIED 이관 확인은 해당 없음 |
| A4 | 「휴대폰 폭 PC 안내」를 기존 동작이라고 적음 | spec 요구1 10행. `simple-ui-mobile-work`에는 이 안내가 없음 | ⚠️ | 이미 있는 동작을 새 스펙에 처음 적는 것이라 괜찮음. 다른 스펙이 이 동작을 정하면 그때 맞추기 |
| A5 | 열린 change와 겹침 | handover-artifact-worktree · handover-driven-process-identification에서 BpmnUengine · globalStyle · dsPalette · 테마를 Grep → 맞는 것 없음 | ✅ | — |

## B. 설계
| # | 항목 | 근거(파일 · 모듈) | 판정 | 조치 제안 |
|---|---|---|---|---|
| B1 | 연결선 색에 기존 토큰 해석기와 다시 그리기 경로를 다시 씀 | `dsPalette.js:25,91`(`--bpmn-<토큰>` 덮어쓰기), `appearance.ts:81-82`, `BpmnUengine.vue:311,570` | ✅ | — |
| B1 | 막대 · 팔레트 색에 기존 디자인 토큰과 diagram-js `--palette-*` 변수를 다시 씀 | `globalStyle.css:503-509`, `tokens.css` | ✅ | 두 번째 구현 없음 |
| B2 | `--bpmn-*` 덮어쓰기가 두 파일로 나뉨 | 스카이 값은 `tokens.css:312-331`, 밤 `--bpmn-flow`는 `globalStyle.css:492`. `tokens.css:310` 주석 「라이트·다크에는 이 변수를 두지 않아」가 이제 사실과 다름 | ⚠️ | `--bpmn-flow`를 `tokens.css`의 밤 테마 블록으로 옮기거나 주석 고치기 |
| B2 | 화살촉 marker id `custom-arrow`가 하나뿐 | `CustomBpmnRenderer.js:1034,1051`, design Risks(편집기와 그림 보기가 함께 열린 채 테마가 바뀌면 예전 색이 남을 수 있다고 적음) | ⚠️ | 위임 판단으로 적혀 있음. 문제가 생기면 `custom-arrow-<hex>`로 바꾸기 |
| B2 | 확대 막대 전역 스타일이 약 20개 화면에 함께 적용됨 | design Risks, spec 요구1 6행에 범위를 적음 | ✅ | 의도한 범위로 명시됨 |
| B2 | 코드 주석이 실제 경로와 다름 | `dsPalette.js:14`는 「`src/ds/mode.ts`가 호출한다」고 적지만, 실제 호출은 `appearance.ts:81`에 있음(`mode.ts`는 호환 레이어) | ⚠️ | 주석 고치기(기능 영향 없음) |
| B3 | 「뜻」을 정규식 · 낱말로 판정하는 코드 | 바뀐 코드는 CSS 변수와 렌더러 색뿐이고, 문자열 판정이 없음 | ✅ | — |
| B3 | design 형식 | design에 classDiagram, sequenceDiagram, 「배포 변화 없음」, 「여러 사용자 · 여러 대」 절이 있음 | ✅ | — |
| B3 | 공개 저장소 · 설정 값 · 서버 권한 | 지어낸 회사 이름만 씀. 새 환경 변수와 서버 변경 없음 | ✅ | — |
| B4 | 요구와 설계의 대응 | 막대 세 개(design 「원인」 표), 팔레트 변수, 밝은 테마 유지, 연결선 토큰, 저장 데이터 불변이 모두 design · 코드에 있음 | ✅ | — |
| B4 | 그림 보기는 테마 전환 신호를 받지 않음 | spec 요구2(「다시 열 때 새 색」) ↔ design 「테마 전환」(위임 판단) | ✅ | 요구와 설계가 같은 말을 함 |
| B4 | 메시지 플로 · 연관선은 밤 테마에서 검정으로 남음 | design 「범위」(대화로 생성한 정의에는 없다는 까닭) | ⚠️ | 범위 밖으로 적혀 있음. 가져온 정의에 있으면 보이지 않으니 후속 change 후보 |

## 고칠 것
없음

## 사람에게 물을 것
없음

판정: 통과

<!-- spec-check · 2026-12-18 21:52 · 단계 all · 모델 opus · 80초 · docs=aa95bec49f2adae6 · 이 파일은 spec-check.py 가 씀 — 손으로 판정을 바꾸지 않는다 -->
