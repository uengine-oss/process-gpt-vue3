# 기록 — dark-editor-toolbar

## 원인

프로세스 정의 편집기의 도구 막대 세 곳의 바탕이 흰색 반투명 글자값으로 박혀 밤 테마 토큰을 거치지 않았다.

- 편집 모드 팔레트(왼쪽 위 아이콘 줄) — `src/assets/css/globalStyle.css` `.vue-bpmn-diagram-container .djs-palette` `rgba(255, 255, 255, 0.7)`
- 편집 모드 글자 크기 · 색 규칙 막대(오른쪽 위) — `src/components/BpmnUengine.vue` `.font-size-controls` `rgba(255, 255, 255, 0.7)`
- 읽기 모드 확대 · 축소 막대(오른쪽 위) — `src/components/BpmnUengineViewer.vue` `.desktop-style` · `.mobile-style`(전역 클래스, 편집기도 씀) `rgba(255, 255, 255, 0.6)`

밤 테마의 어두운 화면 위에서 보이는 색은 rgb(165~188)의 밝은 회색이었다. 막대 안 아이콘은 이미 테마 글자색(밤 테마에서 밝은 색)이라 글자 크기 막대 대비 1.04 · 확대 막대 1.35 로 거의 보이지 않았다(고치기 전 화면 시험에서 잰 값).
팔레트 아이콘은 diagram-js 기본 짙은 회색 변수(`--palette-entry-color`)라 바탕만 어둡게 바꾸면 반대로 안 보인다.

## 고친 것

- `src/assets/css/globalStyle.css`
  - 막대 바탕 변수 `--pg-bpmn-bar-bg`(0.7) · `--pg-bpmn-bar-bg-soft`(0.6): `:root` 는 예전 흰색 반투명 그대로, `:root[data-mode='dark']` 는 `color-mix(in srgb, var(--cds-surface-1) 92% / 88%, transparent)`.
  - `:root[data-mode='dark'] .djs-parent` 에서만 diagram-js 팔레트 변수를 테마 토큰으로 — 아이콘 `--cds-text-secondary`, 구분선 `--cds-border-strong`, 테두리 `--cds-border`, 바탕 `--cds-surface-1`, 토글 `--cds-bg-neutral-hover`.
  - 팔레트 바탕이 `var(--pg-bpmn-bar-bg)`.
- `src/components/BpmnUengine.vue` `.font-size-controls` — `var(--pg-bpmn-bar-bg)`.
- `src/components/BpmnUengineViewer.vue` `.desktop-style` · `.mobile-style` — `var(--pg-bpmn-bar-bg-soft)`.

- 독립 검토(spec-check) 뒤 보탬: `color-mix` 를 모르는 브라우저용 `@supports not (…)` 불투명 대체값, 화면 시험에 확대 막대(밝은 테마) 대비와 마우스를 올린 팔레트 항목의 강조색 대비를 더함.

## 시험

