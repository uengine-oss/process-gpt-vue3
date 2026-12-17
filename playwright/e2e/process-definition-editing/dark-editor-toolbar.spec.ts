import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * LIVE e2e — 밤 테마에서 프로세스 정의 편집기의 도구 막대가 밤 테마 색을 따른다 (openspec change dark-editor-toolbar).
 *
 *  정의 편집기의 도구 막대 세 곳 — 읽기 모드의 확대 · 축소 막대(오른쪽 위), 편집 모드의 팔레트(왼쪽 위 아이콘 줄),
 *  편집 모드의 글자 크기 · 색 규칙 막대(오른쪽 위) — 바탕이 흰색 반투명으로 박혀 있어 밤 테마에서 밝은 회색으로 남았고,
 *  팔레트 아이콘(diagram-js 기본 짙은 회색)은 어두운 바탕에서 거의 보이지 않았다.
 *  이 시험은 실제 앱(로그인 · 정의 화면 · ✏️ 편집 모드)에서 바탕의 밝기 · 아이콘 대비를 재고, 밝은 테마의 색이 그대로인지 본다.
 *
 * 실행(시험 테넌트에 정의 하나 — E2E_DEF_ID):
 *   E2E_LIVE=1 E2E_USER=.. E2E_PASS=.. E2E_DEF_ID=.. BASE_URL=http://127.0.0.1:5296 \
 *     npx playwright test playwright/e2e/process-definition-editing/dark-editor-toolbar.spec.ts
 *   E2E_EXPECT_BROKEN=1  고치기 전 코드에서 밤 테마의 막대 바탕이 밝게 남는 것을 확인(비교용, 사진만)
 *   E2E_VIEWPORT=1440x860 · E2E_NARROW_VIEWPORT=1024x768 · E2E_PHONE_VIEWPORT=390x844 · E2E_SHOT_DIR
 *
 * 전제: 시험 테넌트의 시험 전용 정의를 쓴다 — 정의를 열기 전에 그 정의의 편집 잠금(lock 행)을 지우므로, 남이 편집 중인 정의에 돌리지 않는다.
 * 한국어 화면 기준(휴대폰 안내 문구 「PC에서 열어」로 찾음).
 */

const LIVE = process.env.E2E_LIVE === '1';
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
const DEF_ID = process.env.E2E_DEF_ID || '';
const EXPECT_BROKEN = process.env.E2E_EXPECT_BROKEN === '1';
const SHOT = process.env.E2E_SHOT_DIR || 'openspec/specs/process-definition-editor-theme/e2e/results/dark-editor-toolbar';
const size = (v: string | undefined, d: string) => {
    const [width, height] = (v || d).split('x').map(Number);
    return { width, height };
};
const VIEWPORT = size(process.env.E2E_VIEWPORT, '1440x860');
const NARROW = process.env.E2E_NARROW_VIEWPORT ? size(process.env.E2E_NARROW_VIEWPORT, '1024x768') : null;
const PHONE = process.env.E2E_PHONE_VIEWPORT ? size(process.env.E2E_PHONE_VIEWPORT, '390x844') : null;
mkdirSync(SHOT, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOT, `${name}.png`) });

// 밝은 테마에서 이 막대들이 원래 갖던 색(고치기 전 코드에서 잰 값) — 밝은 테마는 그대로여야 한다
const LIGHT = {
    zoomBar: 'rgba(255, 255, 255, 0.6)',
    palette: 'rgba(255, 255, 255, 0.7)',
    controls: 'rgba(255, 255, 255, 0.7)'
};

const BARS = {
    // 좁은 창에서는 같은 막대가 mobile-position · mobile-style 로 그려진다
    zoomBar: '.vue-bpmn-diagram-container :is(.desktop-position, .mobile-position) > :is(.desktop-style, .mobile-style)',
    palette: '.vue-bpmn-diagram-container .djs-palette',
    controls: '.vue-bpmn-diagram-container .font-size-controls'
};

