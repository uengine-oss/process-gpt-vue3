import { expect, test, type Browser, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/**
 * LIVE e2e — 보안 판 올림 뒤 주요 화면 회귀 (openspec change security-scan-fixes).
 *
 *  vue 3.2.31 → 3.5 · vuetify 3.4.10 → 3.6 · vue-i18n 9 → 11 · exceljs 의존성(unzipper · uuid) 고친 판.
 *  실제 앱(작업 트리 vite build → vite preview · 로컬 Supabase · 시험 테넌트)에 로그인해 주요 화면과 기능을 돌리고,
 *  화면마다 사진과 콘솔 · 페이지 오류를 남긴다. 고치기 전 빌드에서 같은 시험을 돌려 남긴 오류 목록(E2E_BASELINE)이
 *  있으면, 고친 빌드에서 새로 생긴 오류가 없는지도 본다.
 *
 * 실행:
 *   E2E_LIVE=1 E2E_USER=<시험관리자> E2E_PASS_FILE=<계정 파일(json, password)> BASE_URL=http://127.0.0.1:5342 E2E_LABEL=after \
 *   E2E_BASELINE=<고치기 전 빌드의 errors-before.json> npx playwright test playwright/e2e/security-scan-fixes/upgrade-regression.spec.ts
 *   E2E_LABEL=before   고치기 전 빌드 — 사진 · 오류 목록만 남기고 회귀 판정은 건너뛴다(비교 기준을 만든다)
 *   E2E_EXPECT_BROKEN=1  vue 3.5 + vuetify 3.4.10 대조 빌드 — 목록 안 activator 가 렌더 오류를 내는 것을 확인한다
 *   E2E_SHOT_DIR · E2E_VIEWPORT=1440x860
 *
 * 전제: 시험 테넌트 전용 계정으로 돌린다. 시험 정의 `ssf_leave_request`(지어낸 회사 가나정밀 「휴가 신청」 — fixtures/)를
 *  시험이 넣고(upsert), 정의의 편집 잠금을 지운다. 실행 시험은 completion(DEFAULT_TENANT_ID=시험 테넌트)이 떠 있어야 한다.
 *  한국어 화면 기준.
 */

const LIVE = process.env.E2E_LIVE === '1';
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS || (process.env.E2E_PASS_FILE ? JSON.parse(readFileSync(process.env.E2E_PASS_FILE, 'utf8')).password : '');
const LABEL = process.env.E2E_LABEL || 'after';
const BEFORE = LABEL === 'before';
const EXPECT_BROKEN = process.env.E2E_EXPECT_BROKEN === '1';
const BASELINE = process.env.E2E_BASELINE || '';
const ROOT = process.env.E2E_SHOT_DIR || 'openspec/specs/dependency-security/e2e/results/security-scan-fixes';
const SHOT = join(ROOT, LABEL);
const [VW, VH] = (process.env.E2E_VIEWPORT || '1440x860').split('x').map(Number);
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(HERE, 'fixtures', 'ssf-leave-request.json'), 'utf8'));
const TENANT = process.env.E2E_TENANT || 'oqtfix';
const require_ = createRequire(join(process.cwd(), 'package.json'));
const STAMP = new Date().toISOString().slice(5, 16).replace(/[-T:]/g, '');
const RENAMED = `휴가 신청서 작성(${LABEL})`;
const MESSAGE = `보안 판 올림 회귀 시험 메시지 ${LABEL} ${STAMP}`;

mkdirSync(SHOT, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOT, `${name}.png`) });

/** 콘솔 · 페이지 오류 — 첫 줄만, 빌드마다 다른 해시 · 포트 · uuid 는 지운다(두 빌드 비교용). */
const errors: { where: string; kind: string; text: string }[] = [];
const norm = (s: string) =>
    s
        .split('\n')[0]
        .replace(/https?:\/\/127\.0\.0\.1:\d+/g, '')
        .replace(/-[A-Za-z0-9_-]{8}\.js/g, '.js')
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
        .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, '<time>')
        .slice(0, 200);
function watch(page: Page, where: () => string) {
    page.on('pageerror', (e) => errors.push({ where: where(), kind: 'pageerror', text: norm(e.message) }));
    page.on('console', (m) => {
        if (m.type() === 'error') errors.push({ where: where(), kind: 'console', text: norm(m.text()) });
    });
}
let step = 'login';
const renderErrors = () => errors.filter((e) => /\[Vue Error Handler\] 에러 발생|Cannot convert object to primitive value/.test(e.text));

