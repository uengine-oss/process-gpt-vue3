import test from 'node:test';
import assert from 'node:assert/strict';

import { allAnswered, answeredIds, isPaused, mergeFeedback, parseOutput, questionIds, unansweredIds } from './index.js';

// 실제 데이터 모양
const OUTPUT = {
    hitl_paused: true,
    hitl_feedbacks: [],
    hitl_checkpoint: {
        wait_started_at: '2026-09-03T05:54:19.971Z',
        question_ids: { dmn: 'todo-1-dmn_apply', agents: {}, skills: {} }
    }
};

test('중첩된 question_ids 에서 실제 물음만 꺼낸다', () => {
    assert.deepEqual(questionIds(OUTPUT), ['todo-1-dmn_apply']);
    assert.deepEqual(questionIds({}), []);
});

test('문자열로 저장된 output 도 읽는다 — 한쪽만 처리하면 답이 사라진다', () => {
    assert.deepEqual(questionIds(JSON.stringify(OUTPUT)), ['todo-1-dmn_apply']);
    assert.deepEqual(parseOutput('깨진 json'), {});
});

test('답을 기록하면 아직 안 한 물음이 줄어든다', () => {
    const next = mergeFeedback(OUTPUT, { question_id: 'todo-1-dmn_apply', answer: '예' }, '2026-09-03T06:00:00.000Z');
    assert.deepEqual(answeredIds(next), ['todo-1-dmn_apply']);
    assert.deepEqual(unansweredIds(next), []);
    assert.equal(allAnswered(next), true);
});

test('지난 대기 때의 답은 세지 않는다 — 묻지도 않고 재개하면 안 된다', () => {
    const stale = {
        ...OUTPUT,
        hitl_feedbacks: [{ question_id: 'todo-1-dmn_apply', answer: '예', submitted_at: '2026-09-01T00:00:00.000Z' }]
    };
    assert.deepEqual(answeredIds(stale), []);
    assert.equal(allAnswered(stale), false);
});

test('같은 물음에 다시 답하면 덮어쓴다', () => {
    let out = mergeFeedback(OUTPUT, { question_id: 'todo-1-dmn_apply', answer: '예' }, '2026-09-03T06:00:00.000Z');
    out = mergeFeedback(out, { question_id: 'todo-1-dmn_apply', answer: '아니오' }, '2026-09-03T06:01:00.000Z');
    assert.equal(out.hitl_feedbacks.length, 1);
    assert.equal(out.hitl_feedbacks[0].answer, '아니오');
    assert.equal(out.hitl_last_feedback.answer, '아니오');
});

test('물음이 없으면 재개하지 않는다', () => {
    assert.equal(allAnswered({}), false);
});

test('식별자 없는 답은 기록하지 않는다', () => {
    assert.deepEqual(mergeFeedback(OUTPUT, { answer: '예' }).hitl_feedbacks, []);
});

test('멈춰 있는지 알아본다', () => {
    assert.equal(isPaused(OUTPUT), true);
    assert.equal(isPaused({}), false);
});

// ---------------------------------------------------------------------------
// 에이전트 실행이 질문을 남기고 멈춘 작업(HUMAN_ASKED) — 질문 카드 답변으로 재개
// ---------------------------------------------------------------------------

import { humanQuestionText, resumePatchForAnswer } from './index.js';

test('질문 카드는 deepagents 의 question 도 보인다', () => {
    assert.equal(humanQuestionText({ question: '이번 주 납기 지연 허용 기준이 며칠입니까?' }), '이번 주 납기 지연 허용 기준이 며칠입니까?');
    assert.equal(humanQuestionText({ text: '승인할까요?', question: '무시' }), '승인할까요?');
    assert.equal(humanQuestionText(null), '');
});

test('HUMAN_ASKED 작업에 답하면 feedback 에 붙이고 FB_REQUESTED 로 돌린다', () => {
    const patch = resumePatchForAnswer(
        { draft_status: 'HUMAN_ASKED', feedback: [{ content: '이전 피드백' }] },
        '5일까지 허용합니다',
        { userId: 'u1', at: '2026-10-06T03:16:00.000Z' }
    );
    assert.deepEqual(patch, {
        feedback: [
            { content: '이전 피드백' },
            { time: '2026-10-06T03:16:00.000Z', content: '5일까지 허용합니다', user_id: 'u1', kind: 'human_answer' }
        ],
        draft_status: 'FB_REQUESTED'
    });
});

test('문자열로 저장된 feedback 도 이어 붙인다', () => {
    const patch = resumePatchForAnswer({ draft_status: 'HUMAN_ASKED', feedback: '[{"content":"a"}]' }, 'b', { at: 't' });
    assert.deepEqual(patch.feedback.map((f) => f.content), ['a', 'b']);
    assert.deepEqual(resumePatchForAnswer({ draft_status: 'HUMAN_ASKED', feedback: 'not json' }, 'b', { at: 't' }).feedback.length, 1);
});

