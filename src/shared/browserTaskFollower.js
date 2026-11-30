/**
 * 브라우저 작업 카드 하나가 Lite 에 묻는 일 — 무엇을 언제 묻고, 받은 답을 믿어도 되는지.
 *
 * 화면(components/chat/BrowserTaskCard.vue)은 언제 다시 물을지(1.5초 · 화면에 보일 때)만 정하고, 나머지는
 * 여기서 한다. Vue 가 없어 node --test 로 시험한다(가짜 fetch).
 *
 *   작업 id 를 모름(tool_end 전)   이 대화의 작업 목록을 묻고 그때마다 다시 고른다(pickConversationTask).
 *                                  잘못 붙었어도 다음 차례에 바로잡힌다. 부른 뒤 5분이 지나면 그만 고른다.
 *                                  부른 뒤 window + 여유 안에 하나도 못 찾으면 더 묻지 않는다.
 *   작업 id 를 앎(tool_end 뒤)     그 작업만 묻는다(단건 GET). 끝나면 마지막 화면까지 받고 그친다.
 *
 * 도중에 작업 id 가 바뀌면(setTaskId) 하던 요청을 끊고, 그 요청의 늦은 답은 버린다(세대 번호).
 * 401 은 세션을 한 번 새로 받아 다시 묻고, 그래도 401 이면 그때 「보여 줄 수 없음」이다.
 */
import {
    browserTaskListPath,
    browserTaskPaths,
    browserTaskResponseKind,
    browserTaskView,
    pickConversationTask,
    SINCE_WINDOW_MS,
    STALE_RUNNING_MS
} from './browserTask.js';

// 부른 뒤 window 안에 시작한 작업만 그 호출의 것이라, 그 뒤로 이만큼 더 기다려도 없으면 찾기를 그만둔다.
export const FIND_GRACE_MS = 15000;
// 잠깐의 네트워크 오류(502 등)는 몇 번 더 묻는다. 그래도 안 되면 조용히 그만둔다.
export const MAX_FAILURES = 3;

/**
 * 토큰을 실어 묻는다. 401 이면 refreshToken() 으로 한 번 새로 받아 다시 묻는다.
 * 토큰이 없으면 null(보여 줄 수 없음).
 */
export async function authFetch(url, { fetchImpl, getToken, refreshToken = null, signal, init = {} }) {
    const token = await getToken();
    if (!token) return null;
    const go = (t) =>
        fetchImpl(url, {
            ...init,
            cache: 'no-store',
            credentials: 'same-origin',
            signal,
            headers: { ...(init.headers || {}), Authorization: `Bearer ${t}` }
        });
    const res = await go(token);
    if (res.status !== 401 || typeof refreshToken !== 'function') return res;
    const fresh = await refreshToken();
    return fresh ? go(fresh) : res;
}

/**
 * @param {object} o
 * @param {string} [o.taskId]          tool_end · wait 의 입력에서 안 작업 id
 * @param {string} [o.conversationId]  채팅방 id(= deepagents 의 conversation_id)
 * @param {string} [o.since]           도구를 부른 시각(tool_start)
 * @param {string[]} [o.exclude]       같은 메시지의 다른 카드가 맡은 작업 id
 * @param {string} [o.base]            Lite 가 붙은 자리(/lite/)
 * @param {Function} o.fetchImpl       fetch
 * @param {Function} o.getToken        () => Promise<string>
 * @param {Function} [o.refreshToken]  () => Promise<string> — 401 때 한 번
 * @param {Function} [o.now]           () => ms
 */
