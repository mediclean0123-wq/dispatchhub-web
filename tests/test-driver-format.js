'use strict';

/**
 * driver.js の表示整形・日付の純関数テスト。
 * - firstLinenCutoffCount_：最初のリネン区切りまでの停車件数（区切り含む）。無ければ全件。
 * - buildSlotView_：運転者スロットは route から送り順・リネン件数を組む。同乗者は route=[]。
 * - buildDayView_：割り当て無しの判定。
 * - addDays_：日付の前後移動。
 */

const assert = require('assert');
const {
  slotLabelOf_, firstLinenCutoffCount_, buildSlotView_, buildDayView_, ymd_, addDays_, cleanLiffUrl_
} = require('./_webroot').webRequire('driver.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

function stop(seq, prop, cutoff, cleaner) {
  return { stopSeq: seq, propertyName: prop, isLinenCutoff: !!cutoff, cleaner: cleaner || '' };
}

console.log('\nslotLabelOf_');
test('AM→午前 / PM→午後 / その他はそのまま', function () {
  assert.strictEqual(slotLabelOf_('AM'), '午前');
  assert.strictEqual(slotLabelOf_('PM'), '午後');
  assert.strictEqual(slotLabelOf_('EVE'), 'EVE');
});

console.log('\nfirstLinenCutoffCount_');
test('最初の区切りまでの件数（区切り含む）', function () {
  var stops = [stop(1, 'A'), stop(2, 'B', true), stop(3, 'C')];
  assert.strictEqual(firstLinenCutoffCount_(stops), 2);
});
test('区切りが無ければ全件', function () {
  assert.strictEqual(firstLinenCutoffCount_([stop(1, 'A'), stop(2, 'B')]), 2);
});
test('空なら0', function () {
  assert.strictEqual(firstLinenCutoffCount_([]), 0);
});
test('最初の停車が区切りなら1', function () {
  assert.strictEqual(firstLinenCutoffCount_([stop(1, 'A', true), stop(2, 'B', true)]), 1);
});

console.log('\nbuildSlotView_');
test('運転者スロットは送り順とリネン件数を組む', function () {
  var sv = buildSlotView_({
    slot: 'AM', vehicleName: '白タント', isDriver: true, driver: '黒木',
    passengers: ['野口', 'プサル'], areaCode: '葛飾区',
    route: [stop(1, '○○マンション', false, '野口'), stop(2, '△△ハイツ', true, 'プサル'), stop(3, '□□コート')]
  });
  assert.strictEqual(sv.slotLabel, '午前');
  assert.strictEqual(sv.isDriver, true);
  assert.strictEqual(sv.vehicleName, '白タント');
  assert.deepStrictEqual(sv.passengers, ['野口', 'プサル']);
  assert.strictEqual(sv.areaCode, '葛飾区');
  assert.deepStrictEqual(sv.stops.map(function (s) { return s.propertyName; }),
    ['○○マンション', '△△ハイツ', '□□コート']);
  assert.strictEqual(sv.stops[1].isLinenCutoff, true);
  assert.strictEqual(sv.stops[0].cleaner, '野口');
  assert.strictEqual(sv.linenCount, 2);
});

test('同乗者スロット（isDriver=false・route無し）は stops 空・linen0', function () {
  var sv = buildSlotView_({ slot: 'PM', vehicleName: '黒エクストレイル', isDriver: false, driver: '黒木' });
  assert.strictEqual(sv.isDriver, false);
  assert.deepStrictEqual(sv.stops, []);
  assert.strictEqual(sv.linenCount, 0);
  assert.strictEqual(sv.driverName, '黒木');
});

console.log('\nbuildDayView_');
test('slots があれば hasAssignment=true・各 slot を整形', function () {
  var view = buildDayView_({ ok: true, date: '2026-12-05', staffName: '黒木',
    slots: [{ slot: 'AM', vehicleName: 'V', isDriver: true, route: [stop(1, 'A', true)] }] });
  assert.strictEqual(view.hasAssignment, true);
  assert.strictEqual(view.date, '2026-12-05');
  assert.strictEqual(view.slots.length, 1);
  assert.strictEqual(view.slots[0].linenCount, 1);
});
test('slots 無し・ok=false は hasAssignment=false', function () {
  assert.strictEqual(buildDayView_({ ok: true, date: '2026-12-05', slots: [] }).hasAssignment, false);
  assert.strictEqual(buildDayView_({ ok: false }).hasAssignment, false);
});

console.log('\naddDays_ / ymd_');
test('前後の日付', function () {
  assert.strictEqual(addDays_('2026-12-05', 1), '2026-12-06');
  assert.strictEqual(addDays_('2026-12-05', -1), '2026-12-04');
  assert.strictEqual(addDays_('2026-12-31', 1), '2027-01-01');
});
test('ymd_ は0埋め', function () {
  assert.strictEqual(ymd_(new Date(2026, 0, 3)), '2026-01-03');
});

console.log('\ncleanLiffUrl_（LIFF ログイン後に URL のトークンを消す）');
test('query・hash を落として pathname だけにする（access_token / id_token を残さない）', function () {
  var url = cleanLiffUrl_({
    pathname: '/driver.html',
    search: '?access_token=AAA&id_token=BBB&liff.state=%2F',
    hash: '#access_token=CCC&id_token=DDD'
  });
  assert.strictEqual(url, '/driver.html');
  assert.ok(url.indexOf('access_token') < 0, 'access_token が残らない');
  assert.ok(url.indexOf('id_token') < 0, 'id_token が残らない');
  assert.ok(url.indexOf('liff.state') < 0, 'liff.state が残らない');
  assert.ok(url.indexOf('#') < 0 && url.indexOf('?') < 0, 'query/hash の記号も残らない');
});
test('pathname が無いときは "/"', function () {
  assert.strictEqual(cleanLiffUrl_({ search: '?access_token=x' }), '/');
  assert.strictEqual(cleanLiffUrl_({ pathname: '' }), '/');
  assert.strictEqual(cleanLiffUrl_(null), '/');
});

console.log('\n' + passed + ' passed');
