import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 밤 테마에서 읽기 전용(비활성) 폼 칸의 값이 보인다 (openspec change dark-readonly-form-contrast).
 *
 *  끝난 할 일 · 앞 단계 결과처럼 값을 고칠 수 없는 폼은 칸이 비활성(v-field--disabled)으로 그려진다.
 *  globalStyle.css 의 `.dynamic-form .v-field--disabled` 가 바탕을 #eaeaea 로 박아 두어, 밤 테마에서
 *  글자는 테마 글자색(밝은 색)인데 바탕은 밝은 회색이라 값이 거의 보이지 않았다.
 *  이 시험은 칸의 글자색과 「보이는 바탕」(칸 배경을 가장 가까운 불투명 조상 배경 위에 겹친 색)의 대비(WCAG)를 잰다.
 *
 * 두 가지로 잰다.
 *  1) 실제 빌드의 CSS — 로그인 화면의 실제 입력 칸(Vuetify VTextField)에 폼 · 비활성 표시(`.dynamic-form` ·
 *     `v-field--disabled`)를 붙여 잰다. 로그인 없이 돈다. 앱의 CSS 묶음(globalStyle · 토큰 · Vuetify 테마) 그대로다.
 *  2) 실제 화면 — 로그인해 끝난 할 일(E2E_TODO_ID)을 열어 폼의 비활성 칸을 잰다(계정 · 할 일이 있을 때만).
 *
 * 실행:
 *   E2E_FORMS=1 BASE_URL=http://127.0.0.1:5322 npx playwright test playwright/e2e/forms/dark-readonly-form-contrast.spec.ts
 *   E2E_EXPECT_BROKEN=1  고치기 전 빌드에서 밤 테마 대비가 낮은 것을 확인(비교용, 사진만)
 *   E2E_USER · E2E_PASS · E2E_TODO_ID  실제 화면 시험(끝난 할 일 — 폼 값이 들어 있는 것)
 *   E2E_VIEWPORT=1280x860 · E2E_PHONE_VIEWPORT=390x844 · E2E_SHOT_DIR
 */

const ON = process.env.E2E_FORMS === '1';
const EXPECT_BROKEN = process.env.E2E_EXPECT_BROKEN === '1';
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
const TODO_ID = process.env.E2E_TODO_ID || '';
const SHOT = process.env.E2E_SHOT_DIR || 'openspec/specs/form-readonly-theme/e2e/results/dark-readonly-form-contrast';
const size = (v: string | undefined, d: string) => {
    const [width, height] = (v || d).split('x').map(Number);
    return { width, height };
};
const VIEWPORT = size(process.env.E2E_VIEWPORT, '1280x860');
const PHONE = process.env.E2E_PHONE_VIEWPORT ? size(process.env.E2E_PHONE_VIEWPORT, '390x844') : null;
const PHASE = EXPECT_BROKEN ? 'before-fix' : 'after-fix';
test.skip(!ON, 'E2E_FORMS=1 + BASE_URL(vite preview 로 띄운 빌드) 필요');
mkdirSync(join(SHOT, PHASE), { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOT, PHASE, `${name}.png`) });

// 밝은 테마의 비활성 칸 바탕(고치기 전 값) — 밝은 테마는 그대로여야 한다
const LIGHT_BG = 'rgb(234, 234, 234)';
// 글자 대비 기준(WCAG AA 본문 4.5:1)
const MIN_TEXT = 4.5;

type Field = { bg: string; seen: number[]; text: string; ratio: number; value: string };

