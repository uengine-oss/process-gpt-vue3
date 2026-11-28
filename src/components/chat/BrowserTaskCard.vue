<template>
    <!--
        채팅의 에이전트가 Lite 의 내장 브라우저(browser_task)를 부렸을 때 대화 안에 남는 작은 카드.
        tool_start 에서 바로 생긴다 — 작업 id 를 아직 모르면 이 대화의 작업 목록에서 도구를 부른 뒤에
        시작한 작업을 찾아 붙는다(browser_task 는 끝나기까지 최대 240초를 붙잡고 있다).
        상태 · 최근 단계 몇 개 · 최근 화면 · 「멈추기」. 화면은 일하는 동안 1.5초마다 새로 받고,
        끝났거나 카드가 화면 밖으로 나가면 그만 묻는다. Lite 가 없거나 내 작업이 아니면(404 · 401)
        「진행 상황을 보여 줄 수 없어요」 한 줄만 — 오류 알림을 띄우지 않는다.
    -->
    <section
        ref="root"
        class="pg-btask"
        data-testid="browser-task-card"
        :data-task-id="currentId"
        :data-state="unavailable ? 'unavailable' : stateKey"
        :aria-label="$t('browserTaskCard.title')"
    >
        <header class="pg-btask__head">
            <v-icon size="16" class="pg-btask__icon" aria-hidden="true">mdi-web</v-icon>
            <span class="pg-btask__title">{{ $t('browserTaskCard.title') }}</span>
            <span
                v-if="!unavailable"
                class="pg-btask__state"
                :class="`is-${stateKey}`"
                data-testid="browser-task-state"
                role="status"
                aria-live="polite"
                >{{ stateLabel }}</span
            >
            <button v-if="canStop" type="button" class="pg-btask__stop" data-testid="browser-task-stop" :disabled="stopping" @click="stop">
                <v-icon size="14" aria-hidden="true">mdi-stop-circle-outline</v-icon>
                <span>{{ stopping ? $t('browserTaskCard.stopping') : $t('browserTaskCard.stop') }}</span>
            </button>
        </header>

        <p v-if="unavailable" class="pg-btask__quiet" data-testid="browser-task-unavailable">
            {{ $t('browserTaskCard.unavailable') }}
        </p>
        <template v-else>
            <p v-if="view.title" class="pg-btask__goal">{{ view.title }}</p>
            <div class="pg-btask__body">
                <div class="pg-btask__frame">
                    <img v-if="frameUrl" :src="frameUrl" :alt="$t('browserTaskCard.screenshotAlt')" data-testid="browser-task-frame" />
                    <span v-else class="pg-btask__noframe">{{ $t('browserTaskCard.noFrame') }}</span>
                </div>
                <ol
                    v-if="view.steps.length"
                    class="pg-btask__steps"
                    data-testid="browser-task-steps"
                    :aria-label="$t('browserTaskCard.steps')"
                >
                    <li v-for="(step, i) in view.steps" :key="`${i}:${step}`">{{ step }}</li>
                </ol>
            </div>
            <template v-if="view.question && !view.ended">
                <p class="pg-btask__question" data-testid="browser-task-question">{{ view.question }}</p>
                <!-- 고를 것은 보여 주기만 한다 — 답은 Classic 에서 하지 않는다 -->
                <ul v-if="view.options.length" class="pg-btask__options" :aria-label="$t('browserTaskCard.options')">
                    <li v-for="opt in view.options" :key="opt">{{ opt }}</li>
                </ul>
            </template>
            <template v-if="view.ended">
                <p v-if="view.summary" class="pg-btask__result" data-testid="browser-task-summary">{{ view.summary }}</p>
                <ul
                    v-if="view.files.length"
                    class="pg-btask__files"
                    data-testid="browser-task-files"
                    :aria-label="$t('browserTaskCard.files')"
                >
                    <li v-for="(file, i) in view.files" :key="`${i}:${file.name}`">
                        <v-icon size="14" aria-hidden="true">mdi-file-download-outline</v-icon>
                        <a v-if="file.url" :href="file.url" target="_blank" rel="noopener noreferrer">{{ file.name }}</a>
                        <span v-else>{{ file.name }}</span>
                    </li>
                </ul>
            </template>
            <p v-if="stopFailed" class="pg-btask__quiet">{{ $t('browserTaskCard.stopFailed') }}</p>
        </template>

        <p v-if="view.readOnly" class="pg-btask__note" data-testid="browser-task-readonly">
            <v-icon size="13" aria-hidden="true">mdi-eye-outline</v-icon>
            <span>{{ $t('browserTaskCard.readOnlyNote') }}</span>
        </p>
    </section>
