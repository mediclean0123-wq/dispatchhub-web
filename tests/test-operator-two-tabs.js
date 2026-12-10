'use strict';

/**
 * operator.html の「2タブ化（①清掃員 ②ドライバー・移動）」で足した分のテスト
 * （ブランチ feat/operator-two-tabs）。
 * 対象：
 *  - driverChoices_             : 運転者の選択肢（運転できる人の一覧・今の運転者に current）
 *  - isDebug_                   : ?debug=1 の判定（serverBuild の隅表示）
 *  - OperatorApi.saveVehicleDriver : 運転者の変更（仮の契約）。Mock と実 API 経路の両方
 *
 * サーバー形は仮（タブ2の報告 dispatchhub docs/reports/2026-12-10-operator-driver-change.md で確定）。
 * ここではモック／フェイク fetch で web 側の呼び出しの形だけを固定する。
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
  assert.strictEqual(out[0].name, 'ドライバーZ');
  assert.strictEqual(out[0].current, true);
  assert.deepStrictEqual(out.map(function (d) { return d.name; }), ['ドライバーZ', 'ドライバーA', 'ドライバーB']);
});
test('重複・前後空白を除く', function () {
  const out = A.driverChoices_([' ドライバーA ', 'ドライバーA', ''], '');
  assert.deepStrictEqual(out, [{ name: 'ドライバーA', current: false }]);
});
test('空・未定でも落ちない', function () {
  assert.deepStrictEqual(A.driverChoices_(null, null), []);
  assert.deepStrictEqual(A.driverChoices_([], ''), []);
});

console.log('\nisDebug_（?debug=1 の判定）');
test('debug=1 を含むとき true', function () {
  assert.strictEqual(A.isDebug_('?debug=1'), true);
  assert.strictEqual(A.isDebug_('?x=1&debug=1'), true);
  assert.strictEqual(A.isDebug_('?debug=1&y=2'), true);
});
test('それ以外は false', function () {
  assert.strictEqual(A.isDebug_('?debug=0'), false);
  assert.strictEqual(A.isDebug_('?debugx=1'), false);
  assert.strictEqual(A.isDebug_(''), false);
  assert.strictEqual(A.isDebug_(null), false);
});

console.log('\nsaveVehicleDriver（運転者の変更・Mock）');
test('Mock：該当車の driver を差し替え、ok と serverBuild を返す', function () {
  A.__test.setUseMock(true);
  return A.__test.OperatorApi.saveVehicleDriver('2026-12-10', '車A', 'ドライバーB', null).then(function (res) {
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.vehicleId, '車A');
    assert.strictEqual(res.driver, 'ドライバーB');
    assert.strictEqual(res.serverBuild, 'mock');
    assert.ok(res.updatedAt, 'updatedAt が返る');
  });
});
test('Mock：存在しない車は not_found', function () {
  A.__test.setUseMock(true);
  return A.__test.OperatorApi.saveVehicleDriver('2026-12-10', '車ZZ', 'ドライバーB', null).then(function (res) {
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.error, 'not_found');
  });
});

console.log('\nsaveVehicleDriver（実 API の経路・フェイク fetch）');
test('?api=1 に POST、body に action/vehicleId/driver/expectedUpdatedAt/idToken', function () {
  const origFetch = global.fetch;
  let captured = null;
  global.fetch = function (url, opts) {
    captured = { url: url, body: JSON.parse(opts.body) };
    return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ ok: true, updatedAt: 'U9', serverBuild: 'srv-123' }); } });
  };
  A.__test.setUseMock(false);
  A.__test.setApiUrl('https://example.test/exec');
  A.__test.setIdToken('TOKEN-ABC');
  return A.__test.OperatorApi.saveVehicleDriver('2026-12-10', '車A', 'ドライバーB', 'U8').then(function (res) {
    assert.strictEqual(captured.url, 'https://example.test/exec?api=1');
    assert.strictEqual(captured.body.action, 'saveVehicleDriver');
    assert.strictEqual(captured.body.date, '2026-12-10');
    assert.strictEqual(captured.body.vehicleId, '車A');
    assert.strictEqual(captured.body.driver, 'ドライバーB');
    assert.strictEqual(captured.body.expectedUpdatedAt, 'U8');
    assert.strictEqual(captured.body.idToken, 'TOKEN-ABC');
    assert.strictEqual(res.serverBuild, 'srv-123');
    global.fetch = origFetch;
    A.__test.setUseMock(true);
  }).catch(function (e) { global.fetch = origFetch; A.__test.setUseMock(true); throw e; });
});

console.log('\n' + passed + ' 件 OK（operator 2タブ化・運転者変更）');
