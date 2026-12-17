/**
 * 연결선 그림 경로(waypoint) 계산 · 보정.
 *
 * 대화로 만든 프로세스 정의는 BPMNXmlGenerator 가 그래프 배치(SugiyamaLayout)로 그림 좌표를 만든다.
 * 배치는 되돌아가는 연결선(반려 → 앞 단계 같은 순환)을 그래프에서 빼고 계산하므로, 그 선에는
 * 경로가 없다. 예전 생성기는 그 선의 좌표를 (0,0)-(0,0) 으로 써서 편집기에 선이 그려지지 않았다.
 *
 * - routeSequenceFlow: 두 요소의 실제 위치로 직교 경로를 만든다. 되돌아가는 선은 다른 요소를
 *   가로지르지 않는 통로(요소 위 · 아래)를 골라 돌아간다.
 * - repairDegenerateEdgesInXml: 이미 저장된 XML 에서 경로가 없거나 한 점에 뭉친 연결선만 골라
 *   위 계산으로 채운다(편집기 · 보기 화면이 XML 을 읽기 직전에 부른다). 고칠 선이 없으면 원문 그대로.
 *
 * 상자(box)는 { x, y, width, height } — x, y 는 왼쪽 위.
 * horizontal = true 는 흐름이 왼쪽 → 오른쪽(레인이 위아래로 쌓임, BPMN isHorizontal="true").
 */

const DI_NS = 'http://www.omg.org/spec/DD/20100524/DI';

const GAP = 12; // 요소 테두리에서 통로까지 거리
const LANE_STEP = 12; // 같은 통로를 쓰는 선끼리 벌리는 간격
const PAD = 1; // 테두리에 닿기만 하는 것은 겹침으로 치지 않음

const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const swapBox = (b) => ({ x: b.y, y: b.x, width: b.height, height: b.width });
const swapPoint = (p) => ({ x: p.y, y: p.x });
const round = (p) => ({ x: Math.round(p.x), y: Math.round(p.y) });
const contains = (outer, inner) =>
    outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;

/** 경로가 없거나(점 2개 미만) 모든 점이 한 자리에 있으면 그릴 수 없는 선이다. (0,0)-(0,0) 도 여기에 든다. */
export function isDegenerateWaypoints(points) {
    if (!Array.isArray(points) || points.length < 2) return true;
    const valid = points.filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
    if (valid.length < 2) return true;
    const first = valid[0];
    return valid.every((p) => Number(p.x) === Number(first.x) && Number(p.y) === Number(first.y));
}

/** 선분(가로 · 세로)이 상자 안쪽을 지나는가. */
function segmentHitsBox(a, b, box) {
    const x0 = box.x + PAD;
    const x1 = box.x + box.width - PAD;
    const y0 = box.y + PAD;
    const y1 = box.y + box.height - PAD;
    if (a.y === b.y) {
        if (a.y <= y0 || a.y >= y1) return false;
        return Math.max(Math.min(a.x, b.x), x0) < Math.min(Math.max(a.x, b.x), x1);
    }
    if (a.x === b.x) {
        if (a.x <= x0 || a.x >= x1) return false;
        return Math.max(Math.min(a.y, b.y), y0) < Math.min(Math.max(a.y, b.y), y1);
    }
    // 대각선은 쓰지 않지만, 들어오면 두 상자가 겹치는지로 대강 본다
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    return minX < x1 && maxX > x0 && minY < y1 && maxY > y0;
}

function pathLength(points) {
    let len = 0;
    for (let i = 1; i < points.length; i++) len += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
    return len;
}

/** 이미 그린 선과 같은 줄에 겹쳐 놓이는 길이(가로 선분끼리 · 세로 선분끼리). */
function overlapWithRouted(points, routed) {
    let total = 0;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        for (const other of routed) {
            for (let j = 1; j < other.length; j++) {
                const c = other[j - 1];
                const d = other[j];
                if (a.y === b.y && c.y === d.y && Math.abs(a.y - c.y) < 1) {
                    total += Math.max(0, Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)));
                } else if (a.x === b.x && c.x === d.x && Math.abs(a.x - c.x) < 1) {
                    total += Math.max(0, Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)));
                }
            }
        }
    }
    return total;
}