async function login(page: Page, appearance: 'dark' | 'light') {
    await page.addInitScript((ap) => {
        try {
            localStorage.setItem('pg-appearance', ap);
        } catch (e) {
            /* 저장소가 막힌 환경 */
        }
    }, appearance);
    await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
    await page.locator('.cp-id input').fill(USER!);
    await page.locator('.cp-pwd input').fill(PASS!);
    await page.locator('.cp-login').click();
    await expect(page).toHaveURL(/\/definition-map|\/chat|\/main/, { timeout: 60_000 });
}

async function openDefinition(page: Page) {
    // 앞 시험이 편집 모드로 들어가며 잡은 편집 잠금을 푼다 — 잠금이 남아 있으면 정의가 곧바로 편집 모드로 열린다
    await page.evaluate((id) => (window as any).$supabase?.from('lock').delete().eq('id', id), DEF_ID);
    await page.goto(`/definitions/${DEF_ID}`, { waitUntil: 'load' });
    await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(3500);
}

// 아이콘 단추는 글자가 없어 아이콘 이름으로 찾는다
async function iconButton(page: Page, needle: string) {
    const buttons = page.locator('.v-btn:visible');
    const idx = await buttons.evaluateAll((els, n) => els.findIndex((e) => e.innerHTML.includes(n)), needle);
    return idx >= 0 ? buttons.nth(idx) : null;
}

async function editMode(page: Page) {
    const pencil = await iconButton(page, "'pencil'");
    if (pencil) await pencil.click();
    await page.locator(BARS.palette).first().waitFor({ state: 'visible', timeout: 30_000 });
    await page.waitForTimeout(2500);
}

type Bar = { bg: string; seen: number[]; lum: number; minIconRatio: number; icons: number };

/**
 * 막대 하나의 색을 잰다.
 * - bg: 막대 자체의 배경색(계산값)
 * - seen: 막대 바탕이 실제로 보이는 색 — 막대 배경을 가장 가까운 불투명 조상 배경 위에 겹친 값
 * - minIconRatio: 막대 안 아이콘(글자색 · ::before 아이콘 글꼴 · svg)과 seen 의 대비 중 가장 낮은 값(WCAG 비텍스트 대비 3:1 기준)
 */
