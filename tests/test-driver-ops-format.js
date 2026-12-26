'use strict';

/**
 * driver-ops.js の表示整形・純関数テスト。
 * - instructionLabel_：指示 ID → 日本語ラベル（実 API は Kind を直接返すのでフォールバック用）。
 * - stateLabel_ / stateKeyFromWire_ / stateWireFromKey_：内部キー ⇔ 線上の値（日本語 Status）。
 * - isLinenDelivery_：リネン搬入（kind='リネン搬入' or id='linen_in'）のときだけ true。
 * - displayStateKey_：到着は完了として見せる（段階2・中間表示を出さない）。
 * - buttonStates_：現在状態 → 2ボタン（出発・到着）の done/current/future。
 * - buildTimeline_：停車配列 → 画面用タイムライン（状態キー付与・空配列可）。
 * - mapUrl_：物件の座標/略称 → 地図 URL（無ければ空）。
 *
 * ※ DOM・ネットワークは対象外。架空ラベルのみ。
 */

const assert = require('assert');
const {
  instructionLabel_, stateLabel_, stateKeyFromWire_, stateWireFromKey_,
  isLinenDelivery_, displayStateKey_, buttonStates_, buildTimeline_, mapUrl_
} = require('./_webroot').webRequire('driver-ops.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\ninstructionLabel_');
test('既知の ID は日本語ラベル / 未知はそのまま / 空は空文字', function () {
  assert.strictEqual(instructionLabel_('linen_in'), 'リネン搬入');
  assert.strictEqual(instructionLabel_('move_prop'), '物件へ移動');
  assert.strictEqual(instructionLabel_('unknown_x'), 'unknown_x');
  assert.strictEqual(instructionLabel_(null), '');
});

console.log('\nstate マップ（キー ⇔ 線上の値）');
test('stateLabel_ はキー → 日本語（空は予定）', function () {
  assert.strictEqual(stateLabel_('plan'), '予定');
  assert.strictEqual(stateLabel_('assigned'), '指示済み');
  assert.strictEqual(stateLabel_('moving'), '移動中');
  assert.strictEqual(stateLabel_('arrived'), '到着');
  assert.strictEqual(stateLabel_('done'), '完了');
  assert.strictEqual(stateLabel_('???'), '予定');
});
test('stateKeyFromWire_ は日本語 → キー（空・未知は plan＝未指示）', function () {
  assert.strictEqual(stateKeyFromWire_('指示済み'), 'assigned');
  assert.strictEqual(stateKeyFromWire_('移動中'), 'moving');
  assert.strictEqual(stateKeyFromWire_('到着'), 'arrived');
  assert.strictEqual(stateKeyFromWire_('完了'), 'done');
  assert.strictEqual(stateKeyFromWire_(''), 'plan');
  assert.strictEqual(stateKeyFromWire_('なにか'), 'plan');
});
test('stateWireFromKey_ はキー → 日本語（4状態は往復で一致・plan は空）', function () {
  ['assigned', 'moving', 'arrived', 'done'].forEach(function (k) {
    assert.strictEqual(stateKeyFromWire_(stateWireFromKey_(k)), k);
  });
  assert.strictEqual(stateWireFromKey_('plan'), '');
});

console.log('\nisLinenDelivery_');
test('kind か id がリネン搬入のときだけ true', function () {
  assert.strictEqual(isLinenDelivery_({ kind: 'リネン搬入' }), true);
  assert.strictEqual(isLinenDelivery_({ id: 'linen_in' }), true);
  assert.strictEqual(isLinenDelivery_({ kind: '物件へ移動' }), false);
  assert.strictEqual(isLinenDelivery_({ id: 'linen_load' }), false);
  assert.strictEqual(isLinenDelivery_(null), false);
});

console.log('\ndisplayStateKey_（到着は完了として見せる）');
test('到着→完了に畳む。それ以外はそのまま', function () {
  assert.strictEqual(displayStateKey_('arrived'), 'done');
  assert.strictEqual(displayStateKey_('assigned'), 'assigned');
  assert.strictEqual(displayStateKey_('moving'), 'moving');
  assert.strictEqual(displayStateKey_('done'), 'done');
  assert.strictEqual(displayStateKey_('plan'), 'plan');
});

