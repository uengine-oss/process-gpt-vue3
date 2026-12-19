# vite preview 에서 화면 주소 새로 고침이 500 이 되지 않게

## 요청

> (채팅 2026-12-18 · 영상 에이전트 보고) vue3 를 vite preview 로 띄우면 /definition · /instance 프록시가 화면 주소(/definition-map · /instancelist)까지 잡아 새로 고침이 500 이다. 개발 서버는 정상, 시험 · 녹화에만 영향. 사용자: 고칠 것.

- 받은 때: 2026-12-18 23:37 · 받은 곳: 채팅
- 요청자 역할: PO(proposal 승인 없이 곧바로 구현)
- 유형: 결함 수정

## 해석한 의도
vite preview 로 띄운 앱에서 /definition-map · /instancelist 같은 화면 주소를 새로 고쳐도 화면이 열려야 한다.

## Why
시험 · 녹화가 preview 빌드를 쓰는데 새로 고침마다 500 이라 매번 우회 설정이 필요하다.

## What Changes
- preview 프록시 규칙을 API 경로에만 걸리게 고친다(개발 서버 동작은 그대로).
  - (구현 뒤 덧붙임) API 경로의 라우팅은 개발 서버 · preview 모두 그대로다. 같은 원인으로 개발 서버에서도 게이트웨이로 가던 화면 주소(`/instance-viewer` · `/instance-toplist` · `/version-comparison`)는 개발 서버에서도 함께 고쳐진다(design.md 「개발 서버에서 달라지는 것」).

## 범위 밖
이 문제와 무관한 화면 · 기능 변경.

## 확인할 것 · 위임 판단
- 고치기 전 상태를 실제 화면 · CI 로 먼저 재현해 남긴다.
- 회귀 시험 · 스펙 시나리오에 넣는다.
