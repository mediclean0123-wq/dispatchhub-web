'use strict';

/**
 * pc-admin-summary.js の純関数テスト。
 * - statusRowClass_（段階1）：未着手を含む全状態に行クラスを返し、完了と未着手を区別する
 * - sectionStats_（段階2）：タイル見出しの「残り○件（完了○/○）」を計算する
 * - progressUpdatedAt_（段階3）：進捗更新の競合検出トークンを返す
 */

const assert = require('assert');
const {
  statusRowClass_, sectionStats_, progressUpdatedAt_,
  buildVehicleByStaff_, groupRowsByVehicle_
} = require('../pc-admin-summary.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\nstatusRowClass_');

test('各状態に対応するクラスを返す', function () {
  assert.strictEqual(statusRowClass_('DONE'),    'row-done');
  assert.strictEqual(statusRowClass_('DOING'),   'row-doing');
  assert.strictEqual(statusRowClass_('PROBLEM'), 'row-problem');
  assert.strictEqual(statusRowClass_('TODO'),    'row-todo');
});

test('未着手（TODO・空・未知）は row-todo（＝全行に必ずクラスが付く）', function () {
  assert.strictEqual(statusRowClass_('TODO'), 'row-todo');
  assert.strictEqual(statusRowClass_(''),     'row-todo');
  assert.strictEqual(statusRowClass_(undefined), 'row-todo');
  assert.strictEqual(statusRowClass_('UNKNOWN'), 'row-todo');
});

test('完了と未着手は別クラス（見た目が同じにならない）', function () {
  assert.notStrictEqual(statusRowClass_('DONE'), statusRowClass_('TODO'));
});

test('4状態すべてが互いに異なるクラス', function () {
  var cls = ['DONE', 'DOING', 'PROBLEM', 'TODO'].map(statusRowClass_);
  assert.strictEqual(new Set(cls).size, 4);
});

console.log('\nsectionStats_');

test('完了数・残り数・合計を数える', function () {
  var rows = [
    { status: 'DONE' }, { status: 'DOING' }, { status: 'TODO' }, { status: 'DONE' }
  ];
  assert.deepStrictEqual(sectionStats_(rows), { total: 4, done: 2, remain: 2 });
});

test('空配列は 0/0/0', function () {
  assert.deepStrictEqual(sectionStats_([]), { total: 0, done: 0, remain: 0 });
});

test('全件完了なら残り 0', function () {
  var rows = [{ status: 'DONE' }, { status: 'DONE' }];
  assert.deepStrictEqual(sectionStats_(rows), { total: 2, done: 2, remain: 0 });
});

test('PROBLEM/未着手は完了に数えない', function () {
  var rows = [{ status: 'PROBLEM' }, { status: 'TODO' }, { status: 'DONE' }];
  assert.deepStrictEqual(sectionStats_(rows), { total: 3, done: 1, remain: 2 });
});

console.log('\nprogressUpdatedAt_');

test('保存済み行は updatedAt を返す', function () {
  var pd = { 'PropA': { status: 'DOING', updatedAt: '2026-12-03T01:00:00Z' } };
  assert.strictEqual(progressUpdatedAt_(pd, 'PropA'), '2026-12-03T01:00:00Z');
});

test('行が無い・updatedAt が空・progressData が null なら空文字（新規作成扱い）', function () {
  assert.strictEqual(progressUpdatedAt_({}, 'PropA'), '');
  assert.strictEqual(progressUpdatedAt_({ 'PropA': { status: 'TODO', updatedAt: '' } }, 'PropA'), '');
  assert.strictEqual(progressUpdatedAt_(null, 'PropA'), '');
  assert.strictEqual(progressUpdatedAt_(undefined, 'PropA'), '');
});

console.log('\nbuildVehicleByStaff_（段階4）');

var VEHICLES = [
  { vehicleId: 'V1', name: 'ハイエース',
    amSlot: { slot: 'AM', driver: '山田', passengers: ['佐藤'] },
    pmSlot: { slot: 'PM', driver: '山田', passengers: ['佐藤'] } },
  { vehicleId: 'V2', name: '軽トラ',
    amSlot: { slot: 'AM', driver: '鈴木', passengers: [] } },
  { vehicleId: 'CARSHARE', carshareLabel: 'A',
    allSlot: { slot: 'ALL', driver: '田中', passengers: [] } }
];

