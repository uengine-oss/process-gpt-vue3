// 대화로 만든 정의 → BPMN XML(BPMNXmlGenerator) 의 그림 좌표 — bpmn-back-edge-layout
//  - 되돌아가는 연결선(반려 → 앞 단계)에 그릴 수 있는 경로가 있다((0,0)-(0,0) 이 아니다)
//  - 흐름의 뒤 단계가 앞 단계보다 오른쪽에 놓이고, 끝 이벤트가 다른 연결선 위에 놓이지 않는다
// 실제 생성기(.vue 의 script)를 esbuild 로 묶어 node 에서 돌린다(DOM 은 linkedom).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parse } from 'vue/compiler-sfc';
import { DOMParser } from 'linkedom';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(here, '..');

async function loadGenerator() {
    const sfc = fs.readFileSync(path.join(here, 'BPMNXmlGenerator.vue'), 'utf8');
    const script = parse(sfc).descriptor.script.content;
    const entry = `import gen from 'virtual:generator';
import { convertLegacyProcessDefinitionToElements } from '@/utils/legacyProcessDefinition.js';
globalThis.__generatorUnderTest = { gen, convert: convertLegacyProcessDefinitionToElements };`;
    const result = await build({
        stdin: { contents: entry, resolveDir: SRC, loader: 'js' },
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        logLevel: 'silent',
        plugins: [
            {
                name: 'generator-under-test',
                setup(b) {
                    b.onResolve({ filter: /^virtual:generator$/ }, () => ({ path: 'gen', namespace: 'gen' }));
                    b.onLoad({ filter: /.*/, namespace: 'gen' }, () => ({ contents: script, loader: 'js', resolveDir: here }));
                    // 편집기 자동 배치 모듈(부수 효과 import)은 생성(createBpmnXml)에 쓰이지 않고 브라우저 document 를 찾으므로 비운다
                    b.onResolve({ filter: /autoLayout\/(enhancedSugiyamaLayout|bpmn-auto-layout)\.js$/ }, () => ({ path: 'empty', namespace: 'empty' }));
                    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '', loader: 'js' }));
                    b.onResolve({ filter: /^@\// }, (args) => {
                        const base = path.join(SRC, args.path.slice(2));
                        return { path: fs.existsSync(base) ? base : `${base}.js` };
                    });
                }
            }
        ]
    });
    globalThis.window = globalThis;
    globalThis.DOMParser = DOMParser;
    globalThis.XMLSerializer = class {
        serializeToString(doc) {
            return String(doc);
        }
    };
    const log = console.log;
    const warn = console.warn;
    console.log = () => {};
    console.warn = () => {};
    try {
        (0, eval)(result.outputFiles[0].text);
    } finally {
        console.log = log;
        console.warn = warn;
    }
    const { gen, convert } = globalThis.__generatorUnderTest;
    const ctx = Object.assign({}, gen.data());
    for (const k of Object.keys(gen.methods)) ctx[k] = gen.methods[k].bind(ctx);
    return (definition, horizontal) => {
        const quiet = console.log;
        console.log = () => {};
        try {
            return ctx.createBpmnXml(convert(definition), horizontal);
        } finally {
            console.log = quiet;
        }
    };
}

// 대화 생성 결과와 같은 꼴의 정의(지어낸 회사 · 업무)
const definition = {
    processDefinitionId: 'gana_purchase_request',
    processDefinitionName: '구매 요청 승인',
    isHorizontal: true,
    roles: [{ name: '요청자' }, { name: '구매팀' }, { name: '팀장' }],
    events: [
        { id: 'start_event', name: '구매 요청 시작', type: 'startEvent', role: '요청자' },
        { id: 'end_event', name: '발주 완료', type: 'endEvent', role: '요청자' }
    ],
    activities: [
        { id: 'write_request', name: '구매 요청서 작성', type: 'userTask', role: '요청자' },
        { id: 'check_budget', name: '예산 확인', type: 'userTask', role: '구매팀' },
        { id: 'team_approval', name: '팀장 승인', type: 'userTask', role: '팀장' },
        { id: 'place_order', name: '발주', type: 'userTask', role: '구매팀' },
        { id: 'notify_requester', name: '발주 결과 확인', type: 'userTask', role: '요청자' }
    ],
    gateways: [
        { id: 'gw_budget', name: '예산 확인 결과', type: 'exclusiveGateway', role: '구매팀' },
        { id: 'gw_amount', name: '금액 기준 분기', type: 'exclusiveGateway', role: '구매팀' },
        { id: 'gw_approval', name: '팀장 승인 결과', type: 'exclusiveGateway', role: '팀장' }
    ],
    sequences: [
        { id: 's1', source: 'start_event', target: 'write_request' },
        { id: 's2', source: 'write_request', target: 'check_budget' },
        { id: 's3', source: 'check_budget', target: 'gw_budget' },
        { id: 's4', source: 'gw_budget', target: 'write_request', condition: '예산이 부족함' },
        { id: 's5', source: 'gw_budget', target: 'gw_amount', condition: '예산 안에 있음' },
        { id: 's6', source: 'gw_amount', target: 'team_approval', condition: '요청 금액이 500만 원을 넘음' },
        { id: 's7', source: 'gw_amount', target: 'place_order', condition: '요청 금액이 500만 원 이하' },
        { id: 's8', source: 'team_approval', target: 'gw_approval' },
        { id: 's9', source: 'gw_approval', target: 'place_order', condition: '팀장이 승인함' },
        { id: 's10', source: 'gw_approval', target: 'write_request', condition: '팀장이 반려함' },
        { id: 's11', source: 'place_order', target: 'notify_requester' },
        { id: 's12', source: 'notify_requester', target: 'end_event' }
    ]
};
const BACK = ['SequenceFlow_gw_budget_write_request', 'SequenceFlow_gw_approval_write_request'];

