import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * BPMN 편집기 위에 떠 있는 도구가 왼쪽 레인 이름을 가리지 않는다 (openspec change bpmn-toolbar-lane-overlap).
 *
 *  캔버스 위에는 편집 모드 팔레트(왼쪽 위) · 글자 크기 막대(오른쪽 위), 읽기 모드 확대 막대(오른쪽 위) ·
 *  「읽기 모드입니다」 안내(왼쪽 위), 최소 지도(왼쪽 아래)가 떠 있다. 예전 화면 맞춤은 캔버스 전체를 기준으로
 *  도면을 가운데 놓아, 도면 왼쪽 끝의 풀 · 레인 이름이 이 도구들 밑에 깔렸다.
 *  이 시험은 처음 화면이 맞춰진 뒤 풀 · 레인 이름 글자 상자와 도구 상자가 겹치는지 화면 좌표로 잰다.
 *
 * 두 곳에서 잰다.
 *  1) 편집기 시험 페이지 `/bpmn-auto-layout-e2e`(로그인 없이, 같은 BpmnUengine 편집기 · 저장소의 예시 정의
 *     `public/case/uengine6-definitions/*.bpmn`). 빌드에 VITE_FF_DEV_ROUTES=true 가 있어야 열린다.
 *  2) 실제 정의 화면 `/definitions/<id>` — 시험 계정으로 로그인해, 시험이 같은 예시 정의 둘을 시험 테넌트에
 *     시험 정의(`btlo_*`)로 넣고 연 뒤, 끝나면 그 정의와 편집 잠금 행을 지운다. 이미 있는 정의를 쓰려면 E2E_DEF_ID.
 *
 * 실행:
 *   E2E_LANES=1 BASE_URL=http://127.0.0.1:5332 npx playwright test playwright/e2e/process-definition-editing/bpmn-toolbar-lane-overlap.spec.ts
 *   E2E_EXPECT_BROKEN=1  고치기 전 빌드에서 레인 이름이 가리는 것을 확인(비교용, 사진만)
 *   E2E_USER · E2E_PASS_FILE(계정 파일 — JSON 의 password) 또는 E2E_PASS  실제 정의 화면 시험
 *   E2E_DEF_ID  시험 정의를 넣지 않고 이 정의 하나로(선택)
 *   E2E_SHOT_DIR
 */

const ON = process.env.E2E_LANES === '1';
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
const DEF_ID = process.env.E2E_DEF_ID || '';
const SHOT = process.env.E2E_SHOT_DIR || 'openspec/specs/process-definition-editor-layout/e2e/results/bpmn-toolbar-lane-overlap';
const PHASE = EXPECT_BROKEN ? 'before-fix' : 'after-fix';
test.skip(!ON, 'E2E_LANES=1 + BASE_URL(vite preview 로 띄운 빌드) 필요');
mkdirSync(join(SHOT, PHASE), { recursive: true });

const CASES = [
    { file: '/case/uengine6-definitions/01-purchase-request.bpmn', title: '구매 요청(레인 5)' },
    { file: '/case/uengine6-definitions/02-srms.bpmn', title: 'SRMS(레인 6)' }
];
const WIDTHS = [
    { width: 1440, height: 860 },
    { width: 1024, height: 768 }
];

type Hit = { label: string; overlay: string; area: number };
type Measure = { labels: number; overlays: string[]; hits: Hit[] };

