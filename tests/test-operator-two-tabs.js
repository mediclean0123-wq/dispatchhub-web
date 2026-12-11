'use strict';

/**
 * operator.html の「2タブ化（①清掃員 ②ドライバー・移動）」＋運転者・乗せる人の変更のテスト
 * （ブランチ feat/operator-two-tabs）。
 * 運転者・乗せる人の変更は専用 API ではなく、saveOperatorBatch の payload.driverChanges
 * =[{vehicleId, driver?, passengers?}] に乗せて、ほかの下書きと一緒に all-or-nothing で保存する
 * （正本：dispatchhub docs/reports/2026-12-10-operator-driver-change.md 作業B／乗せる人は同 passengers-save）。
 * 対象：
 *  - driverChoices_        : 運転者の選択肢（運転できる人の一覧・今の運転者に current）
 *  - isDebug_              : ?debug=1 の判定（serverBuild の隅表示）
 *  - sameNameSet_          : 清掃員名の集合比較（順番は問わない）
 *  - buildDriverChanges_   : 変わった車・変わった項目だけの driverChanges を作る
 *  - buildBatchPayload_    : driverChanges を payload に乗せ、運転者変更の列はレッグの持ち主も合わせる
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

console.log('\ndriverChoices_（運転者の選択肢）');
test('運転できる人を並べ、今の運転者に current:true', function () {
  const out = A.driverChoices_(['ドライバーA', 'ドライバーB'], 'ドライバーA');
  assert.deepStrictEqual(out, [
    { name: 'ドライバーA', current: true },
    { name: 'ドライバーB', current: false }
  ]);
});
test('今の運転者が候補に無くても先頭に入れる（選び直せる）', function () {
  const out = A.driverChoices_(['ドライバーA', 'ドライバーB'], 'ドライバーZ');
  assert.deepStrictEqual(out.map(function (d) { return d.name; }), ['ドライバーZ', 'ドライバーA', 'ドライバーB']);
  assert.strictEqual(out[0].current, true);
});
test('重複・前後空白を除く／空でも落ちない', function () {
  assert.deepStrictEqual(A.driverChoices_([' ドライバーA ', 'ドライバーA', ''], ''), [{ name: 'ドライバーA', current: false }]);
  assert.deepStrictEqual(A.driverChoices_(null, null), []);
});

console.log('\nisDebug_（?debug=1 の判定）');
test('debug=1 を含むとき true、それ以外は false', function () {
  assert.strictEqual(A.isDebug_('?debug=1'), true);
  assert.strictEqual(A.isDebug_('?x=1&debug=1'), true);
  assert.strictEqual(A.isDebug_('?debug=1&y=2'), true);
  assert.strictEqual(A.isDebug_('?debug=0'), false);
  assert.strictEqual(A.isDebug_('?debugx=1'), false);
  assert.strictEqual(A.isDebug_(''), false);
});

console.log('\nsameNameSet_（乗せる人の集合比較）');
test('順番が違っても同じ集合なら true', function () {
  assert.strictEqual(A.sameNameSet_(['X', 'Y'], ['Y', 'X']), true);
  assert.strictEqual(A.sameNameSet_([' X ', 'Y'], ['Y', 'X']), true);
});
test('要素が違えば false', function () {
  assert.strictEqual(A.sameNameSet_(['X'], ['X', 'Y']), false);
  assert.strictEqual(A.sameNameSet_(['X'], ['Z']), false);
});

console.log('\nbuildDriverChanges_（変わった車・項目だけ）');
const baseDriver = { V01: 'A', V02: 'C' };
const basePass = { V01: ['X', 'Y'], V02: ['Z'] };
test('運転者だけ変えた車：driver のみ入る', function () {
  const out = A.buildDriverChanges_(['V01', 'V02'], baseDriver, basePass, { V01: 'B' }, {});
  assert.deepStrictEqual(out, [{ vehicleId: 'V01', driver: 'B' }]);
});
test('乗せる人だけ変えた車：passengers のみ入る（名前はそのまま）', function () {
  const out = A.buildDriverChanges_(['V01'], baseDriver, basePass, {}, { V01: ['X', 'Y', 'W'] });
  assert.deepStrictEqual(out, [{ vehicleId: 'V01', passengers: ['X', 'Y', 'W'] }]);
});
test('両方変えた車：driver と passengers の両方が入る', function () {
  const out = A.buildDriverChanges_(['V02'], baseDriver, basePass, { V02: 'B' }, { V02: ['Z', 'Q'] });
  assert.deepStrictEqual(out, [{ vehicleId: 'V02', driver: 'B', passengers: ['Z', 'Q'] }]);
});
test('保存済みと同じなら入れない（順番だけの違いも無視）', function () {
  const out = A.buildDriverChanges_(['V01'], baseDriver, basePass, { V01: 'A' }, { V01: ['Y', 'X'] });
  assert.deepStrictEqual(out, []);
});
test('下書きに無い車は入れない', function () {
  const out = A.buildDriverChanges_(['V01', 'V02'], baseDriver, basePass, { V01: 'B' }, {});
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].vehicleId, 'V01');
});
test('乗せる人を空にした（全員おろす）：passengers:[] を送る', function () {
  const out = A.buildDriverChanges_(['V02'], baseDriver, basePass, {}, { V02: [] });
  assert.deepStrictEqual(out, [{ vehicleId: 'V02', passengers: [] }]);
});

console.log('\nbuildBatchPayload_（driverChanges を payload に乗せる）');
function realForBatch() {
  return {
    vehicles: [{ vehicleId: '車A', driver: 'ドライバーA' }],
    crew: [], route: [{ vehicleId: '車A', slot: 'AM', stopSeq: 1, propertyName: 'A01' }],
    movements: [],
    legs: [{ legId: 'L1', cleaner: '清掃員Y', fromPlace: 'A01', toPlace: 'B01', driver: 'ドライバーA', seq: 1,
             source: 'auto', anchorType: 'stop', anchorRef: '車A|AM|1', anchorSub: 1 }],
    updatedAt: 'T1', legsUpdatedAt: 'G1'
  };
}
test('driverChanges が無ければ payload に driverChanges キーを付けない（従来どおり）', function () {
  const r = realForBatch();
  const base = A.buildDraftFromTimeline_(A.buildVehicleTimeline_(r));
  const p = A.buildBatchPayload_(A.cloneDraft_(base), base, r);
  assert.ok(!('driverChanges' in p), 'driverChanges キーなし');
});
test('driverChanges があれば payload に乗せ、運転者を変えた列はレッグの持ち主も新運転者に', function () {
  const r = realForBatch();
  const base = A.buildDraftFromTimeline_(A.buildVehicleTimeline_(r));
  const dc = [{ vehicleId: '車A', driver: 'ドライバーB' }];
  const p = A.buildBatchPayload_(A.cloneDraft_(base), base, r, dc);
  assert.deepStrictEqual(p.driverChanges, dc);
  const l1 = p.legs.filter(function (l) { return l.legId === 'L1'; })[0];
  assert.ok(l1, 'L1 がある');
  assert.strictEqual(l1.driver, 'ドライバーB', '列の運転者変更にレッグの持ち主も合わせる');
});

console.log('\n' + passed + ' 件 OK（operator 2タブ化・運転者/乗せる人の変更）');
