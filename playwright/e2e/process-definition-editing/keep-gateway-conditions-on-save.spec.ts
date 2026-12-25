import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * LIVE e2e — 정의 편집기 저장 뒤에도 분기 조건이 정의에 남는가 (openspec change keep-gateway-conditions-on-save).
 *
 *  대화로 만든 정의(게이트웨이 판단 근거 conditionData · 연결선 condition 을 가진 정의 JSON + 그 정의로 만든 XML)를
 *  편집기에서 열고 ✏️ → 레인 담당자만 바꿔 → 💾(버전 저장) 한 뒤, 저장된 정의 JSON 에 조건이 그대로 있는지 본다.
 *  예전에는 이 저장에서 게이트웨이 conditionData 와 연결선 condition 이 모두 비었다.
 *
 * 실행(시험 테넌트의 정의 하나가 있어야 함 — E2E_DEF_ID):
 *   E2E_LIVE=1 E2E_USER=.. E2E_PASS=.. E2E_DEF_ID=.. BASE_URL=http://127.0.0.1:5292 \
 *     npx playwright test playwright/e2e/process-definition-editing/keep-gateway-conditions-on-save.spec.ts
 *   E2E_EXPECT_LOST=1 이면 고치기 전 코드에서 조건이 사라지는 것을 확인한다(비교용).
 *
 * 두 번째 시험은 연결선 패널에서 조건을 지우고 저장하면, 저장 뒤에도 빈 채로 남는지(이전 정의 값으로 되살아나지 않는지) 본다.
 * 첫 시험 뒤 같은 정의로 이어서 돈다(순서대로).
 *
 * 더 고를 수 있는 것(2026-12-17 실제 화면 영상 회차):
 *   E2E_VIEWPORT=1280x720            화면 크기(기본 1440x860)
 *   E2E_NEW_FLOW_ID · E2E_NEW_CONDITION  조건이 비어 있는 연결선에 패널에서 조건을 새로 입력 → 저장 → 다시 열어도 남는지(시험 1b)
 *   E2E_NARROW_VIEWPORT=1024x768     저장을 마친 정의를 좁은 창으로 다시 열어 판단 근거 · 조건이 보이는지(마지막 시험, 읽기만)
 *   E2E_PHONE_VIEWPORT=390x844       휴대폰 폭(768px 이하)에서는 편집기 대신 「PC에서 열어 주세요」 안내가 보이는지(설계 화면은 PC 전용)
 */

const LIVE = process.env.E2E_LIVE === '1';
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
const DEF_ID = process.env.E2E_DEF_ID || '';
const GATEWAY_ID = process.env.E2E_GATEWAY_ID || 'gw_approval_needed';
const FLOW_ID = process.env.E2E_FLOW_ID || 'SequenceFlow_gw_approval_needed_owner_approval';
const LANE_ID = process.env.E2E_LANE_ID || 'Lane_0';
const LANE_USER = process.env.E2E_LANE_USER || '시험관리자';
const EXPECT_LOST = process.env.E2E_EXPECT_LOST === '1';
const SHOT = process.env.E2E_SHOT_DIR || 'openspec/specs/process-definition-editing/e2e/results/keep-gateway-conditions-on-save';
const size = (v: string | undefined, d: string) => {
    const [width, height] = (v || d).split('x').map(Number);
    return { width, height };
};
const VIEWPORT = size(process.env.E2E_VIEWPORT, '1440x860');
const NEW_FLOW_ID = process.env.E2E_NEW_FLOW_ID || '';
const NEW_CONDITION = process.env.E2E_NEW_CONDITION || '';
// 좁은 창(편집기가 열리는 가장 좁은 쪽 — 768px 이하는 휴대폰 범위라 편집기 대신 PC 안내, src/shared/phoneScope)
const NARROW = process.env.E2E_NARROW_VIEWPORT ? size(process.env.E2E_NARROW_VIEWPORT, '1024x768') : null;
const PHONE = process.env.E2E_PHONE_VIEWPORT ? size(process.env.E2E_PHONE_VIEWPORT, '390x844') : null;
mkdirSync(SHOT, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOT, `${name}.png`) });

async function login(page: Page) {
    await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
    await page.locator('.cp-id input').fill(USER!);
    await page.locator('.cp-pwd input').fill(PASS!);
    await page.locator('.cp-login').click();
    await expect(page).toHaveURL(/\/definition-map|\/chat|\/main/, { timeout: 60_000 });
}

