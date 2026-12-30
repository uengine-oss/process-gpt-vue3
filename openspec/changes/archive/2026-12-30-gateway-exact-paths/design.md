# 설계 — 게이트웨이 경로 규칙을 정확한 주소로 맞추기 (gateway-exact-paths)

구현 뒤에 실제 코드에 맞춰 쓴 설계다(갈래 A).

## 예외 주소와 부르는 곳

| 주소 | 규칙 | 부르는 곳 | 예외로 두는 까닭 |
|---|---|---|---|
| `/completion/complete` | 예외 | 화면(실행 · 제출), 외부 고객 폼, 에이전트의 프로세스 실행 도구 | 외부 고객 폼은 로그인하지 않는 화면이다 |
| `/completion/vision-complete` | 예외 | 화면(이미지가 있는 답) | `complete` 와 같은 함수가 고르는 짝 주소 |
| `/completion/set-tenant` | 예외 | 화면(로그인 · 테넌트 바꾸기) | 토큰의 테넌트가 아직 접속한 테넌트와 다를 때 부른다 |
| `/completion/invite-user` · `create-user` · `update-user` · `set-initial-info` | 예외(그대로) | 화면(사용자 관리 · 첫 설정) | 이번에는 비교 방식만 바꾸고 목록은 그대로 둔다 |
| `/completion` 아래 나머지 | 확인 | 화면(쿠키), 휴대폰(헤더) | 기본값 |
| `/memento` · `/agent` · `/mcp` · `/robo` | 확인 | 화면(쿠키), 휴대폰(헤더) | 기본값, 예외 없음 |

Process GPT Lite · bpmn-extractor · deepagents · cli-agent 는 엔진의 서비스 주소를 바로 부르며 게이트웨이를 거치지 않는다. 예외 주소에 끝 빗금이나 하위 경로를 붙여 부르는 곳은 찾은 저장소에 없고, 엔진에도 그런 등록이 없다.

## 결정

- **D1. 예외는 디코드하지 않은 경로를 글자 그대로 비교한다.** 라우트의 경로 재작성도 디코드하지 않은 경로를 쓰므로, 판단하는 글자와 넘기는 글자가 같다.
- **D2. 서비스 이름은 라우트와 같은 방식으로 읽는다.** 라우트의 Path 조건이 쓰는 `PathContainer` 로 첫 조각을 읽는다. 정규식은 쓰지 않는다.
- **D3. 기본은 확인이다.** 새 주소는 목록에 더하지 않으면 로그인 확인을 받는다. 서비스 이름만 있는 주소(`/completion` · `/memento` 등)도 같다. 그렇게 부르는 곳은 없다.
- **D4. 규칙을 `LoginPathRules` 로 뺀다.** 서버를 띄우지 않고 표로 시험한다.

- **D5. 앞단 프록시용 머리글은 설정한 설치에서만 넘긴다.** `x-playground-*` 와 `x-sso-proxy-key` 를 모든 라우트에서 지우고, `GATEWAY_FORWARD_FRONT_PROXY_HEADERS=true` 인 설치에서만 넘긴다. 켠 설치에서는 앞단 프록시가 밖에서 온 같은 이름의 머리글을 지우고 자기 값을 붙여야 한다. 이 설정은 머리글을 넘길지만 정하고 로그인 확인 규칙은 바꾸지 않는다. 이미 머리글을 고치는 `ForwardHostHeaderFilter` 에서 한다.

## 고르지 않은 안

| 안 | 고르지 않은 까닭 |
|---|---|
| 정규식 끝에 `$` 를 붙인다 | 목록을 읽기 어렵고, 디코드한 경로를 견주면 넘기는 글자와 달라질 수 있다 |
| 예외 주소를 라우트(`application.yml`)로 나눈다 | 프로필 두 벌에 같은 라우트가 일곱씩 늘고, 순서를 잘못 두면 규칙이 달라진다 |
| 라우트마다 `RemoveRequestHeader` 를 둔다 | 이름 머리(`x-playground-`)로 지울 수 없고, 새 라우트에서 빠뜨릴 수 있다 |
| 경로를 정규화한 뒤 비교한다 | 정규화한 글자와 넘기는 글자가 달라진다. 정상 호출은 모두 목록 그대로라 필요 없다 |

## 기존 설계와의 관계

- **넓힘** · `openspec/changes/archive/2026-12-25-vite-preview-proxy/design.md` — 경로 조각 전체를 보는 생각을 이어 쓰고, 예외는 하위 주소까지 받지 않고 정확한 주소로 좁혔다. 주소별 시험으로 고정하는 방식도 같다.
- **이어 씀** · `docs/security/vuln-scan-report-2026-10.md` 2.1 — 토큰 검증(`JwtVerifier`)은 그대로다.

## 재사용한 것

- `JwtVerifier` 와 `ForwardHostHeaderFilter` 의 토큰 · 테넌트 확인, 오류 응답
- Spring 의 `PathContainer`

## 여러 사용자 · 여러 대

상태가 없는 고정 목록이라 게이트웨이를 여러 대 띄워도 같다. DB 변화는 없다. 새 설정은 `GATEWAY_FORWARD_FRONT_PROXY_HEADERS`(기본 false) 하나이고, 기본값이면 배포 구성을 고칠 필요 없이 게이트웨이 이미지만 새로 배포한다.