</template>

<script>
import {
    browserTaskListPath,
    browserTaskPaths,
    browserTaskResponseKind,
    browserTaskView,
    pickConversationTask
} from '@/shared/browserTask';
import { liteUrl } from '@/shared/mobileView';

const POLL_MS = 1500;
// 잠깐의 네트워크 오류(502 등)는 몇 번 더 묻는다. 그래도 안 되면 조용히 그만둔다.
const MAX_FAILURES = 3;

/** Lite API 는 사용자의 Supabase 접근 토큰으로만 열린다. 세션은 supabase-js 가 알아서 갱신한다. */
async function accessToken() {
    try {
        const { data } = await window.$supabase.auth.getSession();
        return (data && data.session && data.session.access_token) || '';
    } catch (_e) {
        return '';
    }
}

export default {
    name: 'BrowserTaskCard',
    props: {
        /** 도구 결과(tool_end) · wait 의 입력에서 안 작업 id. 아직 모르면 '' — 이 대화의 작업 목록에서 찾는다 */
        taskId: { type: String, default: '' },
        /** 채팅방 id — deepagents 가 Lite 에 넘기는 conversation 과 같다 */
        conversationId: { type: String, default: '' },
        /** 도구를 부른 시각(tool_start). 이보다 뒤에 시작한 작업이 이 호출의 것이다 */
        since: { type: String, default: '' },
        /** 같은 메시지의 다른 카드가 이미 맡은 작업 id 들 */
        exclude: { type: Array, default: () => [] }
    },
    data: () => ({
        boundId: '',
        raw: null,
        frameUrl: '',
        unavailable: false,
        visible: false,
        stopping: false,
        stopFailed: false
    }),
    computed: {
        view() {
            return browserTaskView(this.raw);
        },
        /** 지금 보는 작업 — 도구 결과로 안 것, 아니면 목록에서 찾은 것 */
        currentId() {
            return this.taskId || this.boundId;
        },
        paths() {
            return this.currentId ? browserTaskPaths(this.currentId, liteUrl()) : null;
        },
        /** 작업을 아직 찾지 못했으면 「시작하는 중」 */
        stateKey() {
            return !this.currentId && !this.raw ? 'starting' : this.view.stateKey;
        },
        stateLabel() {
            return this.$t(`browserTaskCard.state.${this.stateKey}`);
        },
        canStop() {
            return !this.unavailable && !!this.currentId && !!this.raw && !this.view.ended;
        }
    },
    watch: {
        taskId(id) {
            // 목록에서 찾아 붙은 작업을 tool_end 가 다시 알려 준 것이면 그대로 이어 간다
            if (id && id === this.boundId) return;
            this.reset();
            this.tick();
        }
    },
    created() {
        // 화면에 그리지 않는 것들 — 반응형으로 둘 까닭이 없다
        this.timer = null;
        this.busy = false;
        this.failures = 0;
        this.dead = false;
        this.controller = null;
        this.observer = null;
    },
    mounted() {
        if (typeof IntersectionObserver === 'function') {
            this.observer = new IntersectionObserver((entries) => {
                const entry = entries[entries.length - 1];
                this.visible = !!(entry && entry.isIntersecting);
                if (this.visible) this.tick();
                else this.pause();
            });
            this.observer.observe(this.$refs.root);
        } else {
            this.visible = true;
            this.tick();
        }
        document.addEventListener('visibilitychange', this.onVisibility);
    },
    beforeUnmount() {
        this.dead = true;
        this.pause();
        if (this.controller) this.controller.abort();
        if (this.observer) this.observer.disconnect();
        document.removeEventListener('visibilitychange', this.onVisibility);
        if (this.frameUrl) URL.revokeObjectURL(this.frameUrl);
    },
    methods: {
        reset() {
            this.pause();
            if (this.frameUrl) URL.revokeObjectURL(this.frameUrl);
            Object.assign(this, { boundId: '', raw: null, frameUrl: '', unavailable: false, stopping: false, stopFailed: false });
            this.failures = 0;
        },
        pause() {
            clearTimeout(this.timer);
            this.timer = null;
        },
        onVisibility() {
            if (document.hidden) this.pause();
            else if (this.visible) this.tick();
        },
        /** 다음에 물을지. 끝났거나 · 화면 밖이거나 · 탭이 가려졌거나 · 보여 줄 수 없으면 묻지 않는다. */
        schedule() {
            this.pause();
            if (this.dead || this.unavailable || !this.visible || document.hidden) return;
            if (this.raw && this.view.ended) return;
            this.timer = setTimeout(() => this.tick(), POLL_MS);
        },
        async request(url, token, init = {}) {
            this.controller = this.controller || new AbortController();
            return fetch(url, {
                ...init,
                cache: 'no-store',
                credentials: 'same-origin',
                signal: this.controller.signal,
                headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) }
            });
        },
        async tick() {
            if (this.dead || this.busy || this.unavailable) return;
            if (this.raw && this.view.ended && this.frameUrl) return;
            this.pause();
            this.busy = true;
            try {
                const token = await accessToken();
                if (!token) {
                    this.unavailable = true;
                    return;
                }
                // 작업 id 를 아직 모른다 — 이 대화의 작업 목록에서 도구를 부른 뒤에 시작한 것을 찾는다.
                // 채팅방을 모르면 tool_end 가 id 를 알려 줄 때까지 「시작하는 중」으로 기다린다.
                if (!this.currentId && !this.conversationId) return;
                const url = this.currentId ? this.paths.task : browserTaskListPath(this.conversationId, liteUrl());
                const res = await this.request(url, token);
                const kind = browserTaskResponseKind(res.status, res.headers.get('content-type'));
                if (kind === 'gone') {
                    this.unavailable = true;
                    return;
                }
                if (kind === 'retry') {
                    this.failures += 1;
                    return;
                }
                const body = await res.json();
                if (this.dead) return;
                this.failures = 0;
                if (!this.currentId) {
                    const found = pickConversationTask(body, { since: this.since, exclude: this.exclude });
                    if (!found || this.currentId) return;
                    this.boundId = found.id;
                    this.raw = found;
                } else {
                    this.raw = body && typeof body === 'object' ? body : {};
                }
                await this.loadFrame(token);
            } catch (e) {
                if (!this.dead && e && e.name !== 'AbortError') this.failures += 1;
            } finally {
                this.busy = false;
                if (this.failures >= MAX_FAILURES) this.unavailable = true;
                this.schedule();
            }
        },
        /** 최근 화면. 없으면(204) 지난 화면을 그대로 둔다. 그림이 아니면(포털 HTML 등) 버린다. */
        async loadFrame(token) {
            if (!this.paths) return;
            try {
                const res = await this.request(this.paths.frame, token);
                if (res.status === 204 || !res.ok) return;
                if (!/^image\//i.test(res.headers.get('content-type') || '')) return;
                const blob = await res.blob();
                if (this.dead || !blob.size) return;
                const old = this.frameUrl;
                this.frameUrl = URL.createObjectURL(blob);
                if (old) URL.revokeObjectURL(old);
            } catch (_e) {
                // 화면 한 장을 못 받아도 상태는 보인다 — 다음 차례에 다시 받는다.
            }
        },
        async stop() {
            if (this.stopping || !this.paths) return;
            this.stopping = true;
            this.stopFailed = false;
            try {
                const token = await accessToken();
                const res = token ? await this.request(this.paths.stop, token, { method: 'POST' }) : null;
                if (!res || !res.ok) this.stopFailed = true;
            } catch (e) {
                if (!this.dead && e && e.name !== 'AbortError') this.stopFailed = true;
            } finally {
                this.stopping = false;
            }
            // 멈춘 모습(상태 · 마지막 화면)을 바로 받아 온다 — 받는 중이면 그 차례가 이어서 묻는다
            if (!this.dead) this.tick();
        }
    }
};
</script>

