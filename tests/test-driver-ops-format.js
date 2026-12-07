'use strict';

/**
 * driver-ops.js の表示整形・純関数テスト。
 * - instructionLabel_：指示 ID → 日本語ラベル。未知 ID はそのまま。
 * - stateLabel_：状態 → 指示済み/移動中/到着/完了。
 * - isLinenDelivery_：リネン搬入(linen_in)のときだけ true（完了の説明文用）。
 * - buttonStates_：現在状態 → 3ボタン（移動開始・到着・対応完了）の done/current/future。
 * - buildTimeline_：停車配列 → 画面用タイムライン（状態付与・空配列可）。
 *
 * ※ DOM・ネットワーク・モックは対象外（純関数だけ）。架空ラベルのみ。
 */

const assert = require('assert');
const {
  instructionLabel_, stateLabel_, isLinenDelivery_, buttonStates_, buildTimeline_
} = require('../driver-ops.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\ninstructionLabel_');
test('既知の ID は日本語ラベル', function () {
  assert.strictEqual(instructionLabel_('linen_in'), 'リネン搬入');
  assert.strictEqual(instructionLabel_('move_prop'), '物件へ移動');
  assert.strictEqual(instructionLabel_('wait_near'), '近くで待機');
});
test('未知の ID はそのまま / 空は空文字', function () {
  assert.strictEqual(instructionLabel_('unknown_x'), 'unknown_x');
  assert.strictEqual(instructionLabel_(null), '');
  assert.strictEqual(instructionLabel_(undefined), '');
});

console.log('\nstateLabel_');
test('状態 → 指示済み/移動中/到着/完了', function () {
  assert.strictEqual(stateLabel_('assigned'), '指示済み');
  assert.strictEqual(stateLabel_('moving'), '移動中');
  assert.strictEqual(stateLabel_('arrived'), '到着');
  assert.strictEqual(stateLabel_('done'), '完了');
});
test('未知・空は指示済み', function () {
  assert.strictEqual(stateLabel_('???'), '指示済み');
  assert.strictEqual(stateLabel_(undefined), '指示済み');
});

console.log('\nisLinenDelivery_');
test('linen_in のときだけ true', function () {
  assert.strictEqual(isLinenDelivery_({ id: 'linen_in' }), true);
  assert.strictEqual(isLinenDelivery_({ id: 'linen_load' }), false);
  assert.strictEqual(isLinenDelivery_({ id: 'move_prop' }), false);
  assert.strictEqual(isLinenDelivery_(null), false);
});

console.log('\nbuttonStates_');
test('指示済み：移動開始が current、他は future', function () {
  assert.deepStrictEqual(buttonStates_('assigned'), { move: 'current', arrive: 'future', complete: 'future' });
});
test('移動中：移動開始が done、到着が current', function () {
  assert.deepStrictEqual(buttonStates_('moving'), { move: 'done', arrive: 'current', complete: 'future' });
});
test('到着：移動開始・到着が done、対応完了が current', function () {
  assert.deepStrictEqual(buttonStates_('arrived'), { move: 'done', arrive: 'done', complete: 'current' });
});
test('完了：3つとも done', function () {
  assert.deepStrictEqual(buttonStates_('done'), { move: 'done', arrive: 'done', complete: 'done' });
});
test('未知状態は指示済み相当（移動開始が current）', function () {
  assert.deepStrictEqual(buttonStates_('???'), { move: 'current', arrive: 'future', complete: 'future' });
});

console.log('\nbuildTimeline_');
test('状態ラベル・クラスを付けて返す / 時刻と物件を保つ', function () {
  var tl = buildTimeline_([
    { seq: 1, time: '08:30', propCode: 'A01', state: 'done' },
    { seq: 2, time: '09:30', propCode: 'A02', state: 'moving' }
  ]);
  assert.strictEqual(tl.length, 2);
  assert.strictEqual(tl[0].cls, 'done');
  assert.strictEqual(tl[0].stateLabel, '完了');
  assert.strictEqual(tl[0].time, '08:30');
  assert.strictEqual(tl[0].propCode, 'A01');
  assert.strictEqual(tl[1].cls, 'moving');
  assert.strictEqual(tl[1].stateLabel, '移動中');
});
test('空配列・未定義でも落ちない', function () {
  assert.deepStrictEqual(buildTimeline_([]), []);
  assert.deepStrictEqual(buildTimeline_(undefined), []);
});
test('state 未指定は指示済み扱い', function () {
  var tl = buildTimeline_([{ seq: 1, time: '10:00', propCode: 'B01' }]);
  assert.strictEqual(tl[0].state, 'assigned');
  assert.strictEqual(tl[0].cls, 'assigned');
  assert.strictEqual(tl[0].stateLabel, '指示済み');
});

console.log('\n' + passed + ' passed');
