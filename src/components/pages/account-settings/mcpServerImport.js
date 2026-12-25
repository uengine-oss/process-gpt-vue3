/**
 * 「새 MCP 서버 추가」 창에 붙여 넣은 JSON 을 등록할 서버 목록으로 바꾸고,
 * 지금 테넌트에 있는 서버와 합칠 계획을 세운다(화면 · 저장과 떨어진 순수 함수 — 단위 시험 대상).
 *
 * 받는 꼴
 *  1) {"mcpServers": {"a": {…}, "b": {…}}}            — 들어 있는 서버를 모두
 *  2) {"mcpServers": {"x": {"mcpServers": {"a": {…}}}}} — 한 겹 더 감싼 꼴(안쪽 서버를 모두)
 *  3) {"url": …} 처럼 서버 설정 하나(mcpServers 없음)   — 이름은 custom-server-<시각>
 *
 * 이미 있는 이름은 덮어쓰지 않고 건너뛴다(덮어쓰기는 목록에서 그 서버를 열어 고치는 길로).
 */

const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

const withEnabledDefault = (config) => ({
    ...config,
    enabled: config.enabled !== undefined ? config.enabled : true
});

/**
 * 붙여 넣은 JSON(이미 파싱한 값)에서 서버를 꺼낸다.
 * @returns {{ servers: Array<{key: string, config: object}>, invalid: string[] }}
 *   invalid — 서버 설정이 객체가 아니어서 받지 않은 이름들
 */
export function extractMcpServers(parsed, { now = () => Date.now() } = {}) {
    const servers = [];
    const invalid = [];
    if (!isPlainObject(parsed)) return { servers, invalid };

    if (!('mcpServers' in parsed)) {
        servers.push({ key: `custom-server-${now()}`, config: withEnabledDefault(parsed) });
        return { servers, invalid };
    }

    const map = parsed.mcpServers;
    if (!isPlainObject(map)) return { servers, invalid };

    for (const [key, value] of Object.entries(map)) {
        if (!isPlainObject(value)) {
            invalid.push(key);
            continue;
        }
        if (isPlainObject(value.mcpServers)) {
            // 한 겹 더 감싼 꼴 — 안쪽 서버를 모두 꺼낸다(바깥 이름은 버림)
            for (const [innerKey, innerValue] of Object.entries(value.mcpServers)) {
                if (isPlainObject(innerValue)) servers.push({ key: innerKey, config: withEnabledDefault(innerValue) });
                else invalid.push(innerKey);
            }
            continue;
        }
        servers.push({ key, config: withEnabledDefault(value) });
    }
    return { servers, invalid };
}

/**
 * 지금 서버 목록에 새 서버를 합칠 계획.
 * @param {object} existing  지금 테넌트의 mcpServers 맵
 * @param {Array<{key: string, config: object}>} incoming  extractMcpServers 의 servers
 * @returns {{ merged: object, added: string[], skipped: string[] }}
 *   skipped — 이미 있는 이름(또는 같은 붙여넣기 안에서 겹친 이름)이라 건너뛴 것
 */
export function planMcpImport(existing, incoming) {
    const merged = { ...(isPlainObject(existing) ? existing : {}) };
    const added = [];
    const skipped = [];
    for (const { key, config } of incoming || []) {
        if (Object.prototype.hasOwnProperty.call(merged, key)) {
            skipped.push(key);
            continue;
        }
        merged[key] = config;
        added.push(key);
    }
    return { merged, added, skipped };
}

/** 스낵바(v-html)에 넣을 글 — 붙여 넣은 이름 · 오류 문구가 마크업으로 해석되지 않게 한다. */
export function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
