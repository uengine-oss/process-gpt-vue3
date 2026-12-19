/**
 * uEngine 게이트웨이(BPM 엔진 · `VITE_UENGINE_GATEWAY_URL`, 기본 :8088)로 보내는 API 경로의 프록시 규칙.
 *
 * vite.config.ts 안에 prefix 문자열 키로 있던 것을 여기로 뺐다 — 화면 주소와 겹치는지를 단위 시험이 보게 하려고.
 *
 * vite 는 프록시 키를 글자 머리로 맞춘다(`url.startsWith(key)`). 그래서
 *   - `/instance` 가 화면 주소 `/instancelist/…` · `/instance-viewer/…` · `/instance-toplist` 까지,
 *   - `/definition` 이 `/definition-map` · `/definitions/…` · `/definitions-tree` 까지,
 *   - `/version` 이 `/version-comparison` 까지
 * 게이트웨이로 보냈다. 개발 서버에서는 spaFallbackPlugin(configureServer)이 `/definition-map` · `/instancelist` 를
 * 먼저 index.html 로 돌려 가려졌지만, `vite preview` 는 그 플러그인을 거치지 않고 `server.proxy` 를 그대로
 * 물려받아(`preview.proxy` 기본값) 화면 주소를 새로 고치면 게이트웨이로 가 500 이 났다.
 *
 * 그래서 키를 「경로 조각 전체」로 맞춘다: `^/instance(?:[/?]|$)` 는 `/instance` · `/instance/…` · `/instance?…` 만 잡고
 * `/instancelist` 는 잡지 않는다. vite 는 `^` 로 시작하는 키를 정규식으로 본다. API 경로는 예전과 같이 게이트웨이로 간다.
 */

/** 게이트웨이로 보내는 API 경로 머리(순서 그대로 — vite 는 먼저 맞는 키 하나만 쓴다). */
export const UENGINE_GATEWAY_PREFIXES = [
    '/definition',
    '/version',
    '/versions',
    '/instance',
    '/instances',
    '/work-item',
    '/worklist',
    '/dry-run',
    '/start-and-complete',
    '/validate',
    '/test',
    '/download',
    '/business-rules'
];

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** prefix 하나를 그 경로 조각 전체만 잡는 vite 프록시 키로 바꾼다. `/instance` → `^/instance(?:[/?]|$)` */
export function gatewayProxyKey(prefix) {
    return `^${escapeRegExp(prefix)}(?:[/?]|$)`;
}

/** vite 가 프록시 키를 요청 주소에 맞추는 방법 그대로(vite 6 `doesProxyContextMatchUrl`). 시험이 쓴다. */
export function proxyKeyMatches(key, url) {
    return (key[0] === '^' && new RegExp(key).test(url)) || url.startsWith(key);
}

/**
 * 브라우저가 주소창으로 연 `/definition/…`(Accept: text/html)은 게이트웨이로 보내지 않고 앱(index.html)이 받는다.
 * 예전 `/definition` 규칙에 있던 것을 그대로 둔다 — 이 change 는 API 경로의 동작을 바꾸지 않는다.
 * (XHR · fetch 는 Accept 가 application/json · *\/* 이라 그대로 게이트웨이로 간다.)
 */
export function htmlNavigationBypass(req) {
    const accept = req && req.headers && req.headers.accept ? String(req.headers.accept) : '';
    if (req && req.method === 'GET' && accept.includes('text/html')) return '/index.html';
    return undefined;
}

/** `server.proxy` 에 펼쳐 넣을 게이트웨이 규칙들. `preview.proxy` 는 따로 주지 않아 이것을 그대로 물려받는다. */
export function buildGatewayProxies(target) {
    const rules = {};
    for (const prefix of UENGINE_GATEWAY_PREFIXES) {
        rules[gatewayProxyKey(prefix)] = { target, changeOrigin: true };
    }
    rules[gatewayProxyKey('/definition')].bypass = htmlNavigationBypass;
    return rules;
}
