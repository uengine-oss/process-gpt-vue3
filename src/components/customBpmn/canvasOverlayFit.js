/**
 * 화면 맞춤이 캔버스 위에 떠 있는 도구를 피하게 한다 (openspec change bpmn-toolbar-lane-overlap).
 *
 * 정의 편집기 캔버스 위에는 도구가 떠 있다 — 편집 모드의 팔레트(왼쪽 위) · 글자 크기 막대(오른쪽 위),
 * 읽기 모드의 확대 막대(오른쪽 위) · 「읽기 모드입니다」 안내(왼쪽 위, 부모 화면), 최소 지도(왼쪽 아래).
 * 예전 화면 맞춤은 캔버스 전체를 기준으로 도면을 가운데 놓아, 도면의 왼쪽 끝 — 풀 · 레인 이름 띠 — 이
 * 왼쪽 위 도구나 왼쪽 아래 최소 지도 밑에 깔렸다.
 *
 * 그래서 도구가 차지하는 위 · 아래 띠를 잰 뒤(`overlayInsets`), 그 띠를 뺀 자리에 도면을 맞춘다(`fitViewboxWithin`).
 * 레인 이름 띠는 도면 왼쪽 끝에서 위아래로 길게 이어지므로, 위아래 띠를 비우면 어느 레인 이름도 도구에 깔리지 않는다.
 * 좌우 띠는 비우지 않는다 — 최소 지도(폭 330px 남짓)만큼 왼쪽을 비우면 좁은 화면에서 도면이 너무 작아진다.
 */

/** 부모 화면이 캔버스 위에 띄운 것(「읽기 모드입니다」 안내 등)에 다는 표시. */
export const PARENT_CANVAS_OVERLAY_SELECTOR = '[data-canvas-overlay]';

/** 캔버스 위 도구로 보는 것 — 편집기 안의 도구와 부모 화면이 표시를 단 것. */
export const CANVAS_OVERLAY_SELECTORS = [
    '.djs-palette',
    '.djs-minimap',
    '.font-size-controls',
    '.desktop-position',
    '.mobile-position',
    PARENT_CANVAS_OVERLAY_SELECTOR
];

/**
 * 도구 상자들이 캔버스의 위 · 아래에서 차지하는 띠의 높이(px).
 * - 캔버스 위쪽 절반에서 시작하는 상자는 위 띠, 아래쪽 절반에서 끝나는 상자는 아래 띠로 센다.
 * - 캔버스와 겹치지 않거나 크기가 없는(숨은) 상자는 뺀다.
 * - 두 띠가 캔버스 높이의 maxShare 를 넘으면 아래 띠부터 줄인다 — 아주 낮은 창에서 도면이 사라지지 않게.
 *
 * @param {{left:number, top:number, width:number, height:number}} container 캔버스 상자(화면 좌표)
 * @param {Array<{left:number, top:number, width:number, height:number}>} overlays 도구 상자들(화면 좌표)
 * @param {{gap?: number, maxShare?: number}} [options] gap: 도구와 도면 사이 여백(px)
 * @returns {{top: number, bottom: number}}
 */
export function overlayInsets(container, overlays, options = {}) {
    const gap = options.gap ?? 8;
    const maxShare = options.maxShare ?? 0.6;
    const H = container.height;
    const W = container.width;
    if (!(H > 0) || !(W > 0)) return { top: 0, bottom: 0 };
    let top = 0;
    let bottom = 0;
    for (const o of overlays || []) {
        if (!o || !(o.width > 0) || !(o.height > 0)) continue;
        const y0 = o.top - container.top;
        const y1 = y0 + o.height;
        const x0 = o.left - container.left;
        const x1 = x0 + o.width;
        if (y1 <= 0 || y0 >= H || x1 <= 0 || x0 >= W) continue; // 캔버스 밖
        if (y0 < H / 2) top = Math.max(top, Math.min(H, y1) + gap);
        else if (y1 > H / 2) bottom = Math.max(bottom, H - Math.max(0, y0) + gap);
    }
    const limit = H * maxShare;
    if (top + bottom > limit) bottom = Math.max(0, limit - top);
    if (top > limit) top = limit;
    return { top: Math.round(top), bottom: Math.round(bottom) };
}

/**
 * 도면 상자(bounds, 도면 좌표)를 캔버스에서 위 · 아래 띠를 뺀 자리에 맞추는 viewbox.
 * 띠가 0 이면 예전 맞춤(캔버스 전체 기준 가운데)과 같다.
 *
 * @param {{x:number, y:number, width:number, height:number}} bounds
 * @param {{width:number, height:number}} size 캔버스 크기(px)
 * @param {{top:number, bottom:number}} insets
 * @param {{padding?: number, maxZoom?: number, minZoom?: number}} [options] padding 은 도면 좌표
 * @returns {{x:number, y:number, width:number, height:number, scale:number} | null}
 */
