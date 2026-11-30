/**
 * 채팅의 에이전트가 Lite 의 내장 브라우저(browser_task · browser_task_wait)를 부른 흔적을 카드로 그릴 값으로 읽는다.
 *
 * 도구 칩만으로는 브라우저가 무엇을 하고 있는지, 언제 끝나는지 보이지 않는다. Lite 가 같은 주소 아래
 * `/lite/api/agent-browser/tasks/:id` 로 그 작업의 상태 · 단계 · 최근 화면을 내주므로 카드가 그것을 읽는다
 * (components/chat/BrowserTaskCard.vue).
 *
 * browser_task 는 끝나기까지(tool_end) 최대 240초를 붙잡고 있다. 그동안 비어 있으면 안 되므로 카드는
 * tool_start 에서 바로 생기고, 이 대화의 작업 목록(`?conversation=<채팅방 id>`)에서 도구를 부른 뒤에 시작한
 * 작업을 찾아 붙는다. 도구 결과의 작업 id(browserTaskIdOf)는 그 뒤의 보조 수단이다.
 *
 * 도구 호출 기록(toolCalls: name · status · input · output)은 메시지와 함께 저장되므로, 채팅방을 다시 열어도
 * 같은 카드가 나온다. 여기에는 Vue 가 없다 — node --test 로 시험한다.
 */
import { parseMcpToolOutput } from './toolOutput.js';

/** 브라우저 작업 도구인가. MCP 서버 접두어가 붙어 오기도 한다(pgpt-browser__browser_task). browser_task_say 는 아니다. */
export function isBrowserTaskTool(name) {
    return /(^|[^a-z0-9_]|__)browser_task(_wait)?$/i.test(String(name || ''));
}

// 작업 id 로 받는 모양 — 주소에 그대로 들어가므로 경로를 바꿀 수 있는 글자(/ . ? # 등)는 받지 않는다.
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const validId = (v) => {
    const id = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
    return TASK_ID.test(id) ? id : '';
};

/**
 * ---- 작업 id 를 읽는 규칙 (도구 결과의 모양이 정해지면 여기만 고친다) ----
 *
 * Classic 의 tool_end.output 은 deepagents 가 LangChain ToolMessage 를 문자열로 바꾼 것이다
 *   content='{\n "state": "running",\n "task_id": "…", …}' name='browser_task' tool_call_id='…'
 *   content=[{'type': 'text', 'text': '{…}'}] name='browser_task' tool_call_id='…'
 * 이고, 6000자에서 잘린다(뒤에 "…(truncated)"). 결과가 길면 JSON 이 닫히지 않아 통째로 읽히지 않는다.
 * 그래서 세 번 본다.
 *   1. 구조화된 결과 — JSON 으로 읽히면 task_id · taskId · browser_task_id · task.id
 *   2. 잘린 JSON — 글 속의 "task_id": "…" (따옴표가 \" 로 이스케이프돼 있어도)
 *   3. 첫 줄 — `task_id: …` (뒤에 ` · state: …` 가 붙어도)
 */
const STRUCTURED_KEYS = ['task_id', 'taskId', 'browser_task_id'];
// MCP structuredContent — Lite 는 {browser_task: {task_id, state, read_only}} 를 싣는다(지금은 deepagents 가 tool_end 에서 버린다)
const STRUCTURED_HOLDERS = ['structuredContent', 'structured_content', 'artifact'];
const QUOTED_TASK_ID = /\\?["']task_?id\\?["']\s*:\s*\\?["']([A-Za-z0-9_-]{1,128})\\?["']/i;
const FIRST_LINE_TASK_ID = /^\s*(?:browser[_ ]?)?task[_ ]?id\s*[:=]\s*([A-Za-z0-9_-]{1,128})/i;

function idFromStructured(parsed, depth = 0) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || depth > 2) return '';
    for (const key of STRUCTURED_KEYS) {
        const id = validId(parsed[key]);
        if (id) return id;
    }
    for (const holder of ['browser_task', 'task']) {
        const inner = parsed[holder];
        if (inner && typeof inner === 'object') {
            const id = validId(inner.task_id) || validId(inner.id);
            if (id) return id;
        }
    }
    for (const holder of STRUCTURED_HOLDERS) {
        const id = idFromStructured(parsed[holder], depth + 1);
        if (id) return id;
    }
    return '';
}

