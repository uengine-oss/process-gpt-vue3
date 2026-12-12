/**
 * 설정 › MCP 서버 › 「새 MCP 서버 추가」 — 붙여 넣은 서버를 모두 등록 (F-MI-01 ~ 03) — 2026-12-13
 *
 *   - 예전: {"mcpServers": {"a": …, "b": …}} 를 붙여 넣고 「추가」를 누르면 첫 서버(a)만 저장되고 b 는 알림 없이 버려졌다.
 *   - 지금: 들어 있는 서버를 모두 등록하고 몇 개를 넣었는지 알린다. 이미 있는 이름은 덮어쓰지 않고 건너뛰며 그 이름을 알린다.
 *     넣을 것이 하나도 없으면 저장하지 않고 창을 그대로 둔다.
 *
 * 실제 백엔드에 붙은 이 작업 트리의 개발 서버를 연다(가로채지 않음). 서버 주소는 연결되지 않는 http://127.0.0.1:9/… 만 쓴다
 * (검증은 실패로 보이는 것이 정상). 시작할 때 시험 테넌트의 MCP 설정을 기억해 두고 끝에 그 값으로 되돌린다 —
 * 테넌트에 이 시험 이름(e2e-mi-*)이 이미 있으면 건너뛴다.
 *
 * 실행(시험 테넌트 전용 개발 서버 예):
 *   UX_BASE_URL=http://127.0.0.1:5291 UX_ACCOUNTS=<{admin:{email,password}} 파일> MI_SHOTS=<사진 폴더> \
 *   npx playwright test playwright/e2e/mcp-server-settings
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.UX_BASE_URL || 'http://127.0.0.1:5291';
const ACCOUNTS_PATH = (process.env.UX_ACCOUNTS || '~/.config/pgtut/local-accounts.json').replace(/^~/, os.homedir());
const accounts = fs.existsSync(ACCOUNTS_PATH) ? JSON.parse(fs.readFileSync(ACCOUNTS_PATH, 'utf8')) : null;
const SHOTS = process.env.MI_SHOTS || '';

const ALPHA = 'e2e-mi-alpha';
const BETA = 'e2e-mi-beta';
const GAMMA = 'e2e-mi-gamma';
const url = (name: string) => `http://127.0.0.1:9/${name}/mcp`;
const server = (name: string) => ({ type: 'streamable-http', url: url(name) });

test.use({ locale: 'ko-KR', viewport: { width: 1440, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] });
test.skip(!accounts, `계정 파일이 없습니다: ${ACCOUNTS_PATH}`);
test.describe.configure({ mode: 'serial' });

let page: Page;
let original: unknown = undefined;

async function shot(name: string) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    // 알림(스낵바)이 나타나는 전환이 끝난 뒤 찍는다
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

async function login(p: Page) {
    const a = accounts.admin;
    await p.goto(`${BASE}/auth/login`);
    await p.locator('input[type="password"]').waitFor({ timeout: 60_000 });
    await p.locator('input[type="text"], input[type="email"]').first().fill(a.email);
    await p.locator('input[type="password"]').first().fill(a.password);
    await p.locator('button').filter({ hasText: /^\s*(로그인|Sign In|Log In|Login)\s*$/i }).first().click();
    await p.waitForURL((u) => !u.pathname.startsWith('/auth/'), { timeout: 60_000 });
}

/** 지금 테넌트의 MCP 설정(앱이 쓰는 같은 클라이언트로 읽는다). */
async function readTenantMcp(p: Page) {
    return p.evaluate(async () => {
        const sb = (window as any).$supabase;
        const tenant = (window as any).$tenantName;
        const { data } = await sb.from('tenants').select('mcp').eq('id', tenant).maybeSingle();
        return data ? data.mcp : null;
    });
}

async function writeTenantMcp(p: Page, value: unknown) {
    await p.evaluate(async (v) => {
        const sb = (window as any).$supabase;
        const tenant = (window as any).$tenantName;
        await sb.from('tenants').update({ mcp: v }).eq('id', tenant);
    }, value);
}

async function openMcpTab() {
    await page.goto(`${BASE}/account-settings`);
    const tab = page.locator('.v-tab:visible').filter({ hasText: /^\s*MCP 서버\s*$/ }).first();
    await tab.waitFor({ timeout: 60_000 });
    await tab.click();
    await expect(page.locator('.add-mcp-server:visible, .mcp-monaco-editor:visible').first()).toBeVisible({ timeout: 30_000 });
}

