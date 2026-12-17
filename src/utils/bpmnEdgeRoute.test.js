// 연결선 경로 계산 · 저장된 XML 보정 — 되돌아가는 선(반려 → 앞 단계)이 (0,0)-(0,0) 이라 그려지지 않던 결함
import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';

import { isDegenerateWaypoints, routeSequenceFlow, repairDegenerateEdgesInXml } from './bpmnEdgeRoute.js';

const env = { DOMParser, serialize: (doc) => String(doc) };

// 한 점이 상자 테두리 위에 있는가
const onBorder = (p, b) =>
    ((p.x === b.x || p.x === b.x + b.width) && p.y >= b.y && p.y <= b.y + b.height) ||
    ((p.y === b.y || p.y === b.y + b.height) && p.x >= b.x && p.x <= b.x + b.width);
const orthogonal = (pts) => pts.every((p, i) => i === 0 || p.x === pts[i - 1].x || p.y === pts[i - 1].y);
const crosses = (pts, b) =>
    pts.some((p, i) => {
        if (i === 0) return false;
        const a = pts[i - 1];
        const inX = (x) => x > b.x + 1 && x < b.x + b.width - 1;
        const inY = (y) => y > b.y + 1 && y < b.y + b.height - 1;
        if (a.y === p.y) return inY(a.y) && Math.max(Math.min(a.x, p.x), b.x) < Math.min(Math.max(a.x, p.x), b.x + b.width);
        return inX(a.x) && Math.max(Math.min(a.y, p.y), b.y) < Math.min(Math.max(a.y, p.y), b.y + b.height);
    });

test('그릴 수 없는 경로를 알아본다 — 점이 없거나 하나, 모두 한 자리((0,0)-(0,0) 포함)', () => {
    assert.equal(isDegenerateWaypoints([]), true);
    assert.equal(isDegenerateWaypoints(undefined), true);
    assert.equal(isDegenerateWaypoints([{ x: 3, y: 4 }]), true);
    assert.equal(isDegenerateWaypoints([{ x: 0, y: 0 }, { x: 0, y: 0 }]), true);
    assert.equal(isDegenerateWaypoints([{ x: '12', y: '7' }, { x: 12, y: 7 }]), true);
    assert.equal(isDegenerateWaypoints([{ x: 0, y: 0 }, { x: 0, y: 10 }]), false);
});

// 가로 흐름: 신청(레인 0) → 검토(레인 1) → 승인 분기(레인 1) → 반려면 신청으로 되돌아감
const apply = { x: 124, y: 20, width: 100, height: 80 };
const review = { x: 254, y: 140, width: 100, height: 80 };
const gateway = { x: 384, y: 155, width: 50, height: 50 };
const confirm = { x: 464, y: 140, width: 100, height: 80 };

test('되돌아가는 선은 출발 · 도착 요소의 테두리에서 시작 · 끝나고, 사이의 요소를 가로지르지 않는다', () => {
    const pts = routeSequenceFlow(gateway, apply, { horizontal: true, obstacles: [apply, review, gateway, confirm] });
    assert.ok(pts.length >= 2);
    assert.equal(isDegenerateWaypoints(pts), false);
    assert.ok(orthogonal(pts), JSON.stringify(pts));
    assert.ok(onBorder(pts[0], gateway), `출발점 ${JSON.stringify(pts[0])}`);
    assert.ok(onBorder(pts[pts.length - 1], apply), `도착점 ${JSON.stringify(pts[pts.length - 1])}`);
    assert.equal(crosses(pts, review), false, JSON.stringify(pts));
    assert.equal(crosses(pts, confirm), false, JSON.stringify(pts));
});

test('앞으로 가는 선은 오른쪽 변에서 나가 왼쪽 변으로 들어간다', () => {
    const pts = routeSequenceFlow(review, gateway, { horizontal: true });
    assert.deepEqual(pts, [
        { x: 354, y: 180 },
        { x: 384, y: 180 }
    ]);
    const down = routeSequenceFlow(apply, review, { horizontal: true });
    assert.ok(orthogonal(down));
    assert.ok(onBorder(down[0], apply) && onBorder(down[down.length - 1], review));
});

