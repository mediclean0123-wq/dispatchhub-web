'use strict';

/**
 * map.js の純関数テスト（M2）。
 * - filterGeocoded_ : 座標が無い物件を除く
 * - pickAreaColor_ / pickAssigneeColor_ : 同じキーは同じ色・空は灰色
 * - markerColorFor_ : モードで色の根拠を切り替える
 * - buildLegend_ : 重複なし・名前順・ラベルと色
 * - computeBounds_ : 全ピンが収まる矩形
 * - buildPopupHtml_ : 物件名・担当・リネン、HTML エスケープ
 * - buildRouteLines_ : 確定した送り順だけを車ごとに結ぶ（未確定は線なし）
 */

const assert = require('assert');
const M = require('./_webroot').webRequire('map.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\nfilterGeocoded_');

test('緯度経度がある物件だけ残す', function () {
  var props = [
    { name: 'A', lat: 1, lng: 2 },
    { name: 'B', lat: null, lng: 3 },
    { name: 'C', lat: 4 },
    { name: 'D', lat: '5', lng: '6' } // 数値化できる文字列は OK
  ];
  var out = M.filterGeocoded_(props);
  assert.deepStrictEqual(out.map(function (p) { return p.name; }), ['A', 'D']);
});

test('配列でなければ空配列', function () {
  assert.deepStrictEqual(M.filterGeocoded_(null), []);
  assert.deepStrictEqual(M.filterGeocoded_(undefined), []);
});

console.log('\npickAreaColor_ / pickAssigneeColor_');

test('同じキーは常に同じ色', function () {
  assert.strictEqual(M.pickAreaColor_('エリア1'), M.pickAreaColor_('エリア1'));
  assert.strictEqual(M.pickAssigneeColor_('田中'), M.pickAssigneeColor_('田中'));
});

test('空キー・空白は灰色、値ありは灰色以外', function () {
  var gray = M.pickAreaColor_('');
  assert.strictEqual(M.pickAreaColor_('   '), gray);
  assert.strictEqual(M.pickAssigneeColor_(''), gray);
  assert.notStrictEqual(M.pickAreaColor_('エリア1'), gray);
});

