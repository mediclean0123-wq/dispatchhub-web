'use strict';

/**
 * pc-assign.js の「休みをサーバー（StaffAbsence シート）で共有する」純関数テスト。
 *   - absenceListToSet_：getAbsence の戻り（absences 配列）をその日の休み集合に変換する
 *   - applyAbsenceToSet_：トグルの楽観更新と、失敗時の巻き戻しを同じ関数で行う
 * 画面（DOM）に依存しない部分だけを対象にする。
 */

const assert = require('assert');
const {
  absenceListToSet_,
  applyAbsenceToSet_
} = require('./_webroot').webRequire('pc-assign.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\nabsenceListToSet_（サーバーの休み一覧 → その日の集合）');

test('その日の休みだけを集合にする', function () {
  var set = absenceListToSet_([
    { date: '2026-12-06', staffName: '山田' },
    { date: '2026-12-06', staffName: '佐藤' }
  ], '2026-12-06');
  assert.deepStrictEqual(set, { '山田': true, '佐藤': true });
});

test('日付が違う行は無視する（期間で返ってきても当日分だけ）', function () {
  var set = absenceListToSet_([
    { date: '2026-12-06', staffName: '山田' },
    { date: '2026-12-07', staffName: '佐藤' }
  ], '2026-12-06');
  assert.deepStrictEqual(set, { '山田': true });
});

test('date を省略すると全部採用する', function () {
  var set = absenceListToSet_([
    { date: '2026-12-06', staffName: '山田' },
    { date: '2026-12-07', staffName: '佐藤' }
  ], null);
  assert.deepStrictEqual(set, { '山田': true, '佐藤': true });
});

test('空配列・undefined・壊れた要素でも壊れない', function () {
  assert.deepStrictEqual(absenceListToSet_([], '2026-12-06'), {});
  assert.deepStrictEqual(absenceListToSet_(undefined, '2026-12-06'), {});
  assert.deepStrictEqual(
    absenceListToSet_([null, {}, { date: '2026-12-06', staffName: '' }, { date: '2026-12-06', staffName: '山田' }], '2026-12-06'),
    { '山田': true });
});

console.log('\napplyAbsenceToSet_（楽観更新と巻き戻し）');

test('休みにすると集合に追加される（元の集合は変えない）', function () {
  var src = { '佐藤': true };
  var out = applyAbsenceToSet_(src, '山田', true);
  assert.deepStrictEqual(out, { '佐藤': true, '山田': true });
  assert.deepStrictEqual(src, { '佐藤': true }, '元の集合が書き換えられた');
});

test('解除すると集合から外れる（元の集合は変えない）', function () {
  var src = { '佐藤': true, '山田': true };
  var out = applyAbsenceToSet_(src, '山田', false);
  assert.deepStrictEqual(out, { '佐藤': true });
  assert.deepStrictEqual(src, { '佐藤': true, '山田': true }, '元の集合が書き換えられた');
});

test('トグル → 失敗で巻き戻すと元に戻る（absent を反転させるだけ）', function () {
  var before = { '佐藤': true };
  // 楽観更新：山田を休みにする
  var optimistic = applyAbsenceToSet_(before, '山田', true);
  assert.deepStrictEqual(optimistic, { '佐藤': true, '山田': true });
  // 失敗 → 反転（!true=false）で巻き戻す
  var reverted = applyAbsenceToSet_(optimistic, '山田', false);
  assert.deepStrictEqual(reverted, before);
});

test('解除のトグル → 失敗で巻き戻すと元に戻る', function () {
  var before = { '山田': true };
  var optimistic = applyAbsenceToSet_(before, '山田', false); // 解除
  assert.deepStrictEqual(optimistic, {});
  var reverted = applyAbsenceToSet_(optimistic, '山田', true); // 反転で戻す
  assert.deepStrictEqual(reverted, before);
});

test('同じ人を二重に休みにしても1つだけ（false 値は引き継がない）', function () {
  var out = applyAbsenceToSet_({ '山田': true }, '山田', true);
  assert.deepStrictEqual(out, { '山田': true });
  var out2 = applyAbsenceToSet_({ '山田': false }, '佐藤', true);
  assert.deepStrictEqual(out2, { '佐藤': true }, 'false の人は引き継がない');
});

console.log('\n' + passed + ' passed');
