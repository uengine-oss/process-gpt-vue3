/**
 * 저장되는 프로세스 설명이 편집기에서 쓴 설명(shortDescription.text)인가.
 * 예전에는 'process.description' 글자를 고정으로 넣어, Lite 개선 화면 같은 곳에 그 글자가 그대로 보였다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { convertXMLToJSON } from './bpmnXmlToDefinition.js';

const xml = (json) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:uengine="http://uengine" id="d1">
  <bpmn:process id="p1" isExecutable="true">
    ${json ? `<bpmn:extensionElements><uengine:properties><uengine:json>${json}</uengine:json></uengine:properties></bpmn:extensionElements>` : ''}
    <bpmn:startEvent id="s1" />
  </bpmn:process>
</bpmn:definitions>`;

test('편집기에서 쓴 설명을 프로세스 설명으로 저장한다', async () => {
    const def = await convertXMLToJSON(xml(JSON.stringify({ definitionName: '계약서 검토', shortDescription: { text: 'NDA 를 검토한다' } })), 'p1');
    assert.equal(def.description, 'NDA 를 검토한다');
});

test('설명이 없으면 자리표시 글자 대신 빈 값이다', async () => {
    const def = await convertXMLToJSON(xml(JSON.stringify({ definitionName: '계약서 검토', shortDescription: { text: '' } })), 'p1');
    assert.equal(def.description, '');
    const bare = await convertXMLToJSON(xml(null), 'p1');
    assert.equal(bare.description, '');
});

// 회귀(keep-gateway-conditions-on-save): 편집기(bpmn-js)가 저장한 XML 은 확장 속성을 json="…" 속성 꼴로 쓴다.
// 예전 ProcessGPT 모드 변환은 연결선 condition 을 이 확장 속성에서 읽지 않아, 저장 한 번에 정의 JSON 의 조건이 비었다.
test('왕복: 편집기 저장 꼴 XML 에서도 연결선 조건과 게이트웨이 판단 근거가 정의로 돌아온다', async () => {
    const hadWindow = 'window' in globalThis;
    const prevWindow = globalThis.window;
    globalThis.window = { ...(prevWindow || {}), $mode: 'ProcessGPT' };
    try {
        const attr = (obj) => JSON.stringify(obj).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const saved = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:uengine="http://uengine" id="d1">
  <bpmn:process id="p1" isExecutable="true">
    <bpmn:userTask id="review" name="요청 검토" />
    <bpmn:exclusiveGateway id="gw" name="승인 필요 여부">
      <bpmn:extensionElements><uengine:properties json="${attr({ description: '금액 기준', conditionData: ['p1_review_form.need_approval'] })}" /></bpmn:extensionElements>
    </bpmn:exclusiveGateway>
    <bpmn:userTask id="approve" name="팀장 승인" />
    <bpmn:userTask id="order" name="발주" />
    <bpmn:sequenceFlow id="f0" sourceRef="review" targetRef="gw" />
    <bpmn:sequenceFlow id="f1" name="승인 필요" sourceRef="gw" targetRef="approve">
      <bpmn:extensionElements><uengine:properties json="${attr({ condition: '승인 필요' })}" /></bpmn:extensionElements>
    </bpmn:sequenceFlow>
    <bpmn:sequenceFlow id="f2" name="승인 불필요" sourceRef="gw" targetRef="order">
      <bpmn:extensionElements><uengine:properties json="${attr({ condition: '승인 불필요' })}" /></bpmn:extensionElements>
    </bpmn:sequenceFlow>
  </bpmn:process>
</bpmn:definitions>`;
        const def = await convertXMLToJSON(saved, 'p1');
        const gw = def.gateways.find((g) => g.id === 'gw');
        assert.deepEqual(gw.conditionData, ['p1_review_form.need_approval']);
        const cond = Object.fromEntries(def.sequences.filter((s) => s.source === 'gw').map((s) => [s.target, s.condition]));
        assert.deepEqual(cond, { approve: '승인 필요', order: '승인 불필요' });
        // 확장 속성도 정의 JSON 의 properties 로 그대로 옮겨, 다음 XML 을 만들 때 다시 실린다
        assert.equal(JSON.parse(def.sequences.find((s) => s.id === 'f1').properties).condition, '승인 필요');
        assert.deepEqual(JSON.parse(gw.properties).conditionData, ['p1_review_form.need_approval']);
    } finally {
        if (hadWindow) globalThis.window = prevWindow;
        else delete globalThis.window;
    }
});
