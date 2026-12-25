import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * LIVE e2e — 대화로 만든 정의의 되돌아가는 연결선 · 끝 이벤트 배치 (openspec change bpmn-back-edge-layout).
 *
 *  대화로 만든 정의는 BPMNXmlGenerator 가 그림 좌표를 만든다. 예전 생성기는
 *   ① 되돌아가는 연결선(반려 → 앞 단계)의 좌표를 (0,0)-(0,0) 으로 써서 편집기에 선이 그려지지 않았고
 *   ② 긴 길(팀장 승인)로 늦게 닿는 단계 뒤의 단계 · 끝 이벤트를 앞 열에 놓아, 끝 이벤트가 앞 연결선 위에 겹쳤다.
 *  이 시험은 실제 앱(로그인 · 정의 화면 · 편집 · 저장)에서 그 둘을 본다.
 *
 * 실행(시험 테넌트에 정의가 있어야 함):
 *   E2E_LIVE=1 E2E_USER=.. E2E_PASS=.. BASE_URL=http://127.0.0.1:5294 \
 *   E2E_DEF_ID=<예전 생성기 XML 을 그대로 저장한 정의> E2E_NEW_DEF_ID=<고친 생성기 XML 을 저장한 정의> \
 *     npx playwright test playwright/e2e/process-definition-editing/bpmn-back-edge-layout.spec.ts
 *   E2E_EXPECT_BROKEN=1  고치기 전 코드에서 선이 한 점에 뭉치고 끝 단계가 앞 열에 놓이는 것을 확인(비교용, 사진만)
 *   E2E_SAVE=1           예전 정의를 편집기에서 저장하면 저장된 XML 에 경로가 남는지(정의가 바뀌므로 시험 정의에서만)
 *   E2E_AUTOLAYOUT=1     예전 정의의 요소 배치(끝 이벤트가 앞 열)는 편집기의 자동 레이아웃으로 바로잡을 수 있는지(저장하지 않음)
 *   E2E_BACK_FLOWS       되돌아가는 연결선 id(쉼표) — 기본은 시연 정의(구매 요청 승인)의 두 선
 *   E2E_VIEWPORT=1280x720 · E2E_NARROW_VIEWPORT=1024x768(밤 테마) · E2E_PHONE_VIEWPORT=390x844 · E2E_SHOT_DIR
 */

const LIVE = process.env.E2E_LIVE === '1';
const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
const DEF_ID = process.env.E2E_DEF_ID || '';
const NEW_DEF_ID = process.env.E2E_NEW_DEF_ID || '';
const EXPECT_BROKEN = process.env.E2E_EXPECT_BROKEN === '1';
const SAVE = process.env.E2E_SAVE === '1';
const AUTOLAYOUT = process.env.E2E_AUTOLAYOUT === '1';
const BACK_FLOWS = (process.env.E2E_BACK_FLOWS || 'SequenceFlow_gw_budget_write_request,SequenceFlow_gw_approval_write_request')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const SHOT = process.env.E2E_SHOT_DIR || 'openspec/specs/process-diagram-layout/e2e/results/bpmn-back-edge-layout';
const size = (v: string | undefined, d: string) => {
    const [width, height] = (v || d).split('x').map(Number);
    return { width, height };
};
const VIEWPORT = size(process.env.E2E_VIEWPORT, '1440x860');
const NARROW = process.env.E2E_NARROW_VIEWPORT ? size(process.env.E2E_NARROW_VIEWPORT, '1024x768') : null;
const PHONE = process.env.E2E_PHONE_VIEWPORT ? size(process.env.E2E_PHONE_VIEWPORT, '390x844') : null;
mkdirSync(SHOT, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOT, `${name}.png`) });

type Pt = { x: number; y: number };
type Box = { x: number; y: number; width: number; height: number };
type Diagram = {
    connections: Record<string, { points: Pt[]; screen: { width: number; height: number } }>;
    shapes: Record<string, Box>;
};

