## 1. 재현 · 원인

- [x] 1.1 고치기 전 코드(origin/main 과 같은 빌드)로 실제 화면에서 재현 — 밤 테마로 「구매 요청 승인」(지어낸 회사) 정의를 열어 읽기 모드 확대 막대, ✏️ 편집 모드의 팔레트 · 글자 크기 막대가 밝은 회색(보이는 색 rgb(165~188))이고 글자 크기 막대 아이콘 대비 1.04 · 확대 막대 1.35 임을 재서 사진으로 남김
- [x] 1.2 원인 — 세 막대 바탕이 흰색 반투명 글자값(`globalStyle.css` · `BpmnUengine.vue` · `BpmnUengineViewer.vue`), 팔레트 아이콘은 diagram-js 기본 짙은 회색 변수

## 2. 고치기

- [x] 2.1 `globalStyle.css` — 바탕 변수 `--pg-bpmn-bar-bg`(0.7) · `--pg-bpmn-bar-bg-soft`(0.6): 밝은 테마는 예전 값, 밤 테마는 `--cds-surface-1` 반투명. 밤 테마에서만 diagram-js 팔레트 변수(아이콘 · 구분선 · 테두리 · 바탕 · 토글)를 테마 토큰으로
- [x] 2.2 세 막대가 변수를 씀 — 팔레트(`globalStyle.css`) · 글자 크기 막대(`BpmnUengine.vue`) · 확대 막대(`BpmnUengineViewer.vue` `.desktop-style` · `.mobile-style`)

## 3. 시험 · 증거

- [x] 3.1 Playwright `playwright/e2e/process-definition-editing/dark-editor-toolbar.spec.ts`(실제 앱 · 실제 백엔드 · 시험 테넌트) — 밤 테마 세 막대의 보이는 바탕 밝기 · 아이콘 대비, 밝은 테마 색 그대로, 1024 밤 테마, 휴대폰 PC 안내. 고치기 전 빌드(비교) · 고친 빌드
- [x] 3.2 화면 사진 `openspec/specs/process-definition-editor-theme/e2e/results/dark-editor-toolbar/{before-fix,after-fix}/`
- [x] 3.3 단위 시험은 두지 않음 — 스타일만 바뀌어 화면 시험이 계산된 색으로 확인한다. 전체 단위 시험은 영향 없음을 확인(record.md)
- [x] 3.4 스펙 델타 · design.md · record.md, spec-check
- [x] 3.5 시험 정의와 편집 잠금 등 시험이 만든 행 지움