/** 「새 MCP 서버 추가」를 열고 JSON 을 붙여 넣는다(클립보드 → 편집기). */
async function pasteNewJson(json: unknown) {
    const card = page.locator('.add-mcp-server:visible').first();
    if (await card.count()) await card.click();
    const editor = page.locator('.mcp-monaco-editor .monaco-editor').first();
    await expect(editor).toBeVisible({ timeout: 30_000 });
    await page.evaluate((text) => navigator.clipboard.writeText(text), JSON.stringify(json));
    await editor.click();
    await page.waitForTimeout(300);
    // 기본 글({"mcpServers": {}})을 모두 지우고 붙여 넣는다 — 편집기 단축키가 플랫폼마다 달라 둘 다 시도
    const lines = page.locator('.mcp-monaco-editor .view-lines').first();
    for (const combo of ['ControlOrMeta+A', 'Control+A', 'Meta+A']) {
        await page.keyboard.press(combo);
        await page.keyboard.press('Backspace');
        await page.waitForTimeout(200);
        if (!(await lines.innerText()).trim()) break;
    }
    await page.keyboard.press('ControlOrMeta+V');
    await page.waitForTimeout(800);
}

async function clickAdd() {
    await page.locator('.mcp-edit-col button:visible').filter({ hasText: /^\s*추가\s*$/ }).first().click();
}

function listItem(name: string) {
    // 목록은 이름을 단어마다 첫 글자를 대문자로 보여 준다(e2e-mi-alpha → E2e Mi Alpha)
    const shown = name
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    return page.locator('.mcp-server-list-box .v-list-item').filter({ hasText: shown });
}

test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await login(page);
    original = await readTenantMcp(page);
    const names = Object.keys(((original as any) || {}).mcpServers || {});
    test.skip(
        names.some((n) => n.startsWith('e2e-mi-')),
        '시험 테넌트에 이미 e2e-mi-* 서버가 있습니다 — 사람이 넣은 것일 수 있어 건드리지 않습니다'
    );
});

test.afterAll(async () => {
    if (page && original !== undefined) await writeTenantMcp(page, original);
    await page?.close();
});

test('F-MI-01 서버 두 개를 붙여 넣고 추가하면 둘 다 등록된다', async () => {
    await openMcpTab();
    await pasteNewJson({ mcpServers: { [ALPHA]: server('alpha'), [BETA]: server('beta') } });
    await shot('01-paste-two-servers');
    await clickAdd();
    await expect(page.locator('.v-snackbar:visible')).toContainText('MCP 서버 2개를 추가했습니다', { timeout: 20_000 });
    await expect(listItem(ALPHA)).toBeVisible();
    await expect(listItem(BETA)).toBeVisible();
    await shot('02-both-registered');
    const saved = (await readTenantMcp(page)) as any;
    expect(Object.keys(saved.mcpServers)).toEqual(expect.arrayContaining([ALPHA, BETA]));
    expect(saved.mcpServers[BETA].url).toBe(url('beta'));
});

test('F-MI-02 이미 있는 이름은 덮어쓰지 않고 건너뛰며 새 이름만 등록한다', async () => {
    await openMcpTab();
    await pasteNewJson({ mcpServers: { [ALPHA]: server('alpha-changed'), [GAMMA]: server('gamma') } });
    await clickAdd();
    const snack = page.locator('.v-snackbar:visible');
    await expect(snack).toContainText('MCP 서버 1개를 추가했습니다', { timeout: 20_000 });
    await expect(snack).toContainText(`이미 있는 이름이라 건너뜀: ${ALPHA}`);
    await expect(listItem(GAMMA)).toBeVisible();
    await shot('03-duplicate-skipped');
    const saved = (await readTenantMcp(page)) as any;
    expect(saved.mcpServers[ALPHA].url).toBe(url('alpha'));
    expect(saved.mcpServers[GAMMA].url).toBe(url('gamma'));
});

test('F-MI-03 넣을 서버가 없으면 저장하지 않고 창을 그대로 둔다', async () => {
    await openMcpTab();
    const before = JSON.stringify(await readTenantMcp(page));
    await pasteNewJson({ mcpServers: { [BETA]: server('beta-changed') } });
    await clickAdd();
    await expect(page.locator('.v-snackbar:visible')).toContainText(`이미 있는 이름이라 건너뜀: ${BETA}`, { timeout: 20_000 });
    await expect(page.locator('.mcp-monaco-editor .monaco-editor').first()).toBeVisible();
    await shot('04-nothing-to-add-editor-stays');
    expect(JSON.stringify(await readTenantMcp(page))).toBe(before);
});