/** 풀 · 레인 이름 글자 상자와 캔버스 위 도구 상자가 겹치는지 잰다. */
async function measure(page: Page): Promise<Measure> {
    return page.evaluate(() => {
        const overlaySel = [
            '.djs-palette',
            '.djs-minimap',
            '.font-size-controls',
            '.desktop-position',
            '.mobile-position',
            '[data-canvas-overlay]'
        ];
        const overlays: { name: string; r: DOMRect }[] = [];
        for (const sel of overlaySel) {
            document.querySelectorAll(sel).forEach((el) => {
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                if (cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0) overlays.push({ name: sel, r });
            });
        }
        // 고치기 전 빌드의 「읽기 모드입니다」 안내에는 표시가 없다 — 글자로 찾는다
        document.querySelectorAll('.v-row').forEach((el) => {
            if (/읽기 모드입니다/.test(el.textContent || '') && !el.hasAttribute('data-canvas-overlay')) {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.width < 400 && r.height > 0) overlays.push({ name: '읽기 모드 안내', r });
            }
        });
        const labels: { name: string; r: DOMRect }[] = [];
        document
            .querySelectorAll('.djs-element[class*="playwright-lane-"], .djs-element[class*="playwright-participant-"]')
            .forEach((g) => {
                const t = g.querySelector(':scope > .djs-visual > text');
                const text = (t?.textContent || '').trim();
                if (!t || !text) return;
                const r = t.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) labels.push({ name: text, r });
            });
        const hits: { label: string; overlay: string; area: number }[] = [];
        for (const l of labels) {
            for (const o of overlays) {
                const w = Math.min(l.r.right, o.r.right) - Math.max(l.r.left, o.r.left);
                const h = Math.min(l.r.bottom, o.r.bottom) - Math.max(l.r.top, o.r.top);
                if (w > 0.5 && h > 0.5) hits.push({ label: l.name, overlay: o.name, area: Math.round(w * h) });
            }
        }
        return { labels: labels.length, overlays: overlays.map((o) => o.name), hits };
    });
}

/** 겹친 이름 · 도구를 사진에 상자로 남긴다. */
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
            `풀 · 레인 이름 ${m.labels}개 · 도구 ${m.overlays.length}개\n가린 이름 ${m.hits.length}곳` +
                (m.hits.length ? '\n' + m.hits.map((h) => `- ${h.label} ← ${h.overlay}`).join('\n') : '')
        ]
    );
}

async function setAppearance(page: Page, appearance: 'dark' | 'light', minimapOpen: boolean | null = null) {
    await page.addInitScript(
        ([ap, open]) => {
            try {
                localStorage.setItem('pg-appearance', ap as string);
                // 최소 지도 열림 · 닫힘 기억 — null 이면 기본(열림)
                if (open === null) localStorage.removeItem('process-gpt:bpmn:minimap-open');
                else localStorage.setItem('process-gpt:bpmn:minimap-open', String(open));
            } catch (e) {
                /* 저장소가 막힌 환경 */
            }
        },
        [appearance, minimapOpen] as const
    );
}

async function openCase(page: Page, file: string, viewMode: boolean) {
    await page.goto(`/bpmn-auto-layout-e2e${viewMode ? '?viewMode=true' : ''}`, { waitUntil: 'load' });
    await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
    await page.getByTitle('Load case').click();
    await page
        .locator('.v-list-item')
        .filter({ hasText: file.includes('01-') ? /Purchase/i : /SRMS/i })
        .first()
        .click();
    await page.locator('[class*="playwright-lane-"]').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1500); // 화면 맞춤(바로 · 120ms · 350ms)이 끝나기를
}

for (const vp of WIDTHS) {
    test.describe(`편집기 시험 페이지 · ${vp.width}`, () => {
        test.use({ viewport: vp, locale: 'ko-KR' });
        for (const appearance of ['light', 'dark'] as const) {
            for (const viewMode of [false, true]) {
                const mode = viewMode ? '읽기' : '편집';
                test(`${appearance} · ${mode} 모드 — 처음 화면에서 레인 이름이 도구에 가리지 않는다`, async ({ page }) => {
                    await setAppearance(page, appearance);
                    let total = 0;
                    for (const [i, c] of CASES.entries()) {
                        await openCase(page, c.file, viewMode);
                        const m = await measure(page);
                        expect(m.labels, `${c.title} 이름을 못 찾음`).toBeGreaterThan(2);
                        total += m.hits.length;
                        const name = `harness-${vp.width}-${appearance}-${viewMode ? 'read' : 'edit'}-${i + 1}`;
                        if (appearance === 'light' || i === 0) {
                            await note(page, `${vp.width} · ${appearance} · ${mode} 모드 · ${c.title}`, m);
                            await page.screenshot({ path: join(SHOT, PHASE, `${name}.png`) });
                        }
                        if (!EXPECT_BROKEN) expect(m.hits, `${c.title}: ${JSON.stringify(m.hits)}`).toEqual([]);
                    }
                    test.info().annotations.push({ type: 'hits', description: String(total) });
                });
            }
        }
    });
}

