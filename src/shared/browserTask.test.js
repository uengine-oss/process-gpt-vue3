/**
 * 채팅의 브라우저 작업 카드가 읽는 규칙.
 *
 * 작업 id 를 도구 결과에서 꺼내는 부분(browserTaskIdOf)은 Lite 쪽 결과 모양이 정해지면 바뀔 수 있다.
 * 바뀌면 BT-ID-* 만 고친다.
 *
 * 실행: node --test src/shared/browserTask.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    browserTaskIdFromInput,
    browserTaskIdOf,
    browserTaskListPath,
    browserTaskPaths,
    browserTaskResponseKind,
    browserTasksOf,
    browserTaskView,
    isBrowserTaskTool,
    pickConversationTask,
    safeLink,
    SINCE_WINDOW_MS,
    STALE_RUNNING_MS
} from './browserTask.js';

const ID = '7f3c2a10-5b1e-4c8d-9f00-1a2b3c4d5e6f';

// Lite 도구 결과(JSON.stringify(out, null, 1))를 deepagents 가 ToolMessage 문자열로 바꿔 tool_end.output 에 싣는 꼴
const liveResult = JSON.stringify({ state: 'running', task_id: ID, progress: ['페이지 열기'], note: '…' }, null, 1);
const reprOf = (text) => `content='${text.replace(/\n/g, '\\n')}' name='browser_task' tool_call_id='call_abc'`;

test('BT-1 브라우저 작업 도구를 알아본다 — MCP 접두어가 붙어도, say 는 아니다', () => {
    assert.equal(isBrowserTaskTool('browser_task'), true);
    assert.equal(isBrowserTaskTool('browser_task_wait'), true);
    assert.equal(isBrowserTaskTool('pgpt-browser__browser_task'), true);
    assert.equal(isBrowserTaskTool('mcp.browser_task_wait'), true);
    assert.equal(isBrowserTaskTool('browser_task_say'), false);
    assert.equal(isBrowserTaskTool('my_browser_task'), false);
    assert.equal(isBrowserTaskTool(''), false);
    assert.equal(isBrowserTaskTool(undefined), false);
});

test('BT-ID-1 구조화된 결과(JSON) 의 task_id — 그대로, ToolMessage 문자열, 콘텐츠 블록', () => {
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: liveResult }), ID);
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: reprOf(liveResult) }), ID);
    const blocks = `content=[{'type': 'text', 'text': '${liveResult.replace(
        /\n/g,
        '\\n'
    )}', 'id': 'lc_1'}] name='browser_task' tool_call_id='call_abc'`;
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: blocks }), ID);
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: { state: 'done', taskId: 'abc123' } }), 'abc123');
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: { task: { id: 'abc123' } } }), 'abc123');
});

test('BT-ID-2 6000자에서 잘려 닫히지 않은 JSON 에서도 task_id 를 찾는다', () => {
    const long = JSON.stringify({ state: 'done', task_id: ID, summary: '요약', page_text: '가'.repeat(8000) }, null, 1);
    const truncated = `${reprOf(long).slice(0, 6000)}\n…(truncated)`;
    assert.equal(browserTaskIdOf({ tool: 'browser_task_wait', output: truncated }), ID);
    // 작은따옴표가 든 결과는 파이썬이 큰따옴표로 감싸고 안의 " 를 \" 로 바꾼다
    const escaped = `content="{\\n \\"state\\": \\"running\\",\\n \\"task_id\\": \\"${ID}\\", \\"note\\": \\"it's\\"" name='browser_task' tool_call_id='c'`;
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: escaped }), ID);
});

test('BT-ID-3 첫 줄에 task_id 가 오는 꼴도 읽는다', () => {
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: `task_id: ${ID} · state: running\n브라우저가 일하는 중` }), ID);
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: reprOf(`\nTask ID: abc-1\n…`) }), 'abc-1');
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: 'browser_task_id=xyz_9' }), 'xyz_9');
    // 첫 줄이 아니면 본문의 아무 말이나 id 로 잡지 않는다
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: '요약입니다\ntask_id: later' }), '');
});

test('BT-ID-4 다른 도구 · 결과 없음 · 주소를 바꿀 수 있는 id 는 받지 않는다', () => {
    assert.equal(browserTaskIdOf({ name: 'read_file', output: liveResult }), '');
    assert.equal(browserTaskIdOf({ name: 'browser_task', status: 'running' }), '');
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: '' }), '');
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: 'Error: 공개 웹 주소만 열 수 있어요' }), '');
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: { task_id: '../../admin' } }), '');
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: { task_id: 'a/b' } }), '');
    assert.equal(browserTaskIdOf({ output: liveResult }), '');
    assert.equal(browserTaskIdOf(null), '');
});

test('BT-ID-5 MCP structuredContent 의 browser_task.task_id 도 읽는다(지금은 deepagents 가 버리지만)', () => {
    const structured = { browser_task: { task_id: ID, state: 'running', read_only: true } };
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: { content: [], structuredContent: structured } }), ID);
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: JSON.stringify({ structured_content: structured }) }), ID);
    // langchain-mcp-adapters 가 artifact 로 옮겨 싣는 꼴(파이썬 dict 표기)
    const repr = `content='요약' name='browser_task' tool_call_id='c' artifact={'structured_content': {'browser_task': {'task_id': '${ID}', 'state': 'running'}}}`;
    assert.equal(browserTaskIdOf({ name: 'browser_task', output: repr }), ID);
});

test('BT-7 browser_task_wait 은 부를 때 입력의 task_id 로 안다', () => {
    assert.equal(browserTaskIdFromInput({ name: 'browser_task_wait', input: { task_id: ID, seconds: 120 } }), ID);
    assert.equal(browserTaskIdFromInput({ name: 'pgpt-browser__browser_task_wait', input: `{"task_id":"${ID}"}` }), ID);
    assert.equal(browserTaskIdFromInput({ name: 'browser_task', input: { task_id: ID } }), '');
    assert.equal(browserTaskIdFromInput({ name: 'browser_task_wait', input: 'not json' }), '');
    assert.equal(browserTaskIdFromInput({ name: 'browser_task_wait', input: { task_id: '../x' } }), '');
});

test('BT-2 카드는 tool_start 에서 바로 생기고, 이어 부른 wait 과는 카드 하나다', () => {
    const started = '2026-11-29T01:00:00.000Z';
    const now = Date.parse(started) + 30000; // 부르고 30초 뒤
    // 도는 중 — 작업 id 를 아직 모른다(최대 240초 동안 tool_end 가 없다)
    assert.deepEqual(
        browserTasksOf({ toolCalls: [{ name: 'browser_task', status: 'running', startedAt: started, input: { goal: 'x' } }] }, { now }),
        [{ key: 'call-0', taskId: '', since: started, toolName: 'browser_task' }]
    );
    // 끝나면 같은 자리(key)에 id 가 붙는다 — 카드를 다시 그리지 않는다
    const message = {
        toolCalls: [
            { name: 'write_todos', status: 'done', output: '{}' },
            { name: 'browser_task', status: 'done', startedAt: started, output: reprOf(liveResult) },
            { name: 'browser_task_wait', status: 'running', input: { task_id: ID } },
            { name: 'browser_task_wait', status: 'done', output: JSON.stringify({ state: 'done', task_id: ID, summary: '끝' }) },
            { name: 'browser_task', status: 'done', output: 'Error: 공개 웹 주소만 열 수 있어요' },
            { name: 'browser_task', status: 'running', startedAt: '2026-11-29T01:00:20.000Z' },
            { name: 'browser_task', status: 'done', output: '{"task_id":"second-1","state":"queued"}' }
        ]
    };
    assert.deepEqual(browserTasksOf(message, { now }), [
        { key: 'call-1', taskId: ID, since: started, toolName: 'browser_task' },
        { key: 'call-5', taskId: '', since: '2026-11-29T01:00:20.000Z', toolName: 'browser_task' },
        { key: 'call-6', taskId: 'second-1', since: '', toolName: 'browser_task' }
    ]);
    // 결과를 못 받은 wait 은 그 자체로 카드를 만들지 않는다(id 를 모르는 wait 은 없다)
    assert.deepEqual(browserTasksOf({ toolCalls: [{ name: 'browser_task_wait', status: 'running', input: {} }] }), []);
    assert.deepEqual(browserTasksOf({}), []);
    assert.deepEqual(browserTasksOf(null), []);
});

test('BT-12 「도는 중」으로 저장된 지 오래된 호출은 카드를 두지 않는다 — 끝없이 묻고 나중 턴에 붙는다', () => {
    const started = '2026-11-29T01:00:00.000Z';
    const call = { name: 'browser_task', status: 'running', startedAt: started };
    const at = (ms) => ({ now: Date.parse(started) + ms });
    assert.equal(browserTasksOf({ toolCalls: [call] }, at(4 * 60000)).length, 1);
    // 채팅의 hasRunningTool 과 같은 5분
    assert.equal(STALE_RUNNING_MS, 5 * 60 * 1000);
    assert.deepEqual(browserTasksOf({ toolCalls: [call] }, at(STALE_RUNNING_MS)), []);
    assert.deepEqual(browserTasksOf({ toolCalls: [call] }, at(60 * 60000)), []);
    // 부른 시각을 모르면 두지 않는다
    assert.deepEqual(browserTasksOf({ toolCalls: [{ name: 'browser_task', status: 'running' }] }, at(0)), []);
    // id 를 아는 호출은 오래돼도 카드다(끝난 작업을 다시 열어 본다)
    assert.equal(
        browserTasksOf({ toolCalls: [{ name: 'browser_task', status: 'done', startedAt: started, output: liveResult }] }, at(60 * 60000))
            .length,
        1
    );
});

test('BT-13 고르는 범위의 끝 — 부르고 1분 넘어 시작한 작업 · 부르기 전에 끝난 작업은 이 호출의 것이 아니다', () => {
    const since = '2026-11-29T01:00:00.000Z';
    const t = (id, startedAt, extra = {}) => ({ id, state: 'running', steps: [], startedAt, endedAt: null, readOnly: true, ...extra });
    assert.equal(SINCE_WINDOW_MS, 60000);
    assert.equal(pickConversationTask({ tasks: [t('in', '2026-11-29T01:00:59.000Z')] }, { since }).id, 'in');
    assert.equal(pickConversationTask({ tasks: [t('late', '2026-11-29T01:01:01.000Z')] }, { since }), null);
    // 시계 여유 안에서 시작했어도 부르기 전에 이미 끝났으면 지난 것이다
    const endedBefore = t('ended-before', '2026-11-29T00:59:52.000Z', { state: 'done', endedAt: '2026-11-29T00:59:49.000Z' });
    assert.equal(pickConversationTask({ tasks: [endedBefore] }, { since }), null);
});

test('BT-14 아직 안 끝난 작업을 먼저 고른다 — 더 최근에 시작한 끝난 작업보다', () => {
    const since = '2026-11-29T01:00:00.000Z';
    const running = { id: 'running-1', state: 'running', startedAt: '2026-11-29T01:00:02.000Z', endedAt: null };
    const failedFast = { id: 'failed-1', state: 'failed', startedAt: '2026-11-29T01:00:05.000Z', endedAt: '2026-11-29T01:00:06.000Z' };
    assert.equal(pickConversationTask({ tasks: [failedFast, running] }, { since }).id, 'running-1');
    // 끝난 것만 있으면 그것이라도
    assert.equal(pickConversationTask({ tasks: [failedFast] }, { since }).id, 'failed-1');
});

test('BT-8 이 대화의 작업 목록 주소 — conversation 은 채팅방 id', () => {
    assert.equal(browserTaskListPath('room 1'), '/lite/api/agent-browser/tasks?conversation=room%201');
    assert.equal(browserTaskListPath('r1', '/lite'), '/lite/api/agent-browser/tasks?conversation=r1');
});

test('BT-9 목록에서 도구를 부른 뒤에 시작한 가장 최근 작업을 고른다', () => {
    const t = (id, startedAt) => ({ id, state: 'running', title: id, steps: [], startedAt, endedAt: null, readOnly: true });
    const body = {
        tasks: [
            t('later-turn', '2026-11-29T01:05:00.000Z'),
            t('older', '2026-11-29T00:50:00.000Z'),
            t('newest', '2026-11-29T01:00:03.000Z'),
            t('just-after', '2026-11-29T01:00:01.000Z')
        ]
    };
    const since = '2026-11-29T01:00:00.000Z';
    assert.equal(pickConversationTask(body, { since }).id, 'newest');
    // 다른 카드가 맡은 작업은 뺀다
    assert.equal(pickConversationTask(body, { since, exclude: ['newest'] }).id, 'just-after');
    // 지난 턴의 작업만 있으면 아직 없다 — 다음 차례에 다시 묻는다
    assert.equal(pickConversationTask({ tasks: [t('older', '2026-11-29T00:50:00.000Z')] }, { since }), null);
    // 시계가 조금 어긋나도(브라우저 시계가 몇 초 빠름) 찾는다
    assert.equal(pickConversationTask({ tasks: [t('skewed', '2026-11-29T00:59:55.000Z')] }, { since }).id, 'skewed');
    // 배열로 와도 읽는다
    assert.equal(pickConversationTask([t('a', '2026-11-29T01:00:01Z'), t('b', '2026-11-29T01:00:02Z')], { since }).id, 'b');
    // 부른 시각을 모르면 고르지 않는다 — 아무 작업에나 붙지 않고 tool_end 를 기다린다
    assert.equal(pickConversationTask(body, {}), null);
    assert.equal(pickConversationTask(body, { since: 'not a time' }), null);
    // 비었거나 이상한 응답
    assert.equal(pickConversationTask({ tasks: [] }, { since }), null);
    assert.equal(pickConversationTask({ tasks: [{ id: '../x', startedAt: since }] }, { since }), null);
    assert.equal(pickConversationTask(null), null);
});

test('BT-3 Lite API 주소 — 같은 주소의 /lite 아래, id 는 인코딩한다', () => {
    assert.deepEqual(browserTaskPaths('abc-1'), {
        task: '/lite/api/agent-browser/tasks/abc-1',
        frame: '/lite/api/agent-browser/tasks/abc-1/frame',
        stop: '/lite/api/agent-browser/tasks/abc-1/stop'
    });
    assert.equal(browserTaskPaths('a b', '/lite').task, '/lite/api/agent-browser/tasks/a%20b');
});

test('BT-4 작업 응답을 카드 값으로 — 상태 갈래 · 마지막 단계 몇 개 · 끝났는지', () => {
    const view = browserTaskView({
        id: ID,
        state: 'running',
        title: '거래처 목록 읽기',
        steps: ['열기', { text: '로그인 화면 확인' }, { title: '목록 찾기' }, '스크롤', { action: '표 읽기' }, null, { x: 1 }],
        startedAt: '2026-11-29T00:00:00Z',
        endedAt: null,
        readOnly: true
    });
    assert.equal(view.stateKey, 'running');
    assert.equal(view.ended, false);
    assert.equal(view.title, '거래처 목록 읽기');
    assert.deepEqual(view.steps, ['목록 찾기', '스크롤', '표 읽기']);
    assert.equal(view.readOnly, true);

    const done = browserTaskView({ state: 'done', result: { summary: '12곳을 찾았습니다' }, endedAt: '2026-11-29T00:03:00Z' });
    assert.equal(done.stateKey, 'done');
    assert.equal(done.ended, true);
    assert.equal(done.summary, '12곳을 찾았습니다');
    assert.deepEqual(done.files, []);

    for (const [state, key, ended] of [
        ['queued', 'queued', false],
        ['pending', 'queued', false],
        ['waiting_for_person', 'waiting', false],
        ['needs_input', 'waiting', false],
        ['failed', 'failed', true],
        ['needs_review', 'needsReview', true],
        ['cancelled', 'stopped', true],
        ['stopped', 'stopped', true]
    ]) {
        const v = browserTaskView({ state });
        assert.equal(v.stateKey, key, state);
        assert.equal(v.ended, ended, state);
    }
    assert.equal(browserTaskView({ state: 'weird' }).stateKey, 'unknown');
    assert.equal(browserTaskView({ state: 'weird', endedAt: 't' }).ended, true);
    assert.equal(browserTaskView({ state: 'waiting_for_person', question: '어느 노트?' }).question, '어느 노트?');
    assert.equal(browserTaskView({ result: '그냥 글' }).summary, '그냥 글');
    assert.equal(browserTaskView({ title: '', goal: '목표 글' }).title, '목표 글');
});

test('BT-10 묻는 중이면 선택지를(보여 주기만), 끝나면 요약과 받은 파일 링크를', () => {
    const asking = browserTaskView({
        state: 'waiting_for_person',
        question: '어느 계정으로 할까요?',
        options: ['회사 계정', { label: '개인 계정' }, { text: '' }, 3]
    });
    assert.equal(asking.question, '어느 계정으로 할까요?');
    assert.deepEqual(asking.options, ['회사 계정', '개인 계정', '3']);
    // 묻는 말이 없으면 선택지도 없다
    assert.deepEqual(browserTaskView({ state: 'running', options: ['a'] }).options, []);

    const done = browserTaskView({
        state: 'done',
        endedAt: '2026-11-29T01:03:00Z',
        result: {
            summary: '담당자 3명을 찾았습니다',
            url: 'https://example.com/contact',
            files: [
                { name: '담당자.csv', url: '/lite/api/files/abc/담당자.csv' },
                { name: '페이지.pdf', url: 'https://cdn.example.com/p.pdf' },
                { name: '위험.html', url: 'javascript:alert(1)' },
                { name: '주소 없음.txt' },
                { url: '/no-name' }
            ]
        }
    });
    assert.equal(done.summary, '담당자 3명을 찾았습니다');
    assert.deepEqual(done.files, [
        { name: '담당자.csv', url: '/lite/api/files/abc/담당자.csv' },
        { name: '페이지.pdf', url: 'https://cdn.example.com/p.pdf' },
        { name: '위험.html', url: '' },
        { name: '주소 없음.txt', url: '' }
    ]);
});

test('BT-11 눌러도 되는 주소만 링크로 — http(s) 이거나 같은 주소 아래', () => {
    assert.equal(safeLink('https://a.example/x'), 'https://a.example/x');
    assert.equal(safeLink(' /lite/api/files/1 '), '/lite/api/files/1');
    assert.equal(safeLink('//evil.example/x'), '');
    assert.equal(safeLink('javascript:alert(1)'), '');
    assert.equal(safeLink('data:text/html,x'), '');
    assert.equal(safeLink(null), '');
});

test('BT-5 읽기만 하는지 모르면 읽기만 하는 것으로 둔다 — false 라고 할 때만 그 말을 뺀다', () => {
    assert.equal(browserTaskView({}).readOnly, true);
    assert.equal(browserTaskView(null).readOnly, true);
    assert.equal(browserTaskView({ readOnly: false }).readOnly, false);
});

test('BT-6 Lite 가 없거나 내 작업이 아니면 더 묻지 않는다 — 포털이 돌려준 HTML 200 도', () => {
    assert.equal(browserTaskResponseKind(200, 'application/json; charset=utf-8'), 'ok');
    assert.equal(browserTaskResponseKind(200, 'text/html'), 'gone');
    assert.equal(browserTaskResponseKind(404, 'application/json'), 'gone');
    assert.equal(browserTaskResponseKind(401, ''), 'gone');
    assert.equal(browserTaskResponseKind(403, ''), 'gone');
    assert.equal(browserTaskResponseKind(502, 'text/html'), 'retry');
    assert.equal(browserTaskResponseKind(0, ''), 'retry');
});