test('運転者・同乗者それぞれに「乗る車」を割り当てる', function () {
  var m = buildVehicleByStaff_(VEHICLES);
  assert.ok(m['山田'] && m['佐藤'] && m['鈴木'] && m['田中']);
  // 山田は AM/PM の2コマ（運転）
  assert.strictEqual(m['山田'].length, 2);
  assert.strictEqual(m['山田'][0].vehicleName, 'ハイエース');
  assert.strictEqual(m['山田'][0].isDriver, true);
  // 佐藤は同乗（isDriver=false）、members に運転者が入る
  assert.strictEqual(m['佐藤'][0].isDriver, false);
  assert.deepStrictEqual(m['佐藤'][0].members, ['山田']);
});

test('カーシェアは「タイムズカーシェア + ラベル」を車名にする', function () {
  var m = buildVehicleByStaff_(VEHICLES);
  assert.strictEqual(m['田中'][0].vehicleName, 'タイムズカーシェア A');
});

test('空・null は空マップ', function () {
  assert.deepStrictEqual(buildVehicleByStaff_([]), {});
  assert.deepStrictEqual(buildVehicleByStaff_(null), {});
});

console.log('\ngroupRowsByVehicle_（段階4）');

var ROWS = [
  { propertyName: 'P1', assignedStaff: '山田', status: 'TODO', order: 1 },
  { propertyName: 'P2', assignedStaff: '佐藤', status: 'DONE', order: 2 },
  { propertyName: 'P3', assignedStaff: '鈴木', status: 'TODO', order: 3 },
  { propertyName: 'P4', assignedStaff: '田中', status: 'TODO', order: 4 },
  { propertyName: 'P5', assignedStaff: '未登録さん', status: 'TODO', order: 5 }
];

test('担当が乗る車ごとに物件をまとめる（同じ車の複数担当は1グループ）', function () {
  var vbs = buildVehicleByStaff_(VEHICLES);
  var groups = groupRowsByVehicle_(ROWS, vbs);
  var byLabel = {};
  groups.forEach(function (g) { byLabel[g.key] = g; });
  // 山田・佐藤は同じハイエース → P1,P2 が1グループ
  assert.deepStrictEqual(byLabel['ハイエース'].rows.map(function (r) { return r.propertyName; }), ['P1', 'P2']);
  assert.strictEqual(byLabel['軽トラ'].rows.length, 1);
});

test('見出しラベルに運転者を出す', function () {
  var vbs = buildVehicleByStaff_(VEHICLES);
  var groups = groupRowsByVehicle_(ROWS, vbs);
  var h = {};
  groups.forEach(function (g) { h[g.key] = g.label; });
  assert.strictEqual(h['ハイエース'], 'ハイエース（運転: 山田）');
  assert.strictEqual(h['軽トラ'], '軽トラ（運転: 鈴木）');
});

test('車に乗っていない担当は「車未割当」にまとめる', function () {
  var vbs = buildVehicleByStaff_(VEHICLES);
  var groups = groupRowsByVehicle_(ROWS, vbs);
  var nov = groups.filter(function (g) { return g.key === '__novehicle__'; })[0];
  assert.ok(nov);
  assert.strictEqual(nov.label, '車未割当');
  assert.deepStrictEqual(nov.rows.map(function (r) { return r.propertyName; }), ['P5']);
});

test('配車データが空なら全物件が「車未割当」', function () {
  var groups = groupRowsByVehicle_(ROWS, {});
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].key, '__novehicle__');
  assert.strictEqual(groups[0].rows.length, ROWS.length);
});

test('物件が複数グループに重複しない（件数が正しい）', function () {
  var vbs = buildVehicleByStaff_(VEHICLES);
  var groups = groupRowsByVehicle_(ROWS, vbs);
  var total = groups.reduce(function (n, g) { return n + g.rows.length; }, 0);
  assert.strictEqual(total, ROWS.length);
});

console.log('\n' + passed + ' passed');