- 화면(Playwright, 실제 앱 · 실제 백엔드 · 가로채지 않음): `playwright/e2e/process-definition-editing/dark-editor-toolbar.spec.ts`
  - 띄운 것: 이 작업 트리를 `vite build` → `vite preview`(HMR 없음) — 고치기 전 빌드(origin/main 과 같은 코드, :5295) · 고친 빌드(:5296), 로컬 Supabase, completion(기준 트리 main, `DEFAULT_TENANT_ID=oqtfix`, :8199 — 시험 동안만), 시험 테넌트 oqtfix 의 시험관리자. 시험 정의는 지어낸 회사 가나정밀 「구매 요청 승인」(`det-purchase-request`).
  - 막대 색은 계산된 스타일로 잰다 — 막대 배경을 가장 가까운 불투명 조상 배경 위에 겹친 「보이는 색」의 상대 휘도, 막대 안 아이콘 · 글자색과의 대비(WCAG). 색 글은 캔버스에 칠해 읽는다(`color-mix` 가 낳는 `color(srgb …)` 도 읽힘).
  - 고치기 전 빌드(`E2E_EXPECT_BROKEN=1`): **2 passed** — 밤 테마 확대 막대 rgba(255,255,255,0.6) → 보이는 색 rgb(165,165,165) · 밝기 0.38 · 아이콘 대비 1.35, 팔레트 · 글자 크기 막대 rgba(255,255,255,0.7) → rgb(188,188,187) · 밝기 0.50 · 글자 크기 막대 아이콘 대비 1.04. 밝은 테마 세 막대 색(0.6 · 0.7)을 기준값으로 확인.
  - 고친 빌드(마지막 실행 — 독립 검토 뒤 고친 코드로 다시 빌드): **4 passed (27.0s)** —
    ① 밤 테마 확대 막대 · 팔레트 · 글자 크기 막대의 보이는 바탕 rgb(46~47) · 밝기 0.03, 아이콘 대비 7.35~7.46, 마우스를 올린 팔레트 항목의 강조색 대비 3 이상
    ② 밝은 테마 세 막대 바탕이 예전과 같은 `rgba(255, 255, 255, 0.6)` · `0.7`, 아이콘 대비 3 이상 ③ 1024 밤 테마 확대 막대 어두움 ④ 휴대폰 390 PC 안내.
    실행: `E2E_LIVE=1 E2E_USER=<시험관리자> E2E_PASS=<계정 파일> BASE_URL=http://127.0.0.1:5296 E2E_DEF_ID=det-purchase-request E2E_NARROW_VIEWPORT=1024x768 E2E_PHONE_VIEWPORT=390x844 npx playwright test playwright/e2e/process-definition-editing/dark-editor-toolbar.spec.ts`
- 단위: 스타일만 바뀌어 단위 시험은 두지 않았다. 전체 단위(`node --test "src/**/*.test.js" "mobile/**/*.test.js"`) 1307건 중 1302 통과 · 5 실패 — 5건은 origin/main 에서도 같은 `ChatRoomPage.serverContent.test.js`(이 change 와 무관).
- 화면 사진(`openspec/specs/process-definition-editor-theme/e2e/results/dark-editor-toolbar/`, 모두 직접 열어 봄):
  - `before-fix/01-dark-read-mode.png` · `02-dark-edit-mode.png` · `03-dark-edit-mode-measured.png`(잰 값 상자) · `04-light-read-mode.png` · `05-light-edit-mode.png`
  - `after-fix/01` ~ `05` — 같은 순서(밤 테마 세 막대가 어두운 바탕 · 밝은 아이콘, 밝은 테마는 그대로), `w1-narrow-dark-read.png`(1024 · 밤 테마), `p1-phone-dark.png`(390 — PC 안내)
  - 데모 영상 장면: `dark-editor-toolbar-demo-ko-frame-01~04.webp`(고치기 전 편집 모드 · 고친 코드 밝은 테마 · 밤 테마 읽기 모드 · 밤 테마 편집 모드)

## 확인할 것

- 그림 보기(`BpmnUengineViewer`)를 쓰는 다른 화면(인스턴스 진행 · 할 일 · 버전 비교 · 프로세스 검토 등)의 확대 막대도 밤 테마에서 함께 어두워진다 — 의도한 방향이다. 밝은 테마는 그대로.
- 정의 편집기의 다른 밝은 조각(최소 지도의 회색 단추, 오른쪽 아래 위로 가기 단추, 연결 도구 상자 등)은 이 change 범위 밖이다.
- 화면 시험은 정의를 열기 전에 그 정의의 편집 잠금을 지운다 — 시험 전용 정의에서만 돌린다.
- 검증 · 2026-12-17 20:49 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-17 20:54 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-17 20:56 · 단계 A+B · 통과 (verify.md)

## 재작업 — 연결선(12-18 사용자 피드백)

