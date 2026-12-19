import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

/**
 * 읽기 전용 그림(BpmnUengineViewer)의 확대 막대가 레인 이름을 가리지 않는다 (openspec change bpmn-viewer-zoombar-lane-overlap).
 *
 *  할 일 화면 「프로세스」 탭의 그림은 확대 막대(오른쪽 위)가 캔버스 위에 떠 있다. 예전 화면 맞춤은 캔버스 전체를 기준으로
 *  도면을 가운데 놓아, 레인이 세로로 그려지면 위쪽 레인 이름(「팀장」 · 「인사팀」)이 막대 밑에 깔렸다.
 *  편집기(bpmn-toolbar-lane-overlap)와 같은 규칙(canvasOverlayFit)으로 막대의 띠를 피해 맞추는지 화면 좌표로 잰다.
 *
 * 시험 데이터: 시험 테넌트의 정의(E2E_SEED_DEF, 기본 `ssf_leave_request` — 레인 셋)로 시험이 할 일 둘을 넣는다 —
 *  ① 끝난 할 일(인스턴스 끝남 → 그림 전체 맞춤) ② 진행 중 할 일(인스턴스 진행 중 · 지금 단계 → 그 단계에 맞춤).
 *  끝나면 넣은 할 일 · 인스턴스 · 실행 속성을 지운다. 상태 이력(todolist_status_history)은 추가만 되는 감사 기록이라
 *  앱 권한으로 지울 수 없어, 남은 할 일 id 를 찍어 둔다(로컬 DB 에서 그 id 의 줄만 따로 지운다).
 *
 * 실행:
 *   E2E_VIEWER=1 E2E_USER=<시험관리자> E2E_PASS_FILE=<계정 파일> BASE_URL=http://127.0.0.1:5344 \
 *     npx playwright test playwright/e2e/process-definition-editing/bpmn-viewer-zoombar-lane-overlap.spec.ts
 *   E2E_EXPECT_BROKEN=1  고치기 전 빌드에서 가린 이름을 기록(비교용, 사진만)
 *   E2E_SHOT_DIR
 */

const ON = process.env.E2E_VIEWER === '1';
const EXPECT_BROKEN = process.env.E2E_EXPECT_BROKEN === '1';
const USER = process.env.E2E_USER;
// 비밀번호는 명령줄에 두지 않고 계정 파일에서 읽는다(값을 찍지 않는다)
const PASS = process.env.E2E_PASS || readPassFile(process.env.E2E_PASS_FILE);
function readPassFile(file?: string): string | undefined {
    if (!file) return undefined;
    try {
        return JSON.parse(readFileSync(file, 'utf8')).password;
    } catch (e) {
        return undefined;
    }
}
const SEED_DEF = process.env.E2E_SEED_DEF || 'ssf_leave_request';
const SHOT = process.env.E2E_SHOT_DIR || 'openspec/specs/process-diagram-viewer-layout/e2e/results/bpmn-viewer-zoombar-lane-overlap';
const PHASE = EXPECT_BROKEN ? 'before-fix' : 'after-fix';
test.skip(!ON || !USER || !PASS, 'E2E_VIEWER=1 + E2E_USER · E2E_PASS_FILE(또는 E2E_PASS) + BASE_URL 필요');
mkdirSync(join(SHOT, PHASE), { recursive: true });

const WIDTHS = [
    { width: 1440, height: 860 },
    { width: 1280, height: 860 },
    { width: 1024, height: 768 }
];

type Hit = { label: string; overlay: string };
type Measure = { labels: number; visible: number; overlays: string[]; hits: Hit[] };

/** 그림 보기 안 풀 · 레인 이름 글자 상자(정의 XML 의 lane · participant id 로 찾음)와 캔버스 위 도구 상자의 겹침. */
async function measure(page: Page, laneIds: string[]): Promise<Measure> {
    return page.evaluate((ids) => {
        const container = document.querySelector('.vue-bpmn-diagram-container') as HTMLElement | null;
        const box = container?.getBoundingClientRect();
        const overlays: { name: string; r: DOMRect }[] = [];
        const scope = container || document;
        for (const sel of ['.desktop-position', '.mobile-position', '.djs-minimap', '.djs-palette']) {
            scope.querySelectorAll(sel).forEach((el) => {
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                if (cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0) overlays.push({ name: sel, r });
            });
        }
        document.querySelectorAll('[data-canvas-overlay]').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) overlays.push({ name: '[data-canvas-overlay]', r });
        });
        const labels: { name: string; r: DOMRect }[] = [];
        for (const id of ids) {
            const t = (scope as Element).querySelector?.(`.djs-element[data-element-id="${id}"] > .djs-visual > text`);
            const text = (t?.textContent || '').trim();
            if (!t || !text) continue;
            const r = t.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) labels.push({ name: text, r });
        }
        // 캔버스 안에 보이는 이름만 센다(그림을 지금 단계에 맞추면 일부 이름은 캔버스 밖으로 나간다 — 가린 것은 아님)
        const inside = labels.filter(
            (l) => !box || (l.r.right > box.left && l.r.left < box.right && l.r.bottom > box.top && l.r.top < box.bottom)
        );
        const hits: { label: string; overlay: string }[] = [];
        for (const l of inside) {
            for (const o of overlays) {
                const w = Math.min(l.r.right, o.r.right) - Math.max(l.r.left, o.r.left);
                const h = Math.min(l.r.bottom, o.r.bottom) - Math.max(l.r.top, o.r.top);
                if (w > 0.5 && h > 0.5) hits.push({ label: l.name, overlay: o.name });
            }
        }
        return { labels: labels.length, visible: inside.length, overlays: overlays.map((o) => o.name), hits };
    }, laneIds);
}