/** 비활성 칸마다 글자색 · 보이는 바탕 · 대비를 잰다. */
async function measureFields(page: Page, sel: string): Promise<Field[]> {
    return page.evaluate((s) => {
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
            const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
            return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
        };
        const ratio = (a: number[], b: number[]) => {
            const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
            return (x + 0.05) / (y + 0.05);
        };
        const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
        return [...document.querySelectorAll(s)].map((el) => {
            let base = [255, 255, 255];
            for (let p = el.parentElement; p; p = p.parentElement) {
                const c = parse(getComputedStyle(p).backgroundColor);
                if (c[3] > 0.95) {
                    base = c.slice(0, 3);
                    break;
                }
            }
            const bgRaw = getComputedStyle(el).backgroundColor;
            const seen = over(parse(bgRaw), base).map(Math.round);
            const input = el.querySelector('input, textarea, .v-select__selection-text, .v-field__input') as HTMLElement | null;
            const cs = getComputedStyle(input || el);
            // 입력 칸 글자는 -webkit-text-fill-color 가 있으면 그것이 그려진다
            const fill = cs.getPropertyValue('-webkit-text-fill-color');
            const textRaw = fill && fill !== cs.color && !fill.includes('currentcolor') ? fill : cs.color;
            const text = over(parse(textRaw), seen);
            const value = (input as HTMLInputElement)?.value ?? input?.textContent ?? '';
            // 칸 안에 뜬 이름표(라벨)가 있으면 그 글자도 같은 바탕 위에서 잰다 — 더 낮은 쪽을 대비로
            let best = ratio(text, seen);
            el.querySelectorAll('.v-field-label, .v-label').forEach((lab) => {
                const r = (lab as HTMLElement).getBoundingClientRect();
                const span = lab.querySelector('span') || lab;
                if (r.width && r.height) best = Math.min(best, ratio(over(parse(getComputedStyle(span).color), seen), seen));
            });
            return { bg: bgRaw, seen, text: textRaw, ratio: Math.round(best * 100) / 100, value: String(value).slice(0, 40) };
        });
    }, sel);
}

async function boxNote(page: Page, text: string) {
    await page.evaluate((t) => {
        const box = document.createElement('pre');
        box.textContent = t;
        box.style.cssText =
            'position:fixed;right:16px;bottom:16px;margin:0;padding:10px 14px;font:13px/1.5 monospace;background:#fffbe6;color:#5c4400;border:2px solid #d4a017;border-radius:8px;white-space:pre-wrap;z-index:99999;max-width:520px';
        document.body.appendChild(box);
    }, text);
}

async function withAppearance(page: Page, appearance: 'dark' | 'light' | 'sky') {
    await page.addInitScript((ap) => {
        try {
            localStorage.setItem('pg-appearance', ap);
        } catch (e) {
            /* 저장소가 막힌 환경 */
        }
    }, appearance);
}

/**
 * 로그인 화면의 실제 이메일 칸(VTextField 가 그린 DOM)을 복사해 「폼 안의 비활성 칸」으로 만든다.
 * 원래 칸은 Vue 가 다시 그리며 class 를 덮으므로, 복사본을 `.dynamic-form` 상자에 넣고 비활성 표시만 붙인다.
 * 같은 테마 상자(v-application) 안이라 앱의 CSS 가 그대로 걸린다.
 */
async function readonlyLoginField(page: Page) {
    await page.goto('/auth/login', { waitUntil: 'load' });
    await page.locator('.cp-id input').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(800);
    await page.evaluate(() => {
        const src = document.querySelector('.cp-id') as HTMLElement;
        const clone = src.cloneNode(true) as HTMLElement;
        clone.classList.add('v-input--disabled');
        clone.querySelector('.v-field')!.classList.add('v-field--disabled', 'v-field--active', 'v-field--dirty');
        const input = clone.querySelector('input') as HTMLInputElement;
        input.value = '2026-12-19 · 가나정밀 구매 요청 · 1,250,000원';
        input.disabled = true;
        const wrap = document.createElement('div');
        wrap.className = 'dynamic-form';
        wrap.setAttribute('data-test', 'readonly-form');
        wrap.appendChild(clone);
        src.parentElement!.insertBefore(wrap, src);
        wrap.scrollIntoView({ block: 'center' });
    });
    await page.waitForTimeout(300);
}

