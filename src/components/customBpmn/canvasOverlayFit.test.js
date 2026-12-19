import test from 'node:test';
import assert from 'node:assert/strict';

import { CANVAS_OVERLAY_SELECTORS, fitViewboxWithin, overlayInsets } from './canvasOverlayFit.js';

// 1024 폭 정의 화면의 캔버스(화면 좌표) — 읽기 모드 실제 화면에서 잰 자리와 비슷한 꼴
const CANVAS = { left: 17, top: 112, width: 990, height: 638 };
const CHIP = { left: 41, top: 136, width: 110, height: 24 }; // 「읽기 모드입니다」 왼쪽 위
const ZOOM_BAR = { left: 870, top: 116, width: 133, height: 30 }; // 확대 막대 오른쪽 위
const MINIMAP = { left: 29, top: 538, width: 334, height: 200 }; // 최소 지도 왼쪽 아래

test('위 도구와 아래 최소 지도가 차지하는 띠를 잰다', () => {
    const r = overlayInsets(CANVAS, [CHIP, ZOOM_BAR, MINIMAP], { gap: 8 });
    // 위: 안내(아래 끝 160 - 112 = 48) 와 확대 막대(146 - 112 = 34) 중 큰 것 + 8
    assert.equal(r.top, 56);
    // 아래: 캔버스 높이 638 - (538 - 112) + 8 = 220
    assert.equal(r.bottom, 220);
});

test('캔버스 밖 · 크기 없는 도구는 세지 않는다', () => {
    const outside = { left: 17, top: 20, width: 990, height: 80 }; // 캔버스 위의 상단 막대
    const hidden = { left: 29, top: 538, width: 0, height: 0 };
    assert.deepEqual(overlayInsets(CANVAS, [outside, hidden, null]), { top: 0, bottom: 0 });
});

test('띠가 캔버스 높이의 60% 를 넘으면 아래 띠부터 줄인다', () => {
    const low = { left: 0, top: 0, width: 1024, height: 300 };
    const tallTop = { left: 10, top: 0, width: 300, height: 120 };
    const tallBottom = { left: 10, top: 160, width: 300, height: 140 };
    const r = overlayInsets(low, [tallTop, tallBottom], { gap: 0 });
    assert.equal(r.top, 120);
    assert.equal(r.bottom, 60); // 300 × 0.6 − 120
});

test('띠가 없으면 예전 맞춤(캔버스 전체 기준 가운데)과 같다', () => {
    const bounds = { x: 100, y: 50, width: 950, height: 290 };
    const size = { width: 990, height: 638 };
    const v = fitViewboxWithin(bounds, size, { top: 0, bottom: 0 }, { padding: 24, maxZoom: 1.5 });
    // 예전 fitDiagramToViewport 식 그대로
    const scale = Math.min(1.5, Math.min(990 / (950 + 48), 638 / (290 + 48)));
    assert.equal(v.scale, scale);
    assert.equal(v.x, 100 + 950 / 2 - 990 / 2 / scale);
    assert.equal(v.y, 50 + 290 / 2 - 638 / 2 / scale);
});

test('띠를 피해 도면을 놓는다 — 도면의 위 · 아래 끝이 띠 안쪽에 온다', () => {
    const bounds = { x: 0, y: 0, width: 950, height: 560 }; // 레인이 많은 세로로 긴 도면
    const size = { width: 990, height: 638 };
    const insets = { top: 56, bottom: 220 };
    const v = fitViewboxWithin(bounds, size, insets, { padding: 24, maxZoom: 1.5 });
    const toScreenY = (y) => (y - v.y) * v.scale;
    assert.ok(toScreenY(bounds.y) >= insets.top - 1e-6, `위 끝 ${toScreenY(bounds.y)} 이 위 띠 ${insets.top} 안`);
    assert.ok(toScreenY(bounds.y + bounds.height) <= size.height - insets.bottom + 1e-6, '아래 끝이 최소 지도 띠 위');
    // 가로 가운데는 그대로
    const toScreenX = (x) => (x - v.x) * v.scale;
    assert.ok(Math.abs(toScreenX(bounds.x + bounds.width / 2) - size.width / 2) < 1e-6);
    assert.equal(v.width, size.width / v.scale);
    assert.equal(v.height, size.height / v.scale);
});

