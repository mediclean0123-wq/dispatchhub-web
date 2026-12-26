'use strict';

/**
 * forecast.js（先の稼働予定の画面）のテスト。
 * - 純関数：7日ずつの計画・リクエスト組み立て・判定の色・週のマージ・表/詳細/カレンダーのモデル。
 * - API 層：fetch スタブで ?api=1・text/plain・idToken 毎回・JSON 解析を確認。
 * - モック：GAS 未反映でも動く（架空の仮名 A〜E だけ）。
 * - 画面：最小のフェイク DOM で mount をスモーク（注記・切り替え・詳細）。
 * - 公開リポジトリの安全確認：forecast.js / forecast.html がページ遷移の location 書き換えを使っていない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const F = require('./_webroot').webRequire('forecast.js');

let passed = 0;
const asyncTests = [];
function fail_(name, e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
function test(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      asyncTests.push(r.then(function () { passed++; console.log('  ✓ ' + name); }, function (e) { fail_(name, e); }));
    } else { passed++; console.log('  ✓ ' + name); }
  } catch (e) { fail_(name, e); }
}

// ── 純関数 ───────────────────────────────────────────────────────────
console.log('\nforecast — 日付・週分割');
test('fcAddDays_：月またぎ', function () {
  assert.strictEqual(F.fcAddDays_('2026-12-30', 3), '2027-01-02');
  assert.strictEqual(F.fcAddDays_('2026-12-15', 0), '2026-12-15');
});
test('planWeeks_：30日は 7・7・7・7・2', function () {
  var w = F.planWeeks_('2026-12-15', 30, 7);
  assert.deepStrictEqual(w.map(function (x) { return x.days; }), [7, 7, 7, 7, 2]);
  assert.strictEqual(w[0].start, '2026-12-15');
  assert.strictEqual(w[1].start, '2026-12-22');
  assert.strictEqual(w[4].start, '2027-01-12');
});

console.log('\nforecast — リクエスト組み立て');
test('buildRequest_：action/startDate/days/idToken だけ（URL は含めない）', function () {
  var b = F.buildRequest_('2026-12-15', 7, 'TOK');
  assert.deepStrictEqual(b, { action: 'getForecast', startDate: '2026-12-15', days: 7, idToken: 'TOK' });
  assert.ok(!('url' in b) && !('location' in b));
});

console.log('\nforecast — 判定・集計の純関数');
test('statusMeta_：short/ok/loose のラベル', function () {
  assert.strictEqual(F.statusMeta_('short').cls, 'fc-short');
  assert.strictEqual(F.statusMeta_('loose').key, 'loose');
  assert.strictEqual(F.statusMeta_('ok').label, 'ちょうど良い');
});
test('latestFinish_：一番遅い人の終わる時間', function () {
  assert.strictEqual(F.latestFinish_({ perStaff: { A: { finishHours: 6.5 }, B: { finishHours: 8.2 } } }), 8.2);
  assert.strictEqual(F.latestFinish_({ perStaff: {} }), 0);
  assert.strictEqual(F.latestFinish_(null), 0);
});
test('buildDetailRows_：終わる時間の遅い順', function () {
  var rows = F.buildDetailRows_({ perStaff: { A: { jobs: 3, finishHours: 5 }, B: { jobs: 5, finishHours: 9 } } });
  assert.strictEqual(rows[0].name, 'B');
  assert.strictEqual(rows[0].finishHours, 9);
  assert.strictEqual(rows[1].name, 'A');
});
test('buildTableRows_：未取得の日は missing', function () {
  var rows = F.buildTableRows_({ '2026-12-15': { count: 6, workingCleaners: 5, status: 'ok', driversHint: 3, perStaff: { A: { finishHours: 7 } } } },
    ['2026-12-15', '2026-12-16']);
  assert.strictEqual(rows[0].count, 6);
  assert.strictEqual(rows[0].latestFinish, 7);
  assert.strictEqual(rows[1].missing, true);
});

console.log('\nforecast — カレンダーのモデル');
test('coveredMonths_：30日は当月と翌月', function () {
  var ms = F.coveredMonths_('2026-12-15', 30);
  assert.deepStrictEqual(ms, [{ year: 2026, month: 12 }, { year: 2027, month: 1 }]);
});
test('monthGrid_：各週7セル・日付が入る', function () {
  var weeks = F.monthGrid_(2026, 12);
  weeks.forEach(function (w) { assert.strictEqual(w.length, 7); });
  var flat = weeks.reduce(function (a, b) { return a.concat(b); }, []).filter(Boolean);
  assert.strictEqual(flat[0], '2026-12-01');
  assert.strictEqual(flat[flat.length - 1], '2026-12-31');
});

console.log('\nforecast — 画面の注記（計画 §4）');
test('bannerLines_：3つの必須注記を含む', function () {
  var lines = F.bannerLines_().join(' / ');
  assert.ok(/現時点の予約ベース/.test(lines));
  assert.ok(/直近2週間は精度が高い/.test(lines));
  assert.ok(/仮の割り振り/.test(lines));
  assert.ok(/ドライバー台数は目安/.test(lines));
});

console.log('\nforecast — 週のマージ');
test('mergeWeeks_：成功は日付辞書に、失敗は failed に、unauthorized は authError', function () {
  var parts = [
    { week: { start: '2026-12-15', days: 7 }, res: { ok: true, byDate: [{ date: '2026-12-15', count: 3 }] } },
    { week: { start: '2026-12-22', days: 7 }, res: { ok: false, reason: 'CleanSchedule 更新中' } },
    { week: { start: '2026-12-29', days: 7 }, res: null, error: 'HTTP 500' }
  ];
  var m = F.mergeWeeks_(parts);
  assert.ok(m.dayByDate['2026-12-15']);
  assert.strictEqual(m.failed.length, 2);
  assert.strictEqual(m.authError, false);
  var m2 = F.mergeWeeks_([{ week: { start: '2026-12-15', days: 7 }, res: { ok: false, error: 'unauthorized' } }]);
  assert.strictEqual(m2.authError, true);
});

// ── API 層（fetch スタブ）─────────────────────────────────────────────
function fetchStub(response, opts) {
  opts = opts || {};
  var fn = function (url, options) {
    fn.calls.push({ url: url, options: options, body: JSON.parse(options.body) });
    if (opts.httpError) return Promise.resolve({ ok: false, status: 500, json: function () { return Promise.resolve({}); } });
    return Promise.resolve({ ok: true, status: 200, json: function () { return Promise.resolve(response); } });
  };
  fn.calls = [];
  return fn;
}

console.log('\nforecast — API 層');
test('makeApi_：?api=1・text/plain・idToken 毎回・action=getForecast', function () {
  var stub = fetchStub({ ok: true, byDate: [] });
  var api = F.makeApi_({ useMock: false, apiUrl: 'https://example.test/exec', getIdToken: function () { return 'TOK9'; }, fetchFn: stub });
  return api.getForecast('2026-12-15', 7).then(function (res) {
    assert.strictEqual(res.ok, true);
    var c = stub.calls[0];
    assert.strictEqual(c.url, 'https://example.test/exec?api=1');
    assert.strictEqual(c.options.method, 'POST');
    assert.strictEqual(c.options.headers['Content-Type'], 'text/plain;charset=utf-8');
    assert.deepStrictEqual(c.body, { action: 'getForecast', startDate: '2026-12-15', days: 7, idToken: 'TOK9' });
  });
});
test('makeApi_：HTTP エラーは reject', function () {
  var stub = fetchStub({}, { httpError: true });
  var api = F.makeApi_({ useMock: false, apiUrl: 'https://example.test/exec', getIdToken: function () { return 'T'; }, fetchFn: stub });
  return api.getForecast('2026-12-15', 7).then(function () { throw new Error('reject されるはず'); },
    function (e) { assert.ok(/HTTP 500/.test(e.message)); });
});

console.log('\nforecast — モック（GAS 未反映でも動く）');
test('makeMock_：days 日ぶん返す／仮名だけ', function () {
  var mock = F.makeMock_('2026-12-15');
  var res = mock.getForecast('2026-12-15', 7);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.byDate.length, 7);
  var names = {};
  res.byDate.forEach(function (d) { Object.keys(d.perStaff).forEach(function (n) { names[n] = true; }); });
  Object.keys(names).forEach(function (n) { assert.ok(/^[A-E]$/.test(n), '仮名のみ: ' + n); });
});

console.log('\nforecast — 読み込み（loadForecast_）');
test('loadForecast_：モックで30日ぶん揃う・failed なし', function () {
  var api = F.makeApi_({ useMock: true, mock: F.makeMock_('2026-12-15') });
  return F.loadForecast_(api, '2026-12-15', { totalDays: 30, chunk: 7 }).then(function (m) {
    assert.strictEqual(Object.keys(m.dayByDate).length, 30);
    assert.strictEqual(m.failed.length, 0);
    assert.strictEqual(m.authError, false);
  });
});
test('loadForecast_：ある週が失敗しても他は揃い、その週だけ failed', function () {
  var good = F.makeMock_('2026-12-15');
  var api = { getForecast: function (start, days) {
    if (start === '2026-12-22') return Promise.resolve({ ok: false, reason: '更新中' });
    return Promise.resolve(good.getForecast(start, days));
  } };
  return F.loadForecast_(api, '2026-12-15', { totalDays: 30, chunk: 7 }).then(function (m) {
    assert.strictEqual(m.failed.length, 1);
    assert.strictEqual(m.failed[0].start, '2026-12-22');
    assert.ok(Object.keys(m.dayByDate).length >= 20);
  });
});

// ── 最小フェイク DOM で mount をスモーク ───────────────────────────────
function makeFakeDoc() {
  function makeEl(tag) {
    var el = {
      tagName: tag, className: '', _text: '', attrs: {}, children: [], listeners: {}, parentNode: null,
      setAttribute: function (k, v) { this.attrs[k] = String(v); },
      getAttribute: function (k) { return this.attrs[k]; },
      addEventListener: function (ev, fn) { (this.listeners[ev] = this.listeners[ev] || []).push(fn); },
      appendChild: function (c) { this.children.push(c); c.parentNode = this; return c; },
      removeChild: function (c) { var i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
      click: function () { (this.listeners.click || []).forEach(function (f) { f(); }); }
    };
    Object.defineProperty(el, 'textContent', { get: function () { return this._text; }, set: function (v) { this._text = String(v); } });
    Object.defineProperty(el, 'firstChild', { get: function () { return this.children[0] || null; } });
    return el;
  }
  return { createElement: makeEl };
}
function walk(node, fn) { fn(node); (node.children || []).forEach(function (c) { walk(c, fn); }); }
function allText(node) { var out = []; walk(node, function (n) { if (n._text) out.push(n._text); }); return out.join(' | '); }
function findByText(node, re) { var hit = null; walk(node, function (n) { if (!hit && re.test(n._text || '')) hit = n; }); return hit; }
function findByAttr(node, key) { var hit = null; walk(node, function (n) { if (!hit && n.attrs && n.attrs[key] != null) hit = n; }); return hit; }

console.log('\nforecast — 画面（mount・フェイク DOM）');
test('mount：注記3つ・切り替え・カレンダー→一覧→詳細', function () {
  var doc = makeFakeDoc();
  var container = doc.createElement('div');
  var api = F.makeApi_({ useMock: true, mock: F.makeMock_('2026-12-15') });
  var ctrl = F.mount({ container: container, api: api, todayIso: '2026-12-15', doc: doc });
  return ctrl._loaded.then(function () {
    var txt = allText(container);
    assert.ok(/現時点の予約ベース/.test(txt), '注記1');
    assert.ok(/仮の割り振り/.test(txt), '注記2');
    assert.ok(/ドライバー台数は目安/.test(txt), '注記3');
    assert.ok(findByText(container, /カレンダー/), 'カレンダータブ');
    assert.ok(findByText(container, /日ごとの一覧/), '一覧タブ');
    // 一覧タブへ切り替え
    findByText(container, /日ごとの一覧/).click();
    assert.ok(/日付/.test(allText(container)) && /判定/.test(allText(container)), '表ヘッダ');
    // 日付のセルをタップ → 詳細
    var cell = findByAttr(container, 'data-date');
    assert.ok(cell, 'data-date セルがある');
    cell.click();
    assert.ok(/の見込み/.test(allText(container)), '詳細が出る');
  });
});
test('mount：unauthorized は権限メッセージ', function () {
  var doc = makeFakeDoc();
  var container = doc.createElement('div');
  var api = { getForecast: function () { return Promise.resolve({ ok: false, error: 'unauthorized' }); } };
  var ctrl = F.mount({ container: container, api: api, todayIso: '2026-12-15', doc: doc });
  return ctrl._loaded.then(function () {
    assert.ok(/管理者・オペレーターのみ/.test(allText(container)));
  });
});

// ── 公開リポジトリの安全確認 ───────────────────────────────────────────
console.log('\nforecast — 公開リポジトリの安全確認');
test('forecast.js / forecast.html がページ遷移の location 書き換えを使っていない', function () {
  var needle = 'location' + '.href';   // リテラルを置かない（diff 検査の誤検知を避ける）
  var js = fs.readFileSync(require('./_webroot').webPath('forecast.js'), 'utf8');
  var html = fs.readFileSync(require('./_webroot').webPath('forecast.html'), 'utf8');
  assert.ok(js.indexOf(needle) < 0, 'forecast.js に ' + needle);
  assert.ok(html.indexOf(needle) < 0, 'forecast.html に ' + needle);
});

Promise.all(asyncTests).then(function () {
  console.log('\n' + passed + ' checks passed');
  console.log('OK: test-forecast-web すべてのチェックが通りました');
});