test('色は # で始まる文字列', function () {
  assert.ok(/^#[0-9a-fA-F]{6}$/.test(M.pickAreaColor_('エリア2')));
});

console.log('\nmarkerColorFor_');

test('既定（area）はエリア色、assignee は担当者色', function () {
  var p = { area: 'エリア1', assignee: '佐藤' };
  assert.strictEqual(M.markerColorFor_(p, 'area'), M.pickAreaColor_('エリア1'));
  assert.strictEqual(M.markerColorFor_(p, 'assignee'), M.pickAssigneeColor_('佐藤'));
  assert.strictEqual(M.markerColorFor_(p), M.pickAreaColor_('エリア1')); // 既定は area
});

test('担当未定の assignee モードは灰色', function () {
  assert.strictEqual(M.markerColorFor_({ assignee: '' }, 'assignee'), M.pickAssigneeColor_(''));
});

console.log('\nbuildLegend_');

test('エリアモードで重複なし・名前順', function () {
  var props = [
    { area: 'エリア2', lat: 1, lng: 1 },
    { area: 'エリア1', lat: 2, lng: 2 },
    { area: 'エリア2', lat: 3, lng: 3 }
  ];
  var leg = M.buildLegend_(props, 'area');
  assert.deepStrictEqual(leg.map(function (e) { return e.label; }), ['エリア1', 'エリア2']);
  assert.strictEqual(leg[0].color, M.pickAreaColor_('エリア1'));
});

test('担当者モードで未定は「担当未定」ラベル', function () {
  var props = [{ assignee: '', lat: 1, lng: 1 }, { assignee: '山田', lat: 2, lng: 2 }];
  var leg = M.buildLegend_(props, 'assignee');
  var labels = leg.map(function (e) { return e.label; });
  assert.ok(labels.indexOf('担当未定') >= 0);
  assert.ok(labels.indexOf('山田') >= 0);
});

test('座標が無い物件は凡例に出さない', function () {
  var props = [{ area: 'エリア9' /* 座標なし */ }, { area: 'エリア1', lat: 1, lng: 1 }];
  var leg = M.buildLegend_(props, 'area');
  assert.deepStrictEqual(leg.map(function (e) { return e.label; }), ['エリア1']);
});

console.log('\ncomputeBounds_');

test('全ピンが収まる矩形を返す', function () {
  var props = [
    { lat: 1, lng: 5 }, { lat: 3, lng: 2 }, { lat: 2, lng: 8 }
  ];
  assert.deepStrictEqual(M.computeBounds_(props), [[1, 2], [3, 8]]);
});

test('座標が無ければ null', function () {
  assert.strictEqual(M.computeBounds_([{ name: 'x' }]), null);
  assert.strictEqual(M.computeBounds_([]), null);
});

console.log('\nbuildPopupHtml_');

test('物件名・担当・エリア・リネンを含む', function () {
  var html = M.buildPopupHtml_({ name: '物件X', assignee: '鈴木', area: 'エリア1', linen: 5 });
  assert.ok(html.indexOf('物件X') >= 0);
  assert.ok(html.indexOf('鈴木') >= 0);
  assert.ok(html.indexOf('エリア1') >= 0);
  assert.ok(html.indexOf('5 枚') >= 0);
});

test('担当未定・名称なしのフォールバック', function () {
  var html = M.buildPopupHtml_({});
  assert.ok(html.indexOf('(名称なし)') >= 0);
  assert.ok(html.indexOf('未定') >= 0);
});

test('HTML はエスケープされる', function () {
  var html = M.buildPopupHtml_({ name: '<script>alert(1)</script>', assignee: 'a&b' });
  assert.ok(html.indexOf('<script>') < 0);
  assert.ok(html.indexOf('&lt;script&gt;') >= 0);
  assert.ok(html.indexOf('a&amp;b') >= 0);
});

console.log('\nbuildRouteLines_');

test('確定した送り順だけを車ごとに order 順で結ぶ', function () {
  var props = [
    { vehicle: '車1', order: 2, lat: 2, lng: 2 },
    { vehicle: '車1', order: 1, lat: 1, lng: 1 },
    { vehicle: '車2', order: 1, lat: 9, lng: 9 },
    { vehicle: '車2', order: 2, lat: 8, lng: 8 }
  ];
  var lines = M.buildRouteLines_(props);
  assert.strictEqual(lines.length, 2);
  assert.strictEqual(lines[0].vehicle, '車1');
  assert.deepStrictEqual(lines[0].coords, [[1, 1], [2, 2]]); // order 昇順
  assert.strictEqual(lines[0].color, M.pickAreaColor_('車1')); // キー別の安定色
});

test('未確定（order なし/0 以下・vehicle なし）は線に含めない', function () {
  var props = [
    { vehicle: '車1', order: 1, lat: 1, lng: 1 },
    { vehicle: '車1', order: 0, lat: 2, lng: 2 },   // 未確定
    { vehicle: '車1', order: null, lat: 3, lng: 3 }, // 未確定
    { vehicle: '',    order: 1, lat: 4, lng: 4 }     // 車なし
  ];
  // 車1 は確定が1点だけ → 2点未満なので線にならない
  assert.deepStrictEqual(M.buildRouteLines_(props), []);
});

test('座標が無い物件は経路に含めない', function () {
  var props = [
    { vehicle: '車1', order: 1, lat: 1, lng: 1 },
    { vehicle: '車1', order: 2 /* 座標なし */ },
    { vehicle: '車1', order: 3, lat: 3, lng: 3 }
  ];
  var lines = M.buildRouteLines_(props);
  assert.strictEqual(lines.length, 1);
  assert.deepStrictEqual(lines[0].coords, [[1, 1], [3, 3]]);
});

console.log('\ngetDummyProps_');

test('ダミーは数点・座標つき・実在しない赤道付近', function () {
  var d = M.getDummyProps_();
  assert.ok(d.length >= 3 && d.length <= 8);
  d.forEach(function (p) {
    assert.ok(isFinite(p.lat) && isFinite(p.lng));
    // 実在の物件ではない（赤道付近の小さな値）ことの確認
    assert.ok(Math.abs(p.lat) < 1 && Math.abs(p.lng) < 1);
  });
});

console.log('\n' + passed + ' passed');