// 아이콘 단추는 글자가 없어 아이콘 이름으로 찾는다
async function iconButton(page: Page, needle: string) {
    const buttons = page.locator('.v-btn:visible');
    const idx = await buttons.evaluateAll((els, n) => els.findIndex((e) => e.innerHTML.includes(n)), needle);
    return idx >= 0 ? buttons.nth(idx) : null;
}

async function closePanel(page: Page) {
    const close = await iconButton(page, 'mdi-close');
    if (close) await close.click().catch(() => {});
    await page.waitForTimeout(800);
}

type Branch = { conditionData: string[]; conditions: Record<string, unknown> };
async function storedBranch(page: Page): Promise<Branch> {
    return page.evaluate(async ({ id, gw }) => {
        const { data } = await (window as any).$supabase.from('proc_def').select('definition').eq('id', id).single();
        const def = data?.definition || {};
        const gateway = (def.gateways || []).find((g: any) => g.id === gw) || {};
        const conditions: Record<string, unknown> = {};
        for (const s of def.sequences || []) if (s.source === gw) conditions[`${s.source}->${s.target}`] = s.condition;
        return { conditionData: gateway.conditionData || [], conditions };
    }, { id: DEF_ID, gw: GATEWAY_ID });
}

async function storedFlow(page: Page, flowId: string) {
    return page.evaluate(async ({ id, flowId }) => {
        const { data } = await (window as any).$supabase.from('proc_def').select('definition, bpmn').eq('id', id).single();
        const seq = (data?.definition?.sequences || []).find((s: any) => s.id === flowId) || {};
        let props: any = {};
        try {
            props = JSON.parse(seq.properties || '{}');
        } catch {}
        return { condition: seq.condition, propsHasCondition: Object.prototype.hasOwnProperty.call(props, 'condition'), propsCondition: props.condition };
    }, { id: DEF_ID, flowId });
}

// 연결선 패널의 조건 칸(글 조건 — 앞에 말풍선 아이콘이 붙은 칸)
const conditionField = (page: Page) =>
    page.locator('.v-text-field:visible').filter({ has: page.locator('.mdi-comment-text-outline') }).first().locator('input');

async function dblclickFlow(page: Page, flowId = FLOW_ID) {
    // 선 위의 한 점을 두 번 눌러 연다 — 이름표 · 미니맵 등에 가리지 않고 그 선이 맨 위에 있는 점을 고른다
    // (가운데는 이름표가 겹치고, 저장 뒤에는 이름표 자리가 바뀔 수 있다)
    const point = await page.evaluate((id) => {
        const path = document.querySelector(`.djs-element[data-element-id="${id}"] .djs-hit`) as SVGGeometryElement | null;
        if (!path) return null;
        const m = path.getScreenCTM()!;
        const at = (f: number) => {
            const p = path.getPointAtLength(path.getTotalLength() * f);
            return { x: p.x * m.a + p.y * m.c + m.e, y: p.x * m.b + p.y * m.d + m.f };
        };
        for (const f of [0.3, 0.8, 0.15, 0.6, 0.45, 0.9]) {
            const pt = at(f);
            const hit = document.elementFromPoint(pt.x, pt.y)?.closest('.djs-element');
            if (hit?.getAttribute('data-element-id') === id) return pt;
        }
        return at(0.3);
    }, flowId);
    expect(point, `연결선 ${flowId}`).not.toBeNull();
    await page.mouse.dblclick(point!.x, point!.y);
    await page.waitForTimeout(2000);
}

async function openDefinition(page: Page) {
    await page.goto(`/definitions/${DEF_ID}`, { waitUntil: 'load' });
    await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(4000);
}

async function saveDefinition(page: Page) {
    // 💾 정의 저장 → 버전 창 → 저장
    const save = await iconButton(page, "'save'");
    expect(save, '편집 모드의 저장 단추').not.toBeNull();
    await save!.click();
    const dialog = page.locator('.v-overlay__content:visible').last();
    await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().waitFor({ timeout: 20_000 });
    await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().click();
    await page.waitForTimeout(8000);
}

async function overlay(page: Page, text: string) {
    await page.evaluate((t) => {
        const el = document.createElement('pre');
        el.id = 'e2e-branch-result';
        el.style.cssText = 'position:fixed;z-index:99999;left:16px;bottom:16px;max-width:900px;padding:12px 16px;background:#102a43;color:#f0f4f8;font:13px/1.5 monospace;border-radius:8px;white-space:pre-wrap';
        el.textContent = t;
        document.body.appendChild(el);
    }, text);
}