test('최대 · 최소 배율과 잘못된 입력', () => {
    const tiny = { x: 0, y: 0, width: 10, height: 10 };
    assert.equal(fitViewboxWithin(tiny, { width: 990, height: 638 }, { top: 0, bottom: 0 }, { maxZoom: 1.5 }).scale, 1.5);
    assert.equal(fitViewboxWithin(null, { width: 990, height: 638 }, { top: 0, bottom: 0 }), null);
    assert.equal(fitViewboxWithin(tiny, { width: 0, height: 638 }, { top: 0, bottom: 0 }), null);
});

test('도구 목록에 팔레트 · 최소 지도 · 확대 막대 · 글자 크기 막대 · 부모 표시가 있다', () => {
    for (const sel of [
        '.djs-palette',
        '.djs-minimap',
        '.desktop-position',
        '.mobile-position',
        '.font-size-controls',
        '[data-canvas-overlay]'
    ]) {
        assert.ok(CANVAS_OVERLAY_SELECTORS.includes(sel), sel);
    }
});

test('지금 단계에 맞춘 뒤 풀 위 끝이 위 띠에 걸치면 띠 바로 아래로 옮긴다', async () => {
    const { nudgeEdgesOutOfBands } = await import('./canvasOverlayFit.js');
    const size = { width: 445, height: 600 };
    const insets = { top: 56, bottom: 0 };
    const pool = { x: 0, y: 0, width: 400, height: 900 };
    const task = { x: 150, y: 250, width: 100, height: 80 };
    // 지금 단계에 맞춘 화면: 풀 위 끝이 화면 20px(위 띠 56px 안)에 있다
    const view = { x: -20, y: -20, width: 445, height: 600, scale: 1 };
    const moved = nudgeEdgesOutOfBands(view, pool, size, insets, task);
    assert.equal((pool.y - moved.y) * moved.scale, 56, '풀 위 끝이 띠 바로 아래');
    assert.equal(moved.x, view.x);
});

test('풀 위 끝이 화면 밖이거나 띠 밖이면 옮기지 않는다', async () => {
    const { nudgeEdgesOutOfBands } = await import('./canvasOverlayFit.js');
    const size = { width: 445, height: 600 };
    const insets = { top: 56, bottom: 0 };
    const pool = { x: 0, y: 0, width: 400, height: 900 };
    const offscreen = { x: 0, y: 200, width: 445, height: 600, scale: 1 }; // 위 끝이 -200px
    assert.equal(nudgeEdgesOutOfBands(offscreen, pool, size, insets), offscreen);
    const clear = { x: 0, y: -80, width: 445, height: 600, scale: 1 }; // 위 끝이 80px(띠 밖)
    assert.equal(nudgeEdgesOutOfBands(clear, pool, size, insets), clear);
    assert.equal(nudgeEdgesOutOfBands(clear, pool, size, { top: 0, bottom: 0 }), clear);
});

test('옮기면 맞춘 대상이 띠 밖 자리를 벗어나면 옮기지 않는다', async () => {
    const { nudgeEdgesOutOfBands } = await import('./canvasOverlayFit.js');
    const size = { width: 445, height: 300 };
    const insets = { top: 56, bottom: 0 };
    const pool = { x: 0, y: 0, width: 400, height: 900 };
    const view = { x: 0, y: -20, width: 445, height: 300, scale: 1 }; // 위 끝 20px
    const tallTask = { x: 0, y: 30, width: 100, height: 240 }; // 옮기면 아래 끝이 306px > 300
    assert.equal(nudgeEdgesOutOfBands(view, pool, size, insets, tallTask), view);
});

test('풀 아래 끝이 아래 띠(최소 지도)에 걸치면 띠 바로 위로 옮긴다', async () => {
    const { nudgeEdgesOutOfBands } = await import('./canvasOverlayFit.js');
    const size = { width: 900, height: 600 };
    const insets = { top: 0, bottom: 220 };
    const pool = { x: 0, y: 0, width: 800, height: 500 };
    const view = { x: 0, y: -50, width: 900, height: 600, scale: 1 }; // 아래 끝 550px(띠 380~600 안)
    const moved = nudgeEdgesOutOfBands(view, pool, size, insets, { x: 100, y: 200, width: 80, height: 60 });
    assert.equal((pool.y + pool.height - moved.y) * moved.scale, 380);
});
