'use strict';

/**
 * ②ドライバー・移動：下書きのドライバーでも清掃員・移動を足せるようにする（2026-12-12）。
 *
 *  - canAddTask_：下書きで選んだドライバー（S.draftDrivers）も「決まっている」と扱う＝通る。
 *                 ドライバーが未定（baseline も draft も空）なら従来どおり通らない。
 *  - buildBatchPayload_：反映の payload に、ドライバーの変更（driverChanges）と、その車の移動・レッグ
 *                 （持ち主＝その運転者）が一緒に入る。GAS は driverChanges を最後に当てるので、
 *                 保存済みのドライバーが無くても1回でまとめて保存できる（GAS 変更不要）。
 *  - vehiclesBlockingReflect_：下書きのドライバーを未定に戻した車に移動・同乗者が残っていれば、
 *                 反映できない車として返す（renderDraftBar_／doReflect_ が反映を止める）。
 *
 * 管理ボード②（board.html）と operator.html は、この operator-board.js を共有する（別実装は作らない）。
 */

const assert = require('assert');
const path = require('path');
const OB = require(path.join(__dirname, '..', 'operator-board.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }

// ════════════════════════════ canAddTask_ ════════════════════════════
section('\ncanAddTask_：下書きのドライバーでも通る／未定では通らない');

test('下書きで選んだドライバーなら ＋清掃員・＋移動タスク が通る（保存前でも）', function () {
  OB.__test.reset();
  OB.__test.setState({ driverBaseline: { '車A': '' }, draftDrivers: { '車A': 'ドライバーB' } });
  var r = OB.canAddTask_({ vehicleId: '車A', driver: '' });   // col.driver は保存済み＝空でも、下書きで決まっていれば通る
  assert.strictEqual(r.ok, true, '下書きドライバーで通る');
});

test('保存済みのドライバーがあれば従来どおり通る', function () {
  OB.__test.reset();
  OB.__test.setState({ driverBaseline: { '車A': 'ドライバーA' }, draftDrivers: {} });
  assert.strictEqual(OB.canAddTask_({ vehicleId: '車A', driver: 'ドライバーA' }).ok, true);
});

test('ドライバーが未定（baseline も draft も空）なら通らない', function () {
  OB.__test.reset();
  OB.__test.setState({ driverBaseline: { '車A': '' }, draftDrivers: {} });
  var r = OB.canAddTask_({ vehicleId: '車A', driver: '' });
  assert.strictEqual(r.ok, false, '未定では通らない');
  assert.strictEqual(r.message, '先にこの車のドライバーを決めてください');
});

test('下書きでドライバーを未定（空）に戻したら通らない', function () {
  OB.__test.reset();
  OB.__test.setState({ driverBaseline: { '車A': 'ドライバーA' }, draftDrivers: { '車A': '' } });
  assert.strictEqual(OB.canAddTask_({ vehicleId: '車A', driver: 'ドライバーA' }).ok, false, '未定に戻すと通らない');
});

// ════════════════════════════ buildBatchPayload_ ════════════════════════════
section('\n反映の payload：ドライバーの変更と、その車の移動・レッグが一緒に入る');

test('下書きのドライバーで足した移動（レッグ）が、payload で その運転者・driverChanges と一緒に乗る', function () {
  // 保存済みは未定（車A の driver=''）。下書きでドライバーB にして、新しいレッグ（同乗の清掃員）を1件足した状態。
  var real = {
    date: '2026-12-11', updatedAt: 'U1',
    vehicles: [{ vehicleId: '車A', slot: 'ALL', driver: '', passengers: [] }],
    crew: [], route: [], movements: [], legs: []
  };
  var baseline = { order: ['車A'], columns: { '車A': [] }, items: {} };
  var draft = {
    order: ['車A'],
    columns: { '車A': ['cand:c1'] },
    items: { 'cand:c1': { key: 'cand:c1', kind: 'leg', ref: '', cleaner: '清掃員X',
      fromPlace: 'A01', toPlace: 'A02', isNew: true, waiting: false } }
  };
  var driverChanges = [{ vehicleId: '車A', driver: 'ドライバーB' }];

  var payload = OB.buildBatchPayload_(draft, baseline, real, driverChanges);

  // ① ドライバーの変更が payload に乗る
  assert.ok(Array.isArray(payload.driverChanges) && payload.driverChanges.length === 1, 'driverChanges が乗る');
  assert.strictEqual(payload.driverChanges[0].vehicleId, '車A');
  assert.strictEqual(payload.driverChanges[0].driver, 'ドライバーB');

  // ② その車のレッグ（移動・同乗者）が、持ち主＝ドライバーB で乗る（運転者と矛盾しない）
  var mine = payload.legs.filter(function (l) { return l.cleaner === '清掃員X'; });
  assert.strictEqual(mine.length, 1, 'レッグが1件乗る');
  assert.strictEqual(mine[0].driver, 'ドライバーB', 'レッグの運転者＝下書きのドライバー');
  assert.strictEqual(mine[0].fromPlace, 'A01');
  assert.strictEqual(mine[0].toPlace, 'A02');
});

test('ドライバーを変えたら、その車の既存の移動も新しい運転者に付け替わる（持ち主の付け替え）', function () {
  var real = {
    date: '2026-12-11', updatedAt: 'U1',
    vehicles: [{ vehicleId: '車A', slot: 'ALL', driver: 'ドライバーA', passengers: [] }],
    crew: [], route: [],
    movements: [{ moveId: 'M1', vehicleOrDriver: 'ドライバーA', kind: '移動', propertyCode: '', status: '', anchorType: 'head', anchorRef: '', anchorSub: 1 }],
    legs: []
  };
  var baseline = { order: ['車A'], columns: { '車A': ['move:M1'] }, items: { 'move:M1': { key: 'move:M1', kind: 'move', ref: 'M1' } } };
  var draft    = { order: ['車A'], columns: { '車A': ['move:M1'] }, items: { 'move:M1': { key: 'move:M1', kind: 'move', ref: 'M1' } } };
  var driverChanges = [{ vehicleId: '車A', driver: 'ドライバーB' }];

  var payload = OB.buildBatchPayload_(draft, baseline, real, driverChanges);
  var m = payload.taskLink.movements.filter(function (x) { return x.moveId === 'M1'; });
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].vehicleOrDriver, 'ドライバーB', '既存の移動も新運転者に付け替わる');
});