async function openGatewayReference(page: Page, name: string) {
    await page.locator(`.djs-element[data-element-id="${GATEWAY_ID}"]`).first().dblclick({ force: true });
    await page.waitForTimeout(2000);
    const tab = page.locator('.v-tab:visible').filter({ hasText: /참조 정보|Reference/ }).first();
    if (await tab.count()) await tab.click();
    await page.waitForTimeout(1500);
    await shot(page, name);
    await closePanel(page);
}

async function openFlowPanel(page: Page, name: string) {
    await dblclickFlow(page, FLOW_ID);
    await shot(page, name);
    await closePanel(page);
}

test.describe('정의 편집기 저장 — 분기 조건 유지', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(!LIVE || !USER || !PASS || !DEF_ID, 'E2E_LIVE=1 · E2E_USER · E2E_PASS · E2E_DEF_ID 가 있어야 함');
    test.setTimeout(240_000);

    test('대화로 만든 정의를 편집기에서 저장해도 게이트웨이 판단 근거와 연결선 조건이 남는다', async ({ page }) => {
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await page.goto(`/definitions/${DEF_ID}`, { waitUntil: 'load' });
        await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(4000);

        const before = await storedBranch(page);
        expect(before.conditionData.length, '시험 정의는 판단 근거를 갖고 시작한다').toBeGreaterThan(0);
        expect(Object.values(before.conditions).filter(Boolean).length).toBeGreaterThan(0);
        await shot(page, '01-definition-before');

        // ✏️ 편집 모드(이미 편집 중이면 💾 가 보임)
        const pencil = await iconButton(page, "'pencil'");
        if (pencil) await pencil.click();
        await page.waitForTimeout(3000);
        await openGatewayReference(page, '02-gateway-reference-before-save');
        await openFlowPanel(page, '03-flow-condition-before-save');

        // 사소한 변경: 레인 담당자를 바꾼다(리허설에서 실제로 한 일과 같음)
        const lane = page.locator(`.djs-element[data-element-id="${LANE_ID}"]`).first();
        const box = await lane.boundingBox();
        await page.mouse.dblclick(box!.x + 12, box!.y + box!.height / 2);
        await page.waitForTimeout(2000);
        await page.getByText('직접 사용자 선택', { exact: true }).click();
        const field = page.locator('.v-main .v-input').filter({ hasText: '유저 ID' }).first();
        while (await field.locator('.v-chip__close').count()) {
            await field.locator('.v-chip__close').first().click({ force: true });
            await page.waitForTimeout(300);
        }
        await field.locator('.v-field').first().click();
        await page.locator('.v-overlay__content:visible .v-list-item').filter({ hasText: LANE_USER }).first().click();
        await page.keyboard.press('Escape').catch(() => {});
        const panelSave = await iconButton(page, 'mdi-content-save');
        if (panelSave) await panelSave.click();
        await page.waitForTimeout(1200);
        await closePanel(page);
        await shot(page, '04-lane-changed');

        // 💾 정의 저장 → 버전 창 → 저장
        const save = await iconButton(page, "'save'");
        expect(save, '편집 모드의 저장 단추').not.toBeNull();
        await save!.click();
        const dialog = page.locator('.v-overlay__content:visible').last();
        await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().waitFor({ timeout: 20_000 });
        await page.waitForTimeout(800); // 창이 다 나타난 뒤 찍는다
        await shot(page, '05-save-dialog');
        await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().click();
        await page.waitForTimeout(8000);
        await shot(page, '06-saved');

        const after = await storedBranch(page);
        // 결과를 사진으로도 남긴다(저장된 정의 JSON 의 분기 조건)
        await page.evaluate((b) => {
            const el = document.createElement('pre');
            el.id = 'e2e-branch-result';
            el.style.cssText = 'position:fixed;z-index:99999;left:16px;bottom:16px;max-width:900px;padding:12px 16px;background:#102a43;color:#f0f4f8;font:13px/1.5 monospace;border-radius:8px;white-space:pre-wrap';
            el.textContent = `저장된 정의 JSON — ${b.title}\nconditionData = ${JSON.stringify(b.after.conditionData)}\n` +
                Object.entries(b.after.conditions).map(([k, v]) => `${k} : ${JSON.stringify(v)}`).join('\n');
            document.body.appendChild(el);
        }, { after, title: EXPECT_LOST ? '고치기 전 코드' : '고친 코드' });
        await shot(page, '07-stored-definition-after-save');
        await page.evaluate(() => document.getElementById('e2e-branch-result')?.remove());

        if (EXPECT_LOST) {
            expect(after.conditionData, '고치기 전: 판단 근거가 사라짐').toEqual([]);
            return;
        }
        expect(after.conditionData).toEqual(before.conditionData);
        expect(after.conditions).toEqual(before.conditions);

        // 다시 열어도 패널에 그대로 보인다
        await page.reload({ waitUntil: 'load' });
        await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(4000);
        const pencil2 = await iconButton(page, "'pencil'");
        if (pencil2) await pencil2.click();
        await page.waitForTimeout(3000);
        await openGatewayReference(page, '08-gateway-reference-after-save');
        await openFlowPanel(page, '09-flow-condition-after-save');
    });
    test('조건이 빈 연결선에 패널에서 새로 입력한 조건이 저장 뒤 정의에 남고, 다시 열어도 보인다', async ({ page }) => {
        test.skip(EXPECT_LOST || !NEW_FLOW_ID || !NEW_CONDITION, 'E2E_NEW_FLOW_ID · E2E_NEW_CONDITION 이 있을 때만(고치기 전 비교 실행에서는 건너뜀)');
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await openDefinition(page);

        const before = await storedFlow(page, NEW_FLOW_ID);
        expect(before.condition || '', '입력 전에는 조건이 비어 있다').toBe('');
        const branchBefore = await storedBranch(page);

        const pencil = await iconButton(page, "'pencil'");
        if (pencil) await pencil.click();
        await page.waitForTimeout(3000);

        // 연결선 패널의 조건 칸에 조건을 입력하고 패널을 저장한다
        await dblclickFlow(page, NEW_FLOW_ID);
        const conditionInput = conditionField(page);
        await expect(conditionInput).toHaveValue('');
        await conditionInput.fill(NEW_CONDITION);
        await page.waitForTimeout(500);
        await shot(page, 'n1-new-condition-typed');
        const panelSave = await iconButton(page, 'mdi-content-save');
        if (panelSave) await panelSave.click();
        await page.waitForTimeout(1200);
        await closePanel(page);

        await saveDefinition(page);

        const after = await storedFlow(page, NEW_FLOW_ID);
        const branchAfter = await storedBranch(page);
        await overlay(page, `패널에 조건을 입력하고 저장한 뒤 — 저장된 정의 JSON\n${NEW_FLOW_ID} : condition = ${JSON.stringify(after.condition)}\n` +
            `${GATEWAY_ID}.conditionData = ${JSON.stringify(branchAfter.conditionData)}\n` +
            Object.entries(branchAfter.conditions).map(([k, v]) => `${k} : ${JSON.stringify(v)}`).join('\n'));
        await shot(page, 'n2-stored-after-new-condition');
        await page.evaluate(() => document.getElementById('e2e-branch-result')?.remove());

        expect(after.condition, '입력한 조건이 정의 JSON 에 저장된다').toBe(NEW_CONDITION);
        // 다른 게이트웨이의 판단 근거 · 조건은 그대로
        expect(branchAfter.conditionData).toEqual(branchBefore.conditionData);
        expect(branchAfter.conditions).toEqual(branchBefore.conditions);

        // 다시 열어도 패널에 그대로 보인다
        await page.reload({ waitUntil: 'load' });
        await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(4000);
        const pencil2 = await iconButton(page, "'pencil'");
        if (pencil2) await pencil2.click();
        await page.waitForTimeout(3000);
        await dblclickFlow(page, NEW_FLOW_ID);
        await expect(conditionField(page)).toHaveValue(NEW_CONDITION);
        await shot(page, 'n3-new-condition-after-reload');
        await closePanel(page);
    });
    test('연결선 패널에서 지운 조건은 저장 뒤에도 빈 채로 남는다(이전 값으로 되살리지 않음)', async ({ page }) => {
        test.skip(EXPECT_LOST, '고치기 전 비교 실행에서는 건너뜀');
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await page.goto(`/definitions/${DEF_ID}`, { waitUntil: 'load' });
        await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(4000);

        const before = await storedFlow(page, FLOW_ID);
        expect(before.condition, '지우기 전에는 조건이 있다').toBeTruthy();

        const pencil = await iconButton(page, "'pencil'");
        if (pencil) await pencil.click();
        await page.waitForTimeout(3000);

        // 연결선 패널의 조건 칸을 비우고 패널을 저장한다
        await dblclickFlow(page);
        const conditionInput = conditionField(page);
        await expect(conditionInput).toHaveValue(String(before.condition));
        await conditionInput.fill('');
        await page.waitForTimeout(500);
        await shot(page, '10-flow-condition-cleared');
        const panelSave = await iconButton(page, 'mdi-content-save');
        if (panelSave) await panelSave.click();
        await page.waitForTimeout(1200);
        await closePanel(page);

        // 💾 정의 저장 → 버전 창 → 저장
        const save = await iconButton(page, "'save'");
        expect(save, '편집 모드의 저장 단추').not.toBeNull();
        await save!.click();
        const dialog = page.locator('.v-overlay__content:visible').last();
        await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().waitFor({ timeout: 20_000 });
        await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().click();
        await page.waitForTimeout(8000);

        const after = await storedFlow(page, FLOW_ID);
        const others = await storedBranch(page);
        await page.evaluate((b) => {
            const el = document.createElement('pre');
            el.id = 'e2e-branch-result';
            el.style.cssText = 'position:fixed;z-index:99999;left:16px;bottom:16px;max-width:900px;padding:12px 16px;background:#102a43;color:#f0f4f8;font:13px/1.5 monospace;border-radius:8px;white-space:pre-wrap';
            el.textContent = `패널에서 조건을 지우고 저장한 뒤 — 저장된 정의 JSON\n${b.flow} : condition = ${JSON.stringify(b.after.condition)} · properties.condition = ${JSON.stringify(b.after.propsCondition)}\n` +
                Object.entries(b.others.conditions).map(([k, v]) => `${k} : ${JSON.stringify(v)}`).join('\n');
            document.body.appendChild(el);
        }, { after, others, flow: FLOW_ID });
        await shot(page, '11-stored-after-clear');
        await page.evaluate(() => document.getElementById('e2e-branch-result')?.remove());

        expect(after.condition, '지운 조건은 되살아나지 않는다').toBe('');
        expect(after.propsHasCondition, '확장 속성에 빈 조건이 표식으로 남는다').toBe(true);
        // 지우지 않은 다른 연결선 조건은 그대로
        expect(Object.values(others.conditions).filter(Boolean).length).toBeGreaterThan(0);

        // 다시 열어도 빈 채로 보인다
        await page.reload({ waitUntil: 'load' });
        await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
        await page.waitForTimeout(4000);
        const pencil2 = await iconButton(page, "'pencil'");
        if (pencil2) await pencil2.click();
        await page.waitForTimeout(3000);
        await dblclickFlow(page);
        await expect(conditionField(page)).toHaveValue('');
        await shot(page, '12-flow-condition-after-clear-reload');
        await closePanel(page);
    });
    test('휴대폰 폭에서는 정의 편집기 대신 PC 안내가 보인다(설계 화면은 PC 전용 — 저장 경로 없음)', async ({ page }) => {
        test.skip(EXPECT_LOST || !PHONE, 'E2E_PHONE_VIEWPORT 가 있을 때만');
        await page.setViewportSize(PHONE!);
        await login(page);
        await page.goto(`/definitions/${DEF_ID}`, { waitUntil: 'load' });
        await expect(page.getByText(/PC에서 열어/).first()).toBeVisible({ timeout: 60_000 });
        await expect(page.locator('.djs-container')).toHaveCount(0);
        await page.waitForTimeout(1000);
        await shot(page, 'p1-phone-desktop-only');
    });
    test('좁은 화면으로 다시 열어도 판단 근거와 새로 입력한 조건이 보인다(읽기만)', async ({ page }) => {
        test.skip(EXPECT_LOST || !NARROW || !NEW_FLOW_ID || !NEW_CONDITION, 'E2E_NARROW_VIEWPORT · E2E_NEW_FLOW_ID · E2E_NEW_CONDITION 이 있을 때만');
        await page.setViewportSize(NARROW!);
        // 이 사용자는 밤 테마를 쓴다(화면 설정이 기억하는 값 — src/ds/appearance.ts)
        await page.addInitScript(() => localStorage.setItem('pg-appearance', 'dark'));
        await login(page);
        await openDefinition(page);
        await shot(page, 'w1-definition-narrow-dark');
        const stored = await storedFlow(page, NEW_FLOW_ID);
        expect(stored.condition).toBe(NEW_CONDITION);
        const branch = await storedBranch(page);
        expect(branch.conditionData.length, '판단 근거가 남아 있다').toBeGreaterThan(0);
        const pencil = await iconButton(page, "'pencil'");
        if (pencil) await pencil.click();
        await page.waitForTimeout(3000);
        await openGatewayReference(page, 'w2-gateway-reference-narrow-dark');
        await dblclickFlow(page, NEW_FLOW_ID);
        await expect(conditionField(page)).toHaveValue(NEW_CONDITION);
        await shot(page, 'w3-new-condition-narrow-dark');
        await closePanel(page);
    });
});