/** ToolMessage 문자열에서 도구가 돌려준 글만 — content='…' 또는 첫 text 블록. 못 찾으면 원문 그대로. */
function contentTextOf(raw) {
    const m = /^content=(?:\[\{[\s\S]*?['"]text['"]\s*:\s*)?(['"])/.exec(raw);
    if (!m) return raw;
    const body = raw.slice(m[0].length);
    const end = m[1] === "'" ? /^[^'\\]*(?:\\.[^'\\]*)*/.exec(body) : /^[^"\\]*(?:\\.[^"\\]*)*/.exec(body);
    return (end ? end[0] : body).replace(/\\n/g, '\n');
}

function idFromText(raw) {
    const quoted = QUOTED_TASK_ID.exec(raw);
    if (quoted) return validId(quoted[1]);
    const firstLine = contentTextOf(raw)
        .split('\n')
        .find((line) => line.trim());
    const m = firstLine ? FIRST_LINE_TASK_ID.exec(firstLine) : null;
    return m ? validId(m[1]) : '';
}

/**
 * 끝난 브라우저 도구 호출 → 작업 id. 브라우저 도구가 아니거나 id 가 없으면 ''.
 *
 * @param {{name?: string, tool?: string, tool_name?: string, output?: unknown}} toolEnd
 *        채팅 메시지의 toolCalls 한 줄이나 tool_end 이벤트 그대로
 */
export function browserTaskIdOf(toolEnd) {
    if (!toolEnd || typeof toolEnd !== 'object') return '';
    if (!isBrowserTaskTool(toolEnd.name || toolEnd.tool || toolEnd.tool_name)) return '';
    const output = toolEnd.output;
    if (output == null || output === '') return '';
    if (typeof output === 'object') return idFromStructured(output);
    const raw = String(output);
    // 읽히지 않는 글을 JSON 으로 읽어 보면 파서가 경고를 남긴다 — 중괄호가 있을 때만 시도한다.
    const structured = raw.includes('{') ? idFromStructured(parseMcpToolOutput(raw)) : '';
    return structured || idFromText(raw);
}

/** browser_task_wait 은 부를 때부터 작업 id 를 안다(입력의 task_id). */
export function browserTaskIdFromInput(toolCall) {
    const name = String((toolCall && (toolCall.name || toolCall.tool)) || '');
    if (!/browser_task_wait$/i.test(name)) return '';
    let input = toolCall.input;
    if (typeof input === 'string') {
        try {
            input = JSON.parse(input);
        } catch (_e) {
            return '';
        }
    }
    return input && typeof input === 'object' ? validId(input.task_id) || validId(input.taskId) : '';
}

/**
 * 메시지에 남은 브라우저 작업 카드들(처음 부른 순서).
 *
 * - 작업 id 를 아는 호출(tool_end 결과 · wait 의 입력) — 그 작업의 카드. browser_task 와 이어 부른
 *   browser_task_wait 은 같은 작업이라 카드 하나다.
 * - 아직 도는 browser_task(id 를 모름) — 바로 카드를 두고, 카드가 이 대화의 작업 목록에서 since 뒤에 시작한
 *   작업을 찾는다. 끝났는데 id 가 없으면(도구 실패) 카드를 두지 않는다.
 * - 「도는 중」으로 저장된 지 오래된 호출(작업 도중 새로 고침 등)은 카드를 두지 않는다 — 그대로 두면 끝없이
 *   묻고, 나중 턴의 작업에 잘못 붙는다. 기준은 채팅의 hasRunningTool 과 같은 5분이다. 부른 시각을 모르면 두지 않는다.
 * key 는 호출 자리라, 나중에 tool_end 가 id 를 알려 줘도 같은 카드가 이어진다(다시 그리지 않는다).
 *
 * @returns {Array<{key: string, taskId: string, since: string, toolName: string}>}
 */