export function createBrowserTaskFollower(o) {
    const opts = {
        taskId: '',
        conversationId: '',
        since: '',
        exclude: [],
        base: '/lite/',
        refreshToken: null,
        now: () => Date.now(),
        ...o
    };
    const parsedSince = Date.parse(String(opts.since || ''));
    const sinceMs = Number.isNaN(parsedSince) ? opts.now() : parsedSince;
    const sinceIso = new Date(sinceMs).toISOString();

    const state = { taskId: opts.taskId || '', boundId: '', raw: null, unavailable: false, frame: null, frameVersion: 0 };
    let gen = 0;
    let inflight = -1;
    let controller = null;
    let failures = 0;
    let finalFrame = false;

    const currentId = () => state.taskId || state.boundId;
    /** 이번 차례에 무엇을 묻나 — 'list' · 'task' · 'wait'(tool_end 를 기다림) · 'stop'(그만) */
    function mode() {
        if (state.unavailable) return 'stop';
        if (state.taskId) return 'task';
        const age = opts.now() - sinceMs;
        if (opts.conversationId && age <= STALE_RUNNING_MS) {
            // 부른 뒤 window + 여유가 지나도록 하나도 못 찾았으면 이제 나타날 작업은 이 호출의 것이 아니다
            if (!state.boundId && age > SINCE_WINDOW_MS + FIND_GRACE_MS) return 'stop';
            return 'list';
        }
        if (state.boundId) return 'task'; // 고르는 시간이 지났다 — 붙은 작업만 따라간다
        return age <= STALE_RUNNING_MS ? 'wait' : 'stop';
    }

    const abort = () => {
        if (controller) controller.abort();
        controller = null;
    };

    /** tool_end 가 작업 id 를 알려 줬다. 지금 붙은 작업이면 그대로 잇고, 아니면 하던 것을 끊고 새로 시작한다. */
    function setTaskId(id) {
        const next = id || '';
        if (next === state.taskId) return;
        if (next && next === state.boundId) {
            state.taskId = next;
            return;
        }
        gen += 1;
        abort();
        failures = 0;
        finalFrame = false;
        Object.assign(state, {
            taskId: next,
            boundId: '',
            raw: null,
            unavailable: false,
            frame: null,
            frameVersion: state.frameVersion + 1
        });
    }

    function setExclude(ids) {
        opts.exclude = Array.isArray(ids) ? ids : [];
    }

    const request = (url, init) =>
        authFetch(url, {
            fetchImpl: opts.fetchImpl,
            getToken: opts.getToken,
            refreshToken: opts.refreshToken,
            signal: controller && controller.signal,
            init
        });

    /** 최근 화면. 없으면(204) 지난 화면을 그대로 둔다. 그림이 아니면(포털 HTML 등) 버린다. 못 받아도 상태는 보인다. */
    async function loadFrame(my, id) {
        try {
            const res = await request(browserTaskPaths(id, opts.base).frame);
            if (my !== gen || !res || res.status === 204 || !res.ok) return;
            const type = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
            if (!/^image\//i.test(type)) return;
            const blob = await res.blob();
            if (my !== gen || currentId() !== id || !blob || !blob.size) return;
            state.frame = blob;
            state.frameVersion += 1;
        } catch (_e) {
            // 다음 차례에 다시 받는다
        }
    }

    /**
     * 한 차례 묻는다. 바뀐 것이 있으면 state 에 반영된다.
     * @returns {Promise<boolean>} 이 차례의 답을 반영했는가(늦은 답 · 겹친 차례는 false)
     */
    async function tick() {
        const m = mode();
        if (m === 'stop') {
            state.unavailable = true;
            return true;
        }
        if (m === 'wait' || inflight === gen) return false;
        if (m === 'task' && state.raw && browserTaskView(state.raw).ended && finalFrame) return false;
        const my = gen;
        inflight = my;
        controller = controller || new AbortController();
        try {
            const url = m === 'list' ? browserTaskListPath(opts.conversationId, opts.base) : browserTaskPaths(currentId(), opts.base).task;
            const res = await request(url);
            if (my !== gen) return false;
            if (!res) {
                state.unavailable = true;
                return true;
            }
            const kind = browserTaskResponseKind(res.status, res.headers && res.headers.get && res.headers.get('content-type'));
            if (kind === 'gone') {
                state.unavailable = true;
                return true;
            }
            if (kind === 'retry') {
                failures += 1;
                if (failures >= MAX_FAILURES) state.unavailable = true;
                return true;
            }
            const body = await res.json();
            if (my !== gen) return false;
            failures = 0;
            if (m === 'list') {
                // 매번 다시 고른다 — 잘못 붙었으면 여기서 바로잡힌다
                const picked = pickConversationTask(body, { since: sinceIso, exclude: opts.exclude });
                const pickedId = picked ? picked.id : '';
                if (pickedId !== state.boundId) {
                    state.boundId = pickedId;
                    state.frame = null;
                    state.frameVersion += 1;
                }
                state.raw = picked;
            } else {
                state.raw = body && typeof body === 'object' ? body : {};
            }
            const id = currentId();
            if (id) {
                await loadFrame(my, id);
                if (my !== gen) return false;
                if (m === 'task' && browserTaskView(state.raw).ended) finalFrame = true;
            }
            return true;
        } catch (e) {
            if (my !== gen || (e && e.name === 'AbortError')) return false;
            failures += 1;
            if (failures >= MAX_FAILURES) state.unavailable = true;
            return true;
        } finally {
            if (inflight === my) inflight = -1;
        }
    }

    /** 더 물을 것이 있는가. */
    function shouldContinue() {
        const m = mode();
        if (m === 'stop') return false;
        if (m === 'task' && state.raw && browserTaskView(state.raw).ended && finalFrame) return false;
        return true;
    }

    /** 「멈추기」. 성공하면 true. */
    async function stop() {
        const id = currentId();
        if (!id) return false;
        controller = controller || new AbortController();
        try {
            const res = await request(browserTaskPaths(id, opts.base).stop, { method: 'POST' });
            return !!(res && res.ok);
        } catch (_e) {
            return false;
        }
    }

    function dispose() {
        gen += 1;
        abort();
    }

    return { state, tick, setTaskId, setExclude, shouldContinue, stop, dispose, currentId, mode };
}
