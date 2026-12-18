import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    UENGINE_GATEWAY_PREFIXES,
    buildGatewayProxies,
    gatewayProxyKey,
    htmlNavigationBypass,
    proxyKeyMatches
} from './gatewayProxyRules.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TARGET = 'http://127.0.0.1:8088';

/**
 * 라우터 파일의 `path: '…'` 를 모아 실제로 열 수 있는 화면 주소 꼴로 바꾼다(:id → 견본 값).
 * src/router 의 .ts · .js 를 모두 읽는다 — 라우트 파일이 늘어도 시험을 고치지 않아도 된다.
 * 경로를 함수로 만드는 라우트는 글자로 보이지 않으니 BUILT_SCREEN_ADDRESSES 에 더한다.
 */
function screenAddresses() {
    const dir = join(ROOT, 'src', 'router');
    const files = readdirSync(dir)
        .filter((f) => /\.(ts|js)$/.test(f) && !f.includes('.test.'))
        .map((f) => join(dir, f));
    const out = new Set();
    for (const f of files) {
        for (const m of readFileSync(f, 'utf8').matchAll(/path:\s*['"]([^'"]+)['"]/g)) {
            let p = m[1];
            if (p === '/' || p.startsWith('/:pathMatch')) continue;
            if (!p.startsWith('/')) p = '/' + p; // 자식 라우트(상대 경로)도 가장 나쁜 경우로 본다
            p = p
                .replace(/:pathMatch\(\.\*\)\*/g, 'a/b')
                .replace(/:pathMatch\(\.\+\)/g, 'a')
                .replace(/:[A-Za-z]+(\([^)]*\))?[*+?]?/g, 'sample1');
            out.add(p);
        }
    }
    return [...out];
}

// 앱이 코드에서 만들어 여는 화면 주소(라우터의 :id 를 실제 값 꼴로) — 새로 고침 대상
const BUILT_SCREEN_ADDRESSES = [
    '/definition-map',
    '/definition-map/sub/purchase_request',
    '/definitions/purchase_request',
    '/definitions/chat?id=1',
    '/definitions-tree',
    '/instancelist/running',
    '/instancelist/purchase_request_DOT_abc',
    '/instance-viewer/abc',
    '/instance-toplist',
    '/instance-classifier-demo',
    '/version-comparison?id=a'
];

// UEngineBackend · PalModeBackend 가 실제로 부르는 게이트웨이 API 경로 꼴 — 예전처럼 게이트웨이로 가야 한다
const GATEWAY_API_PATHS = [
    '/definition',
    '/definition?basePath=a/b',
    '/definition/raw/definitions/a.bpmn',
    '/definition/map',
    '/definition/element-comments?defId=a',
    '/definition/system/erp',
    '/version',
    '/version/1.0/production',
    '/version/1.0/definition/?basePath=a',
    '/versions/a.bpmn',
    '/instance',
    '/instance/1/variables',
    '/instance/1/role-mapping/manager',
    '/instances/search/findAll?page=0&size=20',
    '/work-item/1/complete',
    '/work-item?corrKey=1',
    '/worklist',
    '/worklist/search/findToDo',
    '/dry-run',
    '/dry-run/a',
    '/start-and-complete',
    '/validate',
    '/test/a/record',
    '/download?path=a.txt',
    '/business-rules/r1/execute'
];

test('화면 주소는 게이트웨이 프록시 키에 걸리지 않는다', () => {
    const keys = Object.keys(buildGatewayProxies(TARGET));
    const screens = [...screenAddresses(), ...BUILT_SCREEN_ADDRESSES];
    assert.ok(screens.length > 50, `라우터에서 화면 주소를 거의 못 읽었다(${screens.length})`);
    const caught = screens.flatMap((url) => keys.filter((k) => proxyKeyMatches(k, url)).map((k) => `${url} ← ${k}`));
    assert.deepEqual(caught, [], '게이트웨이로 가는 화면 주소');
});

test('게이트웨이 API 경로는 예전처럼 게이트웨이로 간다', () => {
    const rules = buildGatewayProxies(TARGET);
    const keys = Object.keys(rules);
    for (const url of GATEWAY_API_PATHS) {
        const hit = keys.find((k) => proxyKeyMatches(k, url));
        assert.ok(hit, `${url} 가 게이트웨이로 가지 않는다`);
        assert.equal(rules[hit].target, TARGET);
    }
});

