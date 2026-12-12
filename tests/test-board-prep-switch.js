'use strict';

/**
 * 管理ボード「準備」タブの配置変更（2026-12-12 の決定）と、②の色の崩れ直しのテスト。
 *
 *  A. 配置の順番（board.html のマークアップ）：
 *       日付 → 物件名で絞り込み → 件数の箱 → 手入力/部屋番号・今すぐ反映/順番 →
 *       区切り → ①②切り替え → 区切り → ①の中身 → ②の中身。
 *  B. ①のときは②（車の列）を出さない／②のときは①（物件の一覧）を出さない（applyPrepMode の表示制御）。
 *  C. 切り替え（①↔②）で②の下書きは残す（applyPrepMode は下書きを捨てない。捨てるのは日付変更だけ）。
 *  D. ②は初めて開いたときだけ読み込む（applyPrepMode は !S.driverSectionLoaded のときだけ loadDriverSection）。
 *  E. ②の色の変数（--blue/--amber/--red/--type-* ほか）が②の範囲に定義され、紺の見出しで文字が読める。
 *
 * 配置・表示制御・読み込みは board.html のインライン JS／CSS が持つので、ここは board.html の
 * ソースに対する確認（順番・結線・ガード）を中心にする。②エンジン側（operator-board.js）の
 * onDraftChange フックと下書き保持は、軽量 DOM スタブで実際に動かして確かめる。
 * 実機（LINE 内）の見た目・保存・認可は黒木が確認する。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const BOARD = fs.readFileSync(path.join(__dirname, '..', 'board.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }

// 準備タブ（#panel-schedule）の中だけを切り出して順番を見る。
const panelStart = BOARD.indexOf('id="panel-schedule"');
const panelEnd   = BOARD.indexOf('id="panel-busy"');
assert.ok(panelStart >= 0 && panelEnd > panelStart, '#panel-schedule が見つかる');
const PANEL = BOARD.slice(panelStart, panelEnd);
function at(marker) {
  const i = PANEL.indexOf(marker);
  assert.ok(i >= 0, 'マーカーが見つからない：' + marker);
  return i;
}
function assertOrder(markers) {
  for (let i = 1; i < markers.length; i++) {
    assert.ok(at(markers[i - 1]) < at(markers[i]),
      '順番が違う：「' + markers[i - 1] + '」は「' + markers[i] + '」より前に出るべき');
  }
}

// ════════════════════════════ A. 配置の順番 ════════════════════════════
section('\nA. 準備タブの配置（上から：日付 → 絞り込み・件数 → 操作ボタン → 切り替え → 中身）');

test('日付 → 物件名で絞り込み → 件数の箱 の順に並ぶ', function () {
  assertOrder(['id="board-date-sel"', 'id="sched-search"', 'class="board-stats"']);
});

test('件数の箱 → 手入力/部屋番号（上の操作ボタン）の順に並ぶ', function () {
  // 今すぐ反映／順番を決めるは①の中に移したので、上の操作ボタンは手入力/部屋番号だけ。
  assertOrder(['class="board-stats"', 'class="manual-open-row"']);
});

test('手入力/部屋番号 → 区切り → 切り替え → 区切り の順に並ぶ', function () {
  assertOrder(['class="manual-open-row"', 'class="prep-divider"', 'id="prep-mode-switch"']);
  // 切り替えの前後に区切り線が1本ずつある
  const divA = PANEL.indexOf('class="prep-divider"');
  const sw   = PANEL.indexOf('id="prep-mode-switch"');
  const divB = PANEL.indexOf('class="prep-divider"', sw);
  assert.ok(divA >= 0 && divA < sw && divB > sw, '切り替えは区切り線に挟まれる');
});

test('今すぐ反映／順番を決める（order-mode-bar）は切り替えより下＝①の中に移した', function () {
  assertOrder(['id="prep-mode-switch"', 'id="order-mode-bar"']);
});

test('切り替え → ①の中身 → ②の中身 の順に並ぶ（絞り込み・件数・操作ボタンより下）', function () {
  assertOrder(['id="prep-mode-switch"', 'id="prep-mode-1"', 'id="prep-driver-section"']);
});

test('切り替えは ① 清掃員アサイン と ② ドライバー・移動 の2つ。最初は①がアクティブ', function () {
  var b1 = PANEL.match(/id="btn-prep-mode-1"[^>]*>/)[0];
  var b2 = PANEL.match(/id="btn-prep-mode-2"[^>]*>/)[0];
  assert.ok(/\bactive\b/.test(b1), '①が最初に active');
  assert.ok(!/\bactive\b/.test(b2), '②は最初は active でない');
  assert.ok(PANEL.indexOf('① 清掃員アサイン') >= 0 && PANEL.indexOf('② ドライバー・移動') >= 0, '2つのラベル');
});

test('①の中身：自動提案・休み → スタッフ別/エリア別 → 今すぐ反映/順番 → 物件の一覧 の順（すべて #prep-mode-1 の中）', function () {
  const g1 = PANEL.indexOf('id="prep-mode-1"');
  const g1end = PANEL.indexOf('id="prep-driver-section"');
  const one = PANEL.slice(g1, g1end);
  assert.ok(one.indexOf('id="prep-head"') >= 0, '自動提案・休み（prep-head）が①の中');
  assert.ok(one.indexOf('id="sched-grouping-bar"') >= 0, 'スタッフ別/エリア別が①の中');
  assert.ok(one.indexOf('id="order-mode-bar"') >= 0, '今すぐ反映/順番（order-mode-bar）が①の中');
  assert.ok(one.indexOf('id="order-mode-panel"') >= 0, '順番を決めるパネル（order-mode-panel）も①の中');
  assert.ok(one.indexOf('id="sched-list"') >= 0, '物件の一覧（sched-list）が①の中');
  assert.ok(one.indexOf('id="prep-head"') < one.indexOf('id="sched-grouping-bar"') &&
            one.indexOf('id="sched-grouping-bar"') < one.indexOf('id="order-mode-bar"') &&
            one.indexOf('id="order-mode-bar"') < one.indexOf('id="sched-list"'), '①の中の順番（スタッフ別/エリア別の下に今すぐ反映/順番）');
  // 今すぐ反映は最終反映の表示（run-now-info）と一緒に動く。
  assert.ok(one.indexOf('id="run-now-info"') > one.indexOf('id="order-mode-bar"') &&
            one.indexOf('id="run-now-info"') < one.indexOf('id="sched-list"'), '最終反映（run-now-info）も①の中・今すぐ反映と一緒');
});

test('四角で囲まれた説明文（run-now-desc）は削除した。関連 CSS も残さない', function () {
  assert.ok(BOARD.indexOf('id="run-now-desc"') < 0, 'run-now-desc の要素は無い');
  assert.ok(BOARD.indexOf('.run-now-desc') < 0, 'run-now-desc の CSS も無い');
  assert.ok(BOARD.indexOf('操作後5分以内に自動で反映') < 0, '説明文の本文も無い');
});

test('今すぐ反映/順番（order-mode-bar・order-mode-panel）は②（prep-driver-section）には出さない', function () {
  const g2 = PANEL.indexOf('id="prep-driver-section"');
  const two = PANEL.slice(g2);
  assert.ok(two.indexOf('id="order-mode-bar"') < 0, '②に今すぐ反映/順番の操作バーは無い');
  assert.ok(two.indexOf('id="order-mode-panel"') < 0, '②に順番を決めるパネルは無い');
});

test('②の中身：説明文（閉じた折りたたみ）→ 前日から初期値（car-tabs）→ 車の列（timeline）', function () {
  const g2 = PANEL.indexOf('id="prep-driver-section"');
  const two = PANEL.slice(g2);
  // 折りたたみ＝<details>。最初は閉じる＝open 属性を付けない。「使い方」で開く。
  assert.ok(/<details[^>]*id="step2-hint"/.test(two), '説明文は <details> の折りたたみ');
  assert.ok(!/<details[^>]*id="step2-hint"[^>]*\bopen\b/.test(two), '最初は閉じている（open なし）');
  assert.ok(two.indexOf('使い方') >= 0, '「使い方」の summary がある');
  assert.ok(two.indexOf('id="step2-hint"') < two.indexOf('id="car-tabs"') &&
            two.indexOf('id="car-tabs"') < two.indexOf('id="timeline"'), '②の中の順番');
});

// ════════════════════════════ B. 表示制御（①で車の列なし・②で物件一覧なし）════════════════════════════
section('\nB. 選んだ側だけ出す（①で②の車の列なし／②で①の物件一覧なし）');

test('applyPrepMode：②のとき①（prep-mode-1＝物件の一覧ほか）を隠す', function () {
  assert.ok(/prep-mode-1[^;]*\.hidden\s*=\s*\(mode === '2'\)/.test(BOARD) ||
            /m1\.hidden\s*=\s*\(mode === '2'\)/.test(BOARD), '②のとき①を隠す');
});

test('applyPrepMode：①のとき②（prep-driver-section＝車の列）を隠す', function () {
  assert.ok(/sec\.hidden\s*=\s*\(mode !== '2'\)/.test(BOARD), '①のとき②を隠す');
});

test('切り替えボタンは S.prepMode を変えて applyPrepMode を呼ぶだけ（URL に出さない）', function () {
  assert.ok(/addEventListener\('click', function\(\) \{ S\.prepMode = '1'; applyPrepMode\(\); \}\)/.test(BOARD), '①ボタン');
  assert.ok(/addEventListener\('click', function\(\) \{ S\.prepMode = '2'; applyPrepMode\(\); \}\)/.test(BOARD), '②ボタン');
  // 選んだ側は location.href / URL に出さない
  assert.ok(!/location\.href[\s\S]{0,40}prepMode/.test(BOARD), 'prepMode を URL に出さない');
});

// ════════════════════════════ C. 切り替えで下書きが残る ════════════════════════════
section('\nC. 切り替え（①↔②）で②の下書きは残す（捨てるのは日付変更だけ）');

test('applyPrepMode は下書きを捨てない（discardDraftForDateChange_ を呼ばない）', function () {
  const s = BOARD.indexOf('function applyPrepMode');
  const e = BOARD.indexOf('function updatePrepModeFlag');
  assert.ok(s >= 0 && e > s, 'applyPrepMode が見つかる');
  const body = BOARD.slice(s, e);
  assert.ok(body.indexOf('discardDraftForDateChange_') < 0, '切り替えで下書きを捨てない');
  assert.ok(body.indexOf('draft') < 0 || body.indexOf('S.draft') < 0, '切り替えで draft を直接消さない');
});

test('下書きがあるまま①へ切り替えると②ボタンに「未反映」の印が出る（updatePrepModeFlag）', function () {
  assert.ok(BOARD.indexOf('id="prep-mode-2-flag"') >= 0, '未反映の印の要素がある');
  assert.ok(PANEL.indexOf('未反映') >= 0, '「未反印」ラベル'.replace('未反印', '未反映'));
  const s = BOARD.indexOf('function updatePrepModeFlag');
  const body = BOARD.slice(s, s + 400);
  assert.ok(/hasUnreflected_\(\)/.test(body), '未反映判定は OperatorBoard.hasUnreflected_ を使う');
});

// ════════════════════════════ D. ②は初回だけ読み込む ════════════════════════════
section('\nD. ②は初めて開いたときだけ読み込む（日付変更時は開いている側だけ読み直す）');

test('applyPrepMode：②かつ未読込（!S.driverSectionLoaded）のときだけ loadDriverSection', function () {
  const s = BOARD.indexOf('function applyPrepMode');
  const e = BOARD.indexOf('function updatePrepModeFlag');
  const body = BOARD.slice(s, e);
  assert.ok(/mode === '2' && !S\.driverSectionLoaded\) loadDriverSection\(\)/.test(body), '初回だけ読む');
});

test('loadDriverSection は driverSectionLoaded を立てる（2回目以降は読まない）', function () {
  const s = BOARD.indexOf('function loadDriverSection');
  const body = BOARD.slice(s, s + 400);
  assert.ok(body.indexOf('S.driverSectionLoaded = true') >= 0, '読み込んだら既読にする');
});

test('タブを開くときは applyPrepMode（②を無条件には読み込まない）', function () {
  const s = BOARD.indexOf("tab === 'schedule'");
  const body = BOARD.slice(s, s + 200);
  assert.ok(body.indexOf('applyPrepMode()') >= 0, 'タブ表示で applyPrepMode を呼ぶ');
  assert.ok(body.indexOf('loadDriverSection()') < 0, 'タブ表示で②を無条件に読み込まない');
});

test('日付変更：②が開いていれば読み直す／開いていなければ次に開くとき読む', function () {
  const s = BOARD.indexOf("board-date-sel').addEventListener('change'");
  const body = BOARD.slice(s, s + 900);
  assert.ok(/S\.prepMode === '2'\) loadDriverSection\(\)/.test(body), '②が開いていれば読み直す');
  assert.ok(/else S\.driverSectionLoaded = false/.test(body), '開いていなければ次に開くとき読む');
});

// ════════════════════════════ E. ②の色の崩れ直し ════════════════════════════
section('\nE. ②の色：②の範囲に変数を定義し、紺の見出しで文字・ボタンが読める');

test('②の範囲（#prep-driver-section, #sheet-backdrop）で operator 流の変数を共通トークンに割り当てる', function () {
  const re = /#prep-driver-section,\s*#sheet-backdrop\s*\{[\s\S]*?\}/;
  const m = BOARD.match(re);
  assert.ok(m, '②の範囲の変数割り当てブロックがある');
  // operator 流の変数名（--blue/--amber/--red/--purple/--manual）を共通の状態・種類トークン（var(--…)）に割り当てる。
  ['--blue', '--amber', '--red', '--purple', '--manual'].forEach(function (v) {
    assert.ok(new RegExp(v + ':\\s*var\\(--').test(m[0]), v + ' を共通トークンに割り当て（直接の色でない）');
  });
  // v2：種類の色（--type-*）は shared-ui.css の :root 値を使う。②の範囲で再定義しない（operator の別値を使わない）。
  ['--type-move', '--type-return', '--type-linen'].forEach(function (v) {
    assert.ok(!new RegExp(v + ':\\s*#').test(m[0]), v + ' は②の範囲で直接の色として再定義しない（shared-ui.css を使う）');
  });
});

test('紺の見出しの ◀▶ ボタン・運転者名は読める色にする（白抜けを直す）', function () {
  assert.ok(/#prep-driver-section .tl-col .veh-head .veh-move \{ color: var\(--blue\); \}/.test(BOARD),
    '◀▶ は白地に青で読める');
  assert.ok(/#prep-driver-section .tl-col .veh-head .veh-driver \{ color: var\(--fg\); \}/.test(BOARD),
    '運転者名は白地に濃色で読める');
});

test('「（＋移動タスクから入れる）」等の .lane-empty は muted・小さめ（v2 で文字サイズはトークンに）', function () {
  // v2（見た目の一新）で board の文字サイズは共通トークンに寄せた。.lane-empty は補助文字（muted）・小さめ（--fs-sm）。
  assert.ok(/#prep-driver-section .lane-empty,\s*#sheet-backdrop .lane-empty \{[^}]*color: var\(--muted\)[^}]*font-size: var\(--fs-sm\)/.test(BOARD),
    '.lane-empty を muted・var(--fs-sm) に');
});

// ════════════════════════════ F. ②エンジン（operator-board.js）を実際に動かす ════════════════════════════
// 下書きは「切り替え」では消えない（消すのは日付変更の discardDraftForDateChange_ だけ）。
// onDraftChange が下書きの有無（hasUnreflected_）を board に知らせる＝「未反映」印の元。
section('\nF. ②エンジン：切り替え相当では下書きが残る／onDraftChange が未反映を知らせる');

function makeEl(tag) {
  var el = {
    tagName: tag, _html: null, _text: '', className: '', id: '', hidden: false,
    dataset: {}, style: {}, children: [], _attrs: {},
    set innerHTML(v) { this._html = v; this.children = []; },
    get innerHTML() { return this._html; },
    set textContent(v) { this._text = String(v); },
    get textContent() { return this._text; },
    appendChild: function (c) { this.children.push(c); return c; },
    addEventListener: function () {}, removeEventListener: function () {},
    setAttribute: function (k, v) { this._attrs[k] = v; }, getAttribute: function (k) { return this._attrs[k]; },
    classList: { add: function () {}, remove: function () {}, toggle: function () {}, contains: function () { return false; } },
    querySelector: function () { return makeEl('div'); }, querySelectorAll: function () { return []; },
    closest: function () { return null; }, getBoundingClientRect: function () { return { top: 0, height: 0 }; },
    focus: function () {}, blur: function () {}, remove: function () {}
  };
  return el;
}
function installDom() {
  var reg = {};
  ['timeline', 'car-tabs', 'draft-bar', 'vehicle-ops-bar', 'driver-warn', 'sheet', 'sheet-backdrop', 'toast', 'server-build']
    .forEach(function (id) { var e = makeEl('div'); e.id = id; reg[id] = e; });
  global.document = {
    getElementById: function (id) { if (!reg[id]) { reg[id] = makeEl('div'); reg[id].id = id; } return reg[id]; },
    createElement: function (t) { return makeEl(t); },
    querySelectorAll: function () { return []; }, querySelector: function () { return null; },
    addEventListener: function () {}, readyState: 'complete', body: makeEl('body')
  };
  return reg;
}
function cleanupGlobals() { delete global.document; delete global.window; }

function realFixture() {
  return {
    date: '2026-12-11', updatedAt: 'U1', legsUpdatedAt: 'G1', assignmentsUpdatedAt: 'A1',
    vehicles: [{ vehicleId: '車A', slot: 'ALL', driver: 'ドライバーA', passengers: [] }],
    vehicleMaster: [{ vehicleId: '車A', name: '車A', active: true, sortOrder: 1, type: 'OWN' }],
    route: [], movements: [], legs: [], assignments: [], cleanerCandidates: [],
    timeline: [{ vehicleId: '車A', driver: 'ドライバーA', items: [] }], progress: {}
  };
}

installDom();
const OB = require(path.join(__dirname, '..', 'operator-board.js'));

test('onDraftChange：下書きが無いときは false、運転者を変えると true（＝未反映の印）', function () {
  var seen = [];
  OB.init({ mount: global.document.getElementById('timeline'),
    getIdToken: function () { return 'T'; }, apiBase: 'https://example.test/exec',
    onAfterSave: function () { return Promise.resolve(); },
    onDraftChange: function (v) { seen.push(v); } });
  OB.setBoard({ real: realFixture(), candidates: { driverCandidates: ['ドライバーA', 'ドライバーB'], helperCandidates: [], operatorCandidates: [] }, viewDate: '2026-12-11' });
  assert.strictEqual(OB.hasUnreflected_(), false, '最初は未反映なし');
  assert.ok(seen.length >= 1 && seen[seen.length - 1] === false, 'setBoard 後に onDraftChange(false)');
  // 運転者を別の人に変える＝下書きができる
  OB.__test.getState().draftDrivers = {};
  OB.setVehicleDriver_('車A', 'ドライバーB');
  assert.strictEqual(OB.hasUnreflected_(), true, '運転者変更で未反映あり');
  assert.strictEqual(seen[seen.length - 1], true, 'onDraftChange(true) が届く');
});

test('切り替え相当：render を呼んでも（＝表示し直しても）下書きは残る', function () {
  // board 側の「①↔②切り替え」は表示（hidden）を変えるだけ。②エンジンの状態は触らない。
  assert.strictEqual(OB.hasUnreflected_(), true, '前のテストの下書きが残っている');
  OB.render();   // 表示し直し（切り替えで②を再表示する相当）
  assert.strictEqual(OB.hasUnreflected_(), true, 'render だけでは下書きは消えない');
  // 消えるのは日付変更（discardDraftForDateChange_）だけ
  OB.discardDraftForDateChange_();
  assert.strictEqual(OB.hasUnreflected_(), false, '日付変更の破棄でだけ消える');
});

cleanupGlobals();

console.log('\n' + passed + ' tests passed.');