피드백: 「Bpmn edge (transition) 색이 검정이라 밤테마에서 안보이는 문제도 보이네」(아래 「## 피드백」).

- 원인: `src/components/customBpmn/CustomBpmnRenderer.js` `drawConnection` 이 시퀀스 플로를 늘 `stroke="black"` · 검정 화살촉(`createCustomMarker`)으로 그렸다(SVG 속성). 선 이름표는 이미 테마 글자색이었다.
- 고친 것:
  - `src/components/customBpmn/dsPalette.js` — 토큰 `flow`(기본 `#000000`).
  - `src/assets/css/globalStyle.css` — 밤 테마에서만 `--bpmn-flow: var(--cds-text-secondary)`(dsPalette 의 `--bpmn-<토큰>` 덮어쓰기).
  - `CustomBpmnRenderer.drawConnection` — `dsColor('flow')` 로 선 · 줄 건너뛰기 경로 · 화살촉. 테마를 바꾸면 기존 `repaintForAppearance` 가 다시 그린다.
  - 저장되는 XML · DI 는 건드리지 않는다. 선에 지정된 개별 색은 예전처럼 그리지 않는다(design.md 「사용자가 지정한 선 색」). 실행 상태 · 버전 비교 색(`!important`)은 그대로 앞선다.
- 시험: 아래 「재작업 시험」.

### 재작업 시험

- 띄운 것: 앞과 같다 — 이 작업 트리를 `vite build` → `vite preview`(HMR 없음), 재작업 전 빌드(PR 머리 21e6f9ea, :5297) · 재작업 빌드(:5298), 로컬 Supabase, completion(:8199, `DEFAULT_TENANT_ID=oqtfix`, 시험 동안만), oqtfix 시험관리자, 가나정밀 「구매 요청 승인」(지어낸 예시). 시험 정의는 #266 의 고친 생성기로 만든 XML 이다.
- 연결선 시험 「밤 테마에서 연결선 · 화살촉 · 선 이름표가 바탕과 구분된다(읽기 · 편집 모드)」 — 시퀀스 플로 `path` 의 `stroke`, `marker-end` 화살촉의 `fill`, 선 이름표 `tspan` 의 `fill` 을 재어 캔버스 · 레인 바탕 가운데 가장 나쁜 대비(WCAG)를 본다.
  - 재작업 전 빌드(`E2E_EXPECT_FLOWS_BROKEN=1`): **3 passed · 2 skipped** — 연결선 12개 선 · 화살촉 `rgb(0, 0, 0)`, 바탕 rgb(31,30,29) 위 대비 **1.26**(3 미만을 기대값으로 확인). 이름표 8개는 이미 rgb(250,249,245) · 대비 15.8. 막대 시험 · 밝은 테마 시험도 통과(좁은 창 · 휴대폰은 변수 없이 건너뜀).
  - 재작업 빌드: **5 passed (48.0s)** — ① 막대(앞과 같음) ② 연결선: 읽기 · 편집 모드 모두 선 · 화살촉 `rgb(194, 192, 182)` · 대비 **9.12**, 이름표 15.8. 밤 테마에서 💾 저장 뒤 DB 의 정의 XML — `BPMNEdge` 12개 · 색 속성(`stroke` · `color` 류) **0개** ③ 밝은 테마 연결선 · 화살촉 `rgb(0, 0, 0)`(예전 그대로) · 막대 그대로 ④ 1024 밤 테마 ⑤ 휴대폰 390 PC 안내.
  - 실행: `E2E_LIVE=1 E2E_USER=<시험관리자> E2E_PASS=<계정 파일> BASE_URL=http://127.0.0.1:5298 E2E_DEF_ID=det-purchase-request E2E_NARROW_VIEWPORT=1024x768 E2E_PHONE_VIEWPORT=390x844 npx playwright test playwright/e2e/process-definition-editing/dark-editor-toolbar.spec.ts`
- 단위: 렌더러 색 한 줄 · 토큰 하나라 새 단위 시험은 두지 않았다(dsPalette 는 DOM 의 계산된 색을 읽어 화면 시험이 잰다). 전체 단위 1307건 중 1302 통과 · 5 실패 — 앞과 같은 `ChatRoomPage.serverContent.test.js`(origin/main 에서도 실패, 무관).
- 화면 사진(모두 직접 열어 봄): `flows-before-fix/f1-dark-flows-read.png` · `f2-dark-flows-edit.png`(검정 선 · 잰 값 상자), `after-fix/f1-dark-flows-read.png` · `f2-dark-flows-edit.png`(밝은 선) · `f3-dark-saved-xml.png`(저장 뒤 색 속성 0개), `after-fix/01` ~ `05` · `w1` · `p1` 은 재작업 빌드로 다시 찍음.

## PR

- https://github.com/uengine-oss/process-gpt-vue3/pull/267 (가지 `feat/dark-editor-toolbar`)

## 영상

- 데모(실제 앱 · 대역 없음, 재작업판): https://youtu.be/Ju8T6GiryNw (1:12, 일부 공개, 가로 1920×1080). 이 작업 트리를 빌드한 Process GPT 화면 두 벌(재작업 전 PR 머리 · 재작업 코드, 로컬 Supabase)에 시험관리자로 로그인해, 재작업 전 코드의 밤 테마에서 「구매 요청 승인」(가나정밀 — 지어낸 예시)의 연결선 · 화살촉이 검정이라 묻히는 모습 → 재작업 코드의 밤 테마 읽기 모드에서 밝은 글자색 연결선(분기 → 발주 선 따라가기) → ✏️ 편집 모드에서도 막대 · 연결선이 밤 테마 색 → 계정 설정 「테마 설정」에서 「라이트」 → 왼쪽 프로세스 목록으로 다시 열어 연결선이 예전처럼 검정인 모습. 녹화 스크립트가 장면마다 연결선 색을 재서(검정 / 검정 아님) 어긋나면 멈춘다. 나레이션은 로컬 Qwen3-TTS(안치윤 복제).
- 구현 설명(재작업판): https://youtu.be/Q_-xDTPadGw (1:48, 일부 공개). 문제(도구 막대 · 연결선, 고치기 전 실제 화면과 대비 1.26) → 원인(글자값 색 두 곳) → 바뀐 곳(dsPalette 토큰 `flow` · `--bpmn-flow` · 막대 바탕 변수, 테마 전환 다시 그리기) → 정한 것(보이는 색만 · 사용자 지정 선 색 · 상태 색 우선 · 범위 밖) → 실제 화면(밤 테마 9.12 · 밝은 테마 그대로) → 시험 결과 → 검수할 때. 나레이션은 로컬 Qwen3-TTS.
- 원본 폴더: `pgpt-pro/demo/product/dark-editor-toolbar-v2-demo-ko/`(record.mjs · sections.json · cut.json), `pgpt-pro/demo/explain/`(slug `dark-editor-toolbar-v2-ko`).
- 장면 사진: `openspec/specs/process-definition-editor-theme/e2e/results/dark-editor-toolbar-v2-demo-ko-frame-01~04.webp`(재작업 전 밤 테마 검정 선 · 재작업 밤 테마 읽기 · 편집 모드 · 밝은 테마).
- 녹화에서 본 것(이 change 범위 밖): 밤 테마에서 계정 설정으로 옮겨 갈 때 잠깐 보이는 불러오기 뼈대(skeleton) 화면이 밝은 회색이다. 영상에서는 그 1초를 잘라 냈다.
- 제작 파일 삭제 · 2026-12-18 21:54 · 지운 곳 20곳 · 약 57MB — `pgpt-pro/demo/product/dark-editor-toolbar-v2-demo-ko/` 의 `rec/` · `ed/` · `narration/` · `out/`, `pgpt-pro/demo/explain/` 의 `extra/dark-editor-toolbar-v2-ko-*.png` 9 · `narration/dark-editor-toolbar-v2-ko/` · `preview/dark-editor-toolbar-v2-ko/` · `out/00-dark-editor-toolbar-v2-ko.*` 4 · `out/segments/dark-editor-toolbar-v2-ko/`. 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(5848db94)한 뒤 지웠다. 다시 만들 수 있게 글 원본(record.mjs · sections.json · cut.json, explain 의 scripts · diagrams)은 남겼다.

이전 버전:

- 데모(첫 판 — 도구 막대만): https://youtu.be/8l64KfLvuoU (1:13, 일부 공개, 가로 1920×1080). 이 작업 트리를 빌드한 Process GPT 화면 두 벌(고치기 전 · 고친 코드, 로컬 Supabase)에 시험관리자로 로그인해, 고치기 전 코드의 밤 테마에서 「구매 요청 승인」(가나정밀 — 지어낸 예시)의 확대 막대 · 팔레트 · 글자 크기 막대가 밝은 회색인 모습 → 고친 코드의 밝은 테마에서 막대가 예전과 같은 모습 → 계정 설정 「테마 설정」에서 「다크」 → 왼쪽 프로세스 목록으로 정의를 열어 확대 막대가 어두운 바탕 → ✏️ 편집 모드의 팔레트 · 글자 크기 막대가 어두운 바탕 · 밝은 아이콘, 팔레트 항목에 마우스를 올리면 강조되는 모습을 보여 주었다. 나레이션은 로컬 Qwen3-TTS(안치윤 복제).
- 구현 설명(첫 판): https://youtu.be/2xezBGQnKOw (1:46, 일부 공개). 문제(고치기 전 실제 화면 슬라이드 · 대비 값) → 원인(흰색 반투명 글자값 · 팔레트 아이콘 기본 색) → 바뀐 곳(막대 바탕 변수 · diagram-js 변수) → 새로 정한 것 · 고르지 않은 안 · 독립 검토 → 실제 화면(밤 테마 편집 모드 · 밝은 테마 그대로) → 시험 결과 → 검수할 때. 나레이션은 로컬 Qwen3-TTS.
- 첫 판 원본 폴더: `pgpt-pro/demo/product/dark-editor-toolbar-demo-ko/`(record.mjs — 앱은 이 작업 트리에서 `vite build` → `vite preview`), `pgpt-pro/demo/explain/`(slug `dark-editor-toolbar-ko`).
- 첫 판 장면 사진: `openspec/specs/process-definition-editor-theme/e2e/results/dark-editor-toolbar-demo-ko-frame-01~04.webp`.

- 제작 파일 삭제 · 2026-12-17 20:58 · 지운 곳 25곳 · 약 64MB — `pgpt-pro/demo/product/dark-editor-toolbar-demo-ko/`(녹화 · 편집 · 나레이션 · 최종본), `pgpt-pro/demo/explain/` 의 `diagrams/dark-editor-toolbar-ko-*.html` 6 · `extra/dark-editor-toolbar-ko-*.png` 9 · `narration/dark-editor-toolbar-ko/` · `preview/dark-editor-toolbar-ko/` · `out/00-dark-editor-toolbar-ko.*` 4 · `out/segments/dark-editor-toolbar-ko/` · `scripts/dark-editor-toolbar-ko.json`, 업로드 기록 scratch. 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(63f37430)한 뒤 지웠다. git 이 추적하는 시험 사진 · 장면 사진은 남겼다.



## 피드백

- 2026-12-18T04:02:19+09:00 — Bpmn edge (transition) 색이 검정이라 밤테마에서 안보이는 문제도 보이네
- 검증 · 2026-12-18 21:31 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-18 21:33 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-18 21:50 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-18 21:52 · 단계 A+B · 통과 (verify.md)

## 검수 요청

- 검수 요청 · 2026-12-18 21:54