test('실행 중(STARTED)이거나 끝난 작업은 건드리지 않는다', () => {
    // 실행 안에서 응답 이벤트를 폴링하며 기다리는 도구는 STARTED 그대로다.
    for (const draft_status of ['STARTED', 'COMPLETED', 'FB_REQUESTED', 'CANCELLED', null]) {
        assert.equal(resumePatchForAnswer({ draft_status }, '답'), null, String(draft_status));
    }
    assert.equal(resumePatchForAnswer(null, '답'), null);
});

// ---------------------------------------------------------------------------
// 재개 사유 구분 표시(kind) — 스펙 workitem-resume-signal RS-6
//
// 사람 답변 재개와 반려 재작업은 워커가 집는 순간 행 모양이 같다(STARTED,
// claim_count=1, feedback 1건). 화면이 feedback 항목에 kind 를 남기지 않으면
// SDK 가 둘을 구분하지 못하고, CLI 에이전트는 멈춘 세션 대신 처음부터 다시 한다.
// ---------------------------------------------------------------------------

import { FEEDBACK_KIND_HUMAN_ANSWER, FEEDBACK_KIND_REVISION, revisionFeedbackEntry } from './index.js';

test('RS-6.1 질문 카드 답은 human_answer 로 표시해 원문 그대로 붙인다', () => {
    const answer = '승인합니다. 단 C사는 제외하세요';
    const patch = resumePatchForAnswer({ draft_status: 'HUMAN_ASKED', feedback: [] }, answer, { at: 't' });
    const last = patch.feedback.at(-1);
    assert.equal(last.kind, FEEDBACK_KIND_HUMAN_ANSWER);
    assert.equal(FEEDBACK_KIND_HUMAN_ANSWER, 'human_answer');
    assert.equal(last.content, answer);
    assert.equal(patch.draft_status, 'FB_REQUESTED');
});

test('RS-6.2 결과 화면 피드백은 revision 으로 표시하고 기존 필드는 그대로 둔다', () => {
    assert.deepEqual(revisionFeedbackEntry('표 형식으로 다시', { userId: 'u1', at: '2026-10-07T00:00:00.000Z' }), {
        time: '2026-10-07T00:00:00.000Z',
        content: '표 형식으로 다시',
        user_id: 'u1',
        kind: 'revision'
    });
    assert.equal(FEEDBACK_KIND_REVISION, 'revision');
    assert.equal(revisionFeedbackEntry('x').user_id, null);
});

// ---------------------------------------------------------------------------
// 질문 카드가 질문을 통째로 보인다 — 사정(context) · 질문 · 고를 길(options)
//
// deepagents 는 요청대로 할 수 없으면 멈추고 request_human_input 으로 묻는다
// (executor.py: {"question", "context", "options":[{label, description}], "type":"text"}).
// 카드가 context 를 버리고 type 'select' 일 때만 문자열 선택지를 그리면, 사람은 왜 묻는지도
// 무엇을 고를 수 있는지도 모른 채 빈 칸에 답해야 한다.
// ---------------------------------------------------------------------------

import { humanQueryDataOf, humanQuestionContext, humanQuestionOptions } from './index.js';

// deepagents 가 human_asked 이벤트에 싣는 실제 모양
const DEEPAGENTS_ASKED = {
    question: '어느 쪽으로 진행할까요?',
    context: '요청하신 거래처 목록 페이지는 로그인이 필요해 읽지 못했습니다.\n저장된 로그인을 쓸 수 없는 작업입니다.',
    options: [
        { label: '공개 자료로만 정리', description: '홈페이지 공개 정보만 씁니다' },
        { label: '파일을 올려 주시면 그걸로', description: '' },
        { label: '이번 단계는 건너뛰기' }
    ],
    multi_select: false,
    type: 'text',
    run_state: { pending_field: 'human_response', tool_name: 'request_human_input' }
};

test('HQ-1 deepagents 질문은 사정 · 질문 · 고를 길을 모두 싣는다(type 이 text 여도)', () => {
    const q = humanQueryDataOf(DEEPAGENTS_ASKED);
    assert.equal(q.type, 'text');
    assert.equal(q.text, '어느 쪽으로 진행할까요?');
    assert.equal(q.context, DEEPAGENTS_ASKED.context);
    assert.deepEqual(q.options, [
        { label: '공개 자료로만 정리', description: '홈페이지 공개 정보만 씁니다' },
        { label: '파일을 올려 주시면 그걸로', description: '' },
        { label: '이번 단계는 건너뛰기', description: '' }
    ]);
});

test('HQ-2 선택지 이름은 label → text → value 순으로 읽고, 문자열도 받는다', () => {
    assert.deepEqual(
        humanQuestionOptions({ options: ['예', { text: '아니오' }, { value: '보류' }, { value: 3 }, { label: '라벨', text: '무시' }] }).map(
            (o) => o.label
        ),
        ['예', '아니오', '보류', '3', '라벨']
    );
});