const better = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
    return false;
};

/** 흐름이 왼쪽 → 오른쪽인 좌표계에서 경로를 만든다(세로 흐름은 호출부가 축을 바꿔 부른다). */
function routeLeftToRight(source, target, obstacles, bounds, routed) {
    const s = center(source);
    const t = center(target);
    const sRight = source.x + source.width;
    const others = obstacles.filter((o) => o !== source && o !== target);

    // 자기 자신으로 돌아오는 선: 오른쪽 변으로 나가 위로 돌아 위 변으로 들어온다
    if (source.x === target.x && source.y === target.y && source.width === target.width && source.height === target.height) {
        const out = sRight + GAP;
        const top = source.y - GAP;
        return [
            { x: sRight, y: s.y },
            { x: out, y: s.y },
            { x: out, y: top },
            { x: s.x, y: top },
            { x: s.x, y: source.y }
        ];
    }

    // 앞으로 가는 선: 오른쪽 변 → (가운데 꺾임) → 왼쪽 변
    if (target.x >= sRight) {
        if (Math.abs(s.y - t.y) < 1) {
            return [
                { x: sRight, y: s.y },
                { x: target.x, y: s.y }
            ];
        }
        const midX = (sRight + target.x) / 2;
        return [
            { x: sRight, y: s.y },
            { x: midX, y: s.y },
            { x: midX, y: t.y },
            { x: target.x, y: t.y }
        ];
    }

    // 되돌아가는 선(또는 가로로 겹친 두 요소): 위 · 아래 통로 중 다른 요소를 가로지르지 않는 가장 짧은 길
    const minX = Math.min(s.x, t.x);
    const maxX = Math.max(s.x, t.x);
    const inRange = others.filter((o) => o.x < maxX && o.x + o.width > minX);
    // 통로 후보: 각 요소의 바로 위(-) · 바로 아래(+), 다른 선과 겹치면 바깥쪽으로 한두 칸 더
    const candidates = new Set();
    for (const b of [source, target, ...inRange]) {
        for (let k = 0; k < 3; k++) {
            candidates.add(b.y - GAP - k * LANE_STEP);
            candidates.add(b.y + b.height + GAP + k * LANE_STEP);
        }
    }

    let best = null;
    for (const y of candidates) {
        // 통로가 출발 · 도착 요소의 높이 안에 있으면 그 요소를 뚫고 나가야 하므로 버린다
        if (y > source.y - PAD && y < source.y + source.height + PAD) continue;
        if (y > target.y - PAD && y < target.y + target.height + PAD) continue;
        const sy = y < s.y ? source.y : source.y + source.height;
        const ty = y < t.y ? target.y : target.y + target.height;
        const points = [
            { x: s.x, y: sy },
            { x: s.x, y },
            { x: t.x, y },
            { x: t.x, y: ty }
        ];
        let hits = 0;
        for (let i = 1; i < points.length; i++) {
            for (const o of others) if (segmentHitsBox(points[i - 1], points[i], o)) hits++;
        }
        // 고르는 순서(사전식): ① 가로지르는 요소 수 → ② 레인(풀) 밖 통로가 아닌 것 → ③ 앞서 그린 선과 덜 포개지는 것 → ④ 짧은 것
        const key = [hits, bounds && (y < bounds.y || y > bounds.y + bounds.height) ? 1 : 0, overlapWithRouted(points, routed), pathLength(points)];
        if (!best || better(key, best.key)) best = { key, points };
    }
    return best ? best.points : null;
}

/**
 * 두 요소 사이 직교 경로.
 * @param {{x:number,y:number,width:number,height:number}} source
 * @param {{x:number,y:number,width:number,height:number}} target
 * @param {{horizontal?: boolean, obstacles?: Array, bounds?: object, routed?: Array}} [options]
 *   obstacles — 피해 갈 요소 상자(출발 · 도착 포함해도 됨), bounds — 풀(참가자) 상자, routed — 앞서 계산한 경로들(겹침을 피함)
 * @returns {Array<{x:number,y:number}>} 정수 좌표 점 목록(2개 이상)
 */
