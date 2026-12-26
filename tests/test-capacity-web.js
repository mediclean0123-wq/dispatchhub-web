'use strict';

/**
 * capacity.js（休み候補の表示）のテスト。
 * - 純関数：判定（candidate/full/short）・控えめ係数・休ませられる人数・管理者で埋める人数。
 * - API 層：fetch スタブで ?api=1・text/plain・idToken・baseDate を送る。
 * - モック：GAS 未反映でも動く（capacity は手元計算、仮名は forecast のモック A〜E）。
 * - 画面：最小フェイク DOM で mount をスモーク（注記・切替・詳細）・赤の日の管理者案内。
 * - 公開リポジトリ：ページ遷移の location 書き換えを使っていない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const C = require('./_webroot').webRequire('capacity.js');

let passed = 0;
const asyncTests = [];
function fail_(name, e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
function test(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') asyncTests.push(r.then(function () { passed++; console.log('  ✓ ' + name); }, function (e) { fail_(name, e); }));
    else { passed++; console.log('  ✓ ' + name); }
  } catch (e) { fail_(name, e); }
}
function day_(est, attendees, carShortage) { return { estTotalHours: est, attendees: attendees, carShortage: !!carShortage, count: 4, perStaff: {} }; }

console.log('\ncapacity — 定数（黒木さんの決定）');
test('cap=9・係数1.2・車4台2人・候補下限1・先の日14', function () {
  var p = C.capParams_();
  assert.strictEqual(p.cap, 9); assert.strictEqual(p.conservativeFactor, 1.2);
  assert.strictEqual(p.cars, 4); assert.strictEqual(p.seatsPerCar, 2);
  assert.strictEqual(p.candidateMinRest, 1); assert.strictEqual(p.farDayFrom, 14);
});

console.log('\ncapacity — 判定（capacityOfDay_）');
test('余力1人以上 → candidate', function () {
  var r = C.capacityOfDay_(day_(18, ['a', 'b', 'c', 'd', 'e', 'f', 'g']), 0);
  assert.strictEqual(r.needPeople, 2); assert.strictEqual(r.canRest, 5); assert.strictEqual(r.status, 'candidate');
});
test('ちょうど → full', function () {
  var r = C.capacityOfDay_(day_(36, ['a', 'b', 'c', 'd']), 0);
  assert.strictEqual(r.needPeople, 4); assert.strictEqual(r.canRest, 0); assert.strictEqual(r.status, 'full');
});
test('不足 → short（shortage）', function () {
  var r = C.capacityOfDay_(day_(36, ['a', 'b', 'c']), 0);
  assert.strictEqual(r.shortage, 1); assert.strictEqual(r.status, 'short');
});
test('先の日（offset>=14）は係数1.2', function () {
  var near = C.capacityOfDay_(day_(36, ['a', 'b', 'c', 'd']), 13);
  var far = C.capacityOfDay_(day_(36, ['a', 'b', 'c', 'd']), 14);
  assert.strictEqual(near.needPeople, 4); assert.strictEqual(near.conservativeApplied, false);
  assert.strictEqual(far.needPeople, 5); assert.strictEqual(far.conservativeApplied, true);
});
test('清掃なしは全員休める', function () {
  var r = C.capacityOfDay_(day_(0, ['a', 'b', 'c', 'd', 'e']), 0);
  assert.strictEqual(r.needPeople, 0); assert.strictEqual(r.status, 'candidate');
});
test('carShortage は short', function () {
  assert.strictEqual(C.capacityOfDay_(day_(10, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], true), 0).status, 'short');
});
test('dayCapacity_：API の capacity があればそれを優先', function () {
  var d = { estTotalHours: 18, attendees: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], capacity: { status: 'full', canRest: 0, needPeople: 7, available: 7 } };
  assert.strictEqual(C.dayCapacity_(d, 0).status, 'full');   // 手元計算なら candidate だが API を優先
});

console.log('\ncapacity — 表示文');
test('restText_/adminFillText_/statusMeta_', function () {
  assert.strictEqual(C.statusMeta_('candidate').label, '休み候補');
  assert.strictEqual(C.statusMeta_('short').label, '委託・下請けが要る');
  assert.ok(/あと2人/.test(C.restText_({ status: 'candidate', canRest: 2 })));
  assert.ok(/不足 1人/.test(C.restText_({ status: 'short', shortage: 1 })));
  assert.ok(/管理者が1人入れば回る/.test(C.adminFillText_({ status: 'short', shortage: 1 })));
  assert.strictEqual(C.adminFillText_({ status: 'candidate' }), '');
});
test('buildTableRows_：missing と candidate', function () {
  var rows = C.buildTableRows_({ '2026-12-15': day_(18, ['a', 'b', 'c', 'd', 'e', 'f', 'g']) }, ['2026-12-15', '2026-12-16'], '2026-12-15');
  assert.strictEqual(rows[0].status, 'candidate');
  assert.strictEqual(rows[0].canRest, 5);
  assert.strictEqual(rows[1].missing, true);
});

// ── API 層 ───────────────────────────────────────────────────────────
function fetchStub(response) {
  var fn = function (url, options) { fn.calls.push({ url: url, body: JSON.parse(options.body), options: options }); return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(response); } }); };
  fn.calls = []; return fn;
}
console.log('\ncapacity — API 層');
test('makeApi_：?api=1・text/plain・idToken・baseDate を送る', function () {
  var stub = fetchStub({ ok: true, byDate: [] });
  var api = C.makeApi_({ useMock: false, apiUrl: 'https://example.test/exec', getIdToken: function () { return 'TOK'; }, fetchFn: stub });
  return api.getForecast('2026-12-15', 7, '2026-12-15').then(function () {
    var c = stub.calls[0];
    assert.strictEqual(c.url, 'https://example.test/exec?api=1');
    assert.strictEqual(c.options.headers['Content-Type'], 'text/plain;charset=utf-8');
    assert.strictEqual(c.body.action, 'getForecast');
    assert.strictEqual(c.body.startDate, '2026-12-15');
    assert.strictEqual(c.body.days, 7);
    assert.strictEqual(c.body.baseDate, '2026-12-15');
    assert.strictEqual(c.body.idToken, 'TOK');
  });
});

console.log('\ncapacity — 読み込み（モック）');
test('loadAll_：モックで30日ぶん揃う', function () {
  var api = C.makeApi_({ useMock: true, mock: C.makeMock_('2026-12-15') });
  return C.loadAll_(api, '2026-12-15', { totalDays: 30, chunk: 7 }).then(function (m) {
    assert.strictEqual(Object.keys(m.dayByDate).length, 30);
    assert.strictEqual(m.failed.length, 0);
  });
});

// ── 最小フェイク DOM ──────────────────────────────────────────────────
function makeFakeDoc() {
  function makeEl(tag) {
    var el = { tagName: tag, className: '', _text: '', attrs: {}, children: [], listeners: {}, parentNode: null,
      setAttribute: function (k, v) { this.attrs[k] = String(v); },
      addEventListener: function (ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
      appendChild: function (c) { this.children.push(c); c.parentNode = this; return c; },
      removeChild: function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
      click: function () { (this.listeners.click || []).forEach(function (f) { f(); }); } };
    Object.defineProperty(el, 'textContent', { get: function () { return this._text; }, set: function (v) { this._text = String(v); } });
    Object.defineProperty(el, 'firstChild', { get: function () { return this.children[0] || null; } });
    return el;
  }
  return { createElement: makeEl };
}
function walk(n, fn) { fn(n); (n.children || []).forEach(function (c) { walk(c, fn); }); }
function allText(n) { var o = []; walk(n, function (x) { if (x._text) o.push(x._text); }); return o.join(' | '); }
function findByText(n, re) { var h = null; walk(n, function (x) { if (!h && re.test(x._text || '')) h = x; }); return h; }
function findByAttr(n, k) { var h = null; walk(n, function (x) { if (!h && x.attrs && x.attrs[k] != null) h = x; }); return h; }

console.log('\ncapacity — 画面（mount・フェイク DOM）');
test('mount：注記（管理者は数えない）・切替・詳細', function () {
  var doc = makeFakeDoc();
  var container = doc.createElement('div');
  var api = C.makeApi_({ useMock: true, mock: C.makeMock_('2026-12-15') });
  var ctrl = C.mount({ container: container, api: api, todayIso: '2026-12-15', doc: doc });
  return ctrl._loaded.then(function () {
    var txt = allText(container);
    assert.ok(/管理者は人手に数えていません/.test(txt), '管理者の注記');
    assert.ok(/現時点の予約ベース/.test(txt), '予約ベース注記');
    assert.ok(findByText(container, /カレンダー/) && findByText(container, /日ごとの一覧/), 'タブ');
    findByText(container, /日ごとの一覧/).click();
    assert.ok(/休ませられる/.test(allText(container)) && /判定/.test(allText(container)), '一覧ヘッダ');
    var cell = findByAttr(container, 'data-date');
    assert.ok(cell, 'data-date セル'); cell.click();
    assert.ok(/の人手/.test(allText(container)), '詳細');
  });
});
test('renderDetail_：赤の日は管理者で埋める案内を出す', function () {
  var doc = makeFakeDoc();
  var day = { estTotalHours: 36, attendees: ['a', 'b', 'c'], carShortage: false, count: 12, perStaff: {} };
  var box = C.renderDetail_(doc, '2026-12-15', day, '2026-12-15');
  assert.ok(/委託・下請けが要る/.test(allText(box)));
  assert.ok(/管理者が1人入れば回る/.test(allText(box)));
});

console.log('\ncapacity — 公開リポジトリの安全確認');
test('capacity.js / capacity.html がページ遷移の location 書き換えを使っていない', function () {
  var needle = 'location' + '.href';
  var js = fs.readFileSync(require('./_webroot').webPath('capacity.js'), 'utf8');
  var html = fs.readFileSync(require('./_webroot').webPath('capacity.html'), 'utf8');
  assert.ok(js.indexOf(needle) < 0, 'capacity.js に ' + needle);
  assert.ok(html.indexOf(needle) < 0, 'capacity.html に ' + needle);
});

Promise.all(asyncTests).then(function () {
  console.log('\n' + passed + ' checks passed');
  console.log('OK: test-capacity-web すべてのチェックが通りました');
});
