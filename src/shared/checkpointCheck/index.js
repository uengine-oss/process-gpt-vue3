/**
 * 에이전트 단계 끝의 체크포인트 판단(checkpointCheck) 읽기.
 *
 * completion 이 에이전트의 결과를 활동의 체크포인트로 항목마다 판단해, 못 채운 항목이 있으면
 * 할 일을 끝내지 않고 그 활동의 사람에게 초안으로 돌린다. 그때 초안(todolist.draft)에
 * { met: [항목], unmet: [항목], notes: { 항목: 근거 } } 를 남긴다(Lite 와 같은 모양).
 *
 * 화면은 항목마다 그 판단과 근거를 보여 줄 뿐이다. 사람은 지금처럼 모든 항목을 직접 체크해야 낸다 —
 * 판단이 「채움」이어도 미리 체크하지 않는다.
 */

export const CHECKPOINT_CHECK_KEY = 'checkpointCheck';

const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);

/** 할 일 행(workItem.raw)의 초안에서 판단 결과를 꺼낸다. 없거나 모양이 다르면 null. */
export function checkpointCheckOf(raw) {
    if (!raw || typeof raw !== 'object') return null;
    let draft = raw.draft;
    if (typeof draft === 'string') {
        try {
            draft = JSON.parse(draft);
        } catch (e) {
            return null;
        }
    }
    const check = draft && typeof draft === 'object' && !Array.isArray(draft) ? draft[CHECKPOINT_CHECK_KEY] : null;
    if (!check || typeof check !== 'object' || Array.isArray(check)) return null;
    const met = strings(check.met);
    const unmet = strings(check.unmet);
    if (met.length === 0 && unmet.length === 0) return null;
    const notes = check.notes && typeof check.notes === 'object' && !Array.isArray(check.notes) ? check.notes : {};
    return { met, unmet, notes };
}

/**
 * 체크포인트 이름마다의 판단 → { [이름]: { met: boolean, note: string } }.
 * 판단에 없는 이름(그 뒤 정의가 바뀐 항목)은 넣지 않는다.
 */
export function checkpointVerdicts(check, names) {
    const out = {};
    if (!check) return out;
    for (const name of names || []) {
        if (typeof name !== 'string') continue;
        const met = check.met.includes(name);
        if (!met && !check.unmet.includes(name)) continue;
        const note = typeof check.notes[name] === 'string' ? check.notes[name].trim() : '';
        out[name] = { met, note };
    }
    return out;
}
