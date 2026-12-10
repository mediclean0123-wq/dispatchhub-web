'use strict';

/**
 * operator.html の「3ステップ（①清掃員 ②ドライバー ③移動タスク）」と
 * エリア外（outOfArea）の「電車」目印に関する純関数テスト。
 *
 * 対象（DispatchHub src/OperatorBoard.js / OperatorMoveTask.js が返す outOfArea を web が素通しで使う）：
 *  - normalizeAssignments_ : 割り当て行に outOfArea を素通しで乗せる（無ければ false）
 *  - boardFromReal_        : cleanerLanes の各アイテムに outOfArea が残る
 *  - buildOutOfAreaMap_    : 割り当てから「物件名→エリア外か」のマップを作る
 *  - buildMovePool_        : 移動候補の行き先（toPlace）がエリア外なら outOfArea:true
 *  - stepToLane_ / laneDefaultStep_ : ①②③ ステップ ⇔ レーン（cleaners/vehicles）の対応
 *
 * 方針：GAS が outOfArea を返さない古い応答では、どこにも電車目印を出さない（すべて false）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

// インライン <script>（src 無し）を取り出して module.exports を得る（test-operator-adapter.js と同じ方式）
const html = fs.readFileSync(path.join(__dirname, '..', 'operator.html'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', m[1])(mod);
const A = mod.exports;

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── ① 清掃員アサイン：割り当て行に outOfArea が素通しで乗る ──
test('normalizeAssignments_：outOfArea を素通しで乗せる（既存フィールドは不変）', function () {
  const rows = A.normalizeAssignments_([
    { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1, outOfArea: true },
    { propertyName: 'A02', uid: 'U2', staff: '清掃員X', order: 2, outOfArea: false },
    { propertyName: 'A03', uid: 'U3', staff: '清掃員Y', order: 1 }   // outOfArea なし＝false
  ]);
  assert.strictEqual(rows[0].outOfArea, true);
  assert.strictEqual(rows[1].outOfArea, false);
  assert.strictEqual(rows[2].outOfArea, false, 'outOfArea が無い行は false');
  // 既存フィールドは不変
  assert.strictEqual(rows[0].propertyName, 'A01');
  assert.strictEqual(rows[0].staff, '清掃員X');
  assert.strictEqual(rows[0].order, 1);
});

test('normalizeAssignments_：true 以外（1 や "true" 文字列）は false 扱い（厳密に true だけ）', function () {
  const rows = A.normalizeAssignments_([
    { propertyName: 'A01', uid: 'U1', staff: 'X', order: 1, outOfArea: 1 },
    { propertyName: 'A02', uid: 'U2', staff: 'X', order: 2, outOfArea: 'true' }
  ]);
  assert.strictEqual(rows[0].outOfArea, false);
  assert.strictEqual(rows[1].outOfArea, false);
});

test('boardFromReal_：cleanerLanes の各アイテムに outOfArea が残る（清掃員の順番カードで電車を出すため）', function () {
  const real = {
    date: '2026-12-10',
    assignments: [
      { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1, outOfArea: true },
      { propertyName: 'A02', uid: 'U2', staff: '清掃員X', order: 2, outOfArea: false }
    ]
  };
  const b = A.boardFromReal_(real, { driverCandidates: [], helperCandidates: [], operatorCandidates: [] });
  const laneX = (b.cleanerLanes || []).filter(function (l) { return l.staff === '清掃員X'; })[0];
  assert.ok(laneX, '清掃員X のレーンがある');
  assert.strictEqual(laneX.items[0].outOfArea, true);
  assert.strictEqual(laneX.items[1].outOfArea, false);
});

// ── outOfArea マップ（物件名→エリア外か） ──
test('buildOutOfAreaMap_：エリア外の物件だけ true。エリア内や未指定は含めない', function () {
  const map = A.buildOutOfAreaMap_([
    { propertyName: 'A01', staff: 'X', order: 1, outOfArea: true },
    { propertyName: 'A02', staff: 'X', order: 2, outOfArea: false },
    { propertyName: 'A03', staff: 'Y', order: 1 }
  ]);
  assert.strictEqual(map['A01'], true);
  assert.ok(!map['A02'], 'エリア内は含めない');
  assert.ok(!map['A03'], '未指定は含めない');
});

test('buildOutOfAreaMap_：古い GAS（outOfArea 無し）では空マップ＝どこにも電車を出さない', function () {
  const map = A.buildOutOfAreaMap_([
    { propertyName: 'A01', staff: 'X', order: 1 },
    { propertyName: 'A02', staff: 'X', order: 2 }
  ]);
  assert.deepStrictEqual(map, {});
});

// ── ③ 移動タスク候補：行き先（toPlace）がエリア外なら電車目印 ──
test('buildMovePool_：行き先がエリア外の候補は outOfArea:true（倉庫→⑦ も true）', function () {
  const real = {
    assignments: [
      { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1, outOfArea: true },   // ⑦
      { propertyName: 'A02', uid: 'U2', staff: '清掃員X', order: 2, outOfArea: false }
    ],
    legs: []
  };
  const pool = A.buildMovePool_(real);
  // 倉庫→A01（A01 は⑦）、A01→A02（A02 はエリア内）
  const toA01 = pool.filter(function (c) { return c.toPlace === 'A01'; })[0];
  const toA02 = pool.filter(function (c) { return c.toPlace === 'A02'; })[0];
  assert.ok(toA01, '倉庫→A01 の候補がある');
  assert.strictEqual(toA01.outOfArea, true, '⑦ 物件への候補は電車目印');
  assert.ok(toA02, 'A01→A02 の候補がある');
  assert.strictEqual(toA02.outOfArea, false, 'エリア内への候補は目印なし');
});

test('buildMovePool_：古い GAS（outOfArea 無し）ではすべて false', function () {
  const real = {
    assignments: [
      { propertyName: 'A01', uid: 'U1', staff: '清掃員X', order: 1 },
      { propertyName: 'A02', uid: 'U2', staff: '清掃員X', order: 2 }
    ],
    legs: []
  };
  const pool = A.buildMovePool_(real);
  assert.ok(pool.length > 0);
  pool.forEach(function (c) { assert.strictEqual(c.outOfArea, false); });
});

// ── ①②③ ステップ ⇔ レーンの対応（ステッパーのナビ） ──
test('stepToLane_：① は清掃員レーン、②③ は車・ドライバーレーン', function () {
  assert.strictEqual(A.stepToLane_(1), 'cleaners');
  assert.strictEqual(A.stepToLane_(2), 'vehicles');
  assert.strictEqual(A.stepToLane_(3), 'vehicles');
});

test('laneDefaultStep_：清掃員→①、車・ドライバー→③（移動タスクが主）', function () {
  assert.strictEqual(A.laneDefaultStep_('cleaners'), 1);
  assert.strictEqual(A.laneDefaultStep_('vehicles'), 3);
});

console.log('\n' + passed + ' 件 OK（3ステップ＋エリア外電車）');