export function routeSequenceFlow(source, target, options = {}) {
    const horizontal = options.horizontal !== false;
    // 출발 · 도착을 둘 다 품은 상자(펼친 서브프로세스 같은 그릇)는 장애물이 아니다 — 그 안의 선은 그 상자 안을 지난다
    const obstacles = (Array.isArray(options.obstacles) ? options.obstacles : []).filter(
        (o) => o === source || o === target || !(contains(o, source) && contains(o, target))
    );
    const routed = Array.isArray(options.routed) ? options.routed : [];
    let points;
    if (horizontal) {
        points = routeLeftToRight(source, target, obstacles, options.bounds, routed);
    } else {
        // 세로 흐름(위 → 아래): 축을 바꿔 같은 계산을 하고 되돌린다
        const map = new Map(obstacles.map((o) => [o, swapBox(o)]));
        const s = map.get(source) || swapBox(source);
        const t = map.get(target) || swapBox(target);
        const swapped = routeLeftToRight(
            s,
            t,
            obstacles.map((o) => map.get(o)),
            options.bounds ? swapBox(options.bounds) : null,
            routed.map((r) => r.map(swapPoint))
        );
        points = swapped && swapped.map(swapPoint);
    }
    if (!points) {
        // (계산이 길을 못 낸 드문 경우) 두 요소 위쪽을 지나는 직교 경로 — 테두리에서 나가 테두리로 들어온다
        const a = center(source);
        const b = center(target);
        const top = Math.min(source.y, target.y) - GAP;
        points = horizontal
            ? [{ x: a.x, y: source.y }, { x: a.x, y: top }, { x: b.x, y: top }, { x: b.x, y: target.y }]
            : [{ x: source.x, y: a.y }, { x: Math.min(source.x, target.x) - GAP, y: a.y }, { x: Math.min(source.x, target.x) - GAP, y: b.y }, { x: target.x, y: b.y }];
    }
    return points.map(round);
}

// ───────────────────────── XML 보정 ─────────────────────────

const localNameOf = (el) => String(el.localName || el.nodeName || '').split(':').pop();

function walk(node, fn) {
    const kids = node && node.children ? Array.from(node.children) : [];
    for (const child of kids) {
        fn(child);
        walk(child, fn);
    }
}

function childrenByLocalName(el, name) {
    return Array.from(el.children || []).filter((c) => localNameOf(c) === name);
}

function readBounds(shapeEl) {
    const b = childrenByLocalName(shapeEl, 'Bounds')[0];
    if (!b) return null;
    const box = {
        x: Number(b.getAttribute('x')),
        y: Number(b.getAttribute('y')),
        width: Number(b.getAttribute('width')),
        height: Number(b.getAttribute('height'))
    };
    return [box.x, box.y, box.width, box.height].every(Number.isFinite) ? box : null;
}

function defaultSerialize(doc) {
    if (typeof XMLSerializer !== 'undefined') return new XMLSerializer().serializeToString(doc);
    return String(doc);
}

/**
 * 저장된 BPMN XML 에서 그릴 수 없는 연결선(경로 없음 · 한 점에 뭉침 · (0,0)-(0,0))만 골라 경로를 채운다.
 * 다른 선 · 요소 좌표는 건드리지 않는다. 고칠 선이 없거나 읽지 못하면 원문을 그대로 돌려준다.
 *
 * @param {string} xml
 * @param {{DOMParser?: any, serialize?: (doc:any)=>string}} [env] 시험용 — 브라우저에서는 비워 둔다
 * @returns {{ xml: string, repaired: string[] }}
 */
