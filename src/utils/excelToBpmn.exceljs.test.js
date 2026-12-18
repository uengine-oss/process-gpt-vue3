/**
 * exceljs 가 끌어오는 의존성을 고친 판으로 바꾼 뒤에도 엑셀 읽기 · 쓰기가 그대로 되는가.
 *
 * exceljs 4.4.0 은 unzipper ^0.10 · uuid ^8 을 요구하는데, 두 판에 보안 결함이 있어(unzipper ≤0.12.4 Zip Slip —
 * GHSA-2756-j7rr-9464, uuid <11.1.1) package.json 의 overrides 로 unzipper 0.12.5 · uuid 11 을 쓰게 했다.
 * 브라우저는 exceljs 가 미리 묶은 dist/exceljs.min.js 를 쓰지만 Node(이 시험 · 스크립트)는 lib/ 를 그대로 쓰며
 * 바꾼 판을 그대로 부른다 — 모듈을 불러올 때(unzipper · archiver 를 require), 쓰기의 조건부 서식 확장(uuid v4),
 * 앱의 엑셀 → BPMN 가져오기.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { excelFileToBpmnXml, parseExcelFile } from './excelToBpmn.js';

const require = createRequire(import.meta.url);

// 지어낸 예시 — 가나정밀 구매 요청 (uenginePhase 가져오기 형식: No · Activity 명 · 상세 업무 · 담당조직 · 유형 · 선행 · 후행 · 메모)
const HEADER = ['No', 'Activity 명', '상세 업무 Description', '담당조직', '유형', '선행', '후행', '메모'];
const ROWS = [
    ['1', '구매 요청서 작성', '필요 물품과 수량을 적는다', '요청 부서', '', '', '2', ''],
    ['2', '예산 확인', '남은 예산을 본다', '재무팀', '게이트웨이', '1', '3, 4', '예산 부족이면 반려'],
    ['3', '발주', '공급사에 발주서를 보낸다', '구매팀', '', '2', '', ''],
    ['4', '반려 통보', '요청 부서에 사유를 알린다', '재무팀', '', '2', '', '']
];

async function buildWorkbookBuffer() {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Activity');
    sheet.addRow(['가나정밀 구매 요청 프로세스']);
    sheet.addRow([]);
    sheet.addRow([]);
    sheet.addRow([]);
    sheet.addRow(HEADER);
    ROWS.forEach((row) => sheet.addRow(row));
    // 데이터 막대 조건부 서식은 x14 확장으로 저장되며, 그 id 를 uuid.v4 로 만든다(cf-rule-ext-xform).
    sheet.addConditionalFormatting({
        ref: 'A6:A9',
        rules: [{ type: 'dataBar', cfvo: [{ type: 'min' }, { type: 'max' }], color: { argb: 'FF638EC6' } }]
    });
    return Buffer.from(await workbook.xlsx.writeBuffer());
}

test('바꾼 판(unzipper 0.12.5 이상 · exceljs 안의 uuid 11 이상)을 실제로 쓴다', () => {
    const exceljsDir = require.resolve('exceljs/package.json');
    const fromExceljs = createRequire(exceljsDir);
    const [uMajor, uMinor, uPatch] = fromExceljs('unzipper/package.json').version.split('.').map(Number);
    assert.ok(uMajor > 0 || uMinor > 12 || (uMinor === 12 && uPatch >= 5), `unzipper ${uMajor}.${uMinor}.${uPatch}`);
    const [idMajor, idMinor, idPatch] = fromExceljs('uuid/package.json').version.split('.').map(Number);
    assert.ok(idMajor > 11 || (idMajor === 11 && (idMinor > 1 || (idMinor === 1 && idPatch >= 1))), `uuid ${idMajor}.${idMinor}.${idPatch}`);
});

test('쓰기 — 조건부 서식 확장(uuid)까지 든 xlsx 를 만든다', async () => {
    const buffer = await buildWorkbookBuffer();
    assert.ok(buffer.length > 1000);
    // xlsx 는 zip — 첫 네 바이트가 PK\x03\x04
    assert.equal(buffer.subarray(0, 4).toString('hex'), '504b0304');
});

// exceljs 의 스트림 읽기 · 쓰기(stream.xlsx.WorkbookReader/Writer)는 쓰지 않는다. 읽기는 워크시트가 workbook.xml 보다
// 앞에 오면 임시 파일로 돌리는 경합이 있어, unzipper 0.10.14 에서도 exceljs 가 쓴 파일을 12번 중 5번 못 읽었고
// 0.12.5 에서는 매번 못 읽는다(design.md). 앱은 xlsx.load · writeBuffer(JSZip)만 쓰고, 브라우저 묶음(dist)에는
// 스트림 모듈 · unzipper · archiver 가 아예 없다. 스트림이 필요해지면 이 결정부터 다시 본다.
test('앱 코드는 exceljs 스트림 읽기 · 쓰기를 쓰지 않는다', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
    const offenders = [];
    const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) walk(full);
            else if (/\.(vue|js|ts|mjs|cjs)$/.test(ent.name) && !ent.name.endsWith('.test.js')) {
                if (/stream\.xlsx\.Workbook(Reader|Writer)/.test(fs.readFileSync(full, 'utf8'))) offenders.push(path.relative(root, full));
            }
        }
    };
    for (const dir of ['src', 'mobile', 'scripts']) if (fs.existsSync(path.join(root, dir))) walk(path.join(root, dir));
    assert.deepEqual(offenders, []);
});

test('앱의 엑셀 → BPMN 가져오기(excelFileToBpmnXml)가 활동 · 담당조직 · 분기를 그린다', async () => {
    const buffer = await buildWorkbookBuffer();
    const file = new File([buffer], '가나정밀 구매 요청.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const rows = await parseExcelFile(file);
    assert.deepEqual(rows[4].slice(0, HEADER.length), HEADER);

    const xml = await excelFileToBpmnXml(file, '가나정밀 구매 요청');
    for (const [, name] of ROWS) assert.ok(xml.includes(name), `${name} 이 XML 에 없다`);
    for (const lane of ['요청 부서', '재무팀', '구매팀']) assert.ok(xml.includes(lane), `${lane} 레인이 없다`);
    assert.match(xml, /exclusiveGateway/);
    assert.match(xml, /<bpmndi:BPMNDiagram/);
});