async function login(page: Page) {
    await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
    await page.locator('.cp-id input').fill(USER!);
    await page.locator('.cp-pwd input').fill(PASS!);
    await page.locator('.cp-login').click();
    await expect(page).toHaveURL(/\/definition-map|\/chat|\/main|\/todolist/, { timeout: 60_000 });
    await page.waitForTimeout(2500);
}

/** 화면 주소 새로 고침은 preview 의 API 프록시(/definition · /instance …)에 걸릴 수 있어 앱 안 라우터로 옮긴다. */
async function go(page: Page, path: string, wait = 3500) {
    step = path;
    await page.evaluate((p) => (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$router.push(p), path);
    await page.waitForTimeout(wait);
}

async function seed(page: Page) {
    const res = await page.evaluate(
        async ({ fx, tenant }) => {
            const sb = (window as any).$supabase;
            await sb.from('lock').delete().eq('id', fx.id);
            await sb.from('proc_def').delete().eq('id', fx.id).eq('tenant_id', tenant);
            await sb.from('form_def').delete().eq('proc_def_id', fx.id).eq('tenant_id', tenant);
            await sb.from('todolist').delete().eq('proc_def_id', fx.id).eq('tenant_id', tenant);
            await sb.from('bpm_proc_inst').delete().eq('proc_def_id', fx.id).eq('tenant_id', tenant);
            const a = await sb
                .from('proc_def')
                .insert({ id: fx.id, name: fx.name, definition: fx.definition, bpmn: fx.bpmn, tenant_id: tenant, type: 'bpmn', isdeleted: false });
            const b = await sb.from('form_def').insert(fx.forms.map((f: any) => ({ ...f, proc_def_id: fx.id, tenant_id: tenant })));
            return { a: a.error?.message || 'ok', b: b.error?.message || 'ok' };
        },
        { fx: FIXTURE, tenant: TENANT }
    );
    expect(res, '시험 정의 · 폼을 넣는다').toEqual({ a: 'ok', b: 'ok' });
}

/** 본문 글 — 관리 콘솔처럼 .v-main 이 없는 배치도 있다 */
const mainText = (page: Page) =>
    page.evaluate(() => ((document.querySelector('.v-main') as HTMLElement) || document.body).innerText || '');

/** 아이콘 단추는 글자가 없어 아이콘 이름으로 찾는다 */
async function iconButton(page: Page, needle: string) {
    const buttons = page.locator('.v-btn:visible');
    const idx = await buttons.evaluateAll((els, n) => els.findIndex((e) => e.innerHTML.includes(n)), needle);
    return idx >= 0 ? buttons.nth(idx) : null;
}

async function buildXlsx(): Promise<Buffer> {
    const ExcelJS = require_('exceljs');
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Activity');
    sheet.addRow(['가나정밀 구매 요청 프로세스']);
    sheet.addRow([]);
    sheet.addRow([]);
    sheet.addRow([]);
    sheet.addRow(['No', 'Activity 명', '상세 업무 Description', '담당조직', '유형', '선행', '후행', '메모']);
    sheet.addRow(['1', '구매 요청서 작성', '필요 물품과 수량을 적는다', '요청 부서', '', '', '2', '']);
    sheet.addRow(['2', '예산 확인', '남은 예산을 본다', '재무팀', '게이트웨이', '1', '3, 4', '예산 부족이면 반려']);
    sheet.addRow(['3', '발주', '공급사에 발주서를 보낸다', '구매팀', '', '2', '', '']);
    sheet.addRow(['4', '반려 통보', '요청 부서에 사유를 알린다', '재무팀', '', '2', '', '']);
    return Buffer.from(await wb.xlsx.writeBuffer());
}

test.describe('보안 판 올림 뒤 주요 화면', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(!LIVE || !USER || !PASS, 'E2E_LIVE=1 · E2E_USER · E2E_PASS(또는 E2E_PASS_FILE) 가 있어야 함');
    test.setTimeout(240_000);

    let page: Page;
    test.beforeAll(async ({ browser }: { browser: Browser }) => {
        const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', acceptDownloads: true });
        page = await ctx.newPage();
        watch(page, () => step);
    });
    test.afterAll(async () => {
        writeFileSync(join(ROOT, `errors-${LABEL}.json`), JSON.stringify(errors, null, 1));
        await page?.context().close();
    });

    test('로그인 화면 — 제목 글꼴이 올리기 전과 같은 고딕 체인이다', async () => {
        await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
        await page.locator('.cp-id input').waitFor();
        await page.waitForTimeout(1500);
        const title = page.locator('.text-h2').first();
        const font = await title.evaluate((el) => getComputedStyle(el).fontFamily);
        await shot(page, '01-login');
        expect(font, `로그인 제목 글꼴: ${font}`).toMatch(/Anthropic Sans|system-ui/);
        expect(font).not.toMatch(/Serif|Georgia/);
        await login(page);
        await shot(page, '02-landing');
        await seed(page);
    });

    const ROUTES: [string, string][] = [
        ['/todolist', '03-todolist'],
        ['/definition-map', '04-definition-map'],
        ['/chats', '05-chats'],
        ['/account-settings', '06-account-settings'],
        ['/admin-console', '07-admin-console'],
        ['/process-architecture', '08-process-architecture'],
        ['/organization', '09-organization'],
        ['/calendar', '10-calendar']
    ];
    test('주요 화면이 그려진다', async () => {
        for (const [path, name] of ROUTES) {
            await go(page, path);
            const text = await mainText(page);
            await shot(page, name);
            expect(text.trim().length, `${path} 화면에 내용이 있다`).toBeGreaterThan(5);
        }
        if (EXPECT_BROKEN) {
            expect(renderErrors().length, '대조 빌드(vuetify 3.4.10)는 렌더 오류를 낸다').toBeGreaterThan(0);
        } else if (!BEFORE) {
            expect(renderErrors(), '렌더 오류가 없다').toEqual([]);
        }
    });

    test('목록 안 툴팁(v-for 속 #activator)이 뜨고, 눌러 옮긴 화면이 그려진다', async () => {
        await go(page, '/todolist');
        // 왼쪽 메뉴의 에이전트 동료 · 사람 동료 — <v-tooltip v-for> 의 activator 에 v-bind="props" (AgentList · SidebarUserList).
        // vuetify 3.4 + vue 3.5 에서는 여기의 activator ref 가 배열이 되어 VOverlay 가 렌더 오류를 냈다.
        const items = page.locator('.v-navigation-drawer :is(.agent-items .agent-item, .user-items .user-item)');
        const n = await items.count();
        expect(n, '목록 항목이 있다').toBeGreaterThan(1);
        const seen: string[] = [];
        for (let i = 0; i < Math.min(n, 3); i++) {
            await items.nth(i).scrollIntoViewIfNeeded();
            await items.nth(i).hover();
            const tip = page.locator('.v-tooltip > .v-overlay__content:visible').last();
            await tip.waitFor({ state: 'visible', timeout: 5000 });
            seen.push((await tip.innerText()).trim());
            if (i === 0) {
                await page.waitForTimeout(600);
                await shot(page, '11-sidebar-tooltip');
            }
            await page.mouse.move(VW - 10, VH - 10);
            await page.waitForTimeout(400);
        }
        expect(seen.every((t) => t.length > 0), `툴팁 글: ${seen.join(' · ')}`).toBe(true);
        const before = page.url();
        await page.locator('.v-navigation-drawer .user-items .user-item').first().click();
        await page.waitForTimeout(3500);
        await shot(page, '12-sidebar-navigated');
        expect(page.url(), '사람 동료를 누르면 대화 화면으로 옮긴다').not.toBe(before);
        // 화면 갱신이 멈추지 않았는지 — 다른 화면으로 옮겨 그 내용이 그려지는지 본다
        await go(page, '/todolist');
        expect((await mainText(page)).trim().length, '옮긴 화면이 그려진다').toBeGreaterThan(5);
        if (EXPECT_BROKEN) expect(renderErrors().length, '대조 빌드는 VTooltip 렌더 오류를 낸다').toBeGreaterThan(0);
        else if (!BEFORE) expect(renderErrors(), '렌더 오류가 없다').toEqual([]);
    });

    test('언어를 영어로 바꾸면 화면 글이 바뀌고, 다시 한국어로 돌아온다', async () => {
        await go(page, '/todolist');
        // 왼쪽 메뉴 칸 제목(대화목록 · 인스턴스 · 에이전트 동료 …) — 상대 시각 같은 바뀌는 글은 빼고 본다
        const headers = () =>
            page.evaluate(() => [...document.querySelectorAll('.v-navigation-drawer .cp-menu')].map((e) => (e as HTMLElement).innerText.trim()).filter(Boolean));
        const ko = await headers();
        await page.evaluate(() => ((window as any).$i18n.global.locale = 'en'));
        await page.waitForTimeout(1500);
        const en = await headers();
        await shot(page, '13-locale-en');
        await page.evaluate(() => ((window as any).$i18n.global.locale = 'ko'));
        await page.waitForTimeout(1500);
        const back = await headers();
        expect(ko.length, '칸 제목이 있다').toBeGreaterThan(3);
        expect(en, '영어 화면 글이 한국어와 다르다').not.toEqual(ko);
        expect(en.join(' '), `영어 칸 제목: ${en.join(' · ')}`).toMatch(/[A-Za-z]{4,}/);
        expect(back, '한국어로 돌아온다').toEqual(ko);
    });

    test('정의를 열면 시험 정의의 작업이 그림에 보인다', async () => {
        await page.evaluate((id) => (window as any).$supabase.from('lock').delete().eq('id', id), FIXTURE.id);
        await go(page, `/definitions/${FIXTURE.id}`, 1000);
        await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(3500);
        const labels = await page.evaluate(() =>
            [...document.querySelectorAll('.djs-container text')].map((t) => (t.textContent || '').trim()).filter(Boolean)
        );
        await shot(page, '14-definition');
        for (const name of ['휴가 신청서 작성', '팀장 검토', '휴가 등록']) expect(labels.join('|'), `${name} 가 그림에 있다`).toContain(name);
    });

    test('편집 모드에서 작업 이름을 바꿔 저장하면 정의 XML 에 남는다', async () => {
        const pencil = await iconButton(page, "'pencil'");
        expect(pencil, '편집 단추가 있다').toBeTruthy();
        await pencil!.click();
        await page.locator('.djs-palette').first().waitFor({ state: 'visible', timeout: 30_000 });
        await page.waitForTimeout(1500);
        // 작업을 두 번 눌러 이름을 바로 고친다(bpmn-js direct editing)
        await page.locator('.djs-element[data-element-id="task1"]').first().dblclick({ timeout: 15_000 });
        const editor = page.locator('.djs-direct-editing-parent');
        await editor.waitFor({ state: 'visible', timeout: 10_000 });
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
        await page.keyboard.type(RENAMED);
        await page.keyboard.press('Enter'); // 이름 고치기를 끝낸다(diagram-js direct editing)
        await page.waitForTimeout(800);
        await shot(page, '15-edit-renamed');
        // 두 번 누르며 열린 속성 창은 저장하지 않고 닫는다(창의 이름 칸은 고치기 전 값이다)
        const close = page.locator('.panel-close-btn').filter({ has: page.locator('.mdi-close') }).first();
        if (await close.isVisible().catch(() => false)) await close.click({ timeout: 10_000 });
        await page.waitForTimeout(800);
        const labels = await page.evaluate(() => [...document.querySelectorAll('.djs-container text')].map((t) => (t.textContent || '').replace(/\s/g, '')).join('|'));
        expect(labels, '그림에 바꾼 이름이 보인다').toContain(RENAMED.replace(/\s/g, ''));
        const save = await iconButton(page, "'save'");
        expect(save, '저장 단추가 있다').toBeTruthy();
        await save!.click({ timeout: 15_000 });
        // 새 정의는 「프로세스 저장」, 이미 있는 정의는 「버전 업」 창이 뜬다
        const dialog = page.locator('.v-overlay--active').filter({ hasText: /버전 업|프로세스 저장/ }).last();
        await dialog.waitFor({ state: 'visible', timeout: 15_000 });
        await shot(page, '16-version-dialog');
        await dialog.locator('.v-btn').filter({ hasText: /^\s*저장\s*$/ }).last().click({ timeout: 15_000 });
        await expect
            .poll(
                () =>
                    page.evaluate(
                        async ({ id, tenant }) =>
                            (await (window as any).$supabase.from('proc_def').select('bpmn').eq('id', id).eq('tenant_id', tenant).single()).data?.bpmn || '',
                        { id: FIXTURE.id, tenant: TENANT }
                    ),
                { timeout: 60_000, message: '저장된 정의 XML 에 바꾼 이름이 있다' }
            )
            .toContain(RENAMED);
        await page.waitForTimeout(1500);
        await shot(page, '17-saved');
    });

    test('폼 편집 화면 — 미리보기에 시작 폼의 입력란이 그려진다', async () => {
        await go(page, `/ui-definitions/${FIXTURE.id}_task1_form`, 5000);
        await shot(page, '18-form-editor');
        await page.locator('.v-tab, .v-btn').filter({ hasText: /^\s*미리보기\s*$/ }).first().click();
        await page.waitForTimeout(2500);
        await shot(page, '19-form-preview');
        const text = await mainText(page);
        for (const label of ['사원 이름', '휴가 시작일', '휴가 종료일', '휴가 사유']) expect(text, `${label} 입력란이 있다`).toContain(label);
    });

    test('실행 — 시작 폼(텍스트 · 날짜 · 여러 줄)을 채워 제출하면 인스턴스가 생긴다', async () => {
        await go(page, `/definition-map/sub/${FIXTURE.id}`, 6000);
        await page.locator('.v-btn').filter({ hasText: /^\s*실행\s*$/ }).first().click({ timeout: 15_000 });
        const dlg = page.locator('.v-overlay--active').filter({ hasText: '제출 완료' }).last();
        await dlg.waitFor({ state: 'visible', timeout: 30_000 });
        await page.waitForTimeout(2500);
        const field = (label: string) => dlg.locator('.v-input').filter({ has: page.locator('label', { hasText: label }) }).locator('input, textarea').first();
        // 런타임에 컴파일되는 폼(DynamicForm) — 입력란 종류가 그대로 그려지는가
        expect(await field('사원 이름').getAttribute('type')).toBe('text');
        expect(await field('휴가 시작일').getAttribute('type')).toBe('date');
        expect(await field('휴가 사유').evaluate((e) => e.tagName)).toBe('TEXTAREA');
        // 팀장 역할에 시험관리자(다음 할 일이 이 계정에 오게). 역할 칸은 여러 개 고르기라 이미 골라져 있으면
        // 다시 누르면 빠진다 — 역할 추천이 먼저 채웠으면 그대로 둔다.
        const role = dlg.locator('.v-input').filter({ has: page.locator('label', { hasText: /^팀장$/ }) }).first();
        const chosen = () => role.locator('.v-chip').filter({ hasText: '시험관리자' }).count();
        if (!(await chosen())) {
            await role.click();
            await page.keyboard.type('시험관리자');
            const opt = page.locator('.v-overlay--active .v-list-item').filter({ hasText: '시험관리자' }).first();
            await opt.waitFor({ state: 'visible', timeout: 10_000 });
            await opt.click();
            await page.keyboard.press('Escape');
        }
        expect(await chosen(), '팀장 역할에 시험관리자가 골라져 있다').toBeGreaterThan(0);
        await field('사원 이름').fill('윤가람');
        await field('휴가 시작일').fill('2026-12-24');
        await field('휴가 종료일').fill('2026-12-26');
        await field('휴가 사유').fill('가족 여행');
        await page.waitForTimeout(800);
        expect(await field('사원 이름').inputValue()).toBe('윤가람');
        expect(await field('휴가 사유').inputValue()).toBe('가족 여행');
        await shot(page, '20-execute-filled');
        await dlg.locator('.v-btn').filter({ hasText: '제출 완료' }).first().click();
        await expect(page).toHaveURL(/\/instancelist\//, { timeout: 60_000 });
        await page.waitForTimeout(3500);
        await shot(page, '21-instance');
        const rows = () =>
            page.evaluate(
                async ({ id, tenant }) => {
                    const { data } = await (window as any).$supabase
                        .from('todolist')
                        .select('activity_id,status,output')
                        .eq('proc_def_id', id)
                        .eq('tenant_id', tenant);
                    return data || [];
                },
                { id: FIXTURE.id, tenant: TENANT }
            );
        // 시험 앞머리에서 이 정의의 할 일을 지웠으므로 남은 행은 이번 실행 것이다
        const first = (await rows()).filter((t: any) => t.activity_id === 'task1');
        expect(first.length, '시작 작업 행이 하나').toBe(1);
        expect(['SUBMITTED', 'DONE']).toContain(first[0].status);
        expect(JSON.stringify(first[0].output || {}), '제출한 값이 저장된다').toContain('윤가람');
        // 다음 할 일(팀장 검토)은 백엔드 실행기가 만든다 — 실행기가 없는 환경이면 E2E_NO_ENGINE=1
        if (process.env.E2E_NO_ENGINE !== '1')
            await expect
                .poll(async () => (await rows()).some((t: any) => t.activity_id === 'task2'), { timeout: 60_000, message: '다음 할 일(팀장 검토)이 생긴다' })
                .toBe(true);
    });

    test('대화 — 메시지를 보내면 대화방에 남는다', async () => {
        await go(page, '/chats', 4000);
        const box = page.locator('textarea[placeholder="메시지 입력"]:visible').first();
        await box.waitFor({ state: 'visible', timeout: 20_000 });
        await box.click();
        await box.fill(MESSAGE);
        await page.keyboard.press('Enter');
        await expect(page.locator('.v-main').first()).toContainText(MESSAGE, { timeout: 20_000 });
        await page.waitForTimeout(1500);
        await shot(page, '22-chat-sent');
    });

    test('엑셀에서 가져오기 — 엑셀 파일이 BPMN 그림이 된다', async () => {
        await page.evaluate((id) => (window as any).$supabase.from('lock').delete().eq('id', id), FIXTURE.id);
        await go(page, `/definitions/${FIXTURE.id}`, 1000);
        await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(3500);
        const upload = await iconButton(page, "'upload'");
        expect(upload, '가져오기 단추가 있다').toBeTruthy();
        await upload!.click();
        const item = page.locator('.v-overlay--active .v-list-item').filter({ hasText: /엑셀/ }).first();
        await item.waitFor({ state: 'visible', timeout: 10_000 });
        await shot(page, '23-import-menu');
        const chooser = page.waitForEvent('filechooser', { timeout: 10_000 }).catch(() => null);
        await item.click();
        const fc = await chooser;
        const buf = await buildXlsx();
        if (fc) await fc.setFiles({ name: '가나정밀 구매 요청.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: buf });
        else
            await page
                .locator('input[type=file][accept=".xlsx"]')
                .first()
                .setInputFiles({ name: '가나정밀 구매 요청.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: buf });
        await expect
            .poll(
                async () =>
                    (await page.evaluate(() => [...document.querySelectorAll('.djs-container text')].map((t) => (t.textContent || '').trim()).join('|'))),
                { timeout: 30_000 }
            )
            .toContain('구매 요청서 작성');
        await page.waitForTimeout(1500);
        await shot(page, '24-imported-from-excel');
        const labels = await page.evaluate(() => [...document.querySelectorAll('.djs-container text')].map((t) => (t.textContent || '').trim()).join('|'));
        for (const name of ['예산 확인', '발주', '반려 통보', '재무팀', '구매팀']) expect(labels, `${name} 가 그림에 있다`).toContain(name);
    });

    test('프로세스 아키텍처를 엑셀로 내보내면 열 수 있는 xlsx 가 받아진다', async () => {
        await go(page, '/process-architecture');
        await page.getByRole('button', { name: /내보내기|Export/ }).first().click();
        const excel = page.locator('.v-overlay--active .v-list-item').filter({ hasText: /Excel|엑셀/ }).first();
        await excel.waitFor({ state: 'visible', timeout: 10_000 });
        await shot(page, '25-export-menu');
        const dl = page.waitForEvent('download', { timeout: 30_000 });
        await excel.click();
        const file = await dl;
        const path = join(SHOT, 'export-process-architecture.xlsx');
        await file.saveAs(path);
        const ExcelJS = require_('exceljs');
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.readFile(path);
        const header = (wb.worksheets[0].getRow(1).values as any[]).slice(1);
        expect(header.slice(0, 4)).toEqual(['PID', 'Domain', 'Mega Process', 'Major Process']);
    });

    test('새로 생긴 오류가 없다(고치기 전 빌드의 오류 목록과 비교)', async () => {
        test.skip(BEFORE || EXPECT_BROKEN || !BASELINE || !existsSync(BASELINE), '비교 기준(E2E_BASELINE)이 있을 때만');
        // 축약된 클래스 이름(「It: error in list」 · 「zt: error in list」)은 빌드마다 다르다 — 같은 오류로 본다
        const key = (e: { where: string; text: string }) => `${e.where} ${e.text.replace(/\b[A-Za-z_$][\w$]{0,2}(?=: )/g, '<min>')}`;
        const base = new Set((JSON.parse(readFileSync(BASELINE, 'utf8')) as typeof errors).map(key));
        // Vue 3.5 는 오류 안내(info)를 「m」 같은 단축 대신 문서 주소로 낸다 — 같은 오류다
        const fresh = errors
            .filter((e) => !/\[Vue Error Handler\] 정보:/.test(e.text))
            .map(key)
            .filter((k) => !base.has(k));
        writeFileSync(join(ROOT, 'errors-new-in-after.json'), JSON.stringify([...new Set(fresh)], null, 1));
        expect([...new Set(fresh)], '고치기 전 빌드에 없던 오류').toEqual([]);
    });
});