async function note(page: Page, title: string, m: Measure) {
    await page.evaluate(
        ([t, body]) => {
            const box = document.createElement('pre');
            box.textContent = `${t}\n${body}`;
            box.style.cssText =
                'position:fixed;right:16px;bottom:16px;margin:0;padding:10px 14px;font:12px/1.5 monospace;background:#fffbe6;color:#5c4400;border:2px solid #d4a017;border-radius:8px;white-space:pre-wrap;z-index:99999;max-width:460px';
            document.body.appendChild(box);
        },
        [
            title,
            `풀 · 레인 이름 ${m.labels}개(캔버스 안 ${m.visible}) · 도구 ${m.overlays.length}개\n가린 이름 ${m.hits.length}곳` +
                (m.hits.length ? '\n' + m.hits.map((h) => `- ${h.label} ← ${h.overlay}`).join('\n') : '')
        ]
    );
}

async function setAppearance(page: Page, appearance: 'dark' | 'light') {
    await page.addInitScript((ap) => {
        try {
            localStorage.setItem('pg-appearance', ap);
        } catch (e) {
            /* 저장소가 막힌 환경 */
        }
    }, appearance);
}

async function login(page: Page) {
    // 공용 DB 가 바쁠 때 첫 로그인이 멈추는 일이 있어 세 번까지 시도한다
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.goto('/auth/login', { waitUntil: 'load' });
        if (!/\/auth\/login/.test(page.url())) return;
        await page.locator('.cp-id input').fill(USER!);
        await page.locator('.cp-pwd input').fill(PASS!);
        await page.locator('.cp-login').click();
        const ok = await page
            .waitForURL(/\/definition-map|\/chat|\/main/, { timeout: 25_000 })
            .then(() => true)
            .catch(() => false);
        if (ok) return;
    }
    throw new Error('로그인하지 못함(세 번)');
}

type Seed = { todoIds: string[]; instIds: string[]; done: string; running: string; laneIds: string[] };

/** 할 일 둘(끝난 것 · 진행 중인 것)과 인스턴스 둘을 넣는다. 정의 XML 에서 레인 · 풀 id 를 함께 읽는다. 이름 · 값은 지어낸 예시. */
async function seed(page: Page): Promise<Seed> {
    const s = {
        done: randomUUID(),
        running: randomUUID(),
        doneInst: `${SEED_DEF}.${randomUUID()}`,
        runInst: `${SEED_DEF}.${randomUUID()}`
    };
    const out = await page.evaluate(
        async ([x, def]) => {
            const sb = (window as any).$supabase;
            const tenant = (window as any).$tenantName;
            const { data: me } = await sb.auth.getUser();
            const uid = me?.user?.id;
            const { data: pd, error: pdErr } = await sb.from('proc_def').select('bpmn').eq('id', def).eq('tenant_id', tenant).single();
            if (pdErr || !pd?.bpmn) return { error: 'proc_def: ' + (pdErr?.message || '없음') };
            const doc = new DOMParser().parseFromString(pd.bpmn, 'application/xml');
            const laneIds = [...doc.getElementsByTagNameNS('*', 'lane'), ...doc.getElementsByTagNameNS('*', 'participant')]
                .map((e) => e.getAttribute('id'))
                .filter(Boolean);
            const now = Date.now();
            const at = (m: number) => new Date(now - m * 60_000).toISOString();
            const insts = [
                {
                    proc_inst_id: x.doneInst,
                    proc_inst_name: '[시험] 휴가 신청 · 정하윤 연말 휴가',
                    status: 'COMPLETED',
                    current_activity_ids: [],
                    end_date: at(5)
                },
                {
                    proc_inst_id: x.runInst,
                    proc_inst_name: '[시험] 휴가 신청 · 윤가람 1월 휴가',
                    status: 'RUNNING',
                    current_activity_ids: ['task2']
                }
            ].map((i) => ({
                ...i,
                root_proc_inst_id: i.proc_inst_id,
                proc_def_id: def,
                participants: [uid],
                tenant_id: tenant,
                start_date: at(60)
            }));
            const a = await sb.from('bpm_proc_inst').insert(insts);
            if (a.error) return { error: 'bpm_proc_inst: ' + a.error.message };
            const todos = [
                {
                    id: x.done,
                    proc_inst_id: x.doneInst,
                    activity_id: 'task1',
                    activity_name: '휴가 신청서 작성',
                    status: 'DONE',
                    tool: 'formHandler:ssf_leave_request_task1_form',
                    end_date: at(5),
                    output: {
                        ssf_leave_request_task1_form: {
                            employee_name: '정하윤',
                            vacation_start_date: '2026-12-29',
                            vacation_end_date: '2026-12-31',
                            vacation_reason: '연말 가족 행사'
                        }
                    }
                },
                {
                    id: x.running,
                    proc_inst_id: x.runInst,
                    activity_id: 'task2',
                    activity_name: '팀장 검토',
                    status: 'TODO',
                    tool: 'formHandler:ssf_leave_request_task2_form'
                }
            ].map((t) => ({
                ...t,
                user_id: uid,
                username: '시험관리자',
                root_proc_inst_id: t.proc_inst_id,
                proc_def_id: def,
                tenant_id: tenant,
                start_date: at(30)
            }));
            const b = await sb.from('todolist').insert(todos);
            if (b.error) return { error: 'todolist: ' + b.error.message };
            return { laneIds };
        },
        [s, SEED_DEF] as const
    );
    const result = {
        todoIds: [s.done, s.running],
        instIds: [s.doneInst, s.runInst],
        done: s.done,
        running: s.running,
        laneIds: (out as any).laneIds || []
    };
    if ((out as any).error) {
        await cleanup(page, result);
        throw new Error(`시험 할 일을 넣지 못함 — ${(out as any).error}`);
    }
    return result;
}