test('예전 prefix 문자열 키는 화면 주소를 잡았다(고치기 전 동작 기록)', () => {
    // 예전 키(`'/instance'` 같은 글자 머리 맞춤)로 돌리면 이 화면 주소들이 게이트웨이로 갔다 — preview 새로 고침 500 의 원인.
    const old = (url) => UENGINE_GATEWAY_PREFIXES.find((p) => proxyKeyMatches(p, url));
    assert.equal(old('/instancelist/running'), '/instance');
    assert.equal(old('/definition-map'), '/definition');
    assert.equal(old('/version-comparison'), '/version');
    assert.equal(old('/instance-viewer/abc'), '/instance');
});

test('게이트웨이 규칙은 예전과 같은 prefix 13개 · 같은 순서 · 같은 대상이다', () => {
    const rules = buildGatewayProxies(TARGET);
    assert.deepEqual(Object.keys(rules), UENGINE_GATEWAY_PREFIXES.map(gatewayProxyKey));
    assert.equal(UENGINE_GATEWAY_PREFIXES.length, 13);
    for (const rule of Object.values(rules)) {
        assert.equal(rule.target, TARGET);
        assert.equal(rule.changeOrigin, true);
    }
});

test('경로 조각 키는 /instance · /instance/… · /instance?… 만 잡는다', () => {
    const key = gatewayProxyKey('/instance');
    assert.equal(key, '^/instance(?:[/?]|$)');
    assert.ok(proxyKeyMatches(key, '/instance'));
    assert.ok(proxyKeyMatches(key, '/instance/1'));
    assert.ok(proxyKeyMatches(key, '/instance?x=1'));
    assert.ok(!proxyKeyMatches(key, '/instancelist'));
    assert.ok(!proxyKeyMatches(key, '/instances')); // /instances 는 자기 키가 따로 있다
    assert.ok(!proxyKeyMatches(key, '/instance-viewer/1'));
});

test('vite.config.ts 의 프록시 전체(preview 가 물려받는 것)가 화면 주소를 잡지 않는다', async () => {
    // 실제 설정 파일을 vite 로 읽는다 — 게이트웨이 규칙 말고 다른 프록시 키가 새 화면 주소와 겹쳐도 여기서 걸린다.
    const { resolveConfig } = await import('vite');
    const cfg = await resolveConfig(
        { configFile: join(ROOT, 'vite.config.ts'), logLevel: 'silent' },
        'serve',
        'production',
        'production',
        true
    );
    assert.equal(cfg.preview.proxy, cfg.server.proxy, 'preview 가 server.proxy 를 물려받지 않는다 — 이 시험의 전제가 바뀜');
    const keys = Object.keys(cfg.server.proxy);
    assert.ok(keys.length > 30, `프록시 키가 너무 적다(${keys.length})`);
    const screens = [...screenAddresses(), ...BUILT_SCREEN_ADDRESSES];
    const caught = screens.flatMap((url) => keys.filter((k) => proxyKeyMatches(k, url)).map((k) => `${url} ← ${k}`));
    assert.deepEqual(caught, [], '프록시로 가는 화면 주소');
    for (const url of GATEWAY_API_PATHS) {
        const hit = keys.find((k) => proxyKeyMatches(k, url));
        assert.ok(hit && UENGINE_GATEWAY_PREFIXES.map(gatewayProxyKey).includes(hit), `${url} 가 게이트웨이 규칙으로 가지 않는다(${hit})`);
    }
});

test('/definition 은 주소창 열기(text/html)만 앱으로 돌리고 API 호출은 게이트웨이로 보낸다(예전 그대로)', () => {
    const rule = buildGatewayProxies(TARGET)[gatewayProxyKey('/definition')];
    assert.equal(rule.bypass, htmlNavigationBypass);
    assert.equal(htmlNavigationBypass({ method: 'GET', headers: { accept: 'text/html,application/xhtml+xml' } }), '/index.html');
    assert.equal(htmlNavigationBypass({ method: 'GET', headers: { accept: 'application/json, text/plain, */*' } }), undefined);
    assert.equal(htmlNavigationBypass({ method: 'PUT', headers: { accept: 'text/html' } }), undefined);
    assert.equal(htmlNavigationBypass({ method: 'GET', headers: {} }), undefined);
});
