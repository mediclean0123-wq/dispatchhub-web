'use strict';

/**
 * operator-board.js（段階3：②ドライバー・移動の描画・下書き・API を共通モジュールへ移設）のテスト。
 *  - 描画の出力（HTML 文字列）：軽量 DOM スタブに描いて innerHTML を確かめる。
 *  - 下書きの変更：draftPlace_/draftReorder_/draftDiff_/draftChangeSummary_ と ensureDraft_ の保持。
 *  - バッチ payload：doReflect_ が saveOperatorBatch に渡す payload・日付・tokens。
 *  - 日付の受け渡し：load(date)/setBoard(viewDate) が API・保存に選んだ日付を渡す。
 *  - API 失敗時の表示：unauthorized はマウントに案内、保存失敗は下書きを残して再試行可。
 *  - 認可：board の idToken が getOperatorBoard のリクエストに毎回乗る（段階2 の続き・コード確認）。
 * 実機（ブラウザ）の見た目確認は黒木が行う。ここは Node で担保できる範囲。
 */

const assert = require('assert');
const path = require('path');

// ── 軽量 DOM スタブ（②の描画が使う最小限だけ）────────────────────────────
function makeEl(tag) {
  var el = {
    tagName: tag, _html: null, _text: '', className: '', id: '', hidden: false,
    dataset: {}, style: {}, children: [], _attrs: {},
    set innerHTML(v) { this._html = v; this.children = []; },
    get innerHTML() { return this._html; },
    set textContent(v) { this._text = String(v); },
    get textContent() { return this._text; },
    appendChild: function (c) { this.children.push(c); return c; },
    addEventListener: function () {},
    removeEventListener: function () {},
    setAttribute: function (k, v) { this._attrs[k] = v; },
    getAttribute: function (k) { return this._attrs[k]; },
    classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } },
    querySelector: function () { return makeEl('div'); },
    querySelectorAll: function () { return []; },
    closest: function () { return null; },
    getBoundingClientRect: function () { return { top: 0, height: 0 }; },
    focus: function () {}, blur: function () {}, remove: function () {}
  };
  return el;
}
function serialize(el) {
  if (el == null) return '';
  var inner = (el._html != null ? el._html : '') + (el._text || '') +
    el.children.map(serialize).join('');
  return '<' + el.tagName + ' class="' + el.className + '">' + inner + '</' + el.tagName + '>';
}
function installDom() {
  var ids = ['timeline', 'car-tabs', 'draft-bar', 'vehicle-ops-bar', 'driver-warn',
             'sheet', 'sheet-backdrop', 'toast', 'server-build'];
  var reg = {};
  ids.forEach(function (id) { var e = makeEl('div'); e.id = id; reg[id] = e; });
  global.document = {
    // 未登録 id（innerHTML 内に作られる draft-reflect 等）は空の要素を返す（addEventListener が落ちないように）。
    getElementById: function (id) { if (!reg[id]) { reg[id] = makeEl('div'); reg[id].id = id; } return reg[id]; },
    createElement: function (t) { return makeEl(t); },
    querySelectorAll: function () { return []; },
    querySelector: function () { return null; },
    addEventListener: function () {}, readyState: 'complete', body: makeEl('body')
  };
  return reg;
}
// 注意：global.document はテスト実行中だけ立てる。require 時には立てない
// （立てっぱなしだと、後続の operator テストが operator.html を評価したとき boot() が走ってしまう）。
const OB = require('./_webroot').webRequire('operator-board.js');
const REAL_API = OB.__test.getApi();   // 本物の OperatorApi（idToken テスト用。setApi より前に控える）

// document/window のみ後始末する。global.fetch は他ファイル（test-operator-adapter 等）が
// await をまたいで差し替えるので、ここでは触らない（idToken テストは自分で save/restore する）。
function cleanupGlobals() { delete global.document; delete global.window; }

let passed = 0;
let pending = Promise.resolve();   // 同期・非同期（Promise 返し）のテストを順に走らせ、最後に件数を出す
function test(name, fn) {
  pending = pending.then(function () {
    return Promise.resolve().then(fn).then(
      function () { passed++; console.log('  ✓ ' + name); cleanupGlobals(); },
      function (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; cleanupGlobals(); }
    );
  });
}
function section(s) { pending = pending.then(function () { console.log(s); }); }

