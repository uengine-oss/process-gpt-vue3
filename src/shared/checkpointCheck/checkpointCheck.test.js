/**
 * 에이전트 단계 끝의 체크포인트 판단 읽기.
 *
 * 지키려는 것: completion 이 초안에 남긴 { met, unmet, notes } 를 항목마다 그대로 보이고,
 * 모양이 다르거나 없으면 아무것도 보이지 않는 것(체크 규칙은 그대로).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { checkpointCheckOf, checkpointVerdicts, CHECKPOINT_CHECK_KEY } from './index.js';

const check = {
    met: ['고객 이름이 있다'],
    unmet: ['견적 금액이 있다'],
    notes: { '고객 이름이 있다': '고객 ACME', '견적 금액이 있다': '금액이 비어 있다' }
};

test('초안의 checkpointCheck 를 꺼낸다(글로 저장된 초안도)', () => {
    const raw = { draft_status: 'COMPLETED', draft: { quote_form: { customer: 'ACME' }, [CHECKPOINT_CHECK_KEY]: check } };
    assert.deepEqual(checkpointCheckOf(raw), check);
    assert.deepEqual(checkpointCheckOf({ draft: JSON.stringify(raw.draft) }), check);
});

test('없거나 모양이 다르면 null', () => {
    assert.equal(checkpointCheckOf(null), null);
    assert.equal(checkpointCheckOf({ draft: null }), null);
    assert.equal(checkpointCheckOf({ draft: '글' }), null);
    assert.equal(checkpointCheckOf({ draft: { quote_form: {} } }), null);
    assert.equal(checkpointCheckOf({ draft: { checkpointCheck: ['x'] } }), null);
    assert.equal(checkpointCheckOf({ draft: { checkpointCheck: { met: [], unmet: [] } } }), null);
});

test('notes 가 없어도 항목은 읽는다', () => {
    assert.deepEqual(checkpointCheckOf({ draft: { checkpointCheck: { unmet: ['a', 3, ''] } } }), { met: [], unmet: ['a'], notes: {} });
});

test('항목 이름마다 채움 · 못 채움과 근거', () => {
    const v = checkpointVerdicts(check, ['고객 이름이 있다', '견적 금액이 있다', '정의에 새로 생긴 항목']);
    assert.deepEqual(v, {
        '고객 이름이 있다': { met: true, note: '고객 ACME' },
        '견적 금액이 있다': { met: false, note: '금액이 비어 있다' }
    });
    assert.deepEqual(checkpointVerdicts(null, ['a']), {});
});
