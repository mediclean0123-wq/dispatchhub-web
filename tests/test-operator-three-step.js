'use strict';

/**
 * operator.html の「3ステップ（①清掃員 ②ドライバー ③移動タスク）」の純関数テスト。
 *
 * 対象：
 *  - stepToLane_ / laneDefaultStep_ : ①②③ ステップ ⇔ レーン（cleaners/vehicles）の対応
 *
 * 2026-12-10：黒木の決定でエリア外（⑦）に「電車」目印を出さないことにしたため、
 * outOfArea / buildOutOfAreaMap_ 関連の表示・分岐・テストは削除した。GAS の応答に
 * outOfArea が残っていても web は使わない（下の削除確認テストで固定する）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// インライン <script>（src 無し）を取り出して module.exports を得る（test-operator-adapter.js と同じ方式）
const html = fs.readFileSync(path.join(__dirname, '..', 'operator.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, require(path.join(__dirname, '..', 'operator-board.js')));
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── エリア外「電車」の削除を固定する（GAS が outOfArea を返しても web は使わない） ──
test('normalizeAssignments_：outOfArea を乗せない（電車機能は削除。他フィールドは不変）', function () {
  const rows = A.normalizeAssignments_([
    { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1, outOfArea: true }
  ]);
  assert.strictEqual('outOfArea' in rows[0], false, 'outOfArea キーを出さない');
  assert.strictEqual(rows[0].propertyName, 'A01');
  assert.strictEqual(rows[0].staff, '清掃員X');
  assert.strictEqual(rows[0].order, 1);
});

test('buildMovePool_：候補に outOfArea を付けない（GAS が outOfArea:true を返しても）', function () {
  const real = {
    assignments: [
      { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1, outOfArea: true },
      { propertyName: 'A02', uid: 'U2', staff: '清掃員X', order: 2, outOfArea: false }
    ],
    legs: []
  };
  const pool = A.buildMovePool_(real);
  assert.ok(pool.length > 0);
  pool.forEach(function (c) { assert.strictEqual('outOfArea' in c, false, '候補に outOfArea を付けない'); });
});

test('buildOutOfAreaMap_：電車機能の削除でエクスポートからも消えている', function () {
  assert.strictEqual(typeof A.buildOutOfAreaMap_, 'undefined');
});

// ── ①② ステップ ⇔ レーンの対応（2タブに統合：①清掃員 ②ドライバー・移動） ──
test('stepToLane_：① は清掃員レーン、② は車・ドライバーレーン', function () {
  assert.strictEqual(A.stepToLane_(1), 'cleaners');
  assert.strictEqual(A.stepToLane_(2), 'vehicles');
});

test('laneDefaultStep_：清掃員→①、車・ドライバー→②', function () {
  assert.strictEqual(A.laneDefaultStep_('cleaners'), 1);
  assert.strictEqual(A.laneDefaultStep_('vehicles'), 2);
});

console.log('\n' + passed + ' 件 OK（2ステップ＋電車削除の確認）');