export function fitViewboxWithin(bounds, size, insets, options = {}) {
    if (!bounds || !(bounds.width > 0) || !(bounds.height > 0)) return null;
    const W = size.width;
    const H = size.height;
    if (!(W > 0) || !(H > 0)) return null;
    const top = Math.max(0, insets?.top || 0);
    const bottom = Math.max(0, insets?.bottom || 0);
    const innerH = Math.max(1, H - top - bottom);
    const padding = options.padding ?? 24;
    const maxZoom = options.maxZoom ?? 1.5;
    const minZoom = options.minZoom ?? 0.05;
    const scale = Math.min(maxZoom, Math.max(minZoom, Math.min(W / (bounds.width + padding * 2), innerH / (bounds.height + padding * 2))));
    const centerX = bounds.x + bounds.width / 2;
    const centerY = bounds.y + bounds.height / 2;
    // 도면 가운데가 화면의 (W/2, top + innerH/2) 에 오도록
    return {
        x: centerX - W / 2 / scale,
        y: centerY - (top + innerH / 2) / scale,
        width: W / scale,
        height: H / scale,
        scale
    };
}

/**
 * `root` 아래에서 도구 상자를 찾아 화면 좌표로 돌려준다(DOM). 숨은 것 · 크기 없는 것은 뺀다.
 * 캔버스와 겹치는지는 `overlayInsets` 가 본다 — 다른 화면 구석의 것은 거기서 빠진다.
 */
export function findOverlayRects(root, selectors = CANVAS_OVERLAY_SELECTORS) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    const seen = new Set();
    const rects = [];
    for (const sel of selectors) {
        root.querySelectorAll(sel).forEach((el) => {
            if (seen.has(el)) return;
            seen.add(el);
            const style = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
            if (style && (style.display === 'none' || style.visibility === 'hidden')) return;
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) rects.push({ left: r.left, top: r.top, width: r.width, height: r.height });
        });
    }
    return rects;
}

/**
 * 도면의 한 부분(지금 단계 등)에 맞춘 뒤, 풀의 위 · 아래 끝 띠(풀 · 레인 이름이 놓이는 곳 — 세로 레인이면 위 끝)가
 * 도구 띠 안에 걸쳐 있으면 그 끝이 띠 바로 바깥에 오도록 도면을 옮긴다(bpmn-viewer-zoombar-lane-overlap).
 * 끝 띠가 화면 밖에 있으면(맞춘 대상에서 멀어 보이지 않으면) 옮기지 않는다. 옮기면 맞춘 대상(keep)이 띠 밖 자리를
 * 벗어나는 경우에도 옮기지 않는다.
 *
 * @param {{x:number, y:number, width:number, height:number, scale:number}} view fitViewboxWithin 의 결과
 * @param {{x:number, y:number, width:number, height:number}} bounds 풀(도면) 상자 — 도면 좌표
 * @param {{width:number, height:number}} size 캔버스 크기(px)
 * @param {{top:number, bottom:number}} insets
 * @param {{x:number, y:number, width:number, height:number}} [keep] 맞춘 대상 상자 — 도면 좌표
 * @param {{edge?: number}} [options] edge: 풀 끝 띠의 두께(도면 좌표, bpmn 레인 머리 기본 30)
 */
export function nudgeEdgesOutOfBands(view, bounds, size, insets, keep, options = {}) {
    if (!view || !bounds || !(view.scale > 0)) return view;
    const s = view.scale;
    const H = size.height;
    const top = Math.max(0, insets?.top || 0);
    const bottom = Math.max(0, insets?.bottom || 0);
    const edge = (options.edge ?? 30) * s;
    const toY = (y) => (y - view.y) * s;
    const yTop = toY(bounds.y);
    const yBot = toY(bounds.y + bounds.height);
    let dy = 0; // 화면 px — 양수면 도면을 아래로
    if (top > 0 && yTop + edge > 0 && yTop < top) dy = top - yTop;
    else if (bottom > 0 && yBot - edge < H && yBot > H - bottom) dy = H - bottom - yBot;
    if (!dy) return view;
    if (keep) {
        const kTop = toY(keep.y) + dy;
        const kBot = toY(keep.y + keep.height) + dy;
        if (kTop < top || kBot > H - bottom) return view;
    }
    return { ...view, y: view.y - dy / s };
}