export function repairDegenerateEdgesInXml(xml, env = {}) {
    const unchanged = { xml, repaired: [] };
    if (typeof xml !== 'string' || !/BPMNEdge/.test(xml)) return unchanged;
    const Parser = env.DOMParser || (typeof DOMParser !== 'undefined' ? DOMParser : null);
    if (!Parser) return unchanged;
    let doc;
    try {
        doc = new Parser().parseFromString(xml, 'text/xml');
    } catch (e) {
        return unchanged;
    }
    if (!doc || !doc.documentElement || localNameOf(doc.documentElement) === 'parsererror') return unchanged;
    if (typeof doc.getElementsByTagName === 'function' && doc.getElementsByTagName('parsererror').length) return unchanged;

    // id → (요소 이름, 출발 · 도착)
    const elementsById = new Map();
    walk(doc.documentElement, (el) => {
        const id = el.getAttribute && el.getAttribute('id');
        if (id && !elementsById.has(id)) elementsById.set(id, el);
    });

    const repaired = [];
    const planes = [];
    walk(doc.documentElement, (el) => {
        if (localNameOf(el) === 'BPMNPlane') planes.push(el);
    });

    for (const plane of planes) {
        const shapes = new Map(); // bpmnElement → box
        const obstacles = [];
        const containers = [];
        let bounds = null;
        let horizontal = null;
        const edges = [];
        walk(plane, (el) => {
            const name = localNameOf(el);
            if (name === 'BPMNShape') {
                const ref = el.getAttribute('bpmnElement');
                const box = readBounds(el);
                if (!ref || !box) return;
                shapes.set(ref, box);
                const kind = localNameOf(elementsById.get(ref) || { localName: '' });
                if (kind === 'participant') {
                    bounds = bounds || box;
                    if (horizontal === null && el.getAttribute('isHorizontal') != null) horizontal = el.getAttribute('isHorizontal') !== 'false';
                } else if (kind === 'lane') {
                    if (horizontal === null && el.getAttribute('isHorizontal') != null) horizontal = el.getAttribute('isHorizontal') !== 'false';
                } else if (kind === 'subProcess' && el.getAttribute('isExpanded') === 'true') {
                    containers.push(box);
                } else {
                    obstacles.push(box);
                }
            } else if (name === 'BPMNEdge') {
                edges.push(el);
            }
        });

        const routed = [];
        const broken = [];
        for (const edgeEl of edges) {
            const points = childrenByLocalName(edgeEl, 'waypoint').map((w) => ({ x: Number(w.getAttribute('x')), y: Number(w.getAttribute('y')) }));
            if (isDegenerateWaypoints(points)) broken.push(edgeEl);
            else routed.push(points);
        }

        for (const edgeEl of broken) {
            const flow = elementsById.get(edgeEl.getAttribute('bpmnElement'));
            if (!flow || localNameOf(flow) !== 'sequenceFlow') continue;
            const source = shapes.get(flow.getAttribute('sourceRef'));
            const target = shapes.get(flow.getAttribute('targetRef'));
            if (!source || !target) continue;
            const scope = containers.find((c) => contains(c, source) && contains(c, target));
            const pool = scope || bounds;
            const points = routeSequenceFlow(source, target, {
                horizontal: horizontal !== false,
                obstacles: [source, target, ...obstacles.filter((o) => o !== source && o !== target)],
                bounds: pool,
                routed
            });
            routed.push(points);

            const old = childrenByLocalName(edgeEl, 'waypoint');
            const template = old[0] || null;
            old.forEach((w) => w.parentNode.removeChild(w));
            const anchor = Array.from(edgeEl.children || []).find((c) => localNameOf(c) === 'BPMNLabel') || null;
            for (const p of points) {
                let wp;
                if (template) {
                    wp = template.cloneNode(false);
                } else {
                    const prefix = (doc.documentElement.lookupPrefix && doc.documentElement.lookupPrefix(DI_NS)) || 'di';
                    wp = doc.createElementNS(DI_NS, `${prefix}:waypoint`);
                }
                wp.setAttribute('x', String(p.x));
                wp.setAttribute('y', String(p.y));
                edgeEl.insertBefore(wp, anchor);
            }
            repaired.push(flow.getAttribute('id'));
        }
    }

    if (!repaired.length) return unchanged;
    try {
        return { xml: (env.serialize || defaultSerialize)(doc), repaired };
    } catch (e) {
        return unchanged;
    }
}