async function login(page: Page) {
    await page.goto('/auth/login', { waitUntil: 'domcontentloaded' });
    await page.locator('.cp-id input').fill(USER!);
    await page.locator('.cp-pwd input').fill(PASS!);
    await page.locator('.cp-login').click();
    await expect(page).toHaveURL(/\/definition-map|\/chat|\/main/, { timeout: 60_000 });
}

async function openDefinition(page: Page, id: string) {
    await page.goto(`/definitions/${id}`, { waitUntil: 'load' });
    await page.locator('.djs-container').first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(4000);
}

// 아이콘 단추는 글자가 없어 아이콘 이름으로 찾는다
async function iconButton(page: Page, needle: string) {
    const buttons = page.locator('.v-btn:visible');
    const idx = await buttons.evaluateAll((els, n) => els.findIndex((e) => e.innerHTML.includes(n)), needle);
    return idx >= 0 ? buttons.nth(idx) : null;
}

/** 화면에 그려진 그림(diagram-js SVG)에서 연결선 경로와 요소 상자를 읽는다 — 그림 좌표 기준. */
async function readDiagram(page: Page): Promise<Diagram> {
    return page.evaluate(() => {
        const connections: Record<string, any> = {};
        const shapes: Record<string, any> = {};
        document.querySelectorAll('.djs-container .djs-element[data-element-id]').forEach((el) => {
            const id = el.getAttribute('data-element-id')!;
            if (el.classList.contains('djs-connection')) {
                // 연결선의 hit 영역은 waypoint 그대로 그린 path(d="M x,y L x,y …", diagram-js createLine — 모서리 둥글림 없음)
                const hit = el.querySelector('.djs-hit') as SVGElement | null;
                const raw = hit?.getAttribute('d') || hit?.getAttribute('points') || '';
                const points = raw
                    .split(/[MLml]/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((s) => s.split(/[\s,]+/).map(Number))
                    .filter((n) => n.length >= 2 && n.every(Number.isFinite))
                    .map(([x, y]) => ({ x, y }));
                // 화면에서 차지하는 상자(연결선 그룹 — 그린 선과 hit 영역)
                const r = (el as SVGGraphicsElement).getBoundingClientRect();
                connections[id] = { points, screen: { width: r?.width || 0, height: r?.height || 0 } };
            } else if (el.classList.contains('djs-shape') && !/_label$/.test(id) && !/^(Lane_|Participant)/.test(id)) {
                const m = (el as SVGGraphicsElement).transform?.baseVal?.consolidate()?.matrix;
                const hit = el.querySelector('rect.djs-hit');
                if (!m || !hit) return;
                shapes[id] = { x: m.e, y: m.f, width: Number(hit.getAttribute('width')), height: Number(hit.getAttribute('height')) };
            }
        });
        return { connections, shapes };
    });
}

/** 저장된 정의 XML 의 연결선(출발 · 도착)과 그림 경로 */
async function storedFlows(page: Page, id: string) {
    return page.evaluate(async (defId) => {
        const { data } = await (window as any).$supabase.from('proc_def').select('bpmn').eq('id', defId).single();
        const doc = new DOMParser().parseFromString(data?.bpmn || '', 'text/xml');
        const flows: Record<string, { source: string; target: string; points: { x: number; y: number }[] }> = {};
        doc.querySelectorAll('*').forEach((el) => {
            if (el.localName === 'sequenceFlow') {
                flows[el.getAttribute('id')!] = { source: el.getAttribute('sourceRef')!, target: el.getAttribute('targetRef')!, points: [] };
            }
        });
        doc.querySelectorAll('*').forEach((el) => {
            if (el.localName !== 'BPMNEdge') return;
            const f = flows[el.getAttribute('bpmnElement') || ''];
            if (!f) return;
            f.points = Array.from(el.children)
                .filter((c) => c.localName === 'waypoint')
                .map((w) => ({ x: Number(w.getAttribute('x')), y: Number(w.getAttribute('y')) }));
        });
        return flows;
    }, id);
}

const degenerate = (pts: Pt[]) => !pts || pts.length < 2 || pts.every((p) => p.x === pts[0].x && p.y === pts[0].y);
const crosses = (pts: Pt[], b: Box) =>
    pts.some((p, i) => {
        if (i === 0) return false;
        const a = pts[i - 1];
        if (a.y === p.y)
            return a.y > b.y + 1 && a.y < b.y + b.height - 1 && Math.max(Math.min(a.x, p.x), b.x) < Math.min(Math.max(a.x, p.x), b.x + b.width);
        if (a.x === p.x)
            return a.x > b.x + 1 && a.x < b.x + b.width - 1 && Math.max(Math.min(a.y, p.y), b.y) < Math.min(Math.max(a.y, p.y), b.y + b.height);
        return false;
    });
const cx = (b: Box) => b.x + b.width / 2;

async function overlay(page: Page, text: string) {
    await page.evaluate((t) => {
        const el = document.createElement('pre');
        el.id = 'e2e-edge-result';
        el.style.cssText =
            'position:fixed;z-index:99999;left:16px;bottom:16px;max-width:900px;padding:12px 16px;background:#102a43;color:#f0f4f8;font:13px/1.5 monospace;border-radius:8px;white-space:pre-wrap';
        el.textContent = t;
        document.body.appendChild(el);
    }, text);
}
const clearOverlay = (page: Page) => page.evaluate(() => document.getElementById('e2e-edge-result')?.remove());

test.describe('대화로 만든 정의 — 되돌아가는 연결선 · 끝 이벤트 배치', () => {
    test.describe.configure({ mode: 'serial' });
    test.skip(!LIVE || !USER || !PASS || !DEF_ID, 'E2E_LIVE=1 · E2E_USER · E2E_PASS · E2E_DEF_ID 가 있어야 함');
    test.setTimeout(240_000);

    test('예전 생성기로 저장된 정의를 열면 되돌아가는 연결선이 그려진다(열 때 보정)', async ({ page }) => {
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await openDefinition(page, DEF_ID);
        await shot(page, '01-saved-definition-opened');

        const stored = await storedFlows(page, DEF_ID);
        for (const id of BACK_FLOWS) {
            expect(stored[id], `저장된 정의에 ${id} 가 있다`).toBeTruthy();
            expect(degenerate(stored[id].points), `시험 정의는 예전 생성기 XML — ${id} 경로가 한 점에 뭉쳐 있다`).toBe(true);
        }

        const { connections, shapes } = await readDiagram(page);
        await overlay(
            page,
            `${EXPECT_BROKEN ? '고치기 전 코드' : '고친 코드'} — 화면에 그려진 되돌아가는 연결선(그림 좌표)\n` +
                BACK_FLOWS.map((id) => `${id} : ${(connections[id]?.points || []).map((p) => `(${p.x},${p.y})`).join(' → ')}`).join('\n')
        );
        await shot(page, '02-back-edges-on-screen');
        await clearOverlay(page);

        for (const id of BACK_FLOWS) {
            const c = connections[id];
            expect(c, `${id} 연결선이 화면 그림에 있다`).toBeTruthy();
            if (EXPECT_BROKEN) {
                expect(degenerate(c.points), `고치기 전: ${id} 가 한 점에 뭉쳐 그려지지 않는다`).toBe(true);
                continue;
            }
            expect(degenerate(c.points), `${id} 가 한 점에 뭉치지 않는다: ${JSON.stringify(c.points)}`).toBe(false);
            expect(c.screen.width + c.screen.height, `${id} 가 화면에 보이는 길이를 가진다`).toBeGreaterThan(40);
            const { source, target } = stored[id];
            for (const [sid, box] of Object.entries(shapes)) {
                if (sid === source || sid === target) continue;
                expect(crosses(c.points, box), `${id} 가 ${sid} 를 가로지르지 않는다`).toBe(false);
            }
        }

        if (EXPECT_BROKEN) {
            // 고치기 전 배치: 발주 뒤의 단계가 발주보다 왼쪽 열에, 끝 이벤트가 발주와 같은 열에 놓인다
            const after = Object.entries(stored).find(([, f]) => f.source === 'place_order');
            if (after && shapes.place_order && shapes[after[1].target]) {
                expect(cx(shapes[after[1].target]), '고치기 전: 발주 뒤 단계가 발주보다 앞(왼쪽)에 놓인다').toBeLessThan(cx(shapes.place_order));
            }
        }
    });

    test('열기만 해서는 바뀐 것으로 보지 않는다 — 편집 모드에서 다른 정의로 옮겨도 저장 확인 창이 뜨지 않는다', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !NEW_DEF_ID, 'E2E_NEW_DEF_ID 가 있을 때만(옮겨 갈 정의)');
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await openDefinition(page, DEF_ID);
        const stored = await storedFlows(page, DEF_ID);
        for (const id of BACK_FLOWS) expect(degenerate(stored[id].points), `아직 저장 전 — ${id} 는 (0,0)`).toBe(true);
        const pencil = await iconButton(page, "'pencil'");
        if (pencil) await pencil.click();
        await page.waitForTimeout(3000);
        const dialogs: string[] = [];
        page.on('dialog', async (d) => {
            dialogs.push(d.message());
            await d.dismiss();
        });
        // 왼쪽 프로세스 목록에서 다른 정의를 누른다(앱 안 이동 — 떠날 때 확인 규칙이 걸리는 길)
        const name = await page.evaluate(async (id) => {
            const { data } = await (window as any).$supabase.from('proc_def').select('name').eq('id', id).single();
            return data?.name || '';
        }, NEW_DEF_ID);
        await page.locator('.v-list-item:visible').filter({ hasText: name }).first().click();
        await expect(page).toHaveURL(new RegExp(`/definitions/${NEW_DEF_ID}`), { timeout: 30_000 });
        expect(dialogs, '저장 확인 창이 뜨지 않는다').toEqual([]);
    });

    test('고친 생성기가 만든 정의는 뒤 단계가 뒤에 놓이고, 어떤 연결선도 끝 이벤트 · 다른 요소를 가로지르지 않는다', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !NEW_DEF_ID, 'E2E_NEW_DEF_ID 가 있을 때만(고치기 전 비교 실행에서는 건너뜀)');
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await openDefinition(page, NEW_DEF_ID);
        await shot(page, '03-new-definition-opened');

        const stored = await storedFlows(page, NEW_DEF_ID);
        const { connections, shapes } = await readDiagram(page);
        const endId = Object.keys(shapes).find((id) => /end/i.test(id));
        expect(endId, '끝 이벤트').toBeTruthy();
        for (const [id, flow] of Object.entries(stored)) {
            expect(degenerate(flow.points), `저장된 ${id} 경로가 그릴 수 있는 꼴이다`).toBe(false);
            const c = connections[id];
            expect(c && !degenerate(c.points), `${id} 가 화면에 그려진다`).toBeTruthy();
            for (const [sid, box] of Object.entries(shapes)) {
                if (sid === flow.source || sid === flow.target) continue;
                expect(crosses(c.points, box), `${id} 가 ${sid} 를 가로지르지 않는다: ${JSON.stringify(c.points)}`).toBe(false);
            }
            if (!BACK_FLOWS.includes(id)) {
                expect(cx(shapes[flow.target]), `${id}: 뒤 단계 ${flow.target} 가 ${flow.source} 보다 오른쪽에 놓인다`).toBeGreaterThan(
                    cx(shapes[flow.source])
                );
            }
        }
        for (const [sid, box] of Object.entries(shapes)) {
            if (sid !== endId) expect(cx(box), `${sid} 가 끝 이벤트보다 앞에 놓인다`).toBeLessThan(cx(shapes[endId!]));
        }
    });

    test('예전 정의를 편집기에서 저장하면 저장된 XML 에 되돌아가는 선의 경로가 남는다', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !SAVE, 'E2E_SAVE=1 일 때만(시험 정의가 바뀜)');
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await openDefinition(page, DEF_ID);

        const pencil = await iconButton(page, "'pencil'");
        if (pencil) await pencil.click();
        await page.waitForTimeout(3000);
        await shot(page, '04-edit-mode');

        const save = await iconButton(page, "'save'");
        expect(save, '편집 모드의 저장 단추').not.toBeNull();
        await save!.click();
        const dialog = page.locator('.v-overlay__content:visible').last();
        await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().waitFor({ timeout: 20_000 });
        await page.waitForTimeout(800);
        await shot(page, '05-save-dialog');
        await dialog.getByRole('button', { name: /^\s*저장\s*$/ }).last().click();
        await page.waitForTimeout(8000);

        const stored = await storedFlows(page, DEF_ID);
        await overlay(
            page,
            '저장된 정의 XML — 되돌아가는 연결선의 그림 경로\n' +
                BACK_FLOWS.map((id) => `${id} : ${(stored[id]?.points || []).map((p) => `(${p.x},${p.y})`).join(' → ')}`).join('\n')
        );
        await shot(page, '06-stored-after-save');
        await clearOverlay(page);
        for (const id of BACK_FLOWS) {
            expect(degenerate(stored[id].points), `저장 뒤 ${id} 경로가 (0,0)-(0,0) 이 아니다: ${JSON.stringify(stored[id].points)}`).toBe(false);
        }

        // 다시 열어도 같은 경로로 그려진다(보정 없이 저장된 경로 그대로)
        await openDefinition(page, DEF_ID);
        const { connections } = await readDiagram(page);
        for (const id of BACK_FLOWS) expect(connections[id].points).toEqual(stored[id].points);
        await shot(page, '07-reopened-after-save');
    });

    test('예전 정의의 요소 배치는 편집기의 자동 레이아웃으로 바로잡을 수 있다(저장하지 않음)', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !AUTOLAYOUT, 'E2E_AUTOLAYOUT=1 일 때만');
        await page.setViewportSize(VIEWPORT);
        await login(page);
        await openDefinition(page, DEF_ID);
        const pencil = await iconButton(page, "'pencil'");
        if (pencil) await pencil.click();
        await page.waitForTimeout(3000);
        const entry = page.locator('.djs-palette [data-action="auto-layout"]').first();
        await entry.waitFor({ timeout: 20_000 });
        await entry.click();
        await page.waitForTimeout(5000);
        await shot(page, '08-auto-layout');

        const stored = await storedFlows(page, DEF_ID);
        const { connections, shapes } = await readDiagram(page);
        const endId = Object.keys(shapes).find((id) => /end/i.test(id))!;
        for (const [id, flow] of Object.entries(stored)) {
            expect(degenerate(connections[id]?.points || []), `${id} 가 그려진다`).toBe(false);
            if (BACK_FLOWS.includes(id)) continue;
            expect(cx(shapes[flow.target]), `${id}: ${flow.target} 가 ${flow.source} 보다 오른쪽`).toBeGreaterThan(cx(shapes[flow.source]));
        }
        for (const [sid, box] of Object.entries(shapes)) if (sid !== endId) expect(cx(box)).toBeLessThan(cx(shapes[endId]));
    });

    test('좁은 창 · 밤 테마에서도 되돌아가는 연결선이 보인다', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !NARROW, 'E2E_NARROW_VIEWPORT 가 있을 때만');
        await page.setViewportSize(NARROW!);
        await page.addInitScript(() => localStorage.setItem('pg-appearance', 'dark'));
        await login(page);
        await openDefinition(page, NEW_DEF_ID || DEF_ID);
        const { connections } = await readDiagram(page);
        for (const id of BACK_FLOWS) expect(degenerate(connections[id]?.points || []), `${id}`).toBe(false);
        await shot(page, 'w1-narrow-dark');
    });

    test('휴대폰 폭에서는 정의 편집기 대신 PC 안내가 보인다(설계 화면은 PC 전용)', async ({ page }) => {
        test.skip(EXPECT_BROKEN || !PHONE, 'E2E_PHONE_VIEWPORT 가 있을 때만');
        await page.setViewportSize(PHONE!);
        await login(page);
        await page.goto(`/definitions/${NEW_DEF_ID || DEF_ID}`, { waitUntil: 'load' });
        await expect(page.getByText(/PC에서 열어/).first()).toBeVisible({ timeout: 60_000 });
        await page.waitForTimeout(1000);
        await shot(page, 'p1-phone-desktop-only');
    });
});