export function browserTasksOf(message, { now = Date.now() } = {}) {
    const tools = message && Array.isArray(message.toolCalls) ? message.toolCalls : [];
    const seen = new Set();
    const out = [];
    tools.forEach((tc, i) => {
        if (!tc || !isBrowserTaskTool(tc.name || tc.tool)) return;
        const toolName = String(tc.name || tc.tool || '');
        const taskId = browserTaskIdOf(tc) || browserTaskIdFromInput(tc);
        if (taskId) {
            if (seen.has(taskId)) return;
            seen.add(taskId);
            out.push({ key: `call-${i}`, taskId, since: String(tc.startedAt || ''), toolName });
            return;
        }
        if (tc.status !== 'running' || /_wait$/i.test(toolName)) return;
        const started = Date.parse(String(tc.startedAt || ''));
        if (Number.isNaN(started) || now - started >= STALE_RUNNING_MS) return;
        out.push({ key: `call-${i}`, taskId: '', since: String(tc.startedAt), toolName });
    });
    return out;
}

/** 「도는 중」을 믿는 시간 — Chat.vue 의 hasRunningTool 과 같다. browser_task 는 길어야 240초를 붙잡는다. */
export const STALE_RUNNING_MS = 5 * 60 * 1000;

const liteRoot = (base) => `${String(base || '/lite/').replace(/\/+$/, '')}/api/agent-browser/tasks`;

/** Lite API 주소들. base 는 Lite 가 붙은 자리(같은 주소의 /lite/). */
export function browserTaskPaths(taskId, base = '/lite/') {
    const root = `${liteRoot(base)}/${encodeURIComponent(taskId)}`;
    return { task: root, frame: `${root}/frame`, stop: `${root}/stop` };
}

/** 이 대화(채팅방 id = deepagents 의 conversation_id)에서 에이전트가 시작한 작업들 — 최근 것부터 5개. */
export function browserTaskListPath(conversationId, base = '/lite/') {
    return `${liteRoot(base)}?conversation=${encodeURIComponent(String(conversationId || ''))}`;
}

// 도구를 부른 시각은 이 브라우저의 시계, 작업이 시작한 시각은 Lite 서버의 시계다. 둘이 조금 어긋나도 찾게 한다.
export const SINCE_SKEW_MS = 10000;
// 도구를 부르고 이만큼 안에 시작한 작업만 그 호출의 것이다. 그 뒤에 시작한 것은 나중 호출(나중 턴)의 작업이다.
export const SINCE_WINDOW_MS = 60000;

/**
 * 작업 목록에서 이 도구 호출의 작업을 고른다.
 *
 * - 도구를 부른 뒤(since − skew)부터 since + window 사이에 시작한 것만 — 지난 턴 것도, 나중 턴 것도 아니다.
 * - 부르기 전에 이미 끝난 것은 뺀다.
 * - 다른 카드가 이미 맡은 작업(exclude)은 뺀다.
 * - 아직 안 끝난 것을 먼저, 그 안에서는 가장 최근에 시작한 것.
 * 부른 시각을 모르면 고르지 않는다 — 아무 작업에나 붙는 것보다 tool_end 를 기다리는 편이 낫다.
 *
 * @param {{tasks?: object[]}|object[]} body GET …/tasks?conversation= 의 응답
 * @returns {object|null} 그 작업(단건 GET 과 같은 모양)
 */
export function pickConversationTask(body, { since = '', exclude = [], skewMs = SINCE_SKEW_MS, windowMs = SINCE_WINDOW_MS } = {}) {
    const list = Array.isArray(body) ? body : body && Array.isArray(body.tasks) ? body.tasks : [];
    const from = Date.parse(String(since || ''));
    if (Number.isNaN(from)) return null;
    const skip = new Set(exclude);
    const timeOf = (v) => Date.parse(String(v || ''));
    const candidates = list.filter((t) => {
        if (!t || typeof t !== 'object' || !validId(t.id) || skip.has(t.id)) return false;
        const started = timeOf(t.startedAt);
        if (Number.isNaN(started) || started < from - skewMs || started > from + windowMs) return false;
        const ended = timeOf(t.endedAt);
        return Number.isNaN(ended) || ended >= from - skewMs;
    });
    const over = (t) => (browserTaskView(t).ended ? 1 : 0);
    candidates.sort((a, b) => over(a) - over(b) || timeOf(b.startedAt) - timeOf(a.startedAt));
    return candidates[0] || null;
}

