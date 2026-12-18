import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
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
 *  2) 실제 정의 화면 `/definitions/<E2E_DEF_ID>` — 로그인 계정과 레인이 있는 시험 정의가 있을 때만.
 *
 * 실행:
 *   E2E_LANES=1 BASE_URL=http://127.0.0.1:5332 npx playwright test playwright/e2e/process-definition-editing/bpmn-toolbar-lane-overlap.spec.ts
 *   E2E_EXPECT_BROKEN=1  고치기 전 빌드에서 레인 이름이 가리는 것을 확인(비교용, 사진만)
 *   E2E_USER · E2E_PASS · E2E_DEF_ID  실제 정의 화면 시험
 *   E2E_SHOT_DIR
 */

const ON = process.env.E2E_LANES === '1';
const EXPECT_BROKEN = process.env.E2E_EXPECT_BROKEN === '1';
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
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

test.describe('실제 정의 화면', () => {
    for (const vp of WIDTHS) {
        test(`${vp.width} · 밝은 · 밤 테마 · 읽기 · 편집 모드`, async ({ page }) => {
            test.skip(!USER || !PASS || !DEF_ID, 'E2E_USER · E2E_PASS · E2E_DEF_ID(레인이 있는 시험 정의) 필요');
            await page.setViewportSize(vp);
            for (const appearance of ['light', 'dark'] as const) {
                await setAppearance(page, appearance);
                await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
                if (/\/auth\/login/.test(page.url())) {
                    await page.locator('.cp-id input').fill(USER!);
                    await page.locator('.cp-pwd input').fill(PASS!);
                    await page.locator('.cp-login').click();
                    await expect(page).toHaveURL(/\/definition-map|\/chat|\/main/, { timeout: 60_000 });
                }
                // 앞 시험이 잡은 편집 잠금을 푼다(시험 전용 정의에서만 돌린다)
                await page.evaluate((id) => (window as any).$supabase?.from('lock').delete().eq('id', id), DEF_ID);
                await page.goto(`/definitions/${DEF_ID}`, { waitUntil: 'load' });
                await page.locator('[class*="playwright-lane-"]').first().waitFor({ timeout: 60_000 });
                await page.waitForTimeout(2500);
                const read = await measure(page);
                await note(page, `실제 화면 · ${vp.width} · ${appearance} · 읽기 모드`, read);
                await page.screenshot({ path: join(SHOT, PHASE, `real-${vp.width}-${appearance}-read.png`) });
                const buttons = page.locator('.v-btn:visible');
                const idx = await buttons.evaluateAll((els) => els.findIndex((e) => e.innerHTML.includes("'pencil'")));
                if (idx >= 0) await buttons.nth(idx).click();
                await page.locator('.djs-palette').first().waitFor({ state: 'visible', timeout: 30_000 });
                await page.waitForTimeout(2500);
                const edit = await measure(page);
                await note(page, `실제 화면 · ${vp.width} · ${appearance} · 편집 모드`, edit);
                await page.screenshot({ path: join(SHOT, PHASE, `real-${vp.width}-${appearance}-edit.png`) });
                if (!EXPECT_BROKEN) {
                    expect(read.hits).toEqual([]);
                    expect(edit.hits).toEqual([]);
                }
                await page.evaluate((id) => (window as any).$supabase?.from('lock').delete().eq('id', id), DEF_ID);
            }
        });
    }
});
