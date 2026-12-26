'use strict';

/**
 * オペレーター画面 見た目の密度調整（fix/operator-density）の確認テスト。
 *
 * ねらい（スマホ幅 390px）：
 *   1. 移動タスクのカード（②車・ドライバー の2行カード）を詰めて、1画面に入る件数を増やす。
 *      → カードの高さ・カード間の「＋」ギャップの高さが、調整前より小さいこと。
 *   2. 車の見出しの高さが全車でそろうこと（長い車名＝黒エクストレイル等が ◀ ▶ の下に
 *      改行して高くならない）。車名・バッジ・◀ ▶ が同じ行に収まり、はみ出さないこと。
 *
 * 高さの「調整前」の基準値は、調整前（origin/main）に同じ測り方で測った実測値を定数に置く。
 *   調整前：カード高さ ≈ 58px、ギャップ ≈ 14px、見出し高さ 122/147px（長い名前は 147px に伸びて不揃い）。
 *
 * 実ブラウザ（Playwright/Chromium）が無い環境ではそっと skip して npm test を緑のままにする。
 */

const path = require('path');

let chromium;
try {
  chromium = require('playwright').chromium;
} catch (e) {
  console.log('  ↷ skip（playwright 未インストール）: ' + e.message);
  module.exports = {};
  return;
}

const htmlPath = require('./_webroot').webPath('operator.html');
const fileUrl = 'file://' + htmlPath;

// 調整前（origin/main）の実測値。これより小さく・そろっていることを確かめる。
const BEFORE_CARD_H = 58;   // 2行カードの高さ（px）
const BEFORE_GAP_H  = 14;   // カード間の「＋」ギャップの高さ（px）

const MOCK_CONFIG_JS =
  'window.DISPATCH_CONFIG = { LIFF_ID: "dummy", GAS_API_URL: "https://dummy.example.com/exec" };';

async function setupRoutes(page) {
  await page.route('**/config.js*', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: MOCK_CONFIG_JS
  }));
  await page.route('**/liff/edge/2/sdk.js', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: ''
  }));
}