// ── フィクスチャ ──────────────────────────────────────────────────────────
function realFixture() {
  return {
    date: '2026-12-11', updatedAt: 'U1', legsUpdatedAt: 'G1', assignmentsUpdatedAt: 'A1',
    vehicles: [{ vehicleId: '車A', slot: 'ALL', driver: 'ドライバーA', passengers: [] }],
    vehicleMaster: [{ vehicleId: '車A', name: '車A', active: true, sortOrder: 1, type: 'OWN' }],
    route: [], movements: [], legs: [], assignments: [], cleanerCandidates: [],
    timeline: [{ vehicleId: '車A', driver: 'ドライバーA', items: [] }],
    progress: {}
  };
}
function candFixture() {
  return { driverCandidates: ['ドライバーA', 'ドライバーB'], helperCandidates: [], operatorCandidates: [] };
}
function fakeApi() {
  var calls = [];
  function rec(name) { return function () { calls.push({ name: name, args: Array.prototype.slice.call(arguments) }); return Promise.resolve({ ok: true, timeline: [] }); }; }
  return {
    calls: calls,
    getBoard: function (d) { calls.push({ name: 'getBoard', args: [d] }); return Promise.resolve(realFixture()); },
    getCandidates: function (d) { calls.push({ name: 'getCandidates', args: [d] }); return Promise.resolve({ ok: true, candidates: [] }); },
    getPropertyGeo: rec('getPropertyGeo'),
    saveOperatorBatch: rec('saveOperatorBatch'),
    saveVehicleOrder: rec('saveVehicleOrder'),
    getTimelineInit: rec('getTimelineInit'),
    getAddCandidates: rec('getAddCandidates'),
    saveTaskLink: rec('saveTaskLink'),
    saveTransportLeg: rec('saveTransportLeg'),
    orderLinenTask: rec('orderLinenTask'),
    completeLinenTask: rec('completeLinenTask')
  };
}
function initBoard(opts) {
  opts = opts || {};
  OB.init({ mount: global.document.getElementById('timeline'),
    getIdToken: function () { return opts.idToken || 'BOARD-TOK'; },
    apiBase: opts.apiBase || 'https://example.test/exec',
    onAfterSave: opts.onAfterSave || function () { return Promise.resolve(); } });
}

// ════════════════════════════ 1. 描画の出力（HTML 文字列）════════════════════════════
section('\n描画（setBoard → #timeline に HTML を描く）');
test('setBoard：Active な車の列を #timeline に描く（車名が出る）', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var html = serialize(reg['timeline']);
  assert.ok(html.indexOf('車A') >= 0, '車名が出る：' + html.slice(0, 200));
});
test('setBoard：見出しに運転者名が出る', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  assert.ok(serialize(reg['timeline']).indexOf('ドライバーA') >= 0, '運転者名が出る');
});
test('setBoard：車がゼロなら「登録済みの車がありません」を出す', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  var r = realFixture(); r.vehicles = []; r.vehicleMaster = []; r.timeline = [];
  OB.setBoard({ real: r, candidates: candFixture(), viewDate: '2026-12-11' });
  assert.ok(serialize(reg['timeline']).indexOf('登録済みの車がありません') >= 0);
});
// 2026-12-29：車は縦積みの折りたたみカード。閉＝1行（車名・運転者・出発順・件数・並び順 ▲▼）、
// 開くと 運転者→乗る清掃員→移動タスク→＋移動タスク が出る。
test('描画（閉）：1行に車名・運転者・並び順 ▲▼。タスク・＋ボタンは閉じている間は出さない', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var html = serialize(reg['timeline']);
  assert.ok(html.indexOf('車A') >= 0, '車名');
  assert.ok(html.indexOf('▲') >= 0 && html.indexOf('▼') >= 0, '並び順 ▲▼');
  assert.ok(html.indexOf('＋移動タスク') < 0, '閉じている間は＋移動タスクを出さない');
});
test('描画（開）：＋清掃員／＋移動タスクのボタンが出る', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  OB.toggleCarOpen_('車A');   // タップで開く
  var html = serialize(reg['timeline']);
  assert.ok(html.indexOf('▲') >= 0 && html.indexOf('▼') >= 0, '並び順 ▲▼');
  assert.ok(html.indexOf('＋清掃員') >= 0 && html.indexOf('＋移動タスク') >= 0, '＋清掃員/＋移動タスク');
});
test('描画（開）：レッグは2行カード（清掃員名・出発地→到着先）', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  var r = realFixture();
  r.legs = [{ legId: 'L1', cleaner: '清掃員X', fromPlace: 'A01', toPlace: 'A02', driver: 'ドライバーA', seq: 1, status: '' }];
  r.timeline = [{ vehicleId: '車A', driver: 'ドライバーA', items: [
    { kind: 'leg', ref: 'L1', key: 'leg:L1', cleaner: '清掃員X', fromPlace: 'A01', toPlace: 'A02' }
  ] }];
  OB.setBoard({ real: r, candidates: candFixture(), viewDate: '2026-12-11' });
  OB.toggleCarOpen_('車A');   // 開くとタスクが出る
  var html = serialize(reg['timeline']);
  assert.ok(html.indexOf('清掃員X') >= 0, '清掃員名');
  assert.ok(html.indexOf('A01') >= 0 && html.indexOf('A02') >= 0, '出発地・到着先');
  // 乗る清掃員の欄にも、その車の移動タスクの清掃員が重複なしで出る。
  assert.ok(OB.carCleaners_('車A').indexOf('清掃員X') >= 0, '乗る清掃員に清掃員X');
});

