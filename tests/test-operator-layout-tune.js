'use strict';

/**
 * オペレーター画面レイアウト微調整（feat/operator-layout-tune）の不変条件テスト。
 *
 * 2点の見た目直しを operator.html の実ファイル（CSS＋描画）に対して固定する。
 *  (1) 清掃員アサイン一覧の行：右側の部品（同日イン/インなしバッジ・担当プルダウン・▲▼）を
 *      小さく右端に寄せ、物件名に残り幅を最大まで渡す。名前が長くて折り返しても、右側の部品は
 *      行の縦中央に揃い、バッジが名前の下に回り込まない。
 *  (2) 移動タスクの画面：1台のレーン（列）の縦スクロールを列の中で切り、中身ぶん縦に伸ばして
 *      ページ全体で縦スクロールして見る。横スクロール（車の切り替え）は従来どおり。
 *
 * すべて静的検査（純関数テストと同じく Node だけで走る・ブラウザ不要）。
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(require('./_webroot').webPath('operator.html'), 'utf8');
const style = (/<style>([\s\S]*?)<\/style>/.exec(html) || [, ''])[1];

function ruleBody(selectorRegexSrc) {
  var re = new RegExp(selectorRegexSrc + '\\s*\\{([^}]*)\\}');
  var m = style.match(re);
  assert.ok(m, 'CSS 規則が見つからない: ' + selectorRegexSrc);
  return m[1];
}

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name); console.error('    ' + (e && e.stack ? e.stack : e.message)); process.exitCode = 1; }
}

// ── (1) 清掃員アサイン一覧の行 ─────────────────────────────────────
console.log('\n清掃員アサイン一覧：物件名に幅を最大まで渡し、右側の部品は小さく右端・縦中央');

test('行（.casg）は横並びで部品を縦中央にそろえる', function () {
  var body = ruleBody('\\.casg');
  assert.ok(/display:\s*flex/.test(body), '.casg は横並び');
  assert.ok(/align-items:\s*center/.test(body), '部品は行の縦中央にそろう（名前が2行でもズレない）');
});

test('.casg-prop は nowrap：バッジが物件名の下に回り込まない', function () {
  var body = ruleBody('\\.casg-prop');
  assert.ok(/flex-wrap:\s*nowrap/.test(body), '折り返さない（バッジは名前の横＝右端に残る）');
});

test('物件名（.casg-prop-main）が残り幅を使い、長いときだけ最大2行で折り返す', function () {
  var body = ruleBody('\\.casg-prop-main');
  assert.ok(/flex:\s*1\s+1\s+auto/.test(body), '残り幅を全部使う（flex:1 1 auto）');
  assert.ok(/min-width:\s*0/.test(body), '縮める余地を残す（min-width:0）＝右側の部品を押し出さない');
  assert.ok(/-webkit-line-clamp:\s*2/.test(body), '折り返しても最大2行（行の高さをそろえる）');
});

test('同日イン/インなしバッジ（.casg-sameday）は右寄せ＆余白を詰める', function () {
  var body = ruleBody('\\.casg-sameday');
  assert.ok(/margin-left:\s*auto/.test(body), '右端にそろえる');
  assert.ok(/flex:\s*0\s+0\s+auto/.test(body), '縮まない小さな部品（名前に幅を譲る）');
  // u-badge 既定の余白（padding: 1px 8px）より詰めている＝横幅を小さく。
  var m = /padding:\s*([0-9.]+)(rem|px)?\s+([0-9.]+)rem/.exec(body);
  assert.ok(m, '横の余白を上書きしている（u-badge 既定より詰める）');
  assert.ok(parseFloat(m[3]) <= 0.4, '左右の余白は 0.4rem 以下（＝既定 8px より小さい）');
});

test('担当プルダウン（.casg-lead select）は幅を詰めて物件名に幅を譲る', function () {
  var body = ruleBody('\\.casg-lead select');
  var m = /max-width:\s*([0-9.]+)rem/.exec(body);
  assert.ok(m, 'max-width を指定');
  assert.ok(parseFloat(m[1]) <= 6, '以前（8rem）より狭い（担当名が切れない最小寄り：6rem 以下）');
});

test('▲▼（.casg-actions .reorder-btn）は小さめ・ただし指で押せる大きさを保つ', function () {
  var body = ruleBody('\\.casg-actions \\.reorder-btn');
  var mw = /min-width:\s*([0-9.]+)rem/.exec(body);
  var mh = /min-height:\s*([0-9.]+)rem/.exec(body);
  assert.ok(mw && mh, 'min-width / min-height を指定');
  // 既定 .reorder-btn（1.7rem）より小さく、かつ 1.4rem（約22px）以上は保つ。
  assert.ok(parseFloat(mw[1]) < 1.7 && parseFloat(mw[1]) >= 1.4, '幅 1.4〜1.7rem 未満（小さいが押せる）');
  assert.ok(parseFloat(mh[1]) < 1.7 && parseFloat(mh[1]) >= 1.4, '高さ 1.4〜1.7rem 未満（小さいが押せる）');
});

// ── (2) 移動タスクのレーン高さ ─────────────────────────────────────
console.log('\n移動タスク：列は中身ぶん縦に伸ばし、ページで縦スクロール。横（車切替）は従来どおり');

test('横スクロール（車の切り替え）は従来どおり：.timeline は row・nowrap・overflow-x:auto', function () {
  var body = ruleBody('\\.timeline');
  assert.ok(/flex-direction:\s*row/.test(body), '列は横並び');
  assert.ok(/flex-wrap:\s*nowrap/.test(body), '折り返さない');
  assert.ok(/overflow-x:\s*auto/.test(body), '横スクロール');
  assert.ok(/scroll-snap-type:\s*x\s+proximity/.test(body), '車ごとのスナップは残す');
});

test('.timeline は縦を切らない（overflow-y:hidden を外す＝列が縦に伸びる）', function () {
  var body = ruleBody('\\.timeline');
  assert.ok(!/overflow-y:\s*hidden/.test(body), 'overflow-y:hidden を外した（1画面で頭打ちにしない）');
  assert.ok(/align-items:\s*flex-start/.test(body), '列は上そろえ（短い車の列を無駄に引き伸ばさない）');
});

test('.tl-col は列の中で縦スクロールせず、中身ぶん縦に伸びる', function () {
  var body = ruleBody('\\.tl-col');
  assert.ok(!/overflow:\s*hidden\s+auto/.test(body) && !/overflow-y:\s*auto/.test(body),
    '列内スクロールを外した（移動が多い車は列が縦に伸び、ページで見る）');
});

test('fitTimelineHeight_ は高さを固定せず minHeight（下限）だけ与える＝それ以上は中身ぶん伸ばす', function () {
  var m = html.match(/function\s+fitTimelineHeight_\s*\([\s\S]*?\n  \}/);
  assert.ok(m, 'fitTimelineHeight_ の本体');
  assert.ok(/style\.minHeight\s*=/.test(m[0]), 'minHeight（下限）で画面の高さぶんを確保');
  assert.ok(/style\.height\s*=\s*''/.test(m[0]), 'height は固定しない（空にする）＝中身ぶん伸ばせる');
});

console.log('\n' + passed + ' passed');
