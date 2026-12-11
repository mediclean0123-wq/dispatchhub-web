'use strict';

/**
 * operator.html ②「その日の車を選んで追加・外す」UI の純関数テスト（feat/operator-vehicle-ui）。
 * 正本（GAS 側 API 契約）：dispatchhub docs/reports/2026-12-10-operator-vehicle-pick.md
 *  - timeline の各レーンの name（表示名）／vehicleMaster（選べる車の一覧）
 *  - saveOperatorBatch の driverChanges に op:'add' / 'remove' を乗せる
 *
 * 対象（DOM に触らない純関数だけ。test-operator-adapter.js と同じ方式で module.exports を取り出す）：
 *  - normalizeTimeline_      : レーンの name を vehicleName に拾う（ID → 実名）
 *  - boardFromReal_          : vehicleMaster を模型に乗せる
 *  - normalizeVehicleMaster_ : 選べる車の一覧の正規化
 *  - availableVehiclesToAdd_ : 追加で選べる車（出ていない所有車＋タイムズ）
 *  - normalizeVehicleOp_     : 追加・外す1件を契約の形へ（不正は null）
 *  - mergeVehicleChanges_    : add/remove ＋ 運転者/乗せる人の変更を1本に
 *  - formatDriverWarning_    : warnings（運転者・清掃員・既にある車）の日本語化
 *  - vehicleRemoveErrorText_ : cannot_remove_vehicle の日本語化
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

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

console.log('\nnormalizeTimeline_（レーンの name を見出しに使う）');
test('サーバーの name を vehicleName に拾う（ID → 実名）', function () {
  const out = A.normalizeTimeline_([{ vehicleId: 'V01', name: '白タント', driver: 'ドラ太', items: [] }]);
  assert.strictEqual(out[0].vehicleName, '白タント');
  assert.strictEqual(out[0].vehicleId, 'V01');
});
test('vehicleName があればそれを優先（古い GAS・手元併合）', function () {
  const out = A.normalizeTimeline_([{ vehicleId: 'V01', vehicleName: '手元名', name: 'サーバ名', items: [] }]);
  assert.strictEqual(out[0].vehicleName, '手元名');
});
test('どちらも無ければ空（見出しは ID に落ちる）', function () {
  const out = A.normalizeTimeline_([{ vehicleId: 'V09', items: [] }]);
  assert.strictEqual(out[0].vehicleName, '');
  // 見出し部品は ID を主にする
  assert.deepStrictEqual(A.vehicleLabelParts_(out[0]), { primary: 'V09', aux: '' });
});
test('name を拾ったレーンは見出しが実名（ID は補助）', function () {
  const out = A.normalizeTimeline_([{ vehicleId: 'V01', name: '白タント', items: [] }]);
  assert.deepStrictEqual(A.vehicleLabelParts_(out[0]), { primary: '白タント', aux: 'V01' });
});
test('carshareLabel・type も拾う（外すときに使う）', function () {
  const out = A.normalizeTimeline_([{ vehicleId: 'CARSHARE', name: 'タイムズ', type: 'CARSHARE', carshareLabel: '六本木1', items: [] }]);
  assert.strictEqual(out[0].carshareLabel, '六本木1');
  assert.strictEqual(out[0].type, 'CARSHARE');
});

console.log('\nboardFromReal_（vehicleMaster を模型に乗せる）');
test('real.vehicleMaster を正規化して乗せる', function () {
  const b = A.boardFromReal_({ vehicleMaster: [{ vehicleId: 'V01', name: '白タント', type: 'OWNED' }] }, {});
  assert.deepStrictEqual(b.vehicleMaster, [{ vehicleId: 'V01', name: '白タント', type: 'OWNED' }]);
});
test('無い古い GAS は空配列（落ちない）', function () {
  const b = A.boardFromReal_({}, {});
  assert.deepStrictEqual(b.vehicleMaster, []);
});

console.log('\nnormalizeVehicleMaster_');
test('vehicleId 空は除く・type は大文字化', function () {
  const out = A.normalizeVehicleMaster_([
    { vehicleId: 'V01', name: '白タント', type: 'owned' },
    { vehicleId: '', name: 'だめ', type: 'OWNED' },
    { vehicleId: 'CARSHARE', name: 'タイムズ', type: 'carshare' }
  ]);
  assert.deepStrictEqual(out, [
    { vehicleId: 'V01', name: '白タント', type: 'OWNED' },
    { vehicleId: 'CARSHARE', name: 'タイムズ', type: 'CARSHARE' }
  ]);
});

console.log('\navailableVehiclesToAdd_（追加で選べる車）');
const MASTER = [
  { vehicleId: 'V01', name: '白タント', type: 'OWNED' },
  { vehicleId: 'V02', name: '黒エクストレイル', type: 'OWNED' },
  { vehicleId: 'V03', name: '白ADバン', type: 'OWNED' },
  { vehicleId: 'CARSHARE', name: 'タイムズ', type: 'CARSHARE' }
];
test('その日に出ている所有車は出さない。タイムズは常に出す', function () {
  const timeline = [{ vehicleId: 'V01' }, { vehicleId: 'CARSHARE', carshareLabel: '六本木1' }];
  const out = A.availableVehiclesToAdd_(MASTER, timeline, []);
  assert.deepStrictEqual(out.map(function (v) { return v.vehicleId; }), ['V02', 'V03', 'CARSHARE']);
});
test('追加予定の所有車も二重に出さない', function () {
  const out = A.availableVehiclesToAdd_(MASTER, [{ vehicleId: 'V01' }], [{ op: 'add', vehicleId: 'V02' }]);
  assert.deepStrictEqual(out.map(function (v) { return v.vehicleId; }), ['V03', 'CARSHARE']);
});
test('外す予定の所有車はまた選べる', function () {
  const out = A.availableVehiclesToAdd_(MASTER, [{ vehicleId: 'V01' }, { vehicleId: 'V02' }], [{ op: 'remove', vehicleId: 'V01' }]);
  assert.deepStrictEqual(out.map(function (v) { return v.vehicleId; }), ['V01', 'V03', 'CARSHARE']);
});

console.log('\nnormalizeVehicleOp_（1件を契約の形へ）');
test('add：driver/passengers/carshareLabel は任意（空は付けない）', function () {
  assert.deepStrictEqual(A.normalizeVehicleOp_({ op: 'add', vehicleId: 'V02' }), { op: 'add', vehicleId: 'V02' });
  assert.deepStrictEqual(A.normalizeVehicleOp_({ op: 'add', vehicleId: 'V02', driver: 'イソ太', passengers: ['清掃員X', ''] }),
    { op: 'add', vehicleId: 'V02', driver: 'イソ太', passengers: ['清掃員X'] });
});
test('add：CARSHARE は carshareLabel で枠を分ける', function () {
  assert.deepStrictEqual(A.normalizeVehicleOp_({ op: 'add', vehicleId: 'CARSHARE', carshareLabel: '六本木1' }),
    { op: 'add', vehicleId: 'CARSHARE', carshareLabel: '六本木1' });
});
test('remove：CARSHARE は label 一致の枠だけ（label あれば付ける）', function () {
  assert.deepStrictEqual(A.normalizeVehicleOp_({ op: 'remove', vehicleId: 'CARSHARE', carshareLabel: '六本木1' }),
    { op: 'remove', vehicleId: 'CARSHARE', carshareLabel: '六本木1' });
  assert.deepStrictEqual(A.normalizeVehicleOp_({ op: 'remove', vehicleId: 'V02' }), { op: 'remove', vehicleId: 'V02' });
});
test('不正（op 違い・vehicleId 空）は null', function () {
  assert.strictEqual(A.normalizeVehicleOp_({ op: 'update', vehicleId: 'V01' }), null);
  assert.strictEqual(A.normalizeVehicleOp_({ op: 'add', vehicleId: '' }), null);
  assert.strictEqual(A.normalizeVehicleOp_({ vehicleId: 'V01' }), null);
});

console.log('\nmergeVehicleChanges_（add/remove ＋ 運転者/乗せる人を1本に）');
test('vehicleOps が先・updateChanges が後。不正 op は落とす', function () {
  const ops = [{ op: 'add', vehicleId: 'V02' }, { op: 'bad', vehicleId: 'V09' }];
  const upd = [{ vehicleId: 'V01', driver: 'イソ太' }];
  assert.deepStrictEqual(A.mergeVehicleChanges_(ops, upd), [
    { op: 'add', vehicleId: 'V02' },
    { vehicleId: 'V01', driver: 'イソ太' }
  ]);
});
test('外す予定・追加予定の車の update は重複を避けて落とす', function () {
  const ops = [{ op: 'remove', vehicleId: 'V02' }];
  const upd = [{ vehicleId: 'V02', driver: 'だれか' }, { vehicleId: 'V01', passengers: ['X'] }];
  assert.deepStrictEqual(A.mergeVehicleChanges_(ops, upd), [
    { op: 'remove', vehicleId: 'V02' },
    { vehicleId: 'V01', passengers: ['X'] }
  ]);
});
test('CARSHARE は label 違いの update を落とさない（touched に入れない）', function () {
  const ops = [{ op: 'add', vehicleId: 'CARSHARE', carshareLabel: '六本木1' }];
  const upd = [{ vehicleId: 'CARSHARE', passengers: ['X'] }];
  const out = A.mergeVehicleChanges_(ops, upd);
  assert.strictEqual(out.length, 2);
});

console.log('\nformatDriverWarning_（warnings の日本語化）');
test('同じ運転者が複数台', function () {
  assert.ok(/イソ太/.test(A.formatDriverWarning_({ driver: 'イソ太', vehicles: ['V01', 'V02'] })));
  assert.ok(/V01・V02/.test(A.formatDriverWarning_({ driver: 'イソ太', vehicles: ['V01', 'V02'] })));
});
test('同じ清掃員が複数台の乗せる人', function () {
  assert.ok(/清掃員X/.test(A.formatDriverWarning_({ passenger: '清掃員X', vehicles: ['V01', 'V02'] })));
});
test('既にある車のため追加しなかった（label つき）', function () {
  const t = A.formatDriverWarning_({ addSkipped: true, vehicle: 'CARSHARE', carshareLabel: '六本木1' });
  assert.ok(/追加しませんでした/.test(t) && /六本木1/.test(t));
});
test('空・不明は空文字（画面に出さない）', function () {
  assert.strictEqual(A.formatDriverWarning_({}), '');
});

console.log('\nvehicleRemoveErrorText_（cannot_remove_vehicle の日本語化）');
test('has_route：停車件数・物件名・何も変更していない旨を出す', function () {
  const t = A.vehicleRemoveErrorText_({ vehicleId: 'V01', reason: 'has_route', detail: { stops: 2, properties: ['RootsA', 'RootsB'] } },
    { V01: '白タント' });
  assert.ok(/白タント/.test(t), '表示名を使う');
  assert.ok(/2 件/.test(t), '件数');
  assert.ok(/RootsA・RootsB/.test(t), '物件名');
  assert.ok(/何も変更していません/.test(t), '何も書いていない旨');
});
test('理由不明でも落ちない（名前は nameOf、無ければ ID）', function () {
  assert.ok(/V02/.test(A.vehicleRemoveErrorText_({ vehicleId: 'V02' }, {})));
});

console.log('\n' + passed + ' passed');