test('세로 흐름(위 → 아래)에서도 되돌아가는 선이 요소를 피해 돌아간다', () => {
    const swap = (b) => ({ x: b.y, y: b.x, width: b.height, height: b.width });
    const [a, r, g, c] = [apply, review, gateway, confirm].map(swap);
    const pts = routeSequenceFlow(g, a, { horizontal: false, obstacles: [a, r, g, c] });
    assert.ok(orthogonal(pts));
    assert.ok(onBorder(pts[0], g) && onBorder(pts[pts.length - 1], a), JSON.stringify(pts));
    assert.equal(crosses(pts, r), false);
});

test('같은 도착 요소로 되돌아가는 선 둘은 같은 줄에 포개지지 않는다', () => {
    const late = { x: 829, y: 395, width: 50, height: 50 };
    const first = routeSequenceFlow(gateway, apply, { horizontal: true, obstacles: [apply, review, gateway, confirm, late] });
    const second = routeSequenceFlow(late, apply, { horizontal: true, obstacles: [apply, review, gateway, confirm, late], routed: [first] });
    const horizontalY = (pts) => pts.filter((p, i) => i > 0 && p.y === pts[i - 1].y && p.x !== pts[i - 1].x).map((p) => p.y);
    assert.notDeepEqual(horizontalY(second), horizontalY(first));
});

test('출발 · 도착을 품은 그릇(펼친 서브프로세스)은 장애물로 치지 않는다 — 안쪽 요소만 피한다', () => {
    const container = { x: 100, y: 0, width: 600, height: 260 };
    const pts = routeSequenceFlow(gateway, apply, { horizontal: true, obstacles: [container, apply, review, gateway, confirm] });
    assert.equal(crosses(pts, review), false, JSON.stringify(pts));
    assert.ok(onBorder(pts[0], gateway) && onBorder(pts[pts.length - 1], apply));
    // 그릇을 장애물로 쳤다면 모든 통로가 막혀 레인 밖으로 나갔을 것 — 통로는 그릇 안에 있다
    const mid = pts.filter((p, i) => i > 0 && i < pts.length - 1);
    assert.ok(mid.every((p) => p.y > container.y && p.y < container.y + container.height), JSON.stringify(pts));
});

test('가로지르지 않는 통로가 없으면 가로지름이 가장 적은 길로라도 그린다', () => {
    // 출발 · 도착 사이를 위아래 끝까지 덮는 벽 둘 — 어느 통로든 벽을 지난다
    const wallA = { x: 250, y: -400, width: 20, height: 1200 };
    const wallB = { x: 300, y: -400, width: 20, height: 1200 };
    const pts = routeSequenceFlow(gateway, apply, { horizontal: true, obstacles: [apply, gateway, wallA, wallB] });
    assert.equal(isDegenerateWaypoints(pts), false);
    assert.ok(orthogonal(pts));
    assert.ok(onBorder(pts[0], gateway) && onBorder(pts[pts.length - 1], apply));
});

test('자기 자신으로 돌아오는 선은 오른쪽 변으로 나가 위로 돌아 들어온다', () => {
    const pts = routeSequenceFlow(review, review, { horizontal: true, obstacles: [apply, review, gateway] });
    assert.equal(isDegenerateWaypoints(pts), false);
    assert.ok(orthogonal(pts));
    assert.ok(onBorder(pts[0], review) && onBorder(pts[pts.length - 1], review));
    assert.ok(new Set(pts.map((p) => `${p.x},${p.y}`)).size >= 4, JSON.stringify(pts));
});

