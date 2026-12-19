# 기록 — bpmn-viewer-zoombar-lane-overlap

## 원인

읽기 전용 그림 `src/components/BpmnUengineViewer.vue` 의 화면 맞춤 세 곳(`fitDiagramToViewport` · `focusOnTasks` · `resetZoom`)이 캔버스 전체를 기준으로 도면을 가운데 놓았다. 확대 막대(`.desktop-position`, 오른쪽 위)가 캔버스 위에 떠 있어, 할 일 화면 「프로세스」 탭처럼 좁은 칸에서 세로 레인으로 그려진 도면의 위쪽 이름 줄(풀 이름 「휴가 신청 (가나정밀)」, 레인 「팀장」 · 「인사팀」)이 막대 밑에 깔렸다. 편집기를 고친 change bpmn-toolbar-lane-overlap(#271)과 같은 결함이 그림 보기 화면에 있는 것이다.

`resetZoom` 은 풀 상자를 화면 좌표(`getAbsoluteBBox`)로 잡는 결함도 있었다(편집기 `safeZoom` 과 같음).

## 고친 것

- `src/components/BpmnUengineViewer.vue`
  - #271 의 `customBpmn/canvasOverlayFit` 을 import, `canvasOverlayInsets()`(편집기와 같은 메서드 — 확대 막대 · 부모의 `data-canvas-overlay`).
  - `fitDiagramToViewport` · `resetZoom` — 도구 띠를 뺀 자리에 도면 전체를 맞춤(여백 · 배율 예전 그대로). `resetZoom` 의 풀 상자는 도면 좌표(`getDiagramContentBounds`).
  - `focusOnTasks` — 지금 단계를 띠 안 자리의 가운데에 놓고, 확대로 풀 위 끝(레인 이름 줄)이 막대 띠에 걸치면 그 끝이 띠 바로 아래 오도록 옮긴다(`nudgeEdgesOutOfBands`). 끝 띠가 화면 밖이거나, 옮기면 지금 단계가 띠 밖 자리를 벗어나면 옮기지 않는다.
- `src/components/customBpmn/canvasOverlayFit.js` — `nudgeEdgesOutOfBands` 를 더함. 첫 고침(맞춤 세 곳에 띠만 넣음) 뒤 실제 화면 시험이 진행 중 할 일(1440 · 1024)에서 여전히 12곳이 가린 것을 찾아 더했다.
- 막대의 자리 · 모양 · 색과 `<style>` 은 그대로다(막대 색은 열린 PR #267).

## 시험

- 띄운 것: oqtfix 시험용 빌드(`VITE_TENANT_OVERRIDE=oqtfix` · `VITE_MODE=ProcessGPT` · `VITE_GS_MODE=false`, 커밋하지 않는 `vite.oqtfix.config.ts` 로 completion 프록시를 :8199 로) → `vite preview`(HMR 없음). 고치기 전 빌드(#271 머리 b7241a2b — 그림 보기는 origin/main 과 같음, :5343) · 고친 빌드(:5344), completion(기준 트리 main, `DEFAULT_TENANT_ID=oqtfix`, :8199 — 시험 동안만).
- Playwright `playwright/e2e/process-definition-editing/bpmn-viewer-zoombar-lane-overlap.spec.ts` — 시험관리자로 로그인해, 시험이 정의 「휴가 신청 (가나정밀)」(`ssf_leave_request`, 레인 셋)으로 **끝난 할 일**(인스턴스 끝남 → 그림 전체 맞춤)과 **진행 중 할 일**(인스턴스 진행 중 · 지금 단계 「팀장 검토」 → 그 단계에 맞춤)을 넣고, 1440 · 1280 · 1024 × 밝은 · 밤 테마로 `/todolist/<id>` 「프로세스」 탭을 연다. 정의 XML 의 lane · participant id 로 이름 글자 상자를 찾아 캔버스 위 도구 상자와의 겹침을 화면 좌표로 잰다(캔버스 안에 보이는 이름만). 끝나면 넣은 할 일 · 인스턴스 · 실행 속성을 지우고 0줄인지 확인한다.
  - 고치기 전(`E2E_EXPECT_BROKEN=1`): **1 passed**(가린 곳 기록) — **26곳**. 끝난 할 일은 세 폭 모두 「팀장」 · 「인사팀」 · 「휴가 신청 (가나정밀)」 ← 확대 막대, 진행 중 할 일도 「팀장」 · 「인사팀」 ← 확대 막대.
  - 첫 고침(띠만): **1 failed** — 끝난 할 일 0곳, 진행 중 할 일 1440 · 1024 에서 12곳(지금 단계에 맞춰 확대하면 풀 위 끝이 막대 띠에 걸침) → `nudgeEdgesOutOfBands` 를 더함.
  - 고친 뒤: **1 passed(49.5s)** — 세 폭 × 두 테마 × 두 할 일 모두 **0곳**.
  - 실행: `E2E_VIEWER=1 E2E_USER=<시험관리자> E2E_PASS_FILE=<계정 파일> BASE_URL=http://127.0.0.1:5344 npx playwright test playwright/e2e/process-definition-editing/bpmn-viewer-zoombar-lane-overlap.spec.ts`
- 단위 `src/components/customBpmn/canvasOverlayFit.test.js`: **11 passed** — #271 의 7개 + `nudgeEdgesOutOfBands` 4개(위 끝이 위 띠에 걸치면 띠 바로 아래로, 화면 밖 · 띠 밖이면 그대로, 맞춘 대상이 벗어나면 그대로, 아래 끝이 아래 띠에 걸치면 띠 바로 위로).
- 정리: 할 일을 넣을 때 트리거가 남기는 상태 이력(`todolist_status_history`)은 추가만 되는 감사 기록이라 앱 권한으로 지울 수 없어, 시험이 알린 할 일 id 의 줄만 로컬 DB 에서 지웠다(시험 실행 3번 · 6줄). oqtfix 할 일 수 4 · `[시험]` 인스턴스 0 으로 시험 전과 같다.
- 화면 사진(`openspec/specs/process-diagram-viewer-layout/e2e/results/bpmn-viewer-zoombar-lane-overlap/`, 직접 열어 봄 — 오른쪽 아래 상자에 잰 값):
  - `before-fix/todo-{1440,1280,1024}-{light,dark}-{done,running}.png` — 막대 밑에 깔린 풀 · 레인 이름
  - `after-fix/` 같은 이름 — 막대 아래에 놓인 이름, 진행 중 할 일은 지금 단계가 보이는 채로

## 확인할 것

- 가지는 feat/bpmn-toolbar-lane-overlap(#271) 위에 쌓았다(그 change 의 `canvasOverlayFit` 을 씀). **#271 다음에 병합**한다.
- 그림 보기를 쓰는 다른 화면(인스턴스 진행 · 실행 중 인스턴스 · 버전 관리 등)도 같은 규칙으로 맞춘다 — 같은 막대가 같은 자리를 가리던 것이라 뜻한 개선이다. 이 change 의 실제 화면 시험은 할 일 「프로세스」 탭으로 했다.
- 밤 테마에서 확대 막대가 밝은 회색인 것은 열린 PR #267 이 고친다. 고치기 전 사진에 보이는 밤 테마 비활성 폼 칸(밝은 칸)은 PR #270(dark-readonly-form-contrast)이 고친다 — 이 시험의 빌드에는 들어 있지 않다.
- 시험 테넌트 oqtfix 에 `palette_task_types` 테이블이 없다는 콘솔 오류가 난다(이 change 와 무관).
- 배포 변화 없음(프런트 정적 파일만).
- 검증 · 2026-12-19 12:32 · 단계 A+B · 고칠 것 1 · 물을 것 0 → 곧바로 구현하는 change — 계획 검토 없이: 고칠 것은 구현자가 고치고, 물을 것은 오케스트레이터가 사용자에게 (verify.md)
- 검증 · 2026-12-19 12:34 · 단계 A+B · 통과 (verify.md)
- 검증 · 2026-12-19 12:36 · 단계 A+B · 통과 (verify.md)

## 영상

- 데모(실제 앱 · 대역 없음): https://youtu.be/qT87bYb1dxU (1:27, 일부 공개, 가로 1920×1080). 같은 앱을 두 벌 띄워 비교했다 — 고치기 전 빌드 http://127.0.0.1:5343(#271 머리 — 그림 보기는 main과 같음) · 고친 빌드 http://127.0.0.1:5344(이 가지), 둘 다 oqtfix 시험용 `vite build` → `vite preview` · 로컬 Supabase. 시험관리자로 로그인했고, 녹화 스크립트가 시험 정의 `ssf_leave_request`(「휴가 신청 (가나정밀)」, 읽기만)에 완료된 할 일 「휴가 신청서 작성」(정하윤 연말 휴가)과 진행 중인 할 일 「팀장 검토」(윤가람 1월 휴가), 해당 인스턴스 둘을 넣었다가(이름은 지어낸 것) 녹화가 끝난 뒤 지웠다(spec의 seed · cleanup 그대로, 상태 이력은 해당 할 일 id의 행만 로컬 DB에서 지움 — 남은 할 일 · 인스턴스 · 이력 0). 장면: 고치기 전 빌드의 완료된 할 일 「프로세스」 탭에서 확대 막대가 「팀장」 · 「인사팀」 · 풀 이름을 가림(3곳) → 진행 중인 할 일은 현재 단계에 맞춘 화면에서 「팀장」 · 「인사팀」이 막대 아래에 가려짐(2곳) → 고친 빌드에서 같은 두 할 일 모두 0곳, 진행 중인 할 일은 「팀장 검토」가 캔버스 안에 보이는 상태 → 확대 막대의 과녁(맞춤) 단추를 눌러도 0곳 → 고친 빌드의 밤 테마에서도 0곳. 녹화 스크립트가 장면마다 spec의 `measure`와 같은 방법으로 겹침을 측정해(빨강 = 가려짐 · 초록 = 보임 · 노란 점선 = 확대 막대) 기대와 다르면 멈추도록 했다. 진행 중인 할 일이 막대에 가려지는 모습은 창 높이가 낮으면(16:9의 720 · 810) 재현되지 않아 1280×800 창으로 찍고 16:9 틀 가운데에 배치했다. 나레이션은 로컬 Qwen3-TTS(안치윤 복제).
- 구현 설명: https://youtu.be/6OPR3DGFpZU (2:18, 일부 공개). 문제(녹화 중 측정한 화면 · 고치기 전 26곳) → 원인(그림 보기의 맞춤 세 곳이 캔버스 전체를 기준으로 함 · `resetZoom`의 화면 좌표) → 수정한 흐름(`canvasOverlayInsets` → `overlayInsets` → `fitViewboxWithin`, 현재 단계 맞춤에는 `nudgeEdgesOutOfBands`) → 첫 수정이 부족했던 이유(진행 중인 할 일 12곳) → 결정 사항 · 선택하지 않은 안 → 실제 화면(시험 사진, 완료된 · 진행 중인 · 밤 테마) → 시험 결과(26 → 12 → 0곳, 단위 11) → 받아들인 예외(낮은 창 60% · 현재 단계가 벗어날 때 · 풀이 여럿일 때) → 검수할 때(#271 다음 병합). 나레이션은 로컬 Qwen3-TTS.
- 원본 폴더(올린 뒤 지움): `pgpt-pro/demo/product/bpmn-viewer-zoombar-lane-overlap-demo-ko/`(record.mjs · sections.json · cut.json · upload.json), `pgpt-pro/demo/explain/`(slug `bpmn-viewer-zoombar-lane-overlap-ko`).
- 장면 사진: `openspec/specs/process-diagram-viewer-layout/e2e/results/bpmn-viewer-zoombar-lane-overlap-demo-ko-frame-01~04.webp`(고치기 전 완료된 할 일 3곳 · 고치기 전 진행 중인 할 일 2곳 · 고친 빌드의 진행 중인 할 일 0곳 · 고친 빌드의 밤 테마 0곳).
- 녹화 중 확인한 사항(범위 밖):
  - 밤 테마에서 확대 막대가 밝은 회색이다 — 열려 있는 PR #267이 수정한다.
  - 밤 테마에서 완료된 할 일의 오른쪽 폼 칸(읽기 전용)이 밝게 표시되어 글자가 잘 보이지 않는다 — PR #270(dark-readonly-form-contrast)이 수정한다. 이 녹화에 사용한 빌드에는 포함되어 있지 않다.
  - 시험 정의의 분기 조건식 글자(`${ssf_leave_request_task2_form.review_result == 'Approve'}`)가 풀 왼쪽 바깥에 그대로 보인다(정의 데이터 그대로 — 이 change와 무관).
  - 데모에서 고치기 전 두 장면의 끝(그림을 멈춰 둔 1~3초)에 캡션 알약이 반쯤 사라진 채 남는다(녹화 편집의 자르기 지점 — 내용과 무관).
- 제작 파일 삭제 · 2026-12-19 13:09 · 지운 곳 38곳 · 약 84MB — `pgpt-pro/demo/product/bpmn-viewer-zoombar-lane-overlap-demo-ko/` 통째(녹화 rec/ · 편집 ed/ · frames/ · 나레이션 · out/ · record.mjs · sections.json · cut.json · upload.json), `pgpt-pro/demo/explain/` 의 `diagrams/bpmn-viewer-zoombar-lane-overlap-ko-*.html` 10 · `extra/bpmn-viewer-zoombar-lane-overlap-ko-*.png` 17 · `narration/bpmn-viewer-zoombar-lane-overlap-ko/` · `preview/bpmn-viewer-zoombar-lane-overlap-ko/` · `out/00-bpmn-viewer-zoombar-lane-overlap-ko.*` 4 · `out/segments/bpmn-viewer-zoombar-lane-overlap-ko/` · `scripts/bpmn-viewer-zoombar-lane-overlap-ko.json`, 업로드 기록 · 나레이션 다듬기 · 그림 생성 scratch 폴더와 확인용 /tmp 프레임. 두 링크 모두 oEmbed 200 · 일부 공개 · 구독자 알림 끔을 확인하고 링크를 push(cf380879)한 뒤 지웠다. git 이 추적하는 시험 사진 · 장면 사진은 남겼다.

## 영상 요청

- 영상 · 2026-12-19 12:39 · 만드는 중 · 에이전트가 녹화

## PR

- https://github.com/uengine-oss/process-gpt-vue3/pull/272 (2026-12-19 열림, 초안 아님, base main). 본문 머리에 「#271 다음 병합」 — 이 가지는 #271(feat/bpmn-toolbar-lane-overlap) 머리 b7241a2b 위에 쌓여 #271 이 병합되기 전까지 diff 에 #271 의 커밋도 보인다. 쌓은 뒤 #271 에 더해진 시험 커밋 72f9f44f 와 겹치는 파일은 없다. `canvasOverlayFit.js` 에는 export 함수 하나(`nudgeEdgesOutOfBands`)를 더했다고 적었다.

## 검수 요청

- 검수 요청 · 2026-12-19 13:09