async function cleanup(page: Page, s: Seed) {
    const left = await page.evaluate(async (x) => {
        const sb = (window as any).$supabase;
        for (const id of x.todoIds) {
            await sb.from('todolist').delete().eq('id', id);
            await sb.from('task_execution_properties').delete().eq('todo_id', id);
        }
        for (const id of x.instIds) await sb.from('bpm_proc_inst').delete().eq('proc_inst_id', id);
        let rows = 0;
        let history = 0;
        for (const id of x.todoIds) {
            rows += (await sb.from('todolist').select('id').eq('id', id)).data?.length || 0;
            rows += (await sb.from('task_execution_properties').select('todo_id').eq('todo_id', id)).data?.length || 0;
            history += (await sb.from('todolist_status_history').select('todo_id').eq('todo_id', id)).data?.length || 0;
        }
        for (const id of x.instIds)
            rows += (await sb.from('bpm_proc_inst').select('proc_inst_id').eq('proc_inst_id', id)).data?.length || 0;
        return { rows, history };
    }, s);
    if (left.history) console.log(`[정리] 상태 이력 ${left.history}줄은 앱 권한으로 지울 수 없어 남음 — 할 일 id ${s.todoIds.join(' ')}`);
    expect(left.rows, '시험 할 일 · 인스턴스가 남음').toBe(0);
}

async function openProcessTab(page: Page, todoId: string) {
    await page.goto(`/todolist/${todoId}`, { waitUntil: 'load' });
    await page.locator('.vue-bpmn-diagram-container .djs-container').first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(2500); // 화면 맞춤(바로 · 두 프레임 · 120ms · 350ms)과 지금 단계 맞춤이 끝나기를
}

test.describe('할 일 「프로세스」 탭 — 그림 보기', () => {
    test.describe.configure({ timeout: 300_000 });
    test('밝은 · 밤 테마 × 1440 · 1280 · 1024 × 끝난 · 진행 중 할 일', async ({ page }) => {
        await setAppearance(page, 'light');
        await login(page);
        const s = await seed(page);
        const hits: string[] = [];
        try {
            expect(s.laneIds.length, '정의에 레인이 없음').toBeGreaterThan(1);
            for (const vp of WIDTHS) {
                await page.setViewportSize(vp);
                for (const appearance of ['light', 'dark'] as const) {
                    await setAppearance(page, appearance);
                    for (const [kind, id] of [
                        ['done', s.done],
                        ['running', s.running]
                    ] as const) {
                        await openProcessTab(page, id);
                        await expect(page.locator('html')).toHaveAttribute('data-mode', appearance);
                        const m = await measure(page, s.laneIds);
                        expect(m.labels, '레인 이름을 못 찾음').toBeGreaterThan(1);
                        const name = `todo-${vp.width}-${appearance}-${kind}`;
                        await note(
                            page,
                            `할 일 「프로세스」 탭 · ${vp.width} · ${appearance} · ${kind === 'done' ? '끝난 할 일' : '진행 중 할 일'}`,
                            m
                        );
                        await page.screenshot({ path: join(SHOT, PHASE, `${name}.png`) });
                        for (const h of m.hits) hits.push(`${vp.width}/${appearance}/${kind}: ${h.label} ← ${h.overlay}`);
                    }
                }
            }
        } finally {
            await cleanup(page, s);
        }
        console.log(`[가린 이름] ${hits.length}곳 ${hits.join(' | ')}`);
        if (EXPECT_BROKEN) expect(hits.length, '고치기 전 빌드인데 가린 이름이 없다').toBeGreaterThan(0);
        else expect(hits).toEqual([]);
    });
});
