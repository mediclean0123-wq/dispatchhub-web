'use strict';

/**
 * 候補一覧の「担当（乗せる清掃員）」まわり（T2b）＋ T2c の変更（清掃員ごと・移す確認・元に戻す）。
 *  - buildCarrierMap_          : Passengers（同乗者）→ 清掃員→担当ドライバー
 *  - partitionCandsByCarried_  : 乗せる清掃員（carried）を上（mine）・他は下（others）
 *  - groupCandsByCleaner_      : 清掃員ごと・清掃順（seq）に並べる
 *  - interleaveCleanerMoves_   : 乗せる人の移動を清掃員ごとに交互に並べる
 *  - buildMovePool_            : 各清掃員に「倉庫→最初の物件」が出る
 *  - draftMoveWithOrigin_ / draftRestoreOrigin_ : 別の列へ移す・選択解除/×/元に戻すで元の位置へ
 *  - 実ファイル契約            : 清掃員ごと／移す前の確認／元に戻す
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');
const htmlBoard = html + '\n/*--- operator-board.js（②は共通モジュールへ移設・段階3）---*/\n' + fs.readFileSync(require('./_webroot').webPath('operator-board.js'), 'utf8');
const m = html.match(/<script>\s*\n([\s\S]*?)<\/script>/);
assert.ok(m, 'インライン script が見つからない');
const mod = { exports: {} };
new Function('module', 'OperatorBoard', m[1])(mod, require('./_webroot').webRequire('operator-board.js'));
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
function real() {
  return {
    vehicles: vehicles(),
    assignments: [
      { propertyName: 'A02', uid: 'U2', staff: '清掃員Y', order: 1 },
      { propertyName: 'C01', uid: 'U5', staff: '清掃員Y', order: 2 },
      { propertyName: 'A03', uid: 'U6', staff: '清掃員Y', order: 3 },
      { propertyName: 'B01', uid: 'U3', staff: '清掃員Z', order: 1 },
      { propertyName: 'B02', uid: 'U4', staff: '清掃員Z', order: 2 }
    ],
    legs: [{ legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A02', toPlace: 'C01', driver: 'ドライバーA', source: 'auto' }]
  };
}

console.log('\nT2b-1：同乗者マップ（清掃員→担当ドライバー）');
test('passengers から 清掃員→ドライバー を作る・ドライバー空の車は無視', function () {
  var map = A.buildCarrierMap_(vehicles().concat([{ vehicleId: '車D', driver: '', passengers: ['清掃員Q'] }]));
  assert.strictEqual(map['清掃員Y'], 'ドライバーA');
  assert.strictEqual(map['清掃員Z'], 'ドライバーC');
  assert.ok(!('清掃員Q' in map), 'ドライバー未定の車の同乗者は担当にしない');
});
test('passengers が空／無い車でも落ちない', function () {
  assert.deepStrictEqual(A.buildCarrierMap_([{ vehicleId: '車A', driver: 'D' }]), {});
  assert.deepStrictEqual(A.buildCarrierMap_(null), {});
});

console.log('\nT2c-1：乗せる清掃員（carried）で上下に分ける');
test('partitionCandsByCarried_：carried の清掃員が mine、他は others', function () {
  var cands = [{ cleaner: '清掃員Y', key: 'y1' }, { cleaner: '清掃員Y', key: 'y2' }, { cleaner: '清掃員Z', key: 'z1' }];
  var p = A.partitionCandsByCarried_(cands, ['清掃員Y']);
  assert.deepStrictEqual(p.mine.map(function (c) { return c.key; }), ['y1', 'y2']);
  assert.deepStrictEqual(p.others.map(function (c) { return c.cleaner; }), ['清掃員Z']);
});
test('carried が空なら全部 others（＝分けない）', function () {
  var p = A.partitionCandsByCarried_([{ cleaner: '清掃員Y', key: 'y' }], []);
  assert.strictEqual(p.mine.length, 0);
});

console.log('\nT2c-2：候補は清掃員ごと・清掃順／倉庫→最初の物件が出る');
test('buildMovePool_：各清掃員に「倉庫→最初の物件」が出る・清掃順 seq が付く', function () {
  var pool = A.buildMovePool_(real());
  assert.ok(pool.some(function (c) { return c.cleaner === '清掃員Y' && c.fromPlace === '倉庫' && c.toPlace === 'A02'; }), '倉庫→Y1件目');
  assert.ok(pool.some(function (c) { return c.cleaner === '清掃員Z' && c.fromPlace === '倉庫' && c.toPlace === 'B01'; }), '倉庫→Z1件目');
  var y = pool.filter(function (c) { return c.cleaner === '清掃員Y'; });
  assert.deepStrictEqual(y.map(function (c) { return c.fromPlace + '>' + c.toPlace; }), ['倉庫>A02', 'A02>C01', 'C01>A03']);
  assert.deepStrictEqual(y.map(function (c) { return c.seq; }), [0, 1, 2]);
  assert.strictEqual(y[1].key, 'leg:L1');   // 配置済みは leg:<id>
});
test('groupCandsByCleaner_：清掃員ごとにまとめ、中は清掃順', function () {
  var groups = A.groupCandsByCleaner_(A.buildMovePool_(real()));
  assert.deepStrictEqual(groups.map(function (g) { return g.cleaner; }), ['清掃員Y', '清掃員Z']);
  assert.deepStrictEqual(groups[0].items.map(function (c) { return c.toPlace; }), ['A02', 'C01', 'A03']);
});

console.log('\nT2c-3：乗せる人→交互に並べる');
test('interleaveCleanerMoves_：1人目1件目・2人目1件目・1人目2件目…', function () {
  var pool = A.buildMovePool_(real());
  var il = A.interleaveCleanerMoves_(pool, ['清掃員Y', '清掃員Z']);
  assert.deepStrictEqual(il.map(function (c) { return c.cleaner + ':' + c.fromPlace + '>' + c.toPlace; }),
    ['清掃員Y:倉庫>A02', '清掃員Z:倉庫>B01', '清掃員Y:A02>C01', '清掃員Z:B01>B02', '清掃員Y:C01>A03']);
});

console.log('\nT2c-4：別ドライバーへ移す・選択解除/×/元に戻すで元の位置へ');
function draft2() {
  return { order: ['V1', 'V2'], columns: { V1: ['leg:L1', 'move:M1'], V2: ['leg:L2'] },
           items: { 'leg:L1': { owner: 'V1' }, 'move:M1': { owner: 'V1' }, 'leg:L2': { owner: 'V2' } } };
}
test('draftMoveWithOrigin_：移す前の列・位置を記録してから移す', function () {
  var d = draft2(), store = {};
  A.draftMoveWithOrigin_(d, 'leg:L1', 'V2', null, d.items['leg:L1'], store);
  assert.deepStrictEqual(d.columns.V1, ['move:M1']);
  assert.deepStrictEqual(d.columns.V2, ['leg:L2', 'leg:L1']);
  assert.deepStrictEqual(store['leg:L1'], { vid: 'V1', index: 0 });
});
test('draftRestoreOrigin_：選択解除/×/元に戻す → 元の列・元の位置へ戻り、記録は消える', function () {
  var d = draft2(), store = {};
  A.draftMoveWithOrigin_(d, 'leg:L1', 'V2', 0, d.items['leg:L1'], store);   // V2 の先頭へ
  assert.deepStrictEqual(d.columns.V2, ['leg:L1', 'leg:L2']);
  var restored = A.draftRestoreOrigin_(d, 'leg:L1', store);
  assert.strictEqual(restored, true);
  assert.deepStrictEqual(d.columns.V1, ['leg:L1', 'move:M1']);   // 元の位置(index0)へ
  assert.deepStrictEqual(d.columns.V2, ['leg:L2']);
  assert.ok(!('leg:L1' in store), '記録は消える');
});
test('origin が無いタスク（元からその列）は restore＝ただ外す（戻り先なし）', function () {
  var d = draft2(), store = {};
  var restored = A.draftRestoreOrigin_(d, 'leg:L2', store);
  assert.strictEqual(restored, false);
  assert.deepStrictEqual(d.columns.V2, []);
});

console.log('\nT2c-5：実ファイルの契約');
test('候補は清掃員ごと（エリア別・近い順・エリアチップはプールで使わない）', function () {
  assert.ok(htmlBoard.indexOf('groupCandsByCleaner_(cands)') >= 0, '清掃員ごとにまとめる');
  assert.ok(htmlBoard.indexOf('pool-cleaner-head') >= 0, '清掃員名の見出し');
  assert.ok(htmlBoard.indexOf('data-cleaner=') >= 0, '清掃員チップ');
  assert.ok(htmlBoard.indexOf('partitionCandsByCarried_(shown, carried)') >= 0, '乗せる清掃員で上下に分ける');
  assert.ok(html.indexOf('S.poolArea') < 0, 'エリア絞り込み状態は使わない');
});
test('別ドライバーへは移す前に確認／直後に元に戻す／ヘッダーに乗せる人', function () {
  assert.ok(/の列から移します。移しますか？/.test(htmlBoard), '移す前の確認');
  assert.ok(htmlBoard.indexOf('draftMoveWithOrigin_(S.draft, c.key, vid, pos') >= 0, '確認後に origin つきで移す');
  assert.ok(htmlBoard.indexOf('flagUndo_(c.key)') >= 0, '元に戻すを出す');
  assert.ok(htmlBoard.indexOf('draft-undo') >= 0, '元に戻すボタン');
  assert.ok(htmlBoard.indexOf('draftRestoreOrigin_(S.draft, key, S.moveOrigin)') >= 0, '×/選択解除で元へ戻す');
  assert.ok(htmlBoard.indexOf('function openCarrySheet_') >= 0 && htmlBoard.indexOf('col-carry-btn') >= 0, 'ヘッダーの「乗せる人」');
  assert.ok(htmlBoard.indexOf('function applyCarry_') >= 0, '選ぶと下書きに自動で入る');
});
test('T2b/T2c の純関数を export している', function () {
  ['buildCarrierMap_', 'partitionCandsByCarried_', 'groupCandsByCleaner_', 'interleaveCleanerMoves_',
   'draftMoveWithOrigin_', 'draftRestoreOrigin_'].forEach(function (fn) {
    assert.strictEqual(typeof A[fn], 'function', fn);
  });
});

console.log('\n' + passed + ' 件 OK');