// 상태 이름 → 카드가 쓰는 갈래. Lite 의 작업 카드 상태(pending · needs_input)와 도구 결과 상태(queued · waiting_for_person) 둘 다.
const STATE_KEYS = {
    running: 'running',
    pending: 'queued',
    queued: 'queued',
    waiting_for_person: 'waiting',
    needs_input: 'waiting',
    done: 'done',
    failed: 'failed',
    needs_review: 'needsReview',
    cancelled: 'stopped',
    canceled: 'stopped',
    stopped: 'stopped'
};
const ENDED = new Set(['done', 'failed', 'needsReview', 'stopped']);

/** 단계 한 줄 — 글이든 {text|title|label|action} 이든. */
function stepText(step) {
    if (typeof step === 'string') return step.trim();
    if (!step || typeof step !== 'object') return '';
    const v = step.text ?? step.title ?? step.label ?? step.action ?? step.summary ?? '';
    return typeof v === 'string' ? v.trim() : '';
}

function resultText(result) {
    if (typeof result === 'string') return result.trim();
    if (!result || typeof result !== 'object') return '';
    const v = result.summary ?? result.text ?? result.reason ?? '';
    return typeof v === 'string' ? v.trim() : '';
}

/** 눌러도 되는 주소만 — http(s) 이거나 같은 주소 아래(/…). javascript: 같은 것은 링크로 만들지 않는다. */
export function safeLink(url) {
    const u = typeof url === 'string' ? url.trim() : '';
    if (/^https?:\/\//i.test(u)) return u;
    if (u.startsWith('/') && !u.startsWith('//')) return u;
    return '';
}

function filesOf(result) {
    const list = result && typeof result === 'object' && Array.isArray(result.files) ? result.files : [];
    return list.map((f) => ({ name: typeof f?.name === 'string' ? f.name.trim() : '', url: safeLink(f?.url) })).filter((f) => f.name);
}

/** 작업이 사람에게 묻는 선택지(Classic 에서는 보여 주기만 한다). */
function optionLabels(options) {
    return (Array.isArray(options) ? options : [])
        .map((o) =>
            typeof o === 'string' || typeof o === 'number' ? o : o && typeof o === 'object' ? o.label ?? o.text ?? o.value ?? '' : ''
        )
        .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
        .filter(Boolean);
}

/**
 * GET /lite/api/agent-browser/tasks/:id 의 응답 → 카드가 그릴 값.
 *
 * @param {object} raw {id, state, title, goal, steps[], question?, options?, result?{summary, url?, files?}, startedAt, endedAt, readOnly}
 * @param {{stepCount?: number}} [opts] 보일 단계 수(마지막 몇 개)
 */
export function browserTaskView(raw, { stepCount = 3 } = {}) {
    const task = raw && typeof raw === 'object' ? raw : {};
    const state = String(task.state || '').trim();
    const stateKey = STATE_KEYS[state.toLowerCase()] || (task.endedAt ? 'done' : 'unknown');
    const steps = (Array.isArray(task.steps) ? task.steps : []).map(stepText).filter(Boolean);
    const question = typeof task.question === 'string' ? task.question.trim() : stepText(task.question);
    return {
        state,
        stateKey,
        title: (typeof task.title === 'string' && task.title.trim()) || (typeof task.goal === 'string' ? task.goal.trim() : ''),
        steps: steps.slice(-Math.max(0, stepCount)),
        question,
        options: question ? optionLabels(task.options) : [],
        summary: resultText(task.result),
        files: filesOf(task.result),
        ended: ENDED.has(stateKey) || !!task.endedAt,
        // 모르면 읽기만 하는 것으로 둔다 — Classic 채팅이 부른 작업은 Lite 에서 지켜보는 사람이 없는 실행이다.
        readOnly: task.readOnly !== false
    };
}

/**
 * 응답을 카드 내용으로 믿어도 되는가. Lite 가 없는 설치에서는 /lite/… 도 포털이 받아 200 으로
 * 포털 화면(HTML)을 돌려주므로 응답 코드만 보면 안 된다.
 *
 * @returns {'ok' | 'gone' | 'retry'} gone 이면 더 묻지 않는다(401 · 403 · 404 · JSON 아님)
 */
export function browserTaskResponseKind(status, contentType) {
    const s = Number(status) || 0;
    if (s === 401 || s === 403 || s === 404 || s === 410) return 'gone';
    if (s >= 200 && s < 300) return /json/i.test(String(contentType || '')) ? 'ok' : 'gone';
    return 'retry';
}
