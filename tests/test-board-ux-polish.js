'use strict';

/**
 * 管理ボードの改善まとめ（fix/board-ux-polish・2026-12-29）の契約を固定するソーステスト。
 * 実機の見た目は黒木が確認する。ここは Node で担保できる範囲（ソース＋純関数）。
 *
 *  1. ③全体予定：ドライバーの札を清掃員の列の2物件間の線の真ん中へ（ov-leg-mid）・区間はドライバー色。
 *     車の動き（列をまたぐ線）は補助の破線（ov-line-cross）で残す。札はセルの中に置かない。
 *  2. アサイン①／進捗のスタッフ別見出しを、エリア別「墨田①」と同じ塗り（#e8eaf6）にそろえる。件数は右に小さく。
 *  3. 先の予定（日/週/月）で過ぎた日も表示し、ごく薄くグレーアウト（busy-past）。過去は推測で埋めない。
 *  4. ②の「使い方」「前日から初期値」を画面から外す（＋タイムズは残す）。
 *  5. ②の車は縦積みの折りたたみカード（renderCarCard_・S.openCars・▲▼）。
 *  6. 「最初の行き先が未設定」の警告に入れ方（「＋清掃員」で乗せる人を選ぶと入ります）を添える。
 *  7. 390px で「① 清掃員アサイン／② ドライバー・移動／③ 全体予定」と「ドライバー」が折り返さない。
 */

