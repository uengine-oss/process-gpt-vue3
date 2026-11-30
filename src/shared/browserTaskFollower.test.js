/**
 * 브라우저 작업 카드가 Lite 에 묻는 일(browserTaskFollower) — 가짜 fetch 와 시계로 시험한다.
 *
 * 실행: node --test src/shared/browserTaskFollower.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { authFetch, createBrowserTaskFollower, FIND_GRACE_MS } from './browserTaskFollower.js';
import { SINCE_WINDOW_MS, STALE_RUNNING_MS } from './browserTask.js';

const S = '2026-11-29T01:00:00.000Z';
const at = (ms) => new Date(Date.parse(S) + ms).toISOString();
const LIST = '/lite/api/agent-browser/tasks?conversation=room-1';

function res(status, body, type = 'application/json') {
    return {
        status,
        ok: status >= 200 && status < 300,
        headers: { get: (k) => (k.toLowerCase() === 'content-type' ? type : null) },
        json: async () => body,
        blob: async () => new Blob([String(body ?? 'frame')], { type })
    };
}
const frame = () => res(200, 'jpeg-bytes', 'image/jpeg');
const task = (id, startMs, extra = {}) => ({
    id,
    state: 'running',
    title: id,
    steps: [],
    startedAt: at(startMs),
    endedAt: null,
    readOnly: true,
    ...extra
});

/** 주소별 응답을 정하는 가짜 fetch. 부른 기록(calls)을 남긴다. */
function fakeFetch(route) {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
        calls.push({ url, auth: init.headers && init.headers.Authorization, method: init.method || 'GET', signal: init.signal });
        return route(url, init, calls);
    };
    return { fetchImpl, calls };
}

function follower(extra) {
    let clock = Date.parse(S) + 5000;
    const f = createBrowserTaskFollower({
        conversationId: 'room-1',
        since: S,
        getToken: async () => 'tok',
        now: () => clock,
        ...extra
    });
    return { f, setClock: (ms) => (clock = Date.parse(S) + ms) };
}

test('BTF-1 tool_end 전에는 매번 다시 고른다 — 잘못 붙었어도 다음 차례에 바로잡힌다', async () => {
    let round = 0;
    const failedFast = task('failed-1', 2000, { state: 'failed', endedAt: at(3000) });
    const { fetchImpl, calls } = fakeFetch((url) => {
        if (url === LIST) {
            round += 1;
            return res(200, { tasks: round === 1 ? [failedFast] : [task('real-1', 8000), failedFast] });
        }
        if (url.endsWith('/frame')) return frame();
        return res(404, {});
    });
    const { f } = follower({ fetchImpl });
    assert.equal(await f.tick(), true);
    assert.equal(f.state.boundId, 'failed-1');
    assert.equal(await f.tick(), true);
    assert.equal(f.state.boundId, 'real-1', '안 끝난 작업이 나타나면 그쪽으로 옮겨 붙는다');
    assert.equal(f.state.raw.id, 'real-1');
    assert.ok(calls.some((c) => c.url.endsWith('/real-1/frame')));
    // 고르는 동안에는 단건 GET 을 하지 않는다 — 목록이 같은 모양을 준다
    assert.equal(calls.filter((c) => /\/tasks\/[^/?]+$/.test(c.url)).length, 0);
    assert.equal(f.shouldContinue(), true);
});

test('BTF-2 tool_end 가 붙은 작업을 알려 주면 그대로 잇고, 다른 작업이면 그 작업으로 옮긴다', async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
        if (url === LIST) return res(200, { tasks: [task('real-1', 2000)] });
        if (url.endsWith('/frame')) return res(204, null);
        if (url.endsWith('/tasks/real-1')) return res(200, task('real-1', 2000, { steps: ['열기'] }));
        if (url.endsWith('/tasks/other-1')) return res(200, task('other-1', 2000));
        return res(404, {});
    });
    const { f } = follower({ fetchImpl });
    await f.tick();
    const before = f.state.raw;
    f.setTaskId('real-1');
    assert.equal(f.state.raw, before, '같은 작업이면 지운 뒤 다시 그리지 않는다');
    await f.tick();
    assert.ok(calls.at(-2).url.endsWith('/tasks/real-1'), '이제 단건 GET 으로 묻는다');
    assert.deepEqual(f.state.raw.steps, ['열기']);
    f.setTaskId('other-1');
    assert.equal(f.state.raw, null);
    assert.equal(f.state.boundId, '');
    await f.tick();
    assert.equal(f.state.raw.id, 'other-1');
});