function readDiagram(xml) {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const shapes = new Map();
    for (const s of Array.from(doc.getElementsByTagName('bpmndi:BPMNShape'))) {
        const b = s.getElementsByTagName('dc:Bounds')[0];
        const ref = s.getAttribute('bpmnElement');
        if (!b || /^(Lane_|Participant)/.test(ref)) continue;
        shapes.set(ref, { x: +b.getAttribute('x'), y: +b.getAttribute('y'), width: +b.getAttribute('width'), height: +b.getAttribute('height') });
    }
    const flows = new Map();
    for (const f of Array.from(doc.getElementsByTagName('bpmn:sequenceFlow'))) {
        flows.set(f.getAttribute('id'), { source: f.getAttribute('sourceRef'), target: f.getAttribute('targetRef') });
    }
    const edges = new Map();
    for (const e of Array.from(doc.getElementsByTagName('bpmndi:BPMNEdge'))) {
        edges.set(
            e.getAttribute('bpmnElement'),
            Array.from(e.getElementsByTagName('di:waypoint')).map((w) => ({ x: +w.getAttribute('x'), y: +w.getAttribute('y') }))
        );
    }
    return { shapes, flows, edges };
}

const crosses = (pts, b) =>
    pts.some((p, i) => {
        if (i === 0) return false;
        const a = pts[i - 1];
        if (a.y === p.y)
            return a.y > b.y + 1 && a.y < b.y + b.height - 1 && Math.max(Math.min(a.x, p.x), b.x) < Math.min(Math.max(a.x, p.x), b.x + b.width);
        if (a.x === p.x)
            return a.x > b.x + 1 && a.x < b.x + b.width - 1 && Math.max(Math.min(a.y, p.y), b.y) < Math.min(Math.max(a.y, p.y), b.y + b.height);
        return false;
    });
const onBorder = (p, b) =>
    ((p.x === b.x || p.x === b.x + b.width) && p.y >= b.y && p.y <= b.y + b.height) ||
    ((p.y === b.y || p.y === b.y + b.height) && p.x >= b.x && p.x <= b.x + b.width);

const generate = await loadGenerator();

for (const horizontal of [true, false]) {
    const mode = horizontal ? '가로 흐름' : '세로 흐름';
    const { shapes, flows, edges } = readDiagram(generate({ ...definition, isHorizontal: horizontal }, horizontal));

    test(`${mode}: 되돌아가는 연결선(반려 → 앞 단계)이 그릴 수 있는 경로를 가진다`, () => {
        for (const id of BACK) {
            const pts = edges.get(id);
            assert.ok(pts && pts.length >= 2, `${id} 경로 없음`);
            assert.ok(!pts.every((p) => p.x === pts[0].x && p.y === pts[0].y), `${id} 가 한 점에 뭉침: ${JSON.stringify(pts)}`);
            const { source, target } = flows.get(id);
            assert.ok(onBorder(pts[0], shapes.get(source)), `${id} 출발점이 ${source} 테두리에 없음: ${JSON.stringify(pts[0])}`);
            assert.ok(onBorder(pts[pts.length - 1], shapes.get(target)), `${id} 도착점이 ${target} 테두리에 없음`);
        }
    });

    test(`${mode}: 모든 연결선이 다른 요소(끝 이벤트 포함)를 가로지르지 않는다`, () => {
        for (const [id, pts] of edges) {
            assert.ok(pts.length >= 2 && !pts.every((p) => p.x === pts[0].x && p.y === pts[0].y), `${id} 그릴 수 없음`);
            const { source, target } = flows.get(id);
            for (const [sid, box] of shapes) {
                if (sid === source || sid === target) continue;
                assert.equal(crosses(pts, box), false, `${id} 가 ${sid} 를 가로지름: ${JSON.stringify(pts)}`);
            }
        }
    });

    test(`${mode}: 흐름의 뒤 단계가 앞 단계보다 뒤에 놓이고 끝 이벤트가 맨 끝에 있다`, () => {
        const axis = (id) => {
            const b = shapes.get(id);
            return horizontal ? b.x + b.width / 2 : b.y + b.height / 2;
        };
        for (const [id, { source, target }] of flows) {
            if (BACK.includes(id)) continue;
            assert.ok(axis(target) > axis(source), `${id}: ${target}(${axis(target)}) 이 ${source}(${axis(source)}) 보다 앞에 놓임`);
        }
        const end = axis('end_event');
        for (const [sid] of shapes) if (sid !== 'end_event') assert.ok(axis(sid) < end, `${sid} 가 끝 이벤트보다 뒤에 놓임`);
    });
}