const assert = require('assert');
const fs = require('fs');
const wr = require('./_webroot');
const BOARD = fs.readFileSync(wr.webPath('board.html'), 'utf8');
const OPER  = fs.readFileSync(wr.webPath('operator.html'), 'utf8');
const OB    = fs.readFileSync(wr.webPath('operator-board.js'), 'utf8');
const STYLE = BOARD.slice(BOARD.indexOf('<style>'), BOARD.indexOf('</style>'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}
function section(s) { console.log(s); }

// ── 1. ③全体予定 ──────────────────────────────────────────────────────────
section('\n1. ③全体予定：札は区間の真ん中・区間色・列またぎ線は補助の破線');
test('ドライバーの札はセルの中に描かない（ov-cell の中は ov-stop だけ）', function () {
  // renderOverview_ のセル組み立てに ov-leg（札）を入れない。
  var m = OB.match(/cells \+=[\s\S]*?ov-cell[\s\S]*?ov-stop[\s\S]*?';/);
  assert.ok(m, 'ov-cell の組み立てがある');
  assert.ok(m[0].indexOf('ov-leg') < 0, 'セルの中に ov-leg（札）を置かない');
});
test('札は線の真ん中に絶対配置（ov-leg-mid）で重ねる', function () {
  assert.ok(/ov-leg ov-leg-mid/.test(OB), 'drawOverviewLines_ が ov-leg-mid の札を作る');
  assert.ok(/\.ov-leg-mid\s*\{[^}]*position:\s*absolute/.test(STYLE), 'ov-leg-mid は絶対配置');
});
test('区間はドライバー色（ov-line-drv）・列またぎ線は破線の補助線（ov-line-cross）', function () {
  assert.ok(/'ov-line-drv'/.test(OB), '列内の移動区間はドライバー色の線');
  assert.ok(/'ov-line-cross'/.test(OB), '列をまたぐ線は ov-line-cross で残す');
  assert.ok(/\.ov-line-cross\s*\{[^}]*stroke-dasharray/.test(STYLE), 'ov-line-cross は破線');
});

// ── 2. スタッフ別見出し ─────────────────────────────────────────────────────
section('\n2. スタッフ別見出しをエリア別「墨田①」と同じ塗りに');
test('.prog-section-header は塗り（#e8eaf6）＝エリア別 .prog-area-header と同じ見た目', function () {
  var h = STYLE.match(/\.prog-section-header\s*\{[^}]*\}/)[0];
  assert.ok(/background:\s*#e8eaf6/.test(h), 'スタッフ別見出しは #e8eaf6 の塗り');
  var a = STYLE.match(/\.prog-area-header\s*\{[^}]*\}/)[0];
  assert.ok(/background:\s*#e8eaf6/.test(a), 'エリア別見出しも #e8eaf6（同じ塗り）');
});
test('件数（残り）は右側に小さく残す（prog-section-remain）', function () {
  assert.ok(/class="prog-section-remain"/.test(BOARD), '残り件数の要素がある');
  var r = STYLE.match(/\.prog-section-remain\s*\{[^}]*\}/)[0];
  assert.ok(/font-size:\s*var\(--fs-xs\)/.test(r), '件数は小さい（--fs-xs）');
});

// ── 3. 先の予定：過ぎた日も実数で薄グレー ─────────────────────────────────────
section('\n3. 先の予定：過ぎた日も実数で表示・薄くグレーアウト（履歴込み読取）');
test('過去日は busy-past でグレーアウトする CSS がある', function () {
  assert.ok(/tr\.busy-past/.test(STYLE) && /\.busy-week-card\.busy-past/.test(STYLE), '月/週の過去日に busy-past');
  assert.ok(/#busy-day-view\.busy-past/.test(STYLE), '日次の過去日も busy-past');
});
test('先の予定だけ includeHistory 付きで読む（過去日を実数で出す）', function () {
  // GAS は req.includeHistory === true で判定するので、画面は true を送る（1 では過去が読まれない）。
  assert.ok(/getBusyStats'[^}]*includeHistory:\s*true/.test(BOARD), 'getBusyStats に includeHistory: true');
  assert.ok(/getScheduleRange'[^}]*includeHistory:\s*true/.test(BOARD), 'getScheduleRange（先の予定）に includeHistory: true');
  // アサインタブの getScheduleRange（forceFresh）には includeHistory を付けない（他の画面は今のまま）。
  assert.ok(/getScheduleRange',[^}]*forceFresh: !!_forceFresh\s*}/.test(BOARD), 'アサインタブの呼び出しは includeHistory なし');
});
test('過去日は today 比較でグレーにする（「約」「—」で埋めない）', function () {
  assert.ok(/past\s*=\s*date\s*<\s*td/.test(BOARD), 'today より前なら過去');
  assert.ok(/busy-past/.test(BOARD), '過去日に busy-past を付ける');
  // 「約N」や過去の「—」行は使わない（実数で出す）。
  assert.ok(BOARD.indexOf('約') < 0 || !/>約/.test(BOARD), '「約N」の参考表示はしない');
  assert.ok(BOARD.indexOf('busy-assign-cell">—') < 0, '過去の「—」行は作らない（実数）');
});

// ── 4. ②の「使い方」「前日から初期値」を外す ───────────────────────────────
section('\n4. ②の「使い方」「前日から初期値」を外す（＋タイムズは残す）');
test('board.html・operator.html から「使い方」（step2-hint）を外した', function () {
  assert.ok(BOARD.indexOf('id="step2-hint"') < 0, 'board に step2-hint は無い');
  assert.ok(OPER.indexOf('id="step2-hint"') < 0, 'operator に step2-hint は無い');
});
test('「前日から初期値」ボタンを描かない／＋タイムズは残す', function () {
  assert.ok(OB.indexOf("textContent = '前日から初期値'") < 0, 'renderTimeline は前日から初期値ボタンを作らない');
  assert.ok(/textContent = '＋タイムズ'/.test(OB), '＋タイムズは残す');
});

// ── 5. ②の車は縦積みの折りたたみカード ─────────────────────────────────────
section('\n5. ②の車は縦積みの折りたたみカード（▲▼・開閉は保持）');
test('renderCarCard_（縦積みカード）と S.openCars（開閉保持）がある', function () {
  assert.ok(/function renderCarCard_\(/.test(OB), 'renderCarCard_');
  assert.ok(/openCars:\s*\{\}/.test(OB), 'freshState_ に openCars');
  assert.ok(/function toggleCarOpen_\(/.test(OB), 'toggleCarOpen_');
});
test('並び順は ▲▼（veh-move-up / veh-move-down）', function () {
  assert.ok(/veh-move-up[\s\S]*?▲/.test(OB) && /veh-move-down[\s\S]*?▼/.test(OB), '▲▼ のボタン');
});
test('開いた中の順番：運転者 → 乗る清掃員(＋清掃員) → 移動タスク → ＋移動タスク', function () {
  var m = OB.match(/function renderCarCard_[\s\S]*?\n  \}/);
  assert.ok(m, 'renderCarCard_ の本体');
  var body = m[0];
  var iDrv = body.indexOf('tl-sec-driver');
  var iCarry = body.indexOf('tl-sec-carry');
  var iItems = body.indexOf("'tl-items'");
  var iAdd = body.indexOf('tl-sec-add');
  assert.ok(iDrv >= 0 && iCarry > iDrv && iItems > iCarry && iAdd > iItems, '上から 運転者→乗る清掃員→タスク→＋移動タスク');
  assert.ok(/＋清掃員/.test(body) && /＋移動タスク/.test(body), '＋清掃員・＋移動タスク');
});
test('.timeline は縦積み（column）＝横並びをやめた（board・operator 両方）', function () {
  var tb = STYLE.match(/\.timeline\s*\{[^}]*\}/)[0];
  assert.ok(/flex-direction:\s*column/.test(tb), 'board の .timeline は column');
  var to = OPER.match(/\.timeline\s*\{[^}]*\}/)[0];
  assert.ok(/flex-direction:\s*column/.test(to), 'operator の .timeline は column');
});

// ── 6. 警告に入れ方を添える ─────────────────────────────────────────────────
section('\n6. 「最初の行き先が未設定」の警告に入れ方を添える');
test('警告に「＋清掃員」で乗せる人を選ぶと入ります を添える', function () {
  assert.ok(/最初の行き先（物件へ向かう移動）が未設定です（「＋清掃員」で乗せる人を選ぶと入ります）/.test(OB),
    '警告文に入れ方の案内');
});

// ── 7. 390px 折り返し防止 ───────────────────────────────────────────────────
section('\n7. 390px：タブ・ドライバーの文字が折り返さない');
test('.prep-mode-btn は折り返さない（① 清掃員アサイン等が1行）', function () {
  var b = STYLE.match(/\.prep-mode-btn\s*\{[^}]*\}/)[0];
  assert.ok(/white-space:\s*nowrap/.test(b), 'prep-mode-btn は nowrap');
});
test('稼働予定の「ドライバー」ラベルは折り返さない', function () {
  var b = STYLE.match(/\.busy-day-roster-label\s*\{[^}]*\}/)[0];
  assert.ok(/white-space:\s*nowrap/.test(b), 'busy-day-roster-label は nowrap');
});

console.log('\nboard-ux-polish：' + passed + ' 件 OK');
