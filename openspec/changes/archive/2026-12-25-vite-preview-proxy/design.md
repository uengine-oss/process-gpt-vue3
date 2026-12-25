# 설계 — vite preview 에서 화면 주소 새로 고침이 500 이 되지 않게 (vite-preview-proxy)

구현 뒤에 실제 코드에 맞춰 쓴 설계다(갈래 A).

## 원인

- vite 의 프록시 키는 `^` 로 시작하지 않으면 **글자 머리 맞춤**(`url.startsWith(key)`)이다. uEngine 게이트웨이 규칙 13개가 `'/instance'` · `'/definition'` · `'/version'` 같은 글자 키라, 같은 글자로 시작하는 화면 주소까지 게이트웨이로 보냈다.

  | 화면 주소 | 잡던 키 | preview 새로 고침(Accept: text/html) | Accept: */* |
  |---|---|---|---|
  | `/instancelist/running` | `/instance` | 500 | 500 |
  | `/instance-viewer/<id>` | `/instance` | 500 | 500 |
  | `/instance-toplist` | `/instance` | 500 | 500 |
  | `/version-comparison` | `/version` | 500 | 500 |
  | `/definition-map` · `/definitions/<id>` · `/definitions-tree` | `/definition` | 200(우회) | 500 |

  고치기 전 빌드(origin/main 0bbd4340)를 `vite preview` 로 띄워 잰 값이다. 로컬에는 게이트웨이(:8088)가 없어 `ECONNREFUSED` → vite 가 빈 본문 500 을 돌려준다(게이트웨이가 있으면 Spring 의 Whitelabel 500).
- **개발 서버에서는 가려졌다.** `spaFallbackPlugin` 이 `configureServer` 로 `/definition-map` · `/instancelist` 를 프록시보다 먼저 `index.html` 로 돌렸고, `/definition` 규칙에는 `Accept: text/html` 이면 앱으로 돌리는 `bypass` 가 있었다.
- **preview 는 그 플러그인을 거치지 않는다.** `vite preview` 는 `preview.proxy` 를 따로 주지 않으면 `server.proxy` 를 그대로 물려받지만(`preview.proxy ?? server.proxy`), `configureServer` 훅은 부르지 않는다. 그래서 `/instancelist` 가 게이트웨이로 갔다. `/definition` 의 `bypass` 는 `text/html` 만 봐서, 녹화 · 시험 도구가 준비 확인으로 보내는 `Accept: */*` 요청에서는 `/definition-map` 도 500 이었다.

## 결정

- **게이트웨이 키를 「경로 조각 전체」로 바꾼다.** `'/instance'` → `'^/instance(?:[/?]|$)'`. 머리 그대로이거나 바로 뒤가 `/` · `?` 인 주소만 잡는다. vite 는 `^` 로 시작하는 키를 정규식으로 본다.
  - API 경로(`/instance/<id>/…` · `/definition?basePath=…` · `/versions/<id>.<type>` · `/download?path=…` 등)는 예전과 똑같이 게이트웨이로 간다. 대상 · `changeOrigin` · 순서도 그대로다.
  - 규칙은 `src/services/gatewayProxyRules.js` 로 뺐다(`buildGatewayProxies`). `vite.config.ts` 는 그 자리에서 펼쳐 넣는다 — `agentProxyRules.js` 와 같은 방식이다.
- **`preview.proxy` 를 따로 두지 않는다.** 두 서버가 한 표를 쓰게 해, 개발 서버에서 되는 것이 preview 에서도 된다.
- **`/definition` 의 `bypass` 는 그대로 둔다**(`htmlNavigationBypass`). 이제 화면 주소는 이 키에 걸리지 않으니 `bypass` 는 주소창으로 연 `/definition/…`(text/html)에만 쓰인다. 예전과 같은 동작이라 남겼다.
- **`spaFallbackPlugin` 은 건드리지 않는다.** 개발 서버 동작을 그대로 두기 위해서다. 이제 없어도 되는 플러그인이지만, 이 플러그인은 `Accept` 와 상관없이 GET 을 `index.html` 로 돌리므로 빼면 개발 서버의 동작이 조금 달라진다.
- **화면 주소가 프록시와 겹치지 않는지를 단위 시험이 지킨다.** `gatewayProxyRules.test.js` 가 라우터 파일의 `path:` 를 모두 읽어 견본 주소로 바꾸고, 실제 `vite.config.ts` 를 vite 로 읽어(`resolveConfig`) 프록시 키 전체와 맞춰 본다. 새 화면 주소나 새 프록시 키가 겹치면 그 목록과 함께 실패한다.

### 개발 서버에서 달라지는 것

API 경로의 라우팅은 같다. 화면 주소 가운데 예전에 개발 서버에서도 게이트웨이로 가던 것(`spaFallbackPlugin` 목록에 없던 `/instance-viewer/<id>` · `/instance-toplist` · `/version-comparison` · `/instance-classifier-demo`)은 이제 개발 서버에서도 앱이 받는다. 같은 원인의 같은 결함이라 함께 고쳐진다.

## 고르지 않은 안

| 안 | 고르지 않은 까닭 |
|---|---|
| `preview.proxy` 를 따로 만들어 preview 에만 정확한 키를 쓴다 | 같은 규칙이 두 벌이 된다. 개발 서버의 같은 결함(`/instance-viewer` · `/version-comparison`)이 남고, 한쪽만 고쳐지는 일이 생긴다 |
| `spaFallbackPlugin` 에 `configurePreviewServer` 를 더하고 화면 주소 목록을 늘린다 | 화면이 늘 때마다 목록에 손으로 더해야 한다. 빠뜨린 주소는 다시 500 이다 |
| 게이트웨이 규칙 전체에 `bypass`(GET + text/html → index.html)를 단다 | `Accept: */*` 요청은 여전히 500 이다. 주소창 · 링크로 여는 API(`/download?path=…`)가 파일 대신 앱을 받게 된다 |
| 모든 프록시 키(completion · deepagents 등)를 경로 조각 키로 바꾼다 | 화면 주소와 겹치는 것은 게이트웨이 규칙뿐이다. 다른 서비스의 알 수 없는 경로(`/complete…` 등)를 바꿀 위험만 생긴다. 겹침은 단위 시험이 지킨다 |

## 재사용한 것

- `src/services/agentProxyRules.js` 의 방식 — 프록시 규칙을 시험할 수 있는 모듈로 빼고 `vite.config.ts` 에서 펼쳐 넣는다.
- vite 자체의 맞춤 규칙(`doesProxyContextMatchUrl`) — 시험의 `proxyKeyMatches` 가 그대로 따른다.

## 여러 사용자 · 여러 대

개발 · 시험 · 녹화 도구에서만 쓰는 로컬 서버 설정이다. 운영은 nginx · Spring 게이트웨이가 라우팅하고, 운영 빌드 결과(`dist`)는 바뀌지 않는다(`vite build` 결과물에는 프록시 설정이 들어가지 않음). 배포 변화는 없다.

## 그림

```mermaid
flowchart LR
    B[브라우저 · 녹화 도구] -->|GET /instancelist/running| P{vite preview<br/>프록시 표<br/>= server.proxy}
    P -->|예전: '/instance' 글자 머리 맞춤| G[(uEngine 게이트웨이 :8088)]
    G -->|없음 · Whitelabel| E[500]
    P -->|고침: '^/instance(?:[/?]|$)' 에 안 맞음| S[정적 파일 → html fallback]
    S --> I[index.html · 앱이 화면을 그림]
    B -->|XHR GET /instance/1/variables| P
    P -->|맞음| G
```

```mermaid
classDiagram
    class gatewayProxyRules_js {
        +UENGINE_GATEWAY_PREFIXES : 13개
        +gatewayProxyKey(prefix) 경로 조각 키
        +buildGatewayProxies(target) 규칙 표
        +htmlNavigationBypass(req) /definition 주소창 우회
        +proxyKeyMatches(key, url) vite 6 맞춤 규칙
    }
    class agentProxyRules_js {
        +buildAgentProxies(gatewayTarget)
    }
    class vite_config_ts {
        server.proxy
        preview.proxy = server.proxy (기본값)
        spaFallbackPlugin (개발 서버만)
    }
    class gatewayProxyRules_test_js {
        라우터 화면 주소 × 키
        resolveConfig 로 읽은 전체 표 × 화면 주소
        API 경로 꼴 25개
    }
    vite_config_ts ..> gatewayProxyRules_js : 펼쳐 넣음
    vite_config_ts ..> agentProxyRules_js : 펼쳐 넣음(같은 방식)
    gatewayProxyRules_test_js ..> gatewayProxyRules_js
    gatewayProxyRules_test_js ..> vite_config_ts : resolveConfig
```

```mermaid
sequenceDiagram
    participant T as 단위 시험
    participant R as src/router/*.ts
    participant V as vite.config.ts (resolveConfig)
    T->>R: path: '…' 모으기 → 견본 화면 주소
    T->>V: server.proxy · preview.proxy 읽기
    T->>T: 화면 주소 × 프록시 키 맞춰 보기(vite 규칙 그대로)
    T-->>T: 겹치면 「프록시로 가는 화면 주소」 목록과 함께 실패
```

## Risks

- 게이트웨이 API 가운데 `/instance` 다음 글자가 `/` · `?` 가 아닌 경로(예: `/instanceFoo`)를 앱이 부르면 이제 게이트웨이로 가지 않는다. 앱 코드(`UEngineBackend.ts` · `PalModeBackend.ts`)에서 그런 경로는 찾지 못했고, 부르는 경로 꼴은 단위 시험 목록에 넣었다.
- 화면 주소를 라우터 폴더(`src/router` 의 .ts · .js 모두)의 `path:` 글자로 모으므로, 라우트를 다른 꼴(함수로 만든 경로 등)로 더하면 시험이 못 본다. 그때는 `BUILT_SCREEN_ADDRESSES` 에 더한다.
- `proxyKeyMatches` 는 vite 6 의 맞춤 규칙(`doesProxyContextMatchUrl`, vite 가 내보내지 않음)을 옮긴 것이다. vite 를 올릴 때 이 규칙이 바뀌었는지 함께 본다.
