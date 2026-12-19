import { expect, test, type Page } from '@playwright/test';
import http from 'node:http';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * vite preview 에서 화면 주소를 새로 고쳐도 앱이 열린다 (openspec change vite-preview-proxy).
 *
 *  `vite preview` 는 `server.proxy` 를 그대로 물려받는다. 게이트웨이 프록시 키가 글자 머리 맞춤이라
 *  `/instance` 가 `/instancelist/…` · `/instance-viewer/…` 를, `/version` 이 `/version-comparison` 을,
 *  `/definition` 이 `/definition-map`(Accept 에 text/html 이 없을 때) 을 게이트웨이로 보내 500 이 났다.
 *  이 시험은 실제로 빌드한 앱을 preview 로 띄워, 화면 주소는 앱(index.html)이 받고 API 경로는 게이트웨이로 가는지 본다.
 *
 * 실행:
 *   1) 이 작업 트리를 빌드해 preview 로 띄운다 — 게이트웨이 자리에는 이 시험이 띄우는 대역(E2E_GATEWAY_STUB_PORT)을 둔다.
 *      VITE_SUPABASE_URL=.. VITE_SUPABASE_KEY=.. npx vite build --outDir <dist>
 *      VITE_UENGINE_GATEWAY_URL=http://127.0.0.1:18088 npx vite preview --outDir <dist> --port 5312 --strictPort
 *   2) E2E_PREVIEW=1 BASE_URL=http://127.0.0.1:5312 E2E_GATEWAY_STUB_PORT=18088 \
 *        npx playwright test playwright/e2e/vite-preview/preview-screen-refresh.spec.ts
 *   E2E_EXPECT_BROKEN=1  고치기 전 빌드(게이트웨이 없이 띄움)에서 화면 주소가 500 인 것을 확인(비교용, 사진만)
 *   E2E_USER · E2E_PASS  로그인한 채 인스턴스 목록 · 정의 체계도를 새로 고친다(없으면 그 시험만 건너뜀)
 *   E2E_SHOT_DIR · E2E_VIEWPORT=1440x860
 *
 * 대역: 로컬에는 uEngine 게이트웨이(:8088)가 없어, API 경로가 게이트웨이로 가는지는 이 시험이 띄우는 작은 HTTP 서버
 *       (받은 주소를 JSON 으로 돌려줌)로 확인한다. 화면 주소 쪽은 대역 없이 실제 빌드 그대로다.
 */

const ON = process.env.E2E_PREVIEW === '1';
const EXPECT_BROKEN = process.env.E2E_EXPECT_BROKEN === '1';
const STUB_PORT = Number(process.env.E2E_GATEWAY_STUB_PORT || 0);
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
const SHOT = process.env.E2E_SHOT_DIR || 'openspec/specs/dev-preview-routing/e2e/results/vite-preview-proxy';
const [VW, VH] = (process.env.E2E_VIEWPORT || '1440x860').split('x').map(Number);
test.use({ viewport: { width: VW, height: VH }, locale: 'ko-KR' });
test.skip(!ON, 'E2E_PREVIEW=1 + BASE_URL(vite preview 로 띄운 빌드) 필요');

mkdirSync(SHOT, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOT, `${name}.png`) });

// 500 의 본문은 비어 있어(text/plain) 화면이 하얗기만 하다 — 사진에 잰 값을 상자로 남긴다
async function labelResponse(page: Page, text: string) {
    await page.evaluate((t) => {
        const box = document.createElement('pre');
        box.textContent = t;
        box.style.cssText =
            'position:fixed;left:24px;top:24px;margin:0;padding:14px 18px;font:15px/1.5 monospace;background:#fff3f0;color:#7a1c0c;border:2px solid #d4380d;border-radius:8px;white-space:pre-wrap;z-index:99999';
        (document.body || document.documentElement).appendChild(box);
    }, text);
}

// 고치기 전 preview 에서 게이트웨이로 가던 화면 주소(브라우저 새로 고침 · Accept: text/html)
const BROKEN_ON_RELOAD = ['/instancelist/running', '/instance-viewer/abc', '/instance-toplist', '/version-comparison'];
// Accept 에 text/html 이 없는 요청(curl · 준비 확인 · 녹화 도구의 대기)으로도 열어 보는 화면 주소 — 예전에는 /definition 우회가 text/html 만 봤다
const SCREENS_ANY_ACCEPT = ['/definition-map', '/definitions/purchase_request', '/definitions-tree', ...BROKEN_ON_RELOAD];
// 고치기 전에도 열리던 화면 — 바뀌지 않았는지 본다
const ALREADY_OK = ['/todolist', '/definition-map'];

async function appMounted(page: Page) {
    // 앱이 그려지면 #app 아래에 무엇이든 생긴다(로그인 전이면 로그인 화면, 로그인 뒤면 그 화면)
    await expect(page.locator('#app > *').first()).toBeAttached({ timeout: 60_000 });
    await expect(page.locator('body')).not.toContainText('Internal Server Error');
}

