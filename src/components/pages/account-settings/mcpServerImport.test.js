/**
 * 「새 MCP 서버 추가」에 붙여 넣은 JSON 에서 서버를 모두 꺼내고, 이미 있는 이름은 덮어쓰지 않는가.
 * 예전에는 mcpServers 의 첫 서버만 저장하고 나머지를 알림 없이 버렸다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractMcpServers, planMcpImport, escapeHtml } from './mcpServerImport.js';

const A = { type: 'streamable-http', url: 'http://127.0.0.1:9/a/mcp' };
const B = { type: 'streamable-http', url: 'http://127.0.0.1:9/b/mcp', enabled: false };

test('mcpServers 안의 서버를 모두 꺼낸다(첫 서버만이 아니라)', () => {
    const { servers, invalid } = extractMcpServers({ mcpServers: { alpha: A, beta: B } });
    assert.deepEqual(servers.map((s) => s.key), ['alpha', 'beta']);
    assert.deepEqual(invalid, []);
});

test('enabled 가 없으면 켜진 것으로, 있으면 그대로 둔다', () => {
    const { servers } = extractMcpServers({ mcpServers: { alpha: A, beta: B } });
    assert.equal(servers[0].config.enabled, true);
    assert.equal(servers[1].config.enabled, false);
    assert.equal(servers[0].config.url, A.url);
});

test('한 겹 더 감싼 꼴은 안쪽 서버를 모두 꺼낸다', () => {
    const { servers } = extractMcpServers({ mcpServers: { wrapper: { mcpServers: { alpha: A, beta: B } } } });
    assert.deepEqual(servers.map((s) => s.key), ['alpha', 'beta']);
});

test('mcpServers 없이 서버 설정 하나만 붙여 넣으면 custom-server-<시각> 이름으로 하나', () => {
    const { servers } = extractMcpServers(A, { now: () => 1700000000000 });
    assert.equal(servers.length, 1);
    assert.equal(servers[0].key, 'custom-server-1700000000000');
    assert.equal(servers[0].config.url, A.url);
});

test('빈 mcpServers · 객체가 아닌 값은 서버가 없다', () => {
    assert.equal(extractMcpServers({ mcpServers: {} }).servers.length, 0);
    assert.equal(extractMcpServers(null).servers.length, 0);
    assert.equal(extractMcpServers([A]).servers.length, 0);
    assert.equal(extractMcpServers({ mcpServers: [A] }).servers.length, 0);
});

test('객체가 아닌 서버 설정은 받지 않고 이름을 알린다', () => {
    const { servers, invalid } = extractMcpServers({ mcpServers: { alpha: A, broken: 'http://x', also: null } });
    assert.deepEqual(servers.map((s) => s.key), ['alpha']);
    assert.deepEqual(invalid, ['broken', 'also']);
});

test('이미 있는 이름은 덮어쓰지 않고 건너뛴다', () => {
    const existing = { alpha: { url: 'http://old', enabled: true } };
    const { servers } = extractMcpServers({ mcpServers: { alpha: A, beta: B } });
    const plan = planMcpImport(existing, servers);
    assert.deepEqual(plan.added, ['beta']);
    assert.deepEqual(plan.skipped, ['alpha']);
    assert.equal(plan.merged.alpha.url, 'http://old');
    assert.equal(plan.merged.beta.url, B.url);
});

test('기존 서버는 모두 그대로 남는다(기본 서버 포함)', () => {
    const existing = { 'default-one': { url: 'http://d', is_default: true }, gamma: { url: 'http://g' } };
    const { servers } = extractMcpServers({ mcpServers: { alpha: A } });
    const plan = planMcpImport(existing, servers);
    assert.deepEqual(Object.keys(plan.merged), ['default-one', 'gamma', 'alpha']);
    assert.equal(plan.merged['default-one'].is_default, true);
});

test('감싼 꼴 안에서 이름이 겹치면 처음 것만 넣고 나머지는 건너뛴다', () => {
    const parsed = { mcpServers: { w1: { mcpServers: { alpha: A } }, w2: { mcpServers: { alpha: B } } } };
    const plan = planMcpImport({}, extractMcpServers(parsed).servers);
    assert.deepEqual(plan.added, ['alpha']);
    assert.deepEqual(plan.skipped, ['alpha']);
    assert.equal(plan.merged.alpha.url, A.url);
});

test('기존 목록이 비었거나 없어도 된다', () => {
    const { servers } = extractMcpServers({ mcpServers: { alpha: A, beta: B } });
    assert.deepEqual(planMcpImport(undefined, servers).added, ['alpha', 'beta']);
    assert.deepEqual(planMcpImport(null, []).added, []);
});

test('알림에 넣는 서버 이름은 마크업으로 해석되지 않는다', () => {
    assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
    assert.equal(escapeHtml(`a & "b" 'c'`), 'a &amp; &quot;b&quot; &#39;c&#39;');
    assert.equal(escapeHtml(undefined), '');
});