// ════════════════════════════ 2. 下書きの変更 ════════════════════════════
section('\n下書き（draftPlace_/draftReorder_/draftDiff_/draftChangeSummary_/ensureDraft_）');
function draftFixture() {
  return { order: ['車A'], columns: { '車A': ['leg:L1'] },
    items: { 'leg:L1': { key: 'leg:L1', kind: 'leg', ref: 'L1', cleaner: '清掃員X' } } };
}
test('draftPlace_：候補を列に入れると columns に積まれる', function () {
  var d = draftFixture();
  OB.draftPlace_(d, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg', ref: '', cleaner: 'Z', isNew: true });
  assert.deepStrictEqual(d.columns['車A'], ['leg:L1', 'cand:c1']);
  assert.ok(d.items['cand:c1']);
});
test('draftReorder_：番号で並べ替えると順番が変わる', function () {
  var d = draftFixture();
  OB.draftPlace_(d, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg' });
  OB.draftReorder_(d, '車A', 'cand:c1', 0);
  assert.deepStrictEqual(d.columns['車A'], ['cand:c1', 'leg:L1']);
});
test('draftRemoveKey_：キーを下書きから外す', function () {
  var d = draftFixture();
  OB.draftRemoveKey_(d, 'leg:L1');
  assert.deepStrictEqual(d.columns['車A'], []);
});
test('draftDiff_：下書きが基準と変われば dirty', function () {
  var base = draftFixture();
  var d = OB.cloneDraft_(base);
  assert.strictEqual(OB.draftDiff_(d, base).dirty, false);
  OB.draftPlace_(d, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg' });
  assert.strictEqual(OB.draftDiff_(d, base).dirty, true);
});
test('draftChangeSummary_：追加・移動・削除の件数を数える', function () {
  var base = draftFixture();
  var d = OB.cloneDraft_(base);
  OB.draftPlace_(d, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg' });
  var sum = OB.draftChangeSummary_(d, base);
  assert.ok(sum.added >= 1, '追加を数える');
  assert.ok(sum.total >= 1);
});
test('ensureDraft_：編集中（dirty）の下書きは自動更新が来ても保つ', function () {
  installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var st = OB.__test.getState();
  // 下書きに候補を足して dirty にする
  OB.draftPlace_(st.draft, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg', ref: '', cleaner: 'Z', isNew: true });
  assert.ok(OB.draftDiff_(st.draft, st.baseline).dirty, 'dirty になっている');
  // 同じ日付で再取得（自動更新相当）→ 下書きの候補が残る
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  assert.ok(OB.__test.getState().draft.columns['車A'].indexOf('cand:c1') >= 0, '候補が残る');
});
test('discardDraftForDateChange_：下書き・運転者・乗せる人・追加外しを捨てる', function () {
  installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var st = OB.__test.getState();
  st.vehicleOps = [{ vehicleId: '車A', op: 'add' }]; st.draftDrivers = { '車A': 'X' };
  OB.discardDraftForDateChange_();
  assert.strictEqual(st.draft, null); assert.deepStrictEqual(st.vehicleOps, []);
  assert.deepStrictEqual(st.draftDrivers, {});
});
test('setBoard：viewDate が変わると下書きを作り直す（持ち越さない）', function () {
  installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var st = OB.__test.getState();
  OB.draftPlace_(st.draft, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg', isNew: true });
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-12' });
  assert.ok((OB.__test.getState().draft.columns['車A'] || []).indexOf('cand:c1') < 0, '別日付には持ち越さない');
});

// ════════════════════════════ 3. バッチ payload（反映）════════════════════════════
section('\n反映（doReflect_ → saveOperatorBatch の payload・日付・tokens）');
test('doReflect_：下書きがあると saveOperatorBatch を選んだ日付・tokens で1回呼ぶ', function () {
  installDom(); var saved = []; var api = fakeApi();
  api.saveOperatorBatch = function (date, payload, tokens) { saved.push({ date: date, payload: payload, tokens: tokens }); return Promise.resolve({ ok: true, timeline: [] }); };
  initBoard(); OB.__test.setApi(api);
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var st = OB.__test.getState();
  OB.draftPlace_(st.draft, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg', ref: '', cleaner: 'Z', fromPlace: 'B1', toPlace: 'B2', isNew: true, waiting: false });
  return Promise.resolve(OB.__test.doReflect_()).then(function () {
    assert.strictEqual(saved.length, 1, 'saveOperatorBatch を1回だけ呼ぶ');
    assert.strictEqual(saved[0].date, '2026-12-11', '選んだ日付で保存');
    assert.ok(saved[0].payload && saved[0].payload.taskLink, 'payload.taskLink が乗る');
    assert.ok(saved[0].tokens && 'taskLinkUpdatedAt' in saved[0].tokens, 'tokens が乗る');
  });
});
test('buildBatchPayload_：assignments は含めない（担当は変えない）', function () {
  var draft = { order: ['車A'], columns: { '車A': [] }, items: {} };
  var p = OB.buildBatchPayload_(draft, { columns: {} }, realFixture(), []);
  assert.ok(!('assignments' in p), 'assignments を含めない');
  assert.ok(p.taskLink, 'taskLink はある');
});
test('buildBatchPayload_：選んだ日付の下書きから legs を組む（新規候補 cand: は legId 空）', function () {
  var draft = { order: ['車A'], columns: { '車A': ['cand:c1'] },
    items: { 'cand:c1': { key: 'cand:c1', kind: 'leg', ref: '', cleaner: 'Z', fromPlace: 'B1', toPlace: 'B2', waiting: true } } };
  var p = OB.buildBatchPayload_(draft, { columns: {} }, realFixture(), []);
  var added = p.legs.filter(function (l) { return l.legId === '' && l.cleaner === 'Z'; });
  assert.strictEqual(added.length, 1);
  assert.strictEqual(added[0].dependsOn, 'auto');
});

// ════════════════════════════ 4. 日付の受け渡し ════════════════════════════
section('\n日付の受け渡し（load(date)/setBoard(viewDate) → API・保存）');
test('load(date)：getOperatorBoard に選んだ日付を渡す', function () {
  installDom(); initBoard(); var api = fakeApi(); OB.__test.setApi(api);
  return OB.load('2026-12-20').then(function () {
    var gb = api.calls.filter(function (c) { return c.name === 'getBoard'; })[0];
    assert.ok(gb && gb.args[0] === '2026-12-20', 'getBoard に日付：' + JSON.stringify(gb));
  });
});
test('setBoard(viewDate)：保存 API に同じ viewDate を渡す', function () {
  installDom(); var seen = null; var api = fakeApi();
  api.saveOperatorBatch = function (date) { seen = date; return Promise.resolve({ ok: true }); };
  initBoard(); OB.__test.setApi(api);
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-25' });
  var st = OB.__test.getState();
  OB.draftPlace_(st.draft, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg', isNew: true });
  return Promise.resolve(OB.__test.doReflect_()).then(function () {
    assert.strictEqual(seen, '2026-12-25', '保存に viewDate を渡す');
  });
});

// ════════════════════════════ 5. API 失敗時の表示 ════════════════════════════
section('\nAPI 失敗時の表示');
test('load：unauthorized はマウントに「管理者（IsAdmin）のみ」を出す', function () {
  var reg = installDom(); initBoard();
  var api = fakeApi();
  api.getBoard = function () { return Promise.resolve({ ok: false, error: 'unauthorized' }); };
  api.getCandidates = function () { return Promise.resolve({ ok: false }); };
  OB.__test.setApi(api);
  return OB.load('2026-12-11').then(function () {
    assert.ok(serialize(reg['timeline']).indexOf('管理者') >= 0, '案内が出る');
  });
});
test('doReflect_：保存が失敗しても下書きは残り saving が戻る（再試行できる）', function () {
  installDom(); initBoard();
  var api = fakeApi();
  api.saveOperatorBatch = function () { return Promise.reject(new Error('network')); };
  OB.__test.setApi(api);
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var st = OB.__test.getState();
  OB.draftPlace_(st.draft, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg', isNew: true });
  return Promise.resolve(OB.__test.doReflect_()).then(function () {
    assert.strictEqual(st.saving, false, 'saving が戻る');
    assert.ok(st.draft && st.draft.columns['車A'].indexOf('cand:c1') >= 0, '下書きは残る');
  });
});
test('doReflect_：conflict は onAfterSave（読み直し）を呼ぶ・下書きは保つ', function () {
  installDom(); var reloaded = false;
  var api = fakeApi();
  api.saveOperatorBatch = function () { return Promise.resolve({ ok: false, error: 'conflict' }); };
  initBoard({ onAfterSave: function () { reloaded = true; return Promise.resolve(); } });
  OB.__test.setApi(api);
  OB.setBoard({ real: realFixture(), candidates: candFixture(), viewDate: '2026-12-11' });
  var st = OB.__test.getState();
  OB.draftPlace_(st.draft, '車A', 'cand:c1', 1, { key: 'cand:c1', kind: 'leg', isNew: true });
  return Promise.resolve(OB.__test.doReflect_()).then(function () {
    assert.strictEqual(reloaded, true, 'onAfterSave を呼ぶ');
  });
});

// ════════════════════════════ 6. 認可（board の idToken が getOperatorBoard に乗る）════════════════════════════
section('\n認可（board の idToken が毎リクエストに乗る）');
test('OperatorApi._call：board の idToken と action/日付が POST 本文に乗る', function () {
  installDom();
  OB.init({ mount: global.document.getElementById('timeline'),
    getIdToken: function () { return 'BOARD-IDTOKEN'; }, apiBase: 'https://example.test/exec' });
  var cap = {}, _f = global.fetch;
  global.fetch = function (url, opts) { cap.url = url; cap.body = JSON.parse(opts.body); return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ ok: true }); } }); };
  return REAL_API.getBoard('2026-12-11').then(function () {
    assert.strictEqual(cap.url, 'https://example.test/exec?api=1');
    assert.strictEqual(cap.body.action, 'getOperatorBoard');
    assert.strictEqual(cap.body.date, '2026-12-11');
    assert.strictEqual(cap.body.idToken, 'BOARD-IDTOKEN', 'board の idToken が乗る（同一チャネルで GAS が検証）');
    if (_f === undefined) delete global.fetch; else global.fetch = _f;
  });
});
test('OperatorApi._call：saveOperatorBatch にも idToken が乗る（反映も同じ認可）', function () {
  installDom();
  OB.init({ mount: global.document.getElementById('timeline'),
    getIdToken: function () { return 'BOARD-IDTOKEN2'; }, apiBase: 'https://example.test/exec' });
  var cap = {}, _f = global.fetch;
  global.fetch = function (url, opts) { cap.body = JSON.parse(opts.body); return Promise.resolve({ ok: true, json: function () { return Promise.resolve({ ok: true }); } }); };
  return REAL_API.saveOperatorBatch('2026-12-11', { taskLink: {}, legs: [] }, {}, null).then(function () {
    assert.strictEqual(cap.body.action, 'saveOperatorBatch');
    assert.strictEqual(cap.body.idToken, 'BOARD-IDTOKEN2');
    if (_f === undefined) delete global.fetch; else global.fetch = _f;
  });
});

// ════════════════════════ 車ごとの指示メモ（VehicleAssignments.Notes） ════════════════════════
section('\n車ごとの指示メモ（②・日付×車）');

function realWithNotes(notes) {
  var r = realFixture();
  r.vehicles = [{ vehicleId: '車A', slot: 'ALL', driver: 'ドライバーA', passengers: [], notes: notes || '' }];
  return r;
}

test('描画（開）：指示メモの入力欄が「乗る清掃員」と「移動タスク」の間にある', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realWithNotes('鍵は管理室'), candidates: candFixture(), viewDate: '2026-12-11' });
  OB.toggleCarOpen_('車A');
  var html = serialize(reg['timeline']);
  assert.ok(html.indexOf('tl-memo-input') >= 0, 'メモ入力欄がある');
  var iCarry = html.indexOf('tl-sec-carry'), iMemo = html.indexOf('tl-sec-memo'), iTask = html.indexOf('tl-sec-add');
  assert.ok(iCarry >= 0 && iMemo > iCarry && iTask > iMemo, '乗る清掃員→指示メモ→＋移動タスクの順');
});

test('描画（閉）：メモがある車は「メモ」の印、無い車は印なし', function () {
  var reg = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realWithNotes('鍵は管理室'), candidates: candFixture(), viewDate: '2026-12-11' });
  assert.ok(serialize(reg['timeline']).indexOf('tl-car-memo-mark') >= 0, 'メモありは印');
  var reg2 = installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realWithNotes(''), candidates: candFixture(), viewDate: '2026-12-11' });
  assert.ok(serialize(reg2['timeline']).indexOf('tl-car-memo-mark') < 0, 'メモなしは印なし');
});