test.describe('vite preview — 화면 주소와 API 경로', () => {
    let stub: http.Server | null = null;
    const seen: string[] = [];

    test.beforeAll(async () => {
        if (!STUB_PORT || EXPECT_BROKEN) return;
        stub = http.createServer((req, res) => {
            seen.push(req.url || '');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ from: 'gateway-stub', method: req.method, url: req.url }));
        });
        await new Promise<void>((resolve) => stub!.listen(STUB_PORT, '127.0.0.1', () => resolve()));
    });
    test.afterAll(async () => {
        if (stub) await new Promise((resolve) => stub!.close(resolve));
    });

    test('고치기 전: 화면 주소를 새로 고치면 500 (비교용)', async ({ page }) => {
        test.skip(!EXPECT_BROKEN, '고치기 전 빌드에서만(E2E_EXPECT_BROKEN=1)');
        for (const [i, url] of BROKEN_ON_RELOAD.entries()) {
            const res = await page.goto(url, { waitUntil: 'load' });
            expect(res?.status(), url).toBe(500);
            await labelResponse(
                page,
                `새로 고침: ${url}\n응답: HTTP ${res?.status()} · ${res?.headers()['content-type'] || '-'} · 본문 ${
                    (await res?.text())?.length ?? 0
                }자\n(vite preview 가 이 화면 주소를 게이트웨이로 보냄)`
            );
            await shot(page, `before-fix/${String(i + 1).padStart(2, '0')}-reload${url.replace(/[/?=]/g, '_')}`);
        }
        for (const url of ['/definition-map', '/definitions/purchase_request']) {
            const res = await page.request.get(url, { headers: { accept: '*/*' } });
            expect(res.status(), `${url} (Accept */*)`).toBe(500);
        }
        for (const url of ALREADY_OK) {
            const res = await page.goto(url, { waitUntil: 'load' });
            expect(res?.status(), url).toBe(200);
        }
    });

    test('화면 주소를 열고 새로 고쳐도 앱이 열린다', async ({ page }) => {
        test.skip(EXPECT_BROKEN, '고친 빌드에서');
        for (const [i, url] of [...BROKEN_ON_RELOAD, ...ALREADY_OK].entries()) {
            const first = await page.goto(url, { waitUntil: 'load' });
            expect(first?.status(), url).toBe(200);
            expect(first?.headers()['content-type'] || '', url).toContain('text/html');
            await appMounted(page);
            const again = await page.reload({ waitUntil: 'load' });
            expect(again?.status(), `${url} 새로 고침`).toBe(200);
            await appMounted(page);
            if (i >= 4) continue;
            await page.waitForTimeout(800);
            await labelResponse(
                page,
                `새로 고침: ${url}\n응답: HTTP ${again?.status()} · ${again?.headers()['content-type'] || '-'} → 앱이 그려짐\n지금 주소: ${
                    new URL(page.url()).pathname
                }${USER ? '' : ' (로그인 전이라 로그인 화면)'}`
            );
            await shot(page, `after-fix/${String(i + 1).padStart(2, '0')}-reload${url.replace(/[/?=]/g, '_')}`);
        }
    });

    test('Accept 에 text/html 이 없어도 화면 주소는 index.html 이다', async ({ page }) => {
        test.skip(EXPECT_BROKEN, '고친 빌드에서');
        for (const url of SCREENS_ANY_ACCEPT) {
            const res = await page.request.get(url, { headers: { accept: '*/*' } });
            expect(res.status(), url).toBe(200);
            expect(await res.text(), url).toContain('<div id="app"');
        }
    });

    test('API 경로는 예전처럼 게이트웨이로 간다(게이트웨이 대역)', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !STUB_PORT, 'E2E_GATEWAY_STUB_PORT 와 그 포트를 게이트웨이로 띄운 preview 필요');
        const api = [
            '/definition/map',
            '/definition?basePath=a',
            '/versions/a.bpmn',
            '/version',
            '/instance/1/variables',
            '/instances/search/findAll?page=0&size=20',
            '/work-item/1',
            '/worklist/search/findToDo',
            '/download?path=a.txt'
        ];
        for (const url of api) {
            const res = await page.request.get(url, { headers: { accept: 'application/json, text/plain, */*' } });
            expect(res.status(), url).toBe(200);
            const body = await res.json();
            expect(body, url).toMatchObject({ from: 'gateway-stub', url });
        }
        // 주소창으로 연 /definition/…(text/html)은 예전처럼 앱이 받는다 — 이 change 가 바꾸지 않은 동작
        const nav = await page.request.get('/definition/raw/a.bpmn', { headers: { accept: 'text/html' } });
        expect(await nav.text()).toContain('<div id="app"');
        expect(seen).toEqual(api);
    });

    test('로그인한 채 인스턴스 목록 · 정의 체계도를 새로 고친다', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !USER || !PASS, 'E2E_USER · E2E_PASS 필요');
        await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
        await page.locator('.cp-id input').fill(USER!);
        await page.locator('.cp-pwd input').fill(PASS!);
        await page.locator('.cp-login').click();
        await expect(page).toHaveURL(/\/definition-map|\/chat|\/main/, { timeout: 60_000 });
        for (const [i, url] of ['/instancelist/running', '/definition-map'].entries()) {
            await page.goto(url, { waitUntil: 'load' });
            const res = await page.reload({ waitUntil: 'load' });
            expect(res?.status(), url).toBe(200);
            await expect(page).toHaveURL(new RegExp(url.replace(/\//g, '\\/')));
            await page.waitForTimeout(2500);
            await shot(page, `after-fix/login-${String(i + 1).padStart(2, '0')}${url.replace(/[/?=]/g, '_')}`);
        }
    });
});