async function measure(page: Page, sel: string): Promise<Bar> {
    return page.evaluate((s) => {
        const el = document.querySelector(s) as HTMLElement | null;
        if (!el) throw new Error('없음: ' + s);
        // 계산된 색 글(rgb() · rgba() · color-mix 가 낳는 color(srgb …))을 캔버스에 칠해 [r, g, b, a(0~1)] 로 읽는다
        const cvs = document.createElement('canvas');
        cvs.width = cvs.height = 1;
        const ctx = cvs.getContext('2d', { willReadFrequently: true })!;
        const parse = (c: string) => {
            if (!c || c === 'transparent') return [0, 0, 0, 0];
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = 'rgba(0, 0, 0, 0)';
            ctx.fillStyle = c;
            ctx.fillRect(0, 0, 1, 1);
            const d = ctx.getImageData(0, 0, 1, 1).data;
            return [d[0], d[1], d[2], d[3] / 255];
        };
        const lum = (c: number[]) => {
            const f = (v: number) => {
                v /= 255;
                return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
        };
        const ratio = (a: number[], b: number[]) => {
            const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
            return (x + 0.05) / (y + 0.05);
        };
        let base = [255, 255, 255];
        for (let p = el.parentElement; p; p = p.parentElement) {
            const c = parse(getComputedStyle(p).backgroundColor);
            if (c && c[3] > 0.95) {
                base = c.slice(0, 3);
                break;
            }
        }
        const bgRaw = getComputedStyle(el).backgroundColor;
        const bg = parse(bgRaw);
        const seen = [0, 1, 2].map((i) => Math.round(bg[i] * bg[3] + base[i] * (1 - bg[3])));
        let minIconRatio = Infinity;
        let icons = 0;
        el.querySelectorAll('.entry, .v-icon, .zoom-level-value, .font-size-value').forEach((n) => {
            const r = (n as HTMLElement).getBoundingClientRect();
            if (!r.width || !r.height) return;
            const color = parse(getComputedStyle(n).color);
            if (!color) return;
            icons++;
            minIconRatio = Math.min(minIconRatio, ratio(color.slice(0, 3), seen));
        });
        return { bg: bgRaw, seen, lum: lum(seen), minIconRatio: Math.round(minIconRatio * 100) / 100, icons };
    }, sel);
}

async function overlay(page: Page, text: string) {
    await page.evaluate((t) => {
        const el = document.createElement('pre');
        el.id = 'e2e-theme-result';
        el.style.cssText =
            'position:fixed;z-index:99999;left:16px;bottom:16px;max-width:900px;padding:12px 16px;background:#102a43;color:#f0f4f8;font:13px/1.5 monospace;border-radius:8px;white-space:pre-wrap';
        el.textContent = t;
        document.body.appendChild(el);
    }, text);
}
const clearOverlay = (page: Page) => page.evaluate(() => document.getElementById('e2e-theme-result')?.remove());
const describe = (name: string, b: Bar) => `${name}: 바탕 ${b.bg} → 보이는 색 rgb(${b.seen.join(',')}) · 밝기 ${b.lum.toFixed(2)} · 아이콘 대비 최저 ${b.minIconRatio}`;

test.describe('밤 테마 — 프로세스 정의 편집기 도구 막대', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(!LIVE || !USER || !PASS || !DEF_ID, 'E2E_LIVE=1 · E2E_USER · E2E_PASS · E2E_DEF_ID 가 있어야 함');
    test.setTimeout(180_000);

    test('밤 테마에서 읽기 모드 확대 막대 · 편집 모드 팔레트 · 글자 크기 막대가 어두운 바탕이고 아이콘이 보인다', async ({ page }) => {
        await page.setViewportSize(VIEWPORT);
        await login(page, 'dark');
        await openDefinition(page);
        await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-mode'))).toBe('dark');

        const zoomBar = await measure(page, BARS.zoomBar);
        await shot(page, '01-dark-read-mode');
        await editMode(page);
        const palette = await measure(page, BARS.palette);
        const controls = await measure(page, BARS.controls);
        await shot(page, '02-dark-edit-mode');
        // 팔레트 항목에 마우스를 올렸을 때 강조색과 막대 바탕의 대비
        const entry = page.locator(`${BARS.palette} .entry:visible`).first();
        await entry.hover();
        await page.waitForTimeout(400);
        const hover = await page.evaluate(
            ({ bar }) => {
                const c = document.createElement('canvas');
                c.width = c.height = 1;
                const x = c.getContext('2d', { willReadFrequently: true })!;
                const rgba = (v: string) => {
                    x.clearRect(0, 0, 1, 1);
                    x.fillStyle = 'rgba(0, 0, 0, 0)';
                    x.fillStyle = v;
                    x.fillRect(0, 0, 1, 1);
                    const d = x.getImageData(0, 0, 1, 1).data;
                    return [d[0], d[1], d[2], d[3] / 255];
                };
                const lum = (q: number[]) => {
                    const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
                    return 0.2126 * f(q[0]) + 0.7152 * f(q[1]) + 0.0722 * f(q[2]);
                };
                const el = document.querySelector(`${bar} .entry:hover`) as HTMLElement | null;
                return el ? { color: getComputedStyle(el).color, lum: lum(rgba(getComputedStyle(el).color)) } : null;
            },
            { bar: BARS.palette }
        );
        await page.mouse.move(700, 600);
        await overlay(
            page,
            `${EXPECT_BROKEN ? '고치기 전 코드' : '고친 코드'} — 밤 테마의 도구 막대(계산된 색)\n` +
                [describe('확대 막대', zoomBar), describe('팔레트', palette), describe('글자 크기 막대', controls)].join('\n')
        );
        await shot(page, '03-dark-edit-mode-measured');
        await clearOverlay(page);

        if (EXPECT_BROKEN) {
            // 고치기 전: 바탕이 밝게 남는다(흰색 반투명이 어두운 화면 위에서 밝은 회색으로 보임)
            expect(palette.lum, '고치기 전: 팔레트 바탕이 밝다').toBeGreaterThan(0.3);
            expect(controls.lum, '고치기 전: 글자 크기 막대 바탕이 밝다').toBeGreaterThan(0.3);
            return;
        }
        for (const [name, b] of [
            ['확대 막대', zoomBar],
            ['팔레트', palette],
            ['글자 크기 막대', controls]
        ] as const) {
            expect(b.lum, `${name} 바탕이 어둡다: ${describe(name, b)}`).toBeLessThan(0.1);
            expect(b.icons, `${name} 안에 아이콘이 있다`).toBeGreaterThan(0);
            expect(b.minIconRatio, `${name} 아이콘이 바탕과 구분된다(3:1 이상): ${describe(name, b)}`).toBeGreaterThanOrEqual(3);
        }
        // 마우스를 올린 팔레트 항목(강조색)도 바탕과 3:1 이상
        expect(hover, '마우스를 올린 팔레트 항목').not.toBeNull();
        const barLum = palette.lum;
        const [hi, lo] = [hover!.lum, barLum].sort((p, q) => q - p);
        expect((hi + 0.05) / (lo + 0.05), `강조색 ${hover!.color} 대비`).toBeGreaterThanOrEqual(3);
    });

    test('밝은 테마에서는 막대 색이 예전 그대로다', async ({ page }) => {
        await page.setViewportSize(VIEWPORT);
        await login(page, 'light');
        await openDefinition(page);
        await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-mode'))).toBe('light');
        const zoomBar = await measure(page, BARS.zoomBar);
        await shot(page, '04-light-read-mode');
        await editMode(page);
        const palette = await measure(page, BARS.palette);
        const controls = await measure(page, BARS.controls);
        await shot(page, '05-light-edit-mode');
        expect(zoomBar.bg).toBe(LIGHT.zoomBar);
        expect(palette.bg).toBe(LIGHT.palette);
        expect(controls.bg).toBe(LIGHT.controls);
        for (const [name, b] of [
            ['확대 막대', zoomBar],
            ['팔레트', palette],
            ['글자 크기 막대', controls]
        ] as const) {
            expect(b.minIconRatio, `${name} 아이콘 대비(밝은 테마): ${describe(name, b)}`).toBeGreaterThanOrEqual(3);
        }
    });

    test('좁은 창(1024) 밤 테마에서도 확대 막대가 어두운 바탕이다', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !NARROW, 'E2E_NARROW_VIEWPORT 가 있을 때만');
        // 1024 폭에서는 오른쪽 정의 패널(✏️ 단추)이 접혀 읽기 모드로만 열린다 — 읽기 모드 확대 막대를 본다
        await page.setViewportSize(NARROW!);
        await login(page, 'dark');
        await openDefinition(page);
        const zoomBar = await measure(page, BARS.zoomBar);
        await shot(page, 'w1-narrow-dark-read');
        expect(zoomBar.lum, describe('확대 막대', zoomBar)).toBeLessThan(0.1);
        expect(zoomBar.minIconRatio, describe('확대 막대', zoomBar)).toBeGreaterThanOrEqual(3);
    });

    test('휴대폰 폭에서는 정의 편집기 대신 PC 안내가 보인다(밤 테마 — 설계 화면은 PC 전용)', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !PHONE, 'E2E_PHONE_VIEWPORT 가 있을 때만');
        await page.setViewportSize(PHONE!);
        await login(page, 'dark');
        await page.goto(`/definitions/${DEF_ID}`, { waitUntil: 'load' });
        await expect(page.getByText(/PC에서 열어/).first()).toBeVisible({ timeout: 60_000 });
        await page.waitForTimeout(1000);
        await shot(page, 'p1-phone-dark');
    });
});
