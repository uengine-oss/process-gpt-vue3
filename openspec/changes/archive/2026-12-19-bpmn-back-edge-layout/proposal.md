# 대화로 만든 프로세스의 되돌아가는 연결선 · 끝 이벤트 배치 고침

## 요청

> (채팅 2026-12-17 · 영상 녹화 중 발견 — vue3/keep-gateway-conditions-on-save 영상 에이전트 보고) 대화로 만든 프로세스 정의에서 되돌아가는 연결선(반려 → 앞 단계)의 그림 좌표가 (0,0)-(0,0) 으로 생성돼 BPMN 편집기에 선이 그려지지 않는다. 끝 이벤트가 앞 연결선 위에 겹쳐 놓이기도 한다(BPMNXmlGenerator 배치). 12-13 시험 원본(테넌트 oqt) 정의에도 같은 좌표가 있다. 사용자: change 로 만들어 고칠 것.

- 받은 때: 2026-12-17 19:31 · 받은 곳: 채팅
- 요청자 역할: PO(proposal 승인 없이 곧바로 구현)
- 유형: 결함 수정

## 해석한 의도
대화로 만든 프로세스 정의를 편집기로 열면 되돌아가는 연결선(반려 → 앞 단계)이 보이고, 끝 이벤트가 다른 선과 겹치지 않아야 한다.

## Why
되돌아가는 선이 (0,0) 좌표로 생성돼 편집기에 안 그려지면 사람이 흐름을 오해하고, 그대로 저장하면 정의가 망가진다. 고객이 보는 화면이다.

## What Changes
- BPMNXmlGenerator 의 연결선 · 끝 이벤트 배치에서 되돌아가는 선의 경로(waypoint)를 실제 요소 위치로 계산한다.
- 이미 (0,0) 좌표로 저장된 정의를 열 때도 선을 그릴 수 있게 보정한다(저장된 데이터는 사용자가 저장할 때 고침).
- (구현 뒤 보탬) 끝 이벤트가 겹치는 원인은 배치의 계층 할당이었다 — `graph-algorithm.js` 의 `assignLayers` 를 위상 순서(가장 긴 경로)로, 되돌아가는 선을 찾는 `markFeedbackEdges` 를 시작 이벤트부터 훑도록 고친다.

## Impact
- 새 capability `process-diagram-layout`(대화로 만든 정의의 그림 배치 · 열 때 보정) — 요구 3개 추가.
- 코드: `src/components/BPMNXmlGenerator.vue` · `src/components/autoLayout/graph-algorithm.js` · 새 `src/utils/bpmnEdgeRoute.js` · 열 때 보정 `src/components/BpmnUengine.vue` · `src/components/BpmnUengineViewer.vue` · `src/components/ui/ProcessFeedbackCompare.vue`.
- 프런트 정적 파일만 — 서버 · DB · 배포 변화 없음.

## 범위 밖
이 결함과 무관한 화면 · 기능 변경.

## 확인할 것 · 위임 판단
- 결함 재현(고치기 전 코드)을 먼저 실제 화면 · 시험으로 남긴다.
- 회귀 시험과 스펙 시나리오에 넣는다(작은 결함도 스펙 + 회귀).