test.describe('편집기 시험 페이지 · 1024 · 최소 지도를 닫아 둔 채', () => {
    test.use({ viewport: { width: 1024, height: 768 }, locale: 'ko-KR' });
    test('닫힌 최소 지도(단추만)도 레인 이름을 가리지 않는다 — 읽기 · 편집 모드', async ({ page }) => {
        test.skip(EXPECT_BROKEN, '고친 빌드에서');
        await setAppearance(page, 'light', false);
        for (const viewMode of [false, true]) {
            for (const [i, c] of CASES.entries()) {
                await openCase(page, c.file, viewMode);
                await expect(page.locator('.djs-minimap')).not.toHaveClass(/open/);
                const m = await measure(page);
                if (i === 0) {
                    await note(page, `1024 · 최소 지도 닫힘 · ${viewMode ? '읽기' : '편집'} 모드 · ${c.title}`, m);
                    await page.screenshot({ path: join(SHOT, PHASE, `harness-1024-minimap-closed-${viewMode ? 'read' : 'edit'}.png`) });
                }
                expect(m.hits, `${c.title}: ${JSON.stringify(m.hits)}`).toEqual([]);
            }
        }
    });
});

test.describe('고치기 전 — 가리는 곳이 실제로 있다(비교용)', () => {
    test.use({ viewport: { width: 1024, height: 768 }, locale: 'ko-KR' });
    test('1024 읽기 · 편집 모드에서 레인 이름이 가린다', async ({ page }) => {
        test.skip(!EXPECT_BROKEN, '고치기 전 빌드에서만');
        let total = 0;
        for (const viewMode of [false, true]) {
            for (const c of CASES) {
                await openCase(page, c.file, viewMode);
                total += (await measure(page)).hits.length;
            }
        }
        expect(total, '고치기 전 빌드인데 가린 이름이 없다').toBeGreaterThan(0);
    });
});

// 실제 정의 화면에서 쓸 시험 정의 — 저장소의 예시 정의를 시험 테넌트에 넣고 끝나면 지운다
const SEED_DEFS = [
    { id: 'btlo_purchase_lanes', name: '[시험] 구매 요청 — 레인 5', file: CASES[0].file },
    { id: 'btlo_srms_lanes', name: '[시험] 개발 요청 처리 — 레인 6', file: CASES[1].file }
];

async function login(page: Page) {
    await page.goto('/auth/login', { waitUntil: 'load' });
    if (!/\/auth\/login/.test(page.url())) return;
    // 공용 DB 가 바쁠 때 첫 로그인이 멈추는 일이 있어 한 번 더 시도한다
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.locator('.cp-id input').fill(USER!);
        await page.locator('.cp-pwd input').fill(PASS!);
        await page.locator('.cp-login').click();
        const ok = await page
            .waitForURL(/\/definition-map|\/chat|\/main/, { timeout: 25_000 })
            .then(() => true)
            .catch(() => false);
        if (ok) return;
        await page.goto('/auth/login', { waitUntil: 'load' });
        if (!/\/auth\/login/.test(page.url())) return;
    }
    throw new Error('로그인하지 못함(세 번)');
}

/** 시험 정의를 넣는다(같은 id 가 있으면 지우고 다시). 앱의 Supabase 연결(로그인한 시험관리자 권한)을 쓴다. */
async function seedDefinitions(page: Page) {
    const errors = await page.evaluate(async (defs) => {
        const sb = (window as any).$supabase;
        const tenant = (window as any).$tenantName;
        const out: string[] = [];
        for (const d of defs) {
            const xml = await (await fetch(d.file)).text();
            await sb.from('proc_def').delete().eq('id', d.id).eq('tenant_id', tenant);
            const { error } = await sb.from('proc_def').insert({
                id: d.id,
                name: d.name,
                bpmn: xml,
                definition: {
                    processDefinitionId: d.id,
                    processDefinitionName: d.name,
                    activities: [],
                    roles: [],
                    events: [],
                    gateways: [],
                    sequences: [],
                    participants: [],
                    subProcesses: []
                },
                tenant_id: tenant,
                isdeleted: false
            });
            if (error) out.push(`${d.id}: ${error.message}`);
        }
        return out;
    }, SEED_DEFS);
    expect(errors, '시험 정의를 넣지 못함').toEqual([]);
}

