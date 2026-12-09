'use strict';

/**
 * 段階T2b：候補一覧を「同乗者（②ドライバーアサイン）」で分ける。
 *  - buildCarrierMap_          : VehicleAssignments.Passengers（同乗者）→ 清掃員→担当ドライバー
 *  - partitionCandsByCarrier_  : 選択中ドライバーが乗せる清掃員を上（mine）、他は下（others）
 *  - 実ファイル契約            : 候補プールが担当で分かれ・「他のドライバーの担当」見出しと「今：○○」を出す
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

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

function vehicles() {
  return [
    { vehicleId: '車A', driver: 'ドライバーA', passengers: ['清掃員W', '清掃員Y'] },
    { vehicleId: '車B', driver: 'ドライバーB', passengers: ['清掃員X'] },
    { vehicleId: '車C', driver: 'ドライバーC', passengers: ['清掃員Z'] }
  ];
}

console.log('\nT2b-1：同乗者マップ（清掃員→担当ドライバー）');
test('passengers から 清掃員→ドライバー を作る・ドライバー空の車は無視', function () {
  var map = A.buildCarrierMap_(vehicles().concat([{ vehicleId: '車D', driver: '', passengers: ['清掃員Q'] }]));
  assert.strictEqual(map['清掃員Y'], 'ドライバーA');
  assert.strictEqual(map['清掃員X'], 'ドライバーB');
  assert.strictEqual(map['清掃員Z'], 'ドライバーC');
  assert.ok(!('清掃員Q' in map), 'ドライバー未定の車の同乗者は担当にしない');
});
test('同じ清掃員が複数の車にいても、先に出た車の担当に寄せる', function () {
  var map = A.buildCarrierMap_([
    { vehicleId: '車A', driver: 'ドライバーA', passengers: ['清掃員Y'] },
    { vehicleId: '車C', driver: 'ドライバーC', passengers: ['清掃員Y'] }
  ]);
  assert.strictEqual(map['清掃員Y'], 'ドライバーA');
});
test('passengers が空／無い車でも落ちない', function () {
  assert.deepStrictEqual(A.buildCarrierMap_([{ vehicleId: '車A', driver: 'D', passengers: [] }, { vehicleId: '車B', driver: 'E' }]), {});
  assert.deepStrictEqual(A.buildCarrierMap_(null), {});
});

console.log('\nT2b-2：候補を担当で分ける（要望：選択ドライバーの清掃員を上に）');
test('選択中ドライバーが乗せる清掃員の候補が mine、他は others', function () {
  var cm = A.buildCarrierMap_(vehicles());
  var cands = [
    { cleaner: '清掃員Y', key: 'y1' }, { cleaner: '清掃員Y', key: 'y2' },
    { cleaner: '清掃員Z', key: 'z1' }, { cleaner: '清掃員X', key: 'x1' }
  ];
  var pA = A.partitionCandsByCarrier_(cands, cm, 'ドライバーA');
  assert.deepStrictEqual(pA.mine.map(function (c) { return c.key; }), ['y1', 'y2']);
  assert.deepStrictEqual(pA.others.map(function (c) { return c.cleaner; }), ['清掃員Z', '清掃員X']);
  var pC = A.partitionCandsByCarrier_(cands, cm, 'ドライバーC');
  assert.deepStrictEqual(pC.mine.map(function (c) { return c.key; }), ['z1']);
});
test('担当が分からない清掃員（carrier なし）は others 側へ', function () {
  var cm = A.buildCarrierMap_(vehicles());
  var p = A.partitionCandsByCarrier_([{ cleaner: '謎さん', key: 'q' }], cm, 'ドライバーA');
  assert.strictEqual(p.mine.length, 0);
  assert.strictEqual(p.others.length, 1);
});
test('同乗者データが無い（空マップ）なら全部 others（＝担当で分けない）', function () {
  var p = A.partitionCandsByCarrier_([{ cleaner: '清掃員Y', key: 'y' }], {}, 'ドライバーA');
  assert.strictEqual(p.mine.length, 0);
});

console.log('\nT2b-3：実ファイルの契約（候補プールを担当で分ける・export）');
test('候補プールは担当で分け、見出し「他のドライバーの担当」と「今：○○」を出す', function () {
  assert.ok(html.indexOf('buildCarrierMap_((S.real') >= 0, 'S.real.vehicles から同乗者マップを作る');
  assert.ok(html.indexOf('partitionCandsByCarrier_(shown, carrierMap, col.driver)') >= 0, '表示中の候補を担当で分ける');
  assert.ok(html.indexOf('他のドライバーの担当') >= 0, '他のドライバーの担当 見出し');
  assert.ok(/pool-owner">今：/.test(html), '他ドライバーの候補に「今：○○」');
  assert.ok(/\.pool-section-head\b/.test(html), '担当の区切り見出しの CSS');
});
test('T2b の純関数を export している', function () {
  ['buildCarrierMap_', 'partitionCandsByCarrier_'].forEach(function (fn) {
    assert.strictEqual(typeof A[fn], 'function', fn);
  });
});

console.log('\n' + passed + ' 件 OK');
