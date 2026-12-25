/**
 * 분기 조건(연결선 condition · 게이트웨이 conditionData)을 정의 저장 왕복에서 잃지 않게 하는 순수 함수들.
 *
 * 정의 JSON → BPMN XML(BPMNXmlGenerator) → 편집기(bpmn-js) → BPMN XML → 정의 JSON(bpmnXmlToDefinition) 을 거치는 동안
 * - 게이트웨이의 판단 근거(conditionData: ["<폼 id>.<칸 key>", …])는 XML 에 실리지 않아 첫 편집기 저장에서 사라졌고,
 * - 연결선의 condition 은 XML 확장 속성(uengine:properties 의 json)에 남는데도 ProcessGPT 모드의 변환이 읽지 않았다.
 *
 * 여기 함수들은 (1) XML 에 실을 게이트웨이 확장 속성을 만들고, (2) 저장 직전에 XML 에서 오지 못한 값을
 * 이전 정의에서 채운다. 사용자가 편집기에서 직접 비운 값(확장 속성에 키가 명시돼 있음)은 되살리지 않는다.
 */

const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isNonEmptyCondition = (v) =>
    isNonEmptyString(v) || (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0);

/**
 * 게이트웨이를 XML 로 만들 때 uengine:properties json 에 담을 값.
 * description 만 있던 예전 꼴에 conditionData · condition 을 더한다(값이 있을 때만).
 * @param {object} gateway 정의 JSON 의 게이트웨이(또는 BPMNXmlGenerator 의 Gateway 요소)
 * @returns {object|null} 담을 것이 없으면 null
 */
export function gatewayExtensionProps(gateway) {
    if (!gateway || typeof gateway !== 'object') return null;
    const props = {};
    if (isNonEmptyString(gateway.description)) props.description = gateway.description;
    if (Array.isArray(gateway.conditionData) && gateway.conditionData.length > 0) {
        props.conditionData = gateway.conditionData.filter((item) => isNonEmptyString(item));
        if (props.conditionData.length === 0) delete props.conditionData;
    }
    if (isNonEmptyCondition(gateway.condition)) props.condition = gateway.condition;
    return Object.keys(props).length > 0 ? props : null;
}

const parseProps = (properties) => {
    if (!properties) return {};
    if (typeof properties === 'object') return properties;
    try {
        const parsed = JSON.parse(properties);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key);

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

/**
 * XML 에서 온 정의(nextDef)에 비어 있는 분기 조건을 이전 정의(prevDef)에서 채운다.
 * - 게이트웨이: id 로 짝짓는다. conditionData 가 비었고 확장 속성에 conditionData 키가 없으면 이전 값을, condition 도 같은 규칙.
 * - 연결선: id 로 짝짓는다. 없으면 XML 쪽 id 가 생성기가 붙이는 `SequenceFlow_<source>_<target>` 일 때만
 *   (source, target) 으로 짝짓는다(대화 생성 정의의 seq_* id 가 XML 에서 그 꼴로 바뀌기 때문). 편집기에서 지우고 새로 그린
 *   연결선(bpmn-js 가 새 id 를 붙임)에는 옛 조건을 되살리지 않는다.
 *   condition 이 비었고 확장 속성에 condition 키가 없으면 이전 값.
 * - 서브프로세스(children)도 같은 규칙으로 따라 내려간다.
 * nextDef 를 그 자리에서 고치고 돌려준다.
 */
export function preserveBranchConditions(nextDef, prevDef) {
    if (!nextDef || typeof nextDef !== 'object' || !prevDef || typeof prevDef !== 'object') return nextDef;

    const prevGateways = new Map();
    const prevSeqById = new Map();
    const prevSeqByEnds = new Map();
    const collect = (def) => {
        if (!def || typeof def !== 'object') return;
        (Array.isArray(def.gateways) ? def.gateways : []).forEach((g) => {
            if (g?.id && !prevGateways.has(g.id)) prevGateways.set(g.id, g);
        });
        (Array.isArray(def.sequences) ? def.sequences : []).forEach((s) => {
            if (!s) return;
            if (s.id && !prevSeqById.has(s.id)) prevSeqById.set(s.id, s);
            const ends = `${s.source}\u0000${s.target}`;
            if (s.source && s.target && !prevSeqByEnds.has(ends)) prevSeqByEnds.set(ends, s);
        });
        (Array.isArray(def.subProcesses) ? def.subProcesses : []).forEach((sp) => collect(sp?.children));
    };
    collect(prevDef);

    const apply = (def) => {
        if (!def || typeof def !== 'object') return;
        (Array.isArray(def.gateways) ? def.gateways : []).forEach((g) => {
            const prev = g?.id ? prevGateways.get(g.id) : null;
            if (!prev) return;
            const props = parseProps(g.properties);
            const nextData = Array.isArray(g.conditionData) ? g.conditionData : [];
            if (nextData.length === 0 && !hasOwn(props, 'conditionData') && Array.isArray(prev.conditionData) && prev.conditionData.length > 0) {
                g.conditionData = clone(prev.conditionData);
            }
            if (!isNonEmptyCondition(g.condition) && !hasOwn(props, 'condition') && isNonEmptyCondition(prev.condition)) {
                g.condition = clone(prev.condition);
            }
        });
        (Array.isArray(def.sequences) ? def.sequences : []).forEach((s) => {
            if (!s) return;
            const generatedId = Boolean(s.source && s.target && s.id === `SequenceFlow_${s.source}_${s.target}`);
            const prev = (s.id && prevSeqById.get(s.id)) || (generatedId ? prevSeqByEnds.get(`${s.source}\u0000${s.target}`) : null);
            if (!prev) return;
            const props = parseProps(s.properties);
            if (!isNonEmptyCondition(s.condition) && !hasOwn(props, 'condition') && isNonEmptyCondition(prev.condition)) {
                s.condition = clone(prev.condition);
            }
        });
        (Array.isArray(def.subProcesses) ? def.subProcesses : []).forEach((sp) => apply(sp?.children));
    };
    apply(nextDef);
    return nextDef;
}