<style scoped>
.pg-btask {
    width: min(100%, 460px);
    padding: 10px 12px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.14);
    border-radius: 12px;
    background: rgb(var(--v-theme-surface));
    font-size: 13px;
    line-height: 18px;
    color: rgba(var(--v-theme-on-surface), 0.86);
}

.pg-btask__head {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
}

.pg-btask__icon {
    flex: 0 0 auto;
    color: rgb(var(--v-theme-primary));
}

.pg-btask__title {
    flex: 0 0 auto;
    font-size: 14px;
    font-weight: 600;
    color: rgba(var(--v-theme-on-surface), 0.92);
}

.pg-btask__state {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 1px 8px;
    border-radius: 999px;
    font-size: 12px;
    background: rgba(var(--v-theme-on-surface), 0.06);
    color: rgba(var(--v-theme-on-surface), 0.7);
}

.pg-btask__state.is-running,
.pg-btask__state.is-queued,
.pg-btask__state.is-waiting {
    background: rgba(var(--v-theme-primary), 0.1);
    color: rgb(var(--v-theme-primary));
}

.pg-btask__state.is-done {
    background: rgba(var(--v-theme-success), 0.12);
    color: rgb(var(--v-theme-success));
}

.pg-btask__state.is-failed,
.pg-btask__state.is-needsReview {
    background: rgba(var(--v-theme-error), 0.1);
    color: rgb(var(--v-theme-error));
}

