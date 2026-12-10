'use strict';

/**
 * pc-admin.html の「共通 UI 基盤（shared-ui.css / shared-utils.js）取り込み」バッチのテスト。
 *
 * 目的（dispatchhub docs/reports/2026-12-10-shared-ui-foundation.md §4 の手順に沿う）：
 *  1. 共通基盤の 2 ファイルを <head> で読み込んでいる。
 *  2. バッチ P の「暫定クラス」ステッパー（.step-item / .step-no / .step-sep / .is-current）を
 *     共通部品（.u-stepper / .u-step / .u-step__num / .u-step__name / .u-step__sep）へ差し替え、
 *     **描画される中身（番号・ラベル・現在地・補足）は従来と同じ**であること。
 *  3. 日付・時刻の自前計算（todayJst / nowHHMM / fmtTime）を SharedUtils に委譲し、
 *     **出力は従来と完全に同一**であること（— やフォールバックの挙動も保つ）。
 *
 * DOM/ネットワークに触れる部分は、HTML からインライン関数だけを取り出して
 * 最小のスタブ（document・S）の上で実行して検証する（他テストと同じ「抜き出し」方式）。
 * 社内情報（物件名・住所・個人名・電話番号）は使わない。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'pc-admin.html'), 'utf8');
const head = html.slice(0, html.indexOf('</head>'));
const SharedUtils = require(path.join(ROOT, 'shared-utils.js'));

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── 1. 共通基盤の読み込み ───────────────────────────────────────────────
console.log('\npc-admin 共通基盤：<head> での読み込み');

test('shared-ui.css を <head> で読み込んでいる', function () {
  assert.ok(/<link[^>]+href="shared-ui\.css"/.test(head), 'shared-ui.css の <link> が head に無い');
});
test('shared-utils.js を <head> で読み込んでいる', function () {
  assert.ok(/<script[^>]+src="shared-utils\.js"/.test(head), 'shared-utils.js の <script> が head に無い');
});

// ── 2. ステッパーの暫定クラス → 共通部品への差し替え ──────────────────────
console.log('\npc-admin ステッパー：暫定クラスを共通部品へ差し替え（見た目・中身は不変）');

// renderStepper_ を、純ロジック（pcadmin-stepper ブロック）＋ esc と一緒に最小スタブの上で実行する。
function extractFn(name) {
  const re = new RegExp('function ' + name + '\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n {4}\\}');
  const m = html.match(re);
  assert.ok(m, name + ' が pc-admin.html に見つからない');
  return m[0];
}
function extractStepperBlock() {
  const m = html.match(/pcadmin-stepper:start[^\n]*\*\/\s*([\s\S]*?)\/\*\s*pcadmin-stepper:end/);
  assert.ok(m, 'pcadmin-stepper ブロックが見つからない');
  return m[1];
}

function renderFor(tab) {
  const host = { innerHTML: '' };
  const sandbox = {
    S: { currentTab: tab },
    document: { getElementById: function () { return host; } },
    module: { exports: {} }
  };
  const code = extractStepperBlock() + '\n' + extractFn('esc') + '\n' + extractFn('renderStepper_') + '\nrenderStepper_();';
  vm.runInNewContext(code, sandbox);
  return host.innerHTML;
}

test('差し替え後は共通部品クラス（u-step / u-step__num / u-step__name / u-step__sep）を描く', function () {
  const out = renderFor('assign');
  assert.ok(/class="u-step( is-current)?"/.test(out), 'u-step が無い: ' + out);
  assert.ok(out.indexOf('u-step__num') >= 0, 'u-step__num が無い');
  assert.ok(out.indexOf('u-step__name') >= 0, 'u-step__name が無い');
  const two = renderFor('summary'); // 区切りが2つ出る tab
  assert.ok(two.indexOf('u-step__sep') >= 0, 'u-step__sep が無い');
});

test('暫定クラス（step-item / step-no / step-sep）はもう描画されない', function () {
  const out = renderFor('assign');
  assert.ok(out.indexOf('class="step-item') < 0, 'step-item が残っている: ' + out);
  assert.ok(out.indexOf('class="step-no') < 0, 'step-no が残っている');
  assert.ok(out.indexOf('class="step-sep') < 0, 'step-sep が残っている');
});

test('暫定クラスの CSS 定義は消し、共通部品を .step-nav で上書きする形になっている', function () {
  assert.ok(!/\n\s*\.step-item\s*\{/.test(html), '.step-item の CSS 定義が残っている');
  assert.ok(!/\n\s*\.step-item\s+\.step-no\s*\{/.test(html), '.step-no の CSS 定義が残っている');
  assert.ok(!/\n\s*\.step-sep\s*\{/.test(html), '.step-sep の CSS 定義が残っている');
  assert.ok(/\.step-nav\s+\.u-step\b/.test(html), '.step-nav .u-step の上書きが無い（見た目維持用）');
});

test('現在地（assign=①）に is-current が1つだけ付く', function () {
  const out = renderFor('assign');
  const n = (out.match(/u-step is-current/g) || []).length;
  assert.strictEqual(n, 1, 'is-current の数が ' + n);
});

test('描画される中身（リード・番号・ラベル・補足）は従来どおり', function () {
  const assignOut = renderFor('assign');
  assert.ok(assignOut.indexOf('前日の準備') >= 0, 'リード「前日の準備」が無い');
  ['清掃員アサイン', 'ドライバーアサイン', '移動タスク割り振り'].forEach(function (label) {
    assert.ok(assignOut.indexOf(label) >= 0, 'ラベル「' + label + '」が無い');
  });
  ['>1<', '>2<', '>3<'].forEach(function (num) {
    assert.ok(assignOut.indexOf(num) >= 0, '番号 ' + num + ' が無い');
  });
  const summaryOut = renderFor('summary');
  assert.ok(/step-ctx/.test(summaryOut) && summaryOut.indexOf('結果') >= 0, '今日の一覧の補足（step-ctx/結果）が無い');
});

test('コンテナ div は共通部品 .u-stepper を使う（.step-nav は事務系チップの上書き）', function () {
  assert.ok(/id="step-nav"[^>]*class="[^"]*\bu-stepper\b[^"]*"/.test(html), 'コンテナに u-stepper が無い');
});

// ── 3. 日付・時刻の SharedUtils 委譲（出力は従来と同一）──────────────────────
console.log('\npc-admin 日付・時刻：SharedUtils へ委譲しても出力は従来どおり');

function loadFmt() {
  const m = html.match(/pcadmin-fmt:start[\s\S]*?\*\/\s*([\s\S]*?)\/\*\s*pcadmin-fmt:end/);
  assert.ok(m, 'pcadmin-fmt ブロックが見つからない');
  const sandbox = { module: { exports: {} }, exports: {}, SharedUtils: SharedUtils, Date: Date, String: String };
  sandbox.module.exports = sandbox.exports;
  vm.runInNewContext(m[1], sandbox);
  return sandbox.module.exports;
}

// 従来（差し替え前）の素の実装。これと出力が一致することを保証する。
function refTodayJst() {
  var d = new Date();
  var jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 10);
}
function refNowHHMM() {
  var now = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return String(now.getUTCHours()).padStart(2, '0') + ':' + String(now.getUTCMinutes()).padStart(2, '0');
}
function refFmtTime(isoStr) {
  if (!isoStr) return '—';
  var s = String(isoStr).trim();
  if (!s) return '—';
  var d = new Date(s);
  if (isNaN(d.getTime())) return s.length >= 5 ? s.slice(0, 5) : s;
  var jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  var hh = String(jst.getUTCHours()).padStart(2, '0');
  var mm = String(jst.getUTCMinutes()).padStart(2, '0');
  return hh + ':' + mm;
}

const FMT = loadFmt();

test('todayJst：JST の yyyy-mm-dd で従来実装と一致', function () {
  assert.strictEqual(FMT.todayJst(), refTodayJst());
  assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(FMT.todayJst()));
});

test('nowHHMM：JST の HH:mm で従来実装と一致', function () {
  assert.ok(/^\d{2}:\d{2}$/.test(FMT.nowHHMM()));
  assert.strictEqual(FMT.nowHHMM(), refNowHHMM());
});

test('fmtTime：空・不正・正常のいずれも従来実装と同一出力', function () {
  const cases = [
    null, undefined, '', '   ',
    '2026-12-10T00:30:00Z',     // 正常 → 09:30 (JST)
    '2026-12-10T23:45:00Z',     // 正常 → 08:45 (翌日JST)
    '09:30',                    // new Date で解釈不可 → 先頭5文字
    'ab',                       // 5文字未満 → 素通し
    'not-a-date-string'         // 解釈不可・5文字以上 → 先頭5文字
  ];
  cases.forEach(function (c) {
    assert.strictEqual(FMT.fmtTime(c), refFmtTime(c), 'fmtTime(' + JSON.stringify(c) + ')');
  });
  // 具体値も固定（JST 換算の確認）
  assert.strictEqual(FMT.fmtTime('2026-12-10T00:30:00Z'), '09:30');
  assert.strictEqual(FMT.fmtTime(''), '—');
  assert.strictEqual(FMT.fmtTime('09:30'), '09:30');
});

test('fmtTime は SharedUtils.fmtTime に委譲している（正常系は一致）', function () {
  assert.strictEqual(FMT.fmtTime('2026-12-10T00:30:00Z'), SharedUtils.fmtTime('2026-12-10T00:30:00Z'));
});

console.log('\n  (' + passed + ' passed)');