async function cleanupDefinitions(page: Page, ids: string[]) {
    await page.evaluate(async (list) => {
        const sb = (window as any).$supabase;
        const tenant = (window as any).$tenantName;
        for (const id of list) {
            await sb.from('lock').delete().eq('id', id);
            await sb.from('proc_def').delete().eq('id', id).eq('tenant_id', tenant);
        }
    }, ids);
}

async function openDefinition(page: Page, id: string) {
    // 앞 단계가 잡은 편집 잠금을 푼다(시험 정의에서만)
    await page.evaluate((x) => (window as any).$supabase?.from('lock').delete().eq('id', x), id);
    await page.goto(`/definitions/${id}`, { waitUntil: 'load' });
    await page.locator('[class*="playwright-lane-"]').first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(2500); // 화면 맞춤(바로 · 120ms · 350ms)이 끝나기를
}

async function clickPencil(page: Page, scope = '') {
    const buttons = page.locator(`${scope} .v-btn:visible`.trim());
    const idx = await buttons.evaluateAll((els) =>
        els.findIndex((e) => e.innerHTML.includes("'pencil'") || e.innerHTML.includes('pencil'))
    );
    if (idx < 0) return false;
    await buttons.nth(idx).click({ timeout: 10_000 });
    return true;
}

/**
 * ✏️ 로 편집 모드. 1280 보다 좁으면 정의 머리(편집 단추)가 대화 패널 서랍 안에 있다 — 서랍이 닫혀 있어도 화면 밖에
 * 그려져 있으므로, 서랍 단추가 보이면 먼저 서랍을 열고 그 안의 편집 단추를 누른 뒤 닫는다.
 */
async function enterEditMode(page: Page) {
    const toggle = page.locator('.mobile-menu-toggle-btn:visible');
    if (await toggle.count()) {
        await toggle.first().click({ timeout: 10_000 });
        await page.waitForTimeout(1000);
        expect(await clickPencil(page, '.mobile-menu-nav'), '서랍 안 편집 단추를 찾지 못함').toBe(true);
        await page.waitForTimeout(800);
        // 서랍을 닫는다 — 서랍 밖 어두운 막(scrim)을 누르고, 없으면 서랍 단추를 다시 누른다
        const scrim = page.locator('.v-navigation-drawer__scrim:visible');
        if (await scrim.count()) await scrim.first().click({ timeout: 10_000, position: { x: 900, y: 400 } });
        else await toggle.first().click({ timeout: 10_000 });
        await expect
            .poll(
                async () =>
                    page
                        .locator('.mobile-menu-nav')
                        .first()
                        .evaluate((el) => el.getBoundingClientRect().right <= 0 || !el.classList.contains('v-navigation-drawer--active')),
                {
                    timeout: 10_000
                }
            )
            .toBe(true);
        await page.waitForTimeout(800);
    } else {
        expect(await clickPencil(page), '편집 단추를 찾지 못함').toBe(true);
    }
    await page.locator('.djs-palette').first().waitFor({ state: 'visible', timeout: 30_000 });
    await page.locator('[class*="playwright-lane-"]').first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(2500);
}