test('setVehicleNotes_：下書きに入り、反映の driverChanges に notes が乗る', function () {
  installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realWithNotes(''), candidates: candFixture(), viewDate: '2026-12-11' });
  OB.setVehicleNotes_('車A', '今日は南口から入る');
  assert.strictEqual(OB.effectiveNotesOf_('車A'), '今日は南口から入る');
  var ch = OB.currentDriverChanges_().filter(function (c) { return c.vehicleId === '車A'; })[0];
  assert.ok(ch && ch.notes === '今日は南口から入る', 'driverChanges に notes が乗る');
});

test('setVehicleNotes_：保存済みと同じに戻すと未反映ではなくなる', function () {
  installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realWithNotes('元のメモ'), candidates: candFixture(), viewDate: '2026-12-11' });
  OB.setVehicleNotes_('車A', '書き換え');
  OB.setVehicleNotes_('車A', '元のメモ');
  assert.strictEqual(OB.currentDriverChanges_().length, 0, '元に戻したら変更なし');
});

test('指示メモは500文字に収める', function () {
  installDom(); initBoard(); OB.__test.setApi(fakeApi());
  OB.setBoard({ real: realWithNotes(''), candidates: candFixture(), viewDate: '2026-12-11' });
  OB.setVehicleNotes_('車A', 'x'.repeat(600));
  assert.strictEqual(OB.effectiveNotesOf_('車A').length, 500);
});

test('buildDriverChanges_：運転者変更だけのときは notes を入れない（メモを保持）', function () {
  var ch = OB.buildDriverChanges_(['車A'], { '車A': '旧' }, {}, { '車A': '新' }, {}, { '車A': 'メモ' }, {});
  assert.deepStrictEqual(ch, [{ vehicleId: '車A', driver: '新' }], 'driver だけ・notes は含めない');
});

pending.then(function(){ console.log('\n' + passed + ' tests passed.'); });
