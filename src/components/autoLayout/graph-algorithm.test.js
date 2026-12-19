// SugiyamaLayout 계층 할당 — 흐름의 뒤 단계는 앞 단계보다 뒤 계층에 놓인다(bpmn-back-edge-layout)
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const { Graph, SugiyamaLayout } = await import('./graph-algorithm.js');

function layout(nodes, edges) {
    const graph = new Graph();
    nodes.forEach((id) => {
        graph.addNode(id, id);
        Object.assign(graph.getNode(id), { width: 100, height: 80 });
    });
    edges.forEach(([s, t]) => graph.addEdge(s, t));
    const all = graph.edges.slice();
    const log = console.log;
    console.log = () => {};
    try {
        new SugiyamaLayout(graph, true).run();
    } finally {
        console.log = log;
    }
    const layer = (id) => graph.getNode(id).layer;
    return { graph, layer, feedback: all.filter((e) => e.feedback).map((e) => `${e.source}->${e.target}`) };
}

// 금액 분기: 짧은 길(곧바로 발주)과 긴 길(팀장 승인 → 승인 결과 → 발주)이 발주에서 만난다.
// 반려는 요청서 작성으로 되돌아간다.
const NODES = ['write', 'budget', 'gw_amount', 'approve', 'gw_approval', 'order', 'notify', 'start', 'end'];
const EDGES = [
    ['start', 'write'],
    ['write', 'budget'],
    ['budget', 'gw_amount'],
    ['gw_amount', 'approve'],
    ['gw_amount', 'order'],
    ['approve', 'gw_approval'],
    ['gw_approval', 'order'],
    ['gw_approval', 'write'],
    ['order', 'notify'],
    ['notify', 'end']
];

test('긴 길로 늦게 닿은 노드의 뒤 노드(끝 이벤트까지)도 계층이 함께 밀린다', () => {
    const { graph, layer } = layout(NODES, EDGES);
    for (const e of graph.edges) {
        assert.ok(layer(e.target) > layer(e.source), `${e.source}(${layer(e.source)}) → ${e.target}(${layer(e.target)})`);
    }
    assert.ok(layer('order') > layer('gw_approval'));
    assert.ok(layer('notify') > layer('order'));
    assert.ok(layer('end') > layer('notify'));
    // 끝 이벤트가 맨 뒤 계층에 혼자 놓인다
    assert.equal(Math.max(...NODES.map(layer)), layer('end'));
});

test('되돌아가는 선(반려 → 앞 단계)이 피드백으로 잡힌다 — 노드 배열 순서와 상관없이', () => {
    assert.deepEqual(layout(NODES, EDGES).feedback, ['gw_approval->write']);
    // 활동 순서를 흩어 놓아도(뒤 단계가 먼저) 시작 이벤트부터 훑으므로 같은 선이 잡힌다
    const shuffled = ['order', 'gw_approval', 'approve', 'notify', 'write', 'budget', 'gw_amount', 'end', 'start'];
    const { feedback, layer } = layout(shuffled, EDGES);
    assert.deepEqual(feedback, ['gw_approval->write']);
    assert.ok(layer('write') < layer('approve'));
});