const xml = (edgeWaypoints) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="d">
  <bpmn:collaboration id="Collaboration_1"><bpmn:participant id="Participant" processRef="Process_1"/></bpmn:collaboration>
  <bpmn:process id="Process_1">
    <bpmn:laneSet id="LaneSet_1"><bpmn:lane id="Lane_0"/><bpmn:lane id="Lane_1"/></bpmn:laneSet>
    <bpmn:userTask id="apply"/><bpmn:userTask id="review"/><bpmn:exclusiveGateway id="gw"/><bpmn:userTask id="confirm"/>
    <bpmn:sequenceFlow id="SequenceFlow_review_gw" sourceRef="review" targetRef="gw"/>
    <bpmn:sequenceFlow id="SequenceFlow_gw_apply" sourceRef="gw" targetRef="apply"/>
  </bpmn:process>
  <bpmndi:BPMNDiagram id="BPMNDiagram_1"><bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="Collaboration_1">
    <bpmndi:BPMNShape id="Participant_1" bpmnElement="Participant" isHorizontal="true"><dc:Bounds x="-30" y="0" width="688" height="240"/></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="BPMNShape_0" bpmnElement="Lane_0" isHorizontal="true"><dc:Bounds x="0" y="0" width="658" height="120"/></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="BPMNShape_1" bpmnElement="Lane_1" isHorizontal="true"><dc:Bounds x="0" y="120" width="658" height="120"/></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="BPMNShape_apply" bpmnElement="apply"><dc:Bounds x="124" y="20" width="100" height="80"/></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="BPMNShape_review" bpmnElement="review"><dc:Bounds x="254" y="140" width="100" height="80"/></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="BPMNShape_gw" bpmnElement="gw" isMarkerVisible="true"><dc:Bounds x="384" y="155" width="50" height="50"/></bpmndi:BPMNShape>
    <bpmndi:BPMNShape id="BPMNShape_confirm" bpmnElement="confirm"><dc:Bounds x="464" y="140" width="100" height="80"/></bpmndi:BPMNShape>
    <bpmndi:BPMNEdge id="BPMNEdge_review_gw" bpmnElement="SequenceFlow_review_gw"><di:waypoint x="354" y="180"/><di:waypoint x="384" y="180"/></bpmndi:BPMNEdge>
    <bpmndi:BPMNEdge id="BPMNEdge_gw_apply" bpmnElement="SequenceFlow_gw_apply">${edgeWaypoints}</bpmndi:BPMNEdge>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;

const edgePoints = (text, id) => {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    const edge = Array.from(doc.getElementsByTagName('bpmndi:BPMNEdge')).find((e) => e.getAttribute('bpmnElement') === id);
    return Array.from(edge.getElementsByTagName('di:waypoint')).map((w) => ({ x: Number(w.getAttribute('x')), y: Number(w.getAttribute('y')) }));
};

test('저장된 XML 의 (0,0)-(0,0) 연결선을 요소 위치로 다시 그린다 — 다른 선은 그대로', () => {
    const before = xml('<di:waypoint x="0" y="0"/><di:waypoint x="0" y="0"/>');
    const { xml: after, repaired } = repairDegenerateEdgesInXml(before, env);
    assert.deepEqual(repaired, ['SequenceFlow_gw_apply']);
    const pts = edgePoints(after, 'SequenceFlow_gw_apply');
    assert.equal(isDegenerateWaypoints(pts), false);
    assert.ok(onBorder(pts[0], gateway) && onBorder(pts[pts.length - 1], apply), JSON.stringify(pts));
    assert.equal(crosses(pts, review), false);
    assert.deepEqual(edgePoints(after, 'SequenceFlow_review_gw'), [
        { x: 354, y: 180 },
        { x: 384, y: 180 }
    ]);
    // 한 번 고친 XML 은 다시 고칠 것이 없다
    const again = repairDegenerateEdgesInXml(after, env);
    assert.deepEqual(again.repaired, []);
    assert.equal(again.xml, after);
});

test('waypoint 가 하나도 없는 연결선도 채운다', () => {
    const { xml: after, repaired } = repairDegenerateEdgesInXml(xml(''), env);
    assert.deepEqual(repaired, ['SequenceFlow_gw_apply']);
    assert.ok(edgePoints(after, 'SequenceFlow_gw_apply').length >= 2);
});

test('고칠 선이 없거나 XML 이 아니면 원문을 그대로 돌려준다', () => {
    const fine = xml('<di:waypoint x="409" y="155"/><di:waypoint x="409" y="112"/><di:waypoint x="174" y="112"/><di:waypoint x="174" y="100"/>');
    const r = repairDegenerateEdgesInXml(fine, env);
    assert.equal(r.xml, fine);
    assert.deepEqual(r.repaired, []);
    assert.equal(repairDegenerateEdgesInXml('', env).xml, '');
    assert.equal(repairDegenerateEdgesInXml(null, env).xml, null);
    assert.equal(repairDegenerateEdgesInXml('<not-bpmn/>', env).xml, '<not-bpmn/>');
});
