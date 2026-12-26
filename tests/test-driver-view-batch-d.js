'use strict';

/**
 * バッチD 追加項目（実機スクショ対応）の純関数テスト。
 * - 追加2: slotLabelOf_（ALL→終日）・slotHeadText_（「車名（時間帯）」）
 * - 追加3: ROUTE_TITLE／ROUTE_EMPTY（送り順→移動タスクに用語統一）
 * - 追加1: isDiagDebug_（?debug=1 のときだけ診断表示）
 * - 追加5: エリア外の物件でも印を足さず表示を崩さない（driver.js / driver-ops.js）
 * 社内情報は入れない（清掃員1／物件A／車1）。
 */

const assert = require('assert');
const {
  slotLabelOf_, slotHeadText_, ROUTE_TITLE, ROUTE_EMPTY, isDiagDebug_, buildSlotView_
} = require('./_webroot').webRequire('driver.js');
const { buildTimeline_, normalizeBoard_ } = require('./_webroot').webRequire('driver-ops.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

console.log('\n追加2 slotLabelOf_ / slotHeadText_（車名と時間帯が一目で分かる）');

test('ALL は「終日」。AM/PM は従来どおり', function () {
  assert.strictEqual(slotLabelOf_('ALL'), '終日');
  assert.strictEqual(slotLabelOf_('AM'), '午前');
  assert.strictEqual(slotLabelOf_('PM'), '午後');
});

test('見出しは「車名（時間帯）」', function () {
  assert.strictEqual(slotHeadText_({ vehicleName: '車1', slotLabel: '終日' }), '車1（終日）');
  assert.strictEqual(slotHeadText_({ vehicleName: '車1', slotLabel: '午前' }), '車1（午前）');
});

test('車名か時間帯が欠けても崩れない', function () {
  assert.strictEqual(slotHeadText_({ vehicleName: '', slotLabel: '終日' }), '終日');
  assert.strictEqual(slotHeadText_({ vehicleName: '車1', slotLabel: '' }), '車1');
  assert.strictEqual(slotHeadText_({}), '');
  assert.strictEqual(slotHeadText_(null), '');
});

test('buildSlotView_ 経由で ALL スロットの見出しが「車1（終日）」になる', function () {
  var sv = buildSlotView_({ slot: 'ALL', vehicleName: '車1', isDriver: true, route: [] });
  assert.strictEqual(sv.slotLabel, '終日');
  assert.strictEqual(slotHeadText_(sv), '車1（終日）');
});

console.log('\n追加3 用語統一（送り順 → 移動タスク）');

test('見出し・空文言がオペレーターと同じ「移動タスク」語（送り順/停車を使わない）', function () {
  assert.strictEqual(ROUTE_TITLE, '移動タスク');
  assert.strictEqual(ROUTE_EMPTY, 'まだ移動タスクはありません');
  assert.ok(ROUTE_TITLE.indexOf('送り順') < 0 && ROUTE_TITLE.indexOf('停車') < 0);
  assert.ok(ROUTE_EMPTY.indexOf('送り順') < 0);
});

console.log('\n追加1 isDiagDebug_（?debug=1 のときだけ診断表示）');

test('debug=1 のときだけ true', function () {
  assert.strictEqual(isDiagDebug_('?debug=1', ''), true);
  assert.strictEqual(isDiagDebug_('?foo=1&debug=1', ''), true);
  assert.strictEqual(isDiagDebug_('', '#debug=1'), true);
});

test('通常（debug 無し・別キー）は false', function () {
  assert.strictEqual(isDiagDebug_('', ''), false);
  assert.strictEqual(isDiagDebug_('?debug=0', ''), false);
  assert.strictEqual(isDiagDebug_('?debugx=1', ''), false);
  assert.strictEqual(isDiagDebug_('?notdebug=1', ''), false);
  assert.strictEqual(isDiagDebug_(null, null), false);
});

console.log('\n追加5 エリア外でも印を足さず表示を崩さない');

test('driver.js：エリア外ヒントの付いた停車でも印を足さず propertyName を保つ', function () {
  var sv = buildSlotView_({ slot: 'ALL', vehicleName: '車1', isDriver: true,
    route: [{ stopSeq: 1, propertyName: '物件A', cleaner: '清掃員1', outOfArea: true, transit: '電車' }] });
  assert.strictEqual(sv.stops.length, 1);
  assert.strictEqual(sv.stops[0].propertyName, '物件A');
  assert.ok(!('transit' in sv.stops[0]), 'ドライバー画面は電車などの印を持ち込まない');
  assert.ok(JSON.stringify(sv.stops[0]).indexOf('電車') < 0, '印（電車）を足さない');
});

test('driver-ops.js：エリア外ヒントの付いた動きでもタイムラインに印を足さない', function () {
  var board = { ok: true, date: '2026-12-10', driver: '清掃員1', cars: [{
    stops: [], movements: [{ taskKey: 'move:MV-1', kind: '物件へ移動', instruction: '物件〔物件A〕へ移動',
      propertyCode: '物件A', status: '指示済み', updatedAt: 'm1', outOfArea: true, transit: '電車',
      taskType: '移動', preface: '', cardText: '「物件A」へ移動' }] }] };
  var tl = buildTimeline_(normalizeBoard_(board).timeline);
  assert.strictEqual(tl.length, 1);
  assert.ok(tl[0].label.indexOf('電車') < 0 && tl[0].label.indexOf('🚃') < 0, '印を足さない');
});

console.log('\n' + passed + ' passed');