.pg-btask__stop {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    min-height: 28px;
    padding: 2px 10px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.2);
    border-radius: 999px;
    background: transparent;
    font-size: 12px;
    color: rgba(var(--v-theme-on-surface), 0.8);
    cursor: pointer;
}

.pg-btask__stop:hover:not(:disabled),
.pg-btask__stop:focus-visible {
    border-color: rgb(var(--v-theme-error));
    color: rgb(var(--v-theme-error));
    outline: none;
}

.pg-btask__stop:disabled {
    opacity: 0.6;
    cursor: default;
}

.pg-btask__goal {
    margin: 6px 0 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: rgba(var(--v-theme-on-surface), 0.7);
}

.pg-btask__body {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 8px;
}

/* 화면은 작은 미리 보기 — 좁은 화면에서는 단계 위로 올라가 폭을 다 쓴다 */
.pg-btask__frame {
    flex: 1 1 180px;
    max-width: 240px;
    aspect-ratio: 16 / 10;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.1);
    border-radius: 8px;
    background: rgba(var(--v-theme-on-surface), 0.04);
}

.pg-btask__frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top center;
    display: block;
}

.pg-btask__noframe {
    font-size: 12px;
    color: rgba(var(--v-theme-on-surface), 0.5);
}

.pg-btask__steps {
    flex: 1 1 160px;
    min-width: 0;
    margin: 0;
    padding-left: 18px;
    color: rgba(var(--v-theme-on-surface), 0.75);
}

.pg-btask__steps li {
    overflow-wrap: anywhere;
}

.pg-btask__steps li + li {
    margin-top: 2px;
}

.pg-btask__question,
.pg-btask__result {
    margin: 8px 0 0;
    overflow-wrap: anywhere;
}

.pg-btask__question {
    color: rgb(var(--v-theme-primary));
}

/* 작업이 사람에게 묻는 선택지 — 보여 주기만 한다 */
.pg-btask__options {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
}

.pg-btask__options li {
    padding: 1px 8px;
    border: 1px solid rgba(var(--v-theme-on-surface), 0.16);
    border-radius: 999px;
    font-size: 12px;
    color: rgba(var(--v-theme-on-surface), 0.75);
    overflow-wrap: anywhere;
}

/* 끝난 작업이 받은 파일 */
.pg-btask__files {
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
}

.pg-btask__files li {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    overflow-wrap: anywhere;
}

.pg-btask__files li + li {
    margin-top: 2px;
}

.pg-btask__files a {
    color: rgb(var(--v-theme-primary));
    text-decoration: underline;
}

.pg-btask__quiet {
    margin: 6px 0 0;
    color: rgba(var(--v-theme-on-surface), 0.55);
}

.pg-btask__note {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    margin: 8px 0 0;
    font-size: 12px;
    line-height: 16px;
    color: rgba(var(--v-theme-on-surface), 0.55);
}

.pg-btask__note .v-icon {
    flex: 0 0 auto;
    margin-top: 1px;
}

@media (max-width: 480px) {
    .pg-btask__frame {
        max-width: none;
        flex-basis: 100%;
    }
}
</style>