## 그림

```mermaid
flowchart LR
    B[화면 · 휴대폰 · 외부 폼 · 에이전트] --> F[ForwardHostHeaderFilter]
    F --> R{LoginPathRules<br/>새로}
    R -->|예외 주소 일곱| T[라우트 · 경로 재작성]
    R -->|다른 서비스 · 화면| T
    R -->|확인할 주소| J[JwtVerifier]
    J -->|맞는 토큰| T
    J -->|없음 · 틀림| E[401]
    T --> S[엔진 · 다른 서비스]
```

#### 그림 설명

**무엇을 보나**: 요청 하나가 로그인 확인을 거치는지 정하는 자리다. 가운데 마름모를 먼저 본다.

| 이름 | 무엇인가 | 상태 | 실제 이름 |
|---|---|---|---|
| 화면 · 휴대폰 · 외부 폼 · 에이전트 | 게이트웨이를 부르는 쪽 | 기존 | `src/`, `mobile/`, `src/components/ui/ExternalForms.vue`, process-gpt-mcp 의 `execute_process` |
| ForwardHostHeaderFilter | 모든 요청이 거치는 필터 | 기존에 더함 | `gateway/src/main/java/shop/ForwardHostHeaderFilter.java` |
| LoginPathRules | 주소가 확인을 받는지 정하는 규칙 | 새로 | `gateway/src/main/java/shop/LoginPathRules.java` |
| JwtVerifier | 토큰 서명 · 만료 확인 | 기존 | `gateway/src/main/java/shop/JwtVerifier.java` |
| 라우트 · 경로 재작성 | 서비스 이름을 떼고 보낼 곳을 고름 | 기존 | `gateway/src/main/resources/application.yml` |
| 401 | 로그인 정보 없음 · 틀림 응답 | 기존 | `buildErrorResponse` |
| 엔진 · 다른 서비스 | 요청을 받는 서비스 | 기존 | completion, memento, 기본 에이전트 등 |

**흐름과 관계**: 필터가 앞단 프록시용 머리글을 지우고(설정한 설치는 그대로), 디코드하지 않은 경로를 규칙에 묻는다. 예외 주소와 다른 서비스 주소는 바로 라우트로 간다. 나머지는 토큰의 서명 · 만료와 테넌트를 확인한 뒤 라우트로 가고, 토큰이 없거나 틀리면 401 로 끝난다.

**왜 이렇게**: 확인을 기본으로 두고 예외만 적는다(D1 · D3).

```mermaid
classDiagram
    class ForwardHostHeaderFilter {
        기존에 더함
        +filter(exchange, chain)
        -isFrontProxyHeader(name)
    }
    class LoginPathRules {
        새로
        OPEN_PATHS
        CHECKED_SERVICES
        +requiresLogin(rawPath)
    }
    class JwtVerifier {
        기존
        +verify(token)
    }
    ForwardHostHeaderFilter ..> LoginPathRules : 확인할 주소인지
    ForwardHostHeaderFilter --> JwtVerifier : 토큰 확인
```

#### 그림 설명

**무엇을 보나**: 게이트웨이의 세 클래스가 누구를 부르는지다. 새로 생긴 것은 `LoginPathRules` 하나다.

| 이름 | 무엇인가 | 상태 | 실제 이름 |
|---|---|---|---|
| ForwardHostHeaderFilter | 요청마다 머리글을 고치고 확인을 맡기는 필터. `filter` 가 들머리이고 `isFrontProxyHeader` 가 지울 머리글을 고른다 | 기존에 더함 | `gateway/src/main/java/shop/ForwardHostHeaderFilter.java` |
| LoginPathRules | 예외 주소(`OPEN_PATHS`)와 확인할 서비스(`CHECKED_SERVICES`)의 목록, 그 둘로 답하는 `requiresLogin` | 새로 | `gateway/src/main/java/shop/LoginPathRules.java` |
| JwtVerifier | 토큰의 서명 · 만료를 확인하는 `verify` | 기존 | `gateway/src/main/java/shop/JwtVerifier.java` |

**흐름과 관계**: 필터가 먼저 `LoginPathRules` 에 확인할 주소인지 묻고, 그렇다면 `JwtVerifier` 로 토큰을 확인한다. 두 클래스는 서로를 모른다.

**왜 이렇게**: 규칙을 서버 없이 시험하려고 뺐다(D4).

## Risks

- 찾은 저장소 밖에서 목록에 없는 주소를 토큰 없이 부르는 곳이 있으면 401 을 받는다. 필요하면 `OPEN_PATHS` 에 정확한 주소를 더한다.
- 앞단 프록시용 머리글에 기대는 설치는 이 판으로 올릴 때 `GATEWAY_FORWARD_FRONT_PROXY_HEADERS=true` 를 함께 넣어야 한다.
- 배포 뒤에는 게이트웨이의 401(`TOKEN_MISSING`)이 전보다 느는지 본다.
- 되돌리려면 게이트웨이 이미지를 앞 판으로 바꾼다.
- 배포 빌드는 시험을 건너뛰므로(`-DskipTests`) 규칙을 고칠 때 `mvn -f gateway/pom.xml test` 를 직접 돌려야 한다.