test('BTF-3 작업이 바뀌면 하던 요청을 끊고, 그 요청의 늦은 답은 새 작업에 쓰지 않는다', async () => {
    let releaseA;
    const { fetchImpl, calls } = fakeFetch((url) => {
        if (url.endsWith('/tasks/A')) return new Promise((r) => (releaseA = () => r(res(200, task('A', 1000)))));
        if (url.endsWith('/tasks/B')) return res(200, task('B', 1000));
        if (url.endsWith('/frame')) return res(204, null);
        return res(404, {});
    });
    const { f } = follower({ fetchImpl, taskId: 'A' });
    const first = f.tick();
    await new Promise((r) => setTimeout(r, 0));
    const aSignal = calls[0].signal;
    f.setTaskId('B');
    assert.equal(aSignal.aborted, true, '하던 요청을 끊는다');
    // 끊긴 요청이 아직 돌고 있어도 새 작업은 바로 물을 수 있다
    const second = f.tick();
    releaseA();
    assert.equal(await first, false, '늦게 온 A 의 답은 버린다');
    assert.equal(await second, true);
    assert.equal(f.state.raw.id, 'B');
    assert.equal(f.currentId(), 'B');
});

test('BTF-4 401 이면 세션을 한 번 새로 받아 다시 묻는다 — 그래도 401 이면 그때 보여 줄 수 없다', async () => {
    let refreshed = 0;
    const route = (url, init) => {
        if (init.headers.Authorization !== 'Bearer fresh') return res(401, { error: 'expired' });
        if (url === LIST) return res(200, { tasks: [task('real-1', 2000)] });
        return frame();
    };
    const ok = follower({
        fetchImpl: fakeFetch(route).fetchImpl,
        getToken: async () => 'stale',
        refreshToken: async () => (refreshed++, 'fresh')
    });
    assert.equal(await ok.f.tick(), true);
    assert.equal(ok.f.state.unavailable, false);
    assert.equal(ok.f.state.boundId, 'real-1');
    assert.ok(refreshed >= 1);

    let tries = 0;
    const still = follower({
        fetchImpl: fakeFetch(() => res(401, {})).fetchImpl,
        getToken: async () => 'stale',
        refreshToken: async () => (tries++, 'also-stale')
    });
    await still.f.tick();
    assert.equal(tries, 1, '새로 받는 것은 한 번');
    assert.equal(still.f.state.unavailable, true);
    assert.equal(still.f.shouldContinue(), false);

    // authFetch 그 자체 — 토큰이 없으면 묻지 않는다, 새 토큰을 못 받으면 처음 답을 돌려준다
    assert.equal(await authFetch('/x', { fetchImpl: () => assert.fail(), getToken: async () => '' }), null);
    const plain = await authFetch('/x', { fetchImpl: async () => res(401, {}), getToken: async () => 't', refreshToken: async () => '' });
    assert.equal(plain.status, 401);
});

test('BTF-5 부르고 window + 여유 안에 하나도 못 찾으면 목록 묻기를 그만둔다', async () => {
    const { fetchImpl, calls } = fakeFetch(() => res(200, { tasks: [] }));
    const { f, setClock } = follower({ fetchImpl });
    await f.tick();
    assert.equal(f.shouldContinue(), true, '아직은 기다린다');
    setClock(SINCE_WINDOW_MS + FIND_GRACE_MS + 1);
    assert.equal(f.shouldContinue(), false);
    const n = calls.length;
    await f.tick();
    assert.equal(calls.length, n, '더 묻지 않는다');
    assert.equal(f.state.unavailable, true);
});

test('BTF-6 고르는 시간(5분)이 지나면 붙은 작업만 따라가고, 채팅방을 모르면 tool_end 를 기다린다', async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
        if (url === LIST) return res(200, { tasks: [task('real-1', 2000)] });
        if (url.endsWith('/tasks/real-1')) return res(200, task('real-1', 2000));
        return res(204, null);
    });
    const { f, setClock } = follower({ fetchImpl });
    await f.tick();
    setClock(STALE_RUNNING_MS + 1000);
    assert.equal(f.mode(), 'task');
    await f.tick();
    assert.ok(calls.some((c) => c.url.endsWith('/tasks/real-1')));

    const waiting = follower({ fetchImpl: () => assert.fail('묻지 않는다'), conversationId: '' });
    assert.equal(waiting.f.mode(), 'wait');
    assert.equal(await waiting.f.tick(), false);
    assert.equal(waiting.f.shouldContinue(), true);
    waiting.setClock(STALE_RUNNING_MS + 1);
    assert.equal(waiting.f.shouldContinue(), false);
});

test('BTF-7 끝난 작업은 마지막 화면까지 받고 그친다 · 포털 HTML(Lite 없음)은 조용히 그만둔다', async () => {
    const { fetchImpl, calls } = fakeFetch((url) =>
        url.endsWith('/frame') ? frame() : res(200, task('A', 1000, { state: 'done', endedAt: at(9000) }))
    );
    const { f } = follower({ fetchImpl, taskId: 'A' });
    await f.tick();
    assert.equal(f.state.frameVersion > 0, true);
    assert.equal(f.shouldContinue(), false);
    const n = calls.length;
    await f.tick();
    assert.equal(calls.length, n);

    const html = follower({ fetchImpl: fakeFetch(() => res(200, '<!doctype html>', 'text/html')).fetchImpl });
    await html.f.tick();
    assert.equal(html.f.state.unavailable, true);
});
