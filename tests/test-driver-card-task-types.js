'use strict';

/**
 * driver-ops.js 段階1：カードの新フィールド（taskType/preface/cardText）表示の純関数テスト。
 * 契約：DispatchHub docs/reports/2026-12-08-driver-api-contract.md §1-1
 *
 * 対象：
 *  - cardTextView_   : cardText を本文に・preface を上の前置きにするか（その他・古い GAS は null）
 *  - normalizeBoard_ : 停車／動きの新フィールドを instruction に引き継ぐ（無ければ undefined）
 */

const assert = require('assert');
const { cardTextView_, normalizeBoard_, buildMockResponse_ } = require('./_webroot').webRequire('driver-ops.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── cardTextView_ ────────────────────────────────────────────────────
console.log('\ncardTextView_（本文に cardText／上に preface を出すか）');

test('cardText あり・taskType=移動・preface 空 → preface 空で本文は cardText', function () {
  assert.deepStrictEqual(
    cardTextView_({ taskType: '移動', preface: '', cardText: '「A02」へ送る' }),
    { preface: '', text: '「A02」へ送る' });
});

test('preface あり（チェック）→ preface と本文を返す', function () {
  assert.deepStrictEqual(
    cardTextView_({ taskType: '移動', preface: 'チェック', cardText: '「RootsC」をチェック' }),
    { preface: 'チェック', text: '「RootsC」をチェック' });
});

test('搬入・倉庫でリネンを取る → そのまま返す', function () {
  assert.deepStrictEqual(
    cardTextView_({ taskType: '搬入', preface: '倉庫でリネンを取る', cardText: '倉庫でリネンを積む（「RootsB」ぶん）' }),
    { preface: '倉庫でリネンを取る', text: '倉庫でリネンを積む（「RootsB」ぶん）' });
});

test('taskType=その他 は cardText があっても null（従来表示のまま）', function () {
  assert.strictEqual(cardTextView_({ taskType: 'その他', preface: '', cardText: '買い物（洗剤）' }), null);
});

test('cardText が無い（古い GAS）は null', function () {
  assert.strictEqual(cardTextView_({ taskType: undefined, preface: undefined, cardText: undefined }), null);
  assert.strictEqual(cardTextView_({ label: '物件〔A02〕' }), null);
});

test('cardText が空文字・instr が null でも安全に null', function () {
  assert.strictEqual(cardTextView_({ taskType: '移動', cardText: '' }), null);
  assert.strictEqual(cardTextView_(null), null);
});

test('preface が文字列でない場合は空文字に正規化', function () {
  assert.deepStrictEqual(
    cardTextView_({ taskType: '移動', preface: null, cardText: '「A02」へ送る' }),
    { preface: '', text: '「A02」へ送る' });
});

// ── normalizeBoard_ がフィールドを引き継ぐ ───────────────────────────
console.log('\nnormalizeBoard_（新フィールドを instruction に引き継ぐ）');

test('動き（movement）の taskType/preface/cardText を instruction に引き継ぐ', function () {
  const board = { ok: true, date: '2026-12-09', driver: 'あなた', cars: [{
    stops: [], movements: [{ taskKey: 'move:MV-1', kind: 'リネン積込', instruction: 'メモ',
      propertyCode: 'A02', status: '指示済み', updatedAt: 'm1',
      taskType: '搬入', preface: '倉庫でリネンを取る', cardText: '倉庫でリネンを積む（「A02」ぶん）' }] }] };
  const instr = normalizeBoard_(board).instruction;
  assert.strictEqual(instr.taskType, '搬入');
  assert.strictEqual(instr.preface, '倉庫でリネンを取る');
  assert.strictEqual(instr.cardText, '倉庫でリネンを積む（「A02」ぶん）');
  assert.deepStrictEqual(cardTextView_(instr), { preface: '倉庫でリネンを取る', text: '倉庫でリネンを積む（「A02」ぶん）' });
});

test('停車（stop）の taskType/preface/cardText を instruction に引き継ぐ', function () {
  const board = { ok: true, date: '2026-12-09', driver: 'あなた', cars: [{
    stops: [{ taskKey: 'route:V01:AM:2', stopSeq: 2, propertyName: 'A02', status: '指示済み',
      taskType: '移動', preface: '', cardText: '「A02」へ送る' }],
    movements: [] }] };
  const instr = normalizeBoard_(board).instruction;
  assert.strictEqual(instr.cardText, '「A02」へ送る');
  assert.deepStrictEqual(cardTextView_(instr), { preface: '', text: '「A02」へ送る' });
});

test('古い GAS（新フィールド無し）は instruction.cardText が undefined → 従来表示', function () {
  const board = { ok: true, date: '2026-12-09', driver: 'あなた', cars: [{
    stops: [{ taskKey: 'route:V01:AM:2', stopSeq: 2, propertyName: 'A02', status: '指示済み' }],
    movements: [] }] };
  const instr = normalizeBoard_(board).instruction;
  assert.strictEqual(instr.cardText, undefined);
  assert.strictEqual(cardTextView_(instr), null);
  assert.strictEqual(instr.label, '物件〔A02〕');   // 従来の本文は維持
});

// ── モックが契約 §1-1 のフィールドを含む ─────────────────────────────
console.log('\nモック（§1-1 のフィールドを含む）');

test('mock linen：搬入カードは cardText を本文にする', function () {
  const instr = normalizeBoard_(buildMockResponse_('linen')).instruction;
  assert.strictEqual(instr.taskType, '搬入');
  assert.deepStrictEqual(cardTextView_(instr), { preface: '', text: '「A02」へリネンを搬入' });
  assert.strictEqual(instr.label, 'リネン搬入');   // 既存フィールドは不変
});

test('mock parking：その他は従来表示（cardTextView_ は null）', function () {
  const instr = normalizeBoard_(buildMockResponse_('parking')).instruction;
  assert.strictEqual(instr.taskType, 'その他');
  assert.strictEqual(cardTextView_(instr), null);
  assert.strictEqual(instr.label, '駐車対応');
});

console.log('\n  (' + passed + ' passed)');
