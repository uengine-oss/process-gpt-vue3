/**
 * 분기 조건이 정의 저장 왕복(정의 JSON → BPMN XML → 편집기 → BPMN XML → 정의 JSON)에서 사라지지 않는가.
 *
 * 결함: 대화로 만든 정의를 편집기에서 역할만 바꿔 저장해도 정의 JSON 의 `sequences[].condition` 과
 * `gateways[].conditionData` 가 비었다. 연결선 조건은 XML 확장 속성(json="…")에 남아 있었는데 ProcessGPT 모드 변환이
 * 읽지 않았고, 게이트웨이 판단 근거는 XML 을 만들 때부터 빠져 있었다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertXMLToJSON } from './bpmnXmlToDefinition.js';
import { gatewayExtensionProps, preserveBranchConditions } from './branchConditions.js';
import { convertLegacyProcessDefinitionToElements } from './legacyProcessDefinition.js';

globalThis.window = globalThis.window || {};
window.$mode = 'ProcessGPT';

// 대화 생성기가 만든 정의의 모양(지어낸 업무) — 게이트웨이 판단 근거와 연결선 조건을 가진다.
const generated = () => ({
    processDefinitionId: 'p_branch',
    processDefinitionName: '구매 요청 검토',
    roles: [{ name: '요청자' }, { name: '검토 에이전트' }, { name: '팀장' }],
    events: [
        { id: 'start_event', type: 'startEvent', role: '요청자', name: '시작' },
        { id: 'end_event', type: 'endEvent', role: '요청자', name: '끝' }
    ],
    activities: [
        { id: 'request', name: '구매 요청', type: 'userTask', role: '요청자' },
        { id: 'review', name: '요청 검토', type: 'userTask', role: '검토 에이전트' },
        { id: 'approve', name: '팀장 승인', type: 'userTask', role: '팀장' },
        { id: 'order', name: '발주', type: 'userTask', role: '요청자' }
    ],
    gateways: [
        {
            id: 'gw_need_approval',
            name: '승인 필요 여부',
            type: 'exclusiveGateway',
            role: '검토 에이전트',
            conditionData: ['p_branch_review_form.need_approval'],
            description: '금액이 기준을 넘으면 팀장 승인으로 간다'
        }
    ],
    sequences: [
        { id: 'seq_1', source: 'start_event', target: 'request' },
        { id: 'seq_2', source: 'request', target: 'review' },
        { id: 'seq_3', source: 'review', target: 'gw_need_approval' },
        { id: 'seq_need', name: '승인 필요', source: 'gw_need_approval', target: 'approve', condition: '승인 필요' },
        { id: 'seq_skip', name: '승인 불필요', source: 'gw_need_approval', target: 'order', condition: '승인 불필요' },
        { id: 'seq_4', source: 'approve', target: 'order' },
        { id: 'seq_5', source: 'order', target: 'end_event' }
    ]
});

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// 편집기(bpmn-js)가 저장한 XML 꼴 — 확장 속성은 json="…" 속성이다. withGatewayData=false 는 예전 생성기가 만든 XML(판단 근거 없음).
const editorXml = ({ withGatewayData }) => {
    const def = generated();
    const gw = def.gateways[0];
    const gwProps = withGatewayData ? gatewayExtensionProps(gw) : { description: gw.description };
    const flow = (s) =>
        `<bpmn:sequenceFlow id="SequenceFlow_${s.source}_${s.target}" name="${s.name || ''}" sourceRef="${s.source}" targetRef="${s.target}">` +
        (s.condition ? `<bpmn:extensionElements><uengine:properties json="${esc(JSON.stringify({ condition: s.condition }))}" /></bpmn:extensionElements>` : '') +
        `</bpmn:sequenceFlow>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:uengine="http://uengine" id="d1">
  <bpmn:process id="p_branch" isExecutable="true">
    <bpmn:startEvent id="start_event" name="시작" />
    <bpmn:userTask id="request" name="구매 요청" />
    <bpmn:userTask id="review" name="요청 검토" />
    <bpmn:exclusiveGateway id="gw_need_approval" name="승인 필요 여부">
      <bpmn:extensionElements><uengine:properties json="${esc(JSON.stringify(gwProps))}" /></bpmn:extensionElements>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="approve" name="팀장 승인" />
    <bpmn:userTask id="order" name="발주" />
    <bpmn:endEvent id="end_event" name="끝" />
    ${def.sequences.map(flow).join('\n    ')}
  </bpmn:process>
</bpmn:definitions>`;
};

const conditionsOf = (def) =>
    Object.fromEntries((def.sequences || []).filter((s) => s.condition).map((s) => [`${s.source}->${s.target}`, s.condition]));

test('편집기 XML(json 속성)의 연결선 조건을 정의로 읽는다', async () => {
    const def = await convertXMLToJSON(editorXml({ withGatewayData: false }), 'p_branch');
    assert.deepEqual(conditionsOf(def), {
        'gw_need_approval->approve': '승인 필요',
        'gw_need_approval->order': '승인 불필요'
    });
    // properties 도 json 속성에서 그대로 옮긴다
    const need = def.sequences.find((s) => s.target === 'approve');
    assert.equal(JSON.parse(need.properties).condition, '승인 필요');
});

test('생성기 XML(<uengine:json> 자식)의 연결선 조건도 읽는다', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:uengine="http://uengine" id="d1">
  <bpmn:process id="p1" isExecutable="true">
    <bpmn:exclusiveGateway id="gw"><bpmn:extensionElements><uengine:properties><uengine:json>{"conditionData":["f.k"]}</uengine:json></uengine:properties></bpmn:extensionElements></bpmn:exclusiveGateway>
    <bpmn:userTask id="a" />
    <bpmn:sequenceFlow id="s1" sourceRef="gw" targetRef="a"><bpmn:extensionElements><uengine:properties><uengine:json>{"condition":"승인"}</uengine:json></uengine:properties></bpmn:extensionElements></bpmn:sequenceFlow>
  </bpmn:process>
</bpmn:definitions>`;
    const def = await convertXMLToJSON(xml, 'p1');
    assert.equal(def.sequences[0].condition, '승인');
    assert.deepEqual(def.gateways[0].conditionData, ['f.k']);
});

test('게이트웨이 판단 근거가 XML 에 실리면 정의로 돌아온다(새로 만드는 정의)', async () => {
    const def = await convertXMLToJSON(editorXml({ withGatewayData: true }), 'p_branch');
    assert.deepEqual(def.gateways[0].conditionData, ['p_branch_review_form.need_approval']);
});

test('XML 을 만들 때 게이트웨이 판단 근거 · 조건을 확장 속성에 담는다', () => {
    assert.deepEqual(gatewayExtensionProps(generated().gateways[0]), {
        description: '금액이 기준을 넘으면 팀장 승인으로 간다',
        conditionData: ['p_branch_review_form.need_approval']
    });
    assert.deepEqual(gatewayExtensionProps({ condition: '금액 > 100', conditionData: [] }), { condition: '금액 > 100' });
    assert.equal(gatewayExtensionProps({ name: '판단 근거 없음' }), null);
});

test('대화 생성 정의를 XML 요소로 바꿀 때 게이트웨이 판단 근거를 넘긴다', () => {
    const converted = convertLegacyProcessDefinitionToElements(generated());
    const gw = converted.elements.find((e) => e.elementType === 'Gateway');
    assert.deepEqual(gw.conditionData, ['p_branch_review_form.need_approval']);
    // 그 요소로 만든 확장 속성에도 판단 근거가 있다
    assert.deepEqual(gatewayExtensionProps(gw).conditionData, ['p_branch_review_form.need_approval']);
});

test('예전 XML(판단 근거 없음)로 저장해도 이전 정의의 판단 근거 · 조건을 지킨다', async () => {
    const before = generated();
    const fromXml = await convertXMLToJSON(editorXml({ withGatewayData: false }), 'p_branch');
    assert.deepEqual(fromXml.gateways[0].conditionData, [], '고치기 전에는 여기서 사라졌다');
    // 연결선 id 는 XML 에서 SequenceFlow_<source>_<target> 로 바뀌었지만 (source, target) 으로 짝을 찾는다
    for (const s of fromXml.sequences) s.condition = '';
    fromXml.sequences.forEach((s) => (s.properties = '{}'));
    preserveBranchConditions(fromXml, before);
    assert.deepEqual(fromXml.gateways[0].conditionData, ['p_branch_review_form.need_approval']);
    assert.deepEqual(conditionsOf(fromXml), {
        'gw_need_approval->approve': '승인 필요',
        'gw_need_approval->order': '승인 불필요'
    });
});

test('편집기에서 일부러 비운 조건은 되살리지 않는다', () => {
    const before = generated();
    const next = generated();
    next.sequences.forEach((s) => {
        if (s.target === 'approve') {
            s.condition = '';
            s.properties = JSON.stringify({ condition: '' });
        }
    });
    next.gateways[0].conditionData = [];
    next.gateways[0].properties = JSON.stringify({ conditionData: [] });
    preserveBranchConditions(next, before);
    assert.equal(next.sequences.find((s) => s.target === 'approve').condition, '');
    assert.deepEqual(next.gateways[0].conditionData, []);
});

test('편집기에서 바꾼 조건은 그대로 둔다(이전 값으로 덮지 않음)', () => {
    const before = generated();
    const next = generated();
    next.sequences.find((s) => s.target === 'approve').condition = '금액이 500만 원을 넘음';
    next.gateways[0].conditionData = ['p_branch_review_form.amount'];
    preserveBranchConditions(next, before);
    assert.equal(next.sequences.find((s) => s.target === 'approve').condition, '금액이 500만 원을 넘음');
    assert.deepEqual(next.gateways[0].conditionData, ['p_branch_review_form.amount']);
});

test('서브프로세스 안의 분기 조건도 지킨다', () => {
    const child = () => ({
        gateways: [{ id: 'sub_gw', conditionData: ['sub_form.ok'] }],
        sequences: [{ id: 'sub_s', source: 'sub_gw', target: 'sub_a', condition: '통과' }]
    });
    const before = { subProcesses: [{ id: 'sp', children: child() }] };
    const next = {
        subProcesses: [
            {
                id: 'sp',
                children: {
                    gateways: [{ id: 'sub_gw', conditionData: [] }],
                    sequences: [{ id: 'SequenceFlow_sub_gw_sub_a', source: 'sub_gw', target: 'sub_a', condition: '' }]
                }
            }
        ]
    };
    preserveBranchConditions(next, before);
    assert.deepEqual(next.subProcesses[0].children.gateways[0].conditionData, ['sub_form.ok']);
    assert.equal(next.subProcesses[0].children.sequences[0].condition, '통과');
});

test('편집기에서 지우고 새로 그린 연결선에는 옛 조건을 되살리지 않는다', () => {
    const before = generated();
    const next = generated();
    // bpmn-js 가 새로 그린 연결선에는 생성기 꼴이 아닌 새 id 가 붙고 확장 속성도 없다
    const redrawn = next.sequences.find((s) => s.target === 'approve');
    redrawn.id = 'Flow_0abc123';
    redrawn.condition = '';
    // 생성기가 붙인 id 로 돌아온 다른 연결선은 (출발, 도착) 으로 이전 조건을 찾는다
    const regenerated = next.sequences.find((s) => s.target === 'order');
    regenerated.id = 'SequenceFlow_gw_need_approval_order';
    regenerated.condition = '';
    preserveBranchConditions(next, before);
    assert.equal(redrawn.condition, '');
    assert.equal(regenerated.condition, '승인 불필요');
});