console.log('\nbuttonStates_（段階2：出発・到着の2ボタン）');
test('指示済み → 出発が current（到着は future）', function () {
  assert.deepStrictEqual(buttonStates_('assigned'), { move: 'current', arrive: 'future' });
});
test('移動中 → 到着が current（出発は done）', function () {
  assert.deepStrictEqual(buttonStates_('moving'), { move: 'done', arrive: 'current' });
});
test('到着（＝完了扱い）→ 両方 done・complete キーは持たない', function () {
  assert.deepStrictEqual(buttonStates_('arrived'), { move: 'done', arrive: 'done' });
  assert.ok(!('complete' in buttonStates_('arrived')), 'complete ボタンは無い');
});
test('完了 → 両方 done', function () {
  assert.deepStrictEqual(buttonStates_('done'), { move: 'done', arrive: 'done' });
});

console.log('\nbuildTimeline_');
test('状態ラベル・クラスを付けて返す / 時刻と物件を保つ', function () {
  var tl = buildTimeline_([
    { seq: 1, time: '08:30', propCode: 'A01', state: 'done' },
    { seq: 2, time: '09:30', propCode: 'A02', state: 'moving' }
  ]);
  assert.strictEqual(tl.length, 2);
  assert.strictEqual(tl[0].cls, 'done');
  assert.strictEqual(tl[0].stateLabel, '完了');
  assert.strictEqual(tl[1].cls, 'moving');
  assert.strictEqual(tl[1].stateLabel, '移動中');
});
test('空配列・未定義でも落ちない / state 未指定は plan（予定）', function () {
  assert.deepStrictEqual(buildTimeline_([]), []);
  assert.deepStrictEqual(buildTimeline_(undefined), []);
  var tl = buildTimeline_([{ seq: 1, propCode: 'B01' }]);
  assert.strictEqual(tl[0].state, 'plan');
  assert.strictEqual(tl[0].stateLabel, '予定');
});
test('label 省略時は物件コードから作る（停車の後方互換）', function () {
  var tl = buildTimeline_([{ seq: 1, propCode: 'A01', state: 'done' }]);
  assert.strictEqual(tl[0].label, '物件〔A01〕');
  assert.strictEqual(tl[0].type, 'stop');
});
test('到着 state は 完了 として見せる（段階2：中間表示なし）', function () {
  var tl = buildTimeline_([{ seq: 1, propCode: 'A01', state: 'arrived' }]);
  assert.strictEqual(tl[0].state, 'done');
  assert.strictEqual(tl[0].cls, 'done');
  assert.strictEqual(tl[0].stateLabel, '完了');
});
test('動き（label/kind/type 付き）はそのまま通す', function () {
  var tl = buildTimeline_([{ seq: null, propCode: '', kind: '駐車対応', type: 'move', label: '駐車対応', state: 'assigned' }]);
  assert.strictEqual(tl[0].label, '駐車対応');
  assert.strictEqual(tl[0].kind, '駐車対応');
  assert.strictEqual(tl[0].type, 'move');
  assert.strictEqual(tl[0].stateLabel, '指示済み');
});

console.log('\nmapUrl_');
test('座標があれば lat,lng の地図 URL', function () {
  var u = mapUrl_({ lat: 35.681, lng: 139.767 });
  assert.ok(u.indexOf('https://www.google.com/maps/search/?api=1&query=') === 0);
  assert.ok(u.indexOf('35.681') >= 0 && u.indexOf('139.767') >= 0);
});
test('座標が無ければ略称/住所で検索 URL、何も無ければ空', function () {
  assert.ok(mapUrl_({ nickname: '物件〔A02〕' }).indexOf('query=') > 0);
  assert.strictEqual(mapUrl_({}), '');
  assert.strictEqual(mapUrl_(null), '');
});

console.log('\n' + passed + ' passed');