test('HQ-3 이름이 없거나 겹치는 선택지는 뺀다 — 고르면 이름이 답이라 구별되지 않는다', () => {
    const opts = humanQuestionOptions({
        options: [null, '', '  ', {}, { label: '  ' }, { description: '설명만' }, 'A', ' A ', { label: 'A' }, { label: { x: 1 } }]
    });
    assert.deepEqual(opts, [{ label: 'A', description: '' }]);
    assert.deepEqual(humanQuestionOptions({}), []);
    assert.deepEqual(humanQuestionOptions({ options: 'A,B' }), []);
    assert.deepEqual(humanQuestionOptions(null), []);
});

test('HQ-4 사정이 없거나 질문과 같은 글이면 비운다 — 같은 말이 두 번 보이지 않게', () => {
    assert.equal(humanQuestionContext({ question: '진행할까요?' }), '');
    assert.equal(humanQuestionContext({ question: '진행할까요?', context: '  진행할까요?  ' }), '');
    assert.equal(humanQuestionContext({ question: '진행할까요?', context: '   ' }), '');
    assert.equal(humanQuestionContext({ question: '진행할까요?', context: '  로그인이 필요했습니다  ' }), '로그인이 필요했습니다');
    assert.equal(humanQuestionContext(null), '');
});

test('HQ-5 예전 선택형(select · 문자열 선택지)과 type 없는 질문도 그대로 읽는다', () => {
    assert.deepEqual(humanQueryDataOf({ type: 'select', text: '고르세요', options: ['예', '아니오'] }), {
        type: 'select',
        text: '고르세요',
        context: '',
        options: [
            { label: '예', description: '' },
            { label: '아니오', description: '' }
        ],
        multiSelect: false
    });
    assert.deepEqual(humanQueryDataOf(undefined), { type: 'text', text: '', context: '', options: [], multiSelect: false });
});

test('HQ-6 고른 선택지의 이름이 답이 되어 같은 길(human_answer · FB_REQUESTED)로 간다', () => {
    const picked = humanQueryDataOf(DEEPAGENTS_ASKED).options[0].label;
    const patch = resumePatchForAnswer({ draft_status: 'HUMAN_ASKED', feedback: [] }, picked, { userId: 'u1', at: 't' });
    assert.deepEqual(patch, {
        feedback: [{ time: 't', content: '공개 자료로만 정리', user_id: 'u1', kind: 'human_answer' }],
        draft_status: 'FB_REQUESTED'
    });
});

// ---------------------------------------------------------------------------
// 여러 개를 함께 고르는 질문(multi_select) — deepagents 는 type 'text' 에 multi_select: true 를 싣는다.
// 하나만 고르게 그리면 사람은 원하는 답을 보낼 수 없다.
// ---------------------------------------------------------------------------

import { MULTI_ANSWER_SEPARATOR, pickedLabels, toggleMultiAnswer } from './index.js';

test('HQ-7 multi_select 를 카드 값으로 싣는다 — 없거나 false 면 하나만 고른다', () => {
    assert.equal(humanQueryDataOf({ ...DEEPAGENTS_ASKED, multi_select: true }).multiSelect, true);
    assert.equal(humanQueryDataOf({ question: 'q', multiSelect: true }).multiSelect, true);
    assert.equal(humanQueryDataOf(DEEPAGENTS_ASKED).multiSelect, false);
    assert.equal(humanQueryDataOf({ question: 'q', multi_select: 'true' }).multiSelect, false);
});

test('HQ-8 여러 개 고르기 — 넣고 빼고, 답은 누른 순서와 상관없이 선택지 순서대로 이어진다', () => {
    const labels = ['채널', '자원', '고객'];
    let answer = '';
    answer = toggleMultiAnswer(answer, '고객', labels);
    assert.equal(answer, '고객');
    answer = toggleMultiAnswer(answer, '채널', labels);
    assert.equal(answer, `채널${MULTI_ANSWER_SEPARATOR}고객`);
    answer = toggleMultiAnswer(answer, '자원', labels);
    assert.equal(answer, '채널, 자원, 고객');
    assert.deepEqual(pickedLabels(answer, labels), labels);
    // 다시 누르면 뺀다
    answer = toggleMultiAnswer(answer, '채널', labels);
    assert.equal(answer, '자원, 고객');
    assert.deepEqual(pickedLabels(answer, labels), ['자원', '고객']);
    // 선택지가 아닌 이름은 넣지 않는다
    assert.equal(toggleMultiAnswer('자원', '없는 것', labels), '자원');
    assert.deepEqual(pickedLabels('', labels), []);
});

test('HQ-9 여러 개 고르기 — 직접 적은 말은 고른 것들 뒤에 그대로 남는다', () => {
    const labels = ['채널', '자원'];
    const typed = toggleMultiAnswer('파트너 포함', '자원', labels);
    assert.equal(typed, '자원, 파트너 포함');
    assert.equal(toggleMultiAnswer(typed, '채널', labels), '채널, 자원, 파트너 포함');
    assert.equal(toggleMultiAnswer(typed, '자원', labels), '파트너 포함');
    // 고른 답이 같은 길로 간다
    const patch = resumePatchForAnswer({ draft_status: 'HUMAN_ASKED', feedback: [] }, '채널, 자원', { at: 't' });
    assert.equal(patch.feedback[0].content, '채널, 자원');
    assert.equal(patch.feedback[0].kind, 'human_answer');
});