(async () => {
  let browser;
  let failed = false;

  function check(label, cond, extra) {
    console.log('  ' + (cond ? '✓' : '✗') + ' ' + label + (extra ? '  ' + extra : ''));
    if (!cond) { failed = true; process.exitCode = 1; }
  }

  try {
    try {
      browser = await require('./_webroot').launchChromium(chromium, { headless: true });
    } catch (e) {
      console.log('  ↷ skip（Chromium を起動できない）: ' + e.message);
      return;
    }

    console.log('\noperator 見た目の密度調整（390px）');

    const VW = 390;
    const page = await browser.newPage();
    await page.setViewportSize({ width: VW, height: 844 });
    await setupRoutes(page);
    await page.goto(fileUrl);

    // ②（車・ドライバー）レーンに切り替える。
    await page.locator('.step[data-step="2"]').click();
    await page.locator('.tl-col').first().waitFor({ state: 'visible', timeout: 5000 });

    const data = await page.evaluate((vw) => {
      function h(el) { return Math.round(el.getBoundingClientRect().height); }
      // 見出し（全車）の高さと、車名が ◀ ▶ と同じ行に出ているか。
      const heads = Array.prototype.slice.call(document.querySelectorAll('.tl-col .veh-head')).map(function (hd) {
        const nameText = hd.querySelector('.veh-name-text');
        const order = hd.querySelector('.veh-order');
        const badge = hd.querySelector('.veh-id');
        const hr = hd.getBoundingClientRect();
        function within(el) { const r = el.getBoundingClientRect(); return r.left >= hr.left - 1 && r.right <= hr.right + 1; }
        return {
          height: Math.round(hr.height),
          name: nameText ? nameText.textContent : '',
          nameW: nameText ? Math.round(nameText.getBoundingClientRect().width) : 0,
          // 車名が ◀ ▶ と同じ行（上端がほぼ同じ）か
          sameRow: (nameText && order)
            ? Math.abs(nameText.getBoundingClientRect().top - order.getBoundingClientRect().top) < 8 : false,
          badgeWithin: badge ? within(badge) : true
        };
      });
      // 移動タスクの2行カード（.tl-route-2 を持つ .tl-item）とカード間ギャップ。
      const cards = Array.prototype.slice.call(document.querySelectorAll('.tl-item'))
        .filter(function (it) { return it.querySelector('.tl-route-2'); }).map(h);
      const gaps = Array.prototype.slice.call(document.querySelectorAll('.tl-gap')).map(h);
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
      return { heads: heads, cards: cards, gaps: gaps, overflow: overflow };
    }, VW);

    // ── 1. 見出しの高さが全車でそろう ──
    check('見出しが4台ぶん測れている', data.heads.length >= 3, '見出し数=' + data.heads.length);
    const hs = data.heads.map(function (x) { return x.height; });
    const hmin = Math.min.apply(null, hs), hmax = Math.max.apply(null, hs);
    check('見出しの高さが全車でそろう（最大-最小 ≤ 2px）', (hmax - hmin) <= 2,
      '高さ=' + JSON.stringify(hs));
    check('長い車名も ◀ ▶ と同じ行に出る（下に改行しない）',
      data.heads.every(function (x) { return x.sameRow; }),
      '車名の行=' + JSON.stringify(data.heads.map(function (x) { return x.name + ':' + (x.sameRow ? '同行' : '改行'); })));
    check('車名のバッジ（V○○）が見出しからはみ出さない',
      data.heads.every(function (x) { return x.badgeWithin; }));
    // 長い車名でも「…」でつぶれず、読める幅（30px 以上）が残る。
    check('長い車名も読める幅が残る（30px 以上）',
      data.heads.every(function (x) { return x.nameW >= 30; }),
      '車名幅=' + JSON.stringify(data.heads.map(function (x) { return x.name + '=' + x.nameW + 'px'; })));

    // ── 2. カード・ギャップが調整前より小さい ──
    check('移動タスクの2行カードが測れている', data.cards.length >= 1, 'カード数=' + data.cards.length);
    const cmax = data.cards.length ? Math.max.apply(null, data.cards) : 0;
    check('2行カードの高さが調整前（' + BEFORE_CARD_H + 'px）より小さい', cmax < BEFORE_CARD_H,
      '今のカード高さ(最大)=' + cmax + 'px');
    // タップできる大きさは保つ（40px 前後。小さくしすぎない）。
    check('カードは小さくしすぎない（高さ 40px 以上を保つ）', cmax >= 40, 'カード高さ=' + cmax + 'px');
    const gmax = data.gaps.length ? Math.max.apply(null, data.gaps) : 0;
    check('カード間の「＋」ギャップが調整前（' + BEFORE_GAP_H + 'px）より小さい', gmax < BEFORE_GAP_H,
      '今のギャップ高さ(最大)=' + gmax + 'px');

    // 件数の目安：1カード＋1ギャップ（ピッチ）で、調整前6件ぶんの高さに8件以上入る。
    if (data.cards.length && data.gaps.length) {
      const pitch = cmax + gmax;
      const beforePitch = BEFORE_CARD_H + BEFORE_GAP_H; // 72px
      const fitInOld6 = Math.floor((beforePitch * 6) / pitch);
      check('調整前6件ぶんの高さに8件以上入る（ピッチが縮んだ）', fitInOld6 >= 8,
        'ピッチ=' + pitch + 'px → ' + fitInOld6 + '件');
    }

    // ── はみ出しなし ──
    check('横スクロールのはみ出しが無い', !data.overflow);

  } catch (e) {
    console.error('  ✗ 例外: ' + (e && e.stack ? e.stack : e));
    failed = true;
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }

  if (!failed) console.log('  → OK');
})();