test.describe('밤 테마 · 읽기 전용 폼 칸 대비', () => {
    test.use({ viewport: VIEWPORT, locale: 'ko-KR' });

    test('실제 빌드의 CSS — 밤 테마 비활성 칸 글자가 바탕과 구분된다', async ({ page }) => {
        await withAppearance(page, 'dark');
        await readonlyLoginField(page);
        await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
        const [f] = await measureFields(page, '.dynamic-form .v-field--disabled');
        await boxNote(page, `밤 테마 · 비활성 칸\n바탕 ${f.bg} → 보이는 색 rgb(${f.seen.join(',')})\n글자 ${f.text}\n대비 ${f.ratio}`);
        await shot(page, 'css-01-dark-login-field');
        if (EXPECT_BROKEN) {
            expect(f.bg).toBe(LIGHT_BG);
            expect(f.ratio, '고치기 전에는 밝은 바탕 위 밝은 글자').toBeLessThan(MIN_TEXT);
        } else {
            expect(f.ratio, `대비 ${f.ratio} (바탕 rgb(${f.seen}) · 글자 ${f.text})`).toBeGreaterThanOrEqual(MIN_TEXT);
            expect(f.bg, '밤 테마에서 밝은 회색 바탕이 남음').not.toBe(LIGHT_BG);
        }
    });

    // 라이트 · 스카이는 같은 data-mode="light" 라 같은 값이어야 한다
    for (const appearance of ['light', 'sky'] as const) {
        test(`실제 빌드의 CSS — ${appearance} 테마 비활성 칸은 예전 그대로다`, async ({ page }) => {
            await withAppearance(page, appearance);
            await readonlyLoginField(page);
            await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
            await expect(page.locator('html')).toHaveAttribute('data-appearance', appearance);
            const [f] = await measureFields(page, '.dynamic-form .v-field--disabled');
            await boxNote(page, `${appearance} 테마 · 비활성 칸\n바탕 ${f.bg}\n글자 ${f.text}\n대비 ${f.ratio}`);
            await shot(page, appearance === 'light' ? 'css-02-light-login-field' : 'css-04-sky-login-field');
            expect(f.bg).toBe(LIGHT_BG);
            expect(f.ratio).toBeGreaterThanOrEqual(MIN_TEXT);
        });
    }

    test('실제 화면 — 끝난 할 일의 폼 칸이 밤 테마에서 읽힌다', async ({ page }) => {
        test.skip(!USER || !PASS || !TODO_ID, 'E2E_USER · E2E_PASS · E2E_TODO_ID(끝난 할 일) 필요');
        for (const appearance of ['dark', 'light'] as const) {
            await withAppearance(page, appearance);
            await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
            if (/\/auth\/login/.test(page.url())) {
                await page.locator('.cp-id input').fill(USER!);
                await page.locator('.cp-pwd input').fill(PASS!);
                await page.locator('.cp-login').click();
                await expect(page).toHaveURL(/\/definition-map|\/chat|\/main/, { timeout: 60_000 });
            }
            await page.goto(`/todolist/${TODO_ID}`, { waitUntil: 'load' });
            await page.locator('.dynamic-form .v-field--disabled').first().waitFor({ timeout: 60_000 });
            await page.waitForTimeout(1500);
            const fields = await measureFields(page, '.dynamic-form .v-field--disabled');
            expect(fields.length).toBeGreaterThan(0);
            const worst = fields.reduce((a, b) => (a.ratio <= b.ratio ? a : b));
            await boxNote(
                page,
                `${appearance} · 비활성 칸 ${fields.length}개\n가장 낮은 대비 ${worst.ratio} (바탕 rgb(${worst.seen}) · 글자 ${worst.text})`
            );
            await shot(page, `todo-${appearance}`);
            if (appearance === 'light') {
                for (const f of fields) expect(f.bg).toBe(LIGHT_BG);
            } else if (EXPECT_BROKEN) {
                expect(worst.ratio).toBeLessThan(MIN_TEXT);
                continue;
            }
            for (const f of fields) expect(f.ratio, `${f.value}: ${f.ratio}`).toBeGreaterThanOrEqual(MIN_TEXT);
        }
    });
});

test.describe('휴대폰 · 밤 테마', () => {
    test.skip(!PHONE, 'E2E_PHONE_VIEWPORT 가 있을 때만');
    test.use({ viewport: PHONE || VIEWPORT, locale: 'ko-KR', isMobile: true, hasTouch: true });

    test('실제 빌드의 CSS — 휴대폰 폭 밤 테마 비활성 칸', async ({ page }) => {
        await withAppearance(page, 'dark');
        await readonlyLoginField(page);
        const [f] = await measureFields(page, '.dynamic-form .v-field--disabled');
        await boxNote(page, `휴대폰 · 밤 테마\n보이는 바탕 rgb(${f.seen.join(',')})\n대비 ${f.ratio}`);
        await shot(page, 'css-03-phone-dark-login-field');
        if (EXPECT_BROKEN) expect(f.ratio).toBeLessThan(MIN_TEXT);
        else expect(f.ratio).toBeGreaterThanOrEqual(MIN_TEXT);
    });
});