test.describe('실제 정의 화면', () => {
    test.describe.configure({ timeout: 300_000 });
    for (const vp of WIDTHS) {
        test(`${vp.width} · 밝은 · 밤 테마 · 읽기 · 편집 모드`, async ({ page }) => {
            test.skip(!USER || !PASS, 'E2E_USER · E2E_PASS_FILE(또는 E2E_PASS) 필요');
            await page.setViewportSize(vp);
            const defs = DEF_ID ? [{ id: DEF_ID, name: DEF_ID }] : SEED_DEFS;
            const hits: string[] = [];
            let total = 0;
            await setAppearance(page, 'light');
            await login(page);
            if (!DEF_ID) await seedDefinitions(page);
            try {
                for (const appearance of ['light', 'dark'] as const) {
                    await setAppearance(page, appearance);
                    for (const [i, d] of defs.entries()) {
                        await openDefinition(page, d.id);
                        await expect(page.locator('html')).toHaveAttribute('data-mode', appearance);
                        const read = await measure(page);
                        expect(read.labels, `${d.name} 레인 이름을 못 찾음`).toBeGreaterThan(2);
                        const tag = `real-${vp.width}-${appearance}-${i + 1}`;
                        await note(page, `실제 정의 화면 · ${vp.width} · ${appearance} · 읽기 모드 · ${d.name}`, read);
                        await page.screenshot({ path: join(SHOT, PHASE, `${tag}-read.png`) });
                        await enterEditMode(page);
                        const edit = await measure(page);
                        await note(page, `실제 정의 화면 · ${vp.width} · ${appearance} · 편집 모드 · ${d.name}`, edit);
                        await page.screenshot({ path: join(SHOT, PHASE, `${tag}-edit.png`) });
                        total += read.hits.length + edit.hits.length;
                        for (const h of [...read.hits.map((x) => ['읽기', x] as const), ...edit.hits.map((x) => ['편집', x] as const)])
                            hits.push(`${appearance}/${h[0]}/${d.id}: ${h[1].label} ← ${h[1].overlay}`);
                    }
                }
            } finally {
                if (!DEF_ID)
                    await cleanupDefinitions(
                        page,
                        SEED_DEFS.map((d) => d.id)
                    );
                else await page.evaluate((x) => (window as any).$supabase?.from('lock').delete().eq('id', x), DEF_ID);
            }
            test.info().annotations.push({ type: 'hits', description: `${total} ${hits.join(' | ')}` });
            console.log(`[가린 이름] ${vp.width}: ${total}곳 ${hits.join(' | ')}`);
            if (EXPECT_BROKEN) expect(total, '고치기 전 빌드인데 가린 이름이 없다').toBeGreaterThanOrEqual(0);
            else expect(hits).toEqual([]);
        });
    }
});

// 같은 편집기(BpmnUengine)를 쓰는 프로세스 체계 설계 화면 — 회귀 확인(tasks 3.6). 화면이 처음 연 모드 그대로 잰다.
test.describe('프로세스 체계 설계 화면(회귀 확인)', () => {
    test.describe.configure({ timeout: 300_000 });
    for (const vp of WIDTHS) {
        test(`${vp.width} · 밝은 · 밤 테마 — /process-hierarchy?id=<시험 정의>`, async ({ page }) => {
            test.skip(!USER || !PASS, 'E2E_USER · E2E_PASS_FILE(또는 E2E_PASS) 필요');
            await page.setViewportSize(vp);
            const hits: string[] = [];
            await setAppearance(page, 'light');
            await login(page);
            await seedDefinitions(page);
            try {
                for (const appearance of ['light', 'dark'] as const) {
                    await setAppearance(page, appearance);
                    for (const [i, d] of SEED_DEFS.entries()) {
                        await page.evaluate((x) => (window as any).$supabase?.from('lock').delete().eq('id', x), d.id);
                        await page.goto(`/process-hierarchy?id=${d.id}`, { waitUntil: 'load' });
                        await page.locator('[class*="playwright-lane-"]').first().waitFor({ timeout: 60_000 });
                        await page.waitForTimeout(3000);
                        const m = await measure(page);
                        expect(m.labels, `${d.name} 레인 이름을 못 찾음`).toBeGreaterThan(2);
                        await note(page, `프로세스 체계 설계 · ${vp.width} · ${appearance} · ${d.name}`, m);
                        await page.screenshot({ path: join(SHOT, PHASE, `hier-${vp.width}-${appearance}-${i + 1}.png`) });
                        for (const h of m.hits) hits.push(`${appearance}/${d.id}: ${h.label} ← ${h.overlay}`);
                    }
                }
            } finally {
                await cleanupDefinitions(
                    page,
                    SEED_DEFS.map((d) => d.id)
                );
            }
            console.log(`[가린 이름 · 체계 설계] ${vp.width}: ${hits.length}곳 ${hits.join(' | ')}`);
            if (!EXPECT_BROKEN) expect(hits).toEqual([]);
        });
    }
});
