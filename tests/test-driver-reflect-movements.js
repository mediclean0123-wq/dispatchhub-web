'use strict';

/**
 * normalizeBoard_ が「動き（movement・レッグ）」を正しく集めることのテスト。
 * 調査報告 cleaninghub docs/reports/2026-12-09-investigate-driver-reflect.md（cd6b348）の修正。
 *   - 実 API（GAS getMyDriverOps）は動き・レッグを応答のトップレベル board.movements に入れて返す。
 *   - モックは後方互換で cars[].movements に動きを持つ。
 * 両方を読み、taskKey で重複させない。両方とも無くても落ちない。
 */

const assert = require('assert');
const { normalizeBoard_ } = require('./_webroot').webRequire('driver-ops.js');

let passed = 0;
const pending = [];
function test(name, fn) { pending.push({ name, fn }); }

function mv(taskKey, kind, propertyCode, status) {
  return { taskKey: taskKey, kind: kind, propertyCode: propertyCode, status: status, updatedAt: taskKey + '-v1' };
}
function carWith(movements) {
  return { vehicleId: 'V01', slot: 'AM', stops: [], movements: movements || [] };
}
// 「いまの指示」に出た＝actionable な動きが instruction になったか
function instrKeyOf(v) { return v.instruction ? v.instruction.taskKey : null; }
// timeline の move 項目だけの taskKey 相当（label から種類を見る代わりに move 件数で確認）
function moveCount(v) { return v.timeline.filter(function (t) { return t.type === 'move'; }).length; }

console.log('\nnormalizeBoard_：動きの取りこぼし修正（4パターン）');

test('(1) トップレベル movements のみ（実 API 相当）→ 読まれて指示・予定に出る', function () {
  var board = {
    date: '2026-12-09', driver: '黒木',
    cars: [{ vehicleId: 'V01', slot: 'AM', stops: [] }],   // cars[].movements は無い
    movements: [mv('move:2026-12-09:MV-1', 'リネン搬入', 'A02', '指示済み')]
  };
  var v = normalizeBoard_(board);
  assert.strictEqual(instrKeyOf(v), 'move:2026-12-09:MV-1');   // actionable な動きが「いまの指示」
  assert.strictEqual(moveCount(v), 1);                        // 今日の予定にも1件
});

test('(2) cars[].movements のみ（モック相当）→ 従来どおり読まれる', function () {
  var board = {
    date: '2026-12-09', driver: '黒木',
    cars: [carWith([mv('move:2026-12-09:MV-9', '物件へ移動', 'A05', '指示済み')])]
    // トップレベル movements は無い
  };
  var v = normalizeBoard_(board);
  assert.strictEqual(instrKeyOf(v), 'move:2026-12-09:MV-9');
  assert.strictEqual(moveCount(v), 1);
});

test('(3) 両方にある（同じ taskKey）→ 重複しない（1件だけ）', function () {
  var same = mv('move:2026-12-09:MV-1', 'リネン搬入', 'A02', '指示済み');
  var board = {
    date: '2026-12-09', driver: '黒木',
    cars: [carWith([same])],                 // cars[].movements にも
    movements: [same]                        // トップレベルにも同じ taskKey
  };
  var v = normalizeBoard_(board);
  assert.strictEqual(moveCount(v), 1, '同じ taskKey は1件に畳む');
  assert.strictEqual(instrKeyOf(v), 'move:2026-12-09:MV-1');
});

test('(3b) 両方にあるが別 taskKey → 両方出る（2件）', function () {
  var board = {
    date: '2026-12-09', driver: '黒木',
    cars: [carWith([mv('move:2026-12-09:MV-1', 'リネン搬入', 'A02', '指示済み')])],
    movements: [mv('move:2026-12-09:MV-2', '物件へ移動', 'A03', '指示済み')]
  };
  var v = normalizeBoard_(board);
  assert.strictEqual(moveCount(v), 2);
});

test('(4) movements も stops も無い → 落ちず、指示なし・予定なし', function () {
  var v1 = normalizeBoard_({ date: '2026-12-09', driver: '黒木', cars: [{ vehicleId: 'V01', slot: 'AM' }] });
  assert.strictEqual(v1.instruction, null);
  assert.deepStrictEqual(v1.timeline, []);
  // 空 board でも落ちない
  var v2 = normalizeBoard_({});
  assert.strictEqual(v2.instruction, null);
  assert.deepStrictEqual(v2.timeline, []);
});

(async function () {
  for (const t of pending) {
    try { await t.fn(); passed++; console.log('  ✓ ' + t.name); }
    catch (e) { console.error('  ✗ ' + t.name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
  }
  console.log('\n' + passed + ' passed');
})();