// ════════════════════════════ vehiclesBlockingReflect_ ════════════════════════════
section('\n未定に戻すと反映できない（移動・同乗者が残っている車を返す）');

test('ドライバー未定のまま移動が残る車は、反映できない車として返る', function () {
  OB.__test.reset();
  OB.__test.setState({
    model: { timeline: [{ vehicleId: '車A' }], vehicleMaster: [{ vehicleId: '車A', name: '車A' }] },
    driverBaseline: { '車A': 'ドライバーA' },
    draftDrivers: { '車A': '' },                       // 下書きで未定に戻した
    carry: {},
    draft: { order: ['車A'], columns: { '車A': ['cand:c1'] }, items: { 'cand:c1': { kind: 'leg' } } }
  });
  assert.deepStrictEqual(OB.vehiclesBlockingReflect_(), ['車A'], '未定＋移動あり → 反映できない車');
});

test('ドライバー未定でも同乗の清掃員（carry）が残れば反映できない車として返る', function () {
  OB.__test.reset();
  OB.__test.setState({
    model: { timeline: [{ vehicleId: '車A' }] },
    driverBaseline: { '車A': '' }, draftDrivers: {},
    carry: { '車A': ['清掃員X'] },
    draft: { order: ['車A'], columns: { '車A': [] }, items: {} }
  });
  assert.deepStrictEqual(OB.vehiclesBlockingReflect_(), ['車A'], '未定＋同乗者あり → 反映できない車');
});

test('ドライバーが決まっていれば（下書きでも）反映できない車は無い', function () {
  OB.__test.reset();
  OB.__test.setState({
    model: { timeline: [{ vehicleId: '車A' }] },
    driverBaseline: { '車A': '' }, draftDrivers: { '車A': 'ドライバーB' },
    carry: {},
    draft: { order: ['車A'], columns: { '車A': ['cand:c1'] }, items: { 'cand:c1': { kind: 'leg' } } }
  });
  assert.deepStrictEqual(OB.vehiclesBlockingReflect_(), [], '下書きのドライバーが決まっていれば反映できる');
});

console.log('\n' + passed + ' tests passed.');
