/**
 * 번역 문구가 모두 vue-i18n 메시지 문법으로 해석되는가.
 *
 * vue-i18n 9 는 해석하지 못한 문구를 경고만 남기고 원문 그대로 보여 줬다. 보안 판(11.4.14 이상)으로
 * 올린 11 은 문구를 AST 로 미리 해석(JIT)하는데, 해석이 깨지면 원문 대신 예외를 던진다 — 그 문구를 쓰는
 * 화면이 통째로 그려지지 않는다. 실제로 en.json 의 `tenantInfoField.step4-text` 에 있던
 * `{Company Name}`(공백 든 중괄호)이 이렇게 깨졌다. 중괄호 · @ · | · % 를 글자로 보이려면
 * `{'{'}` 처럼 리터럴 보간으로 적는다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseCompile } from '@intlify/message-compiler';
import * as core from '@intlify/core-base';

const here = path.dirname(fileURLToPath(import.meta.url));

function collect(obj, prefix, out) {
    for (const [key, value] of Object.entries(obj)) {
        const at = prefix ? `${prefix}.${key}` : key;
        if (value && typeof value === 'object') collect(value, at, out);
        else if (typeof value === 'string') out.push([at, value]);
    }
    return out;
}

for (const file of ['en.json', 'ko.json']) {
    test(`${file} 의 문구가 모두 vue-i18n 11 문법으로 해석된다`, () => {
        const messages = collect(JSON.parse(fs.readFileSync(path.join(here, file), 'utf8')), '', []);
        assert.ok(messages.length > 1000, `문구가 너무 적다: ${messages.length}`);
        const broken = [];
        for (const [key, message] of messages) {
            const errors = [];
            try {
                baseCompile(message, { jit: true, onError: (e) => errors.push(e.message) });
            } catch (e) {
                errors.push(e.message);
            }
            if (errors.length) broken.push(`${key}: ${errors[0]} — ${message.slice(0, 60)}`);
        }
        assert.deepEqual(broken, []);
    });
}

test("리터럴 보간으로 적은 중괄호는 글자 그대로 남는다", () => {
    const en = JSON.parse(fs.readFileSync(path.join(here, 'en.json'), 'utf8'));
    const message = en.tenantInfoField['step4-text'];
    const { ast } = baseCompile(message, { jit: true });
    // 리터럴 보간 노드 두 개({'{'} · {'}'})가 있어야 한다.
    const literals = JSON.stringify(ast).match(/"type":9/g) || [];
    assert.ok(literals.length >= 2, '리터럴 보간 노드가 없다');
});

test('회사 만들기 안내를 번역하면 중괄호가 글자 그대로 남는다', () => {
    const en = JSON.parse(fs.readFileSync(path.join(here, 'en.json'), 'utf8'));
    core.registerMessageCompiler(core.compile);
    core.registerMessageResolver(core.resolveValue);
    core.registerLocaleFallbacker(core.fallbackWithLocaleChain);
    const ctx = core.createCoreContext({ locale: 'en', messages: { en }, missingWarn: false, fallbackWarn: false, warnHtmlMessage: false });
    const text = core.translate(ctx, 'tenantInfoField.step4-text');
    assert.ok(text.endsWith('e.g. {Company Name}.process-gpt.io'), text);
});
